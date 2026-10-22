"""Paged result tables and exact, job-scoped structure resources."""

from __future__ import annotations

import csv
import gzip
import hashlib
import json
import math
import sqlite3
from dataclasses import asdict
from pathlib import Path
from typing import Any

from caddforge.core.execution import load_result_for_job
from caddforge.core.execution_state import submission_lock
from caddforge.core.job import Job, JobStatus
from caddforge.core.job_registry import get_job
from caddforge.core.molecule_files import iter_sdf_records
from caddforge.core.result import Result
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse, Response, StreamingResponse

from .artifacts import encode_artifact_id, resolve_artifact_path
from .serialization import finite_json
from .workbench import Workbench


def _number(value: Any) -> Any:
    """Keep missing numbers missing and refuse non-finite JSON metrics."""
    if value in (None, ""):
        return None
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


class AnalysisStore:
    """Index immutable manifest rows once; send only the requested result page."""

    def __init__(self, workbench: Workbench) -> None:
        self.workbench = workbench

    def source(self, job_id: str) -> tuple[Job, Result | None, dict[str, Any]]:
        job = get_job(job_id, registry_path=self.workbench.config.registry_path)
        if job is None or job.run_directory is None:
            raise HTTPException(404, "Job or run directory not found")
        if job.status != JobStatus.COMPLETED:
            return (
                job,
                None,
                {
                    "kind": "metrics",
                    "warnings": ["Results are available after successful publication."],
                },
            )
        entry = self.workbench.tools.get(f"{job.metadata.get('section', '')}/{job.tool_name}")
        canonical = Path(job.run_directory) / "results" / "result_record.json"
        if not canonical.is_file():
            canonical = Path(job.run_directory) / "results" / "results.json"
        if canonical.is_file() and canonical.stat().st_size > 64 * 1024 * 1024:
            return (
                job,
                None,
                {
                    "kind": "metrics",
                    "warnings": [
                        "This legacy result embeds more than 64 MB of data. Download the original record from Files; current tools keep large tables in separate artifacts."
                    ],
                },
            )
        try:
            result = load_result_for_job(job)
        except (KeyError, TypeError, ValueError):
            result = None
        from caddforge.core.execution_state import read_state

        if result is None and read_state(job):
            return (
                job,
                None,
                {
                    "kind": "metrics",
                    "warnings": ["No committed results are available for this attempt."],
                },
            )
        if entry is not None and entry[0].analysis_adapter is not None:
            return job, result, entry[0].analysis_adapter(job, result)
        source: dict[str, Any] = {"kind": "metrics", "metrics": result.metrics if result else {}}
        if entry is None or result is None:
            return job, result, source
        root = Path(job.run_directory).resolve()
        for view in entry[0].results:
            raw = result.paths.get(view.path_key) if view.path_key else None
            if raw is None:
                continue
            path = Path(raw)
            path = (path if path.is_absolute() else root / path).resolve()
            if root not in path.parents or not path.is_file():
                source.setdefault("warnings", []).append(
                    f"{view.title}: the declared artifact is unavailable."
                )
                continue
            if view.kind in {"table", "poses"}:
                columns = [asdict(column) for column in view.columns]
                if not columns:
                    with path.open(newline="", encoding="utf-8") as handle:
                        keys = next(csv.reader(handle), [])
                    columns = [
                        {"key": key, "label": key.replace("_", " "), "type": "string"}
                        for key in keys
                    ]
                source.update(kind=view.kind, table_path=path, columns=columns)
            elif view.kind == "images":
                source.setdefault("images", []).append({"path": str(path), "label": view.title})
        return job, result, source

    def page(
        self,
        job_id: str,
        *,
        limit: int = 50,
        offset: int = 0,
        search: str = "",
        sort: str | None = None,
        ascending: bool = True,
        best_per_ligand: bool = False,
    ) -> dict[str, Any]:
        job, result, source = self.source(job_id)
        base = {
            "kind": source.get("kind", "metrics"),
            "metrics": source.get("metrics", result.metrics if result else {}),
            "warnings": list(source.get("warnings", [])),
            "images": [],
            "network": source.get("network"),
            "columns": source.get("columns", []),
            "items": [],
            "total": 0,
            "limit": limit,
            "offset": offset,
        }
        root = Path(job.run_directory).resolve()
        for image in source.get("images", []):
            path = Path(image["path"])
            path = (path if path.is_absolute() else root / path).resolve()
            if (
                root in path.parents
                and path.is_file()
                and path.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}
            ):
                artifact = encode_artifact_id(path.relative_to(root))
                base["images"].append(
                    {"url": f"/api/v1/jobs/{job_id}/artifacts/{artifact}", "label": image["label"]}
                )
        table = source.get("table_path")
        if not table:
            return finite_json(base)
        path = Path(table)
        path = (path if path.is_absolute() else root / path).resolve()
        if not path.is_file():
            base["warnings"].append("The declared result table is not available.")
            return finite_json(base)
        if Path(job.run_directory).resolve() not in path.parents:
            raise HTTPException(422, "Result table is outside the recorded run directory")
        columns = source.get("columns", [])
        keys = {column["key"] for column in columns}
        if sort is not None and sort not in keys:
            raise HTTPException(422, "Unknown result sort column")
        cache_key = hashlib.sha256(
            json.dumps(
                {
                    "path": str(path),
                    "size": path.stat().st_size,
                    "mtime": path.stat().st_mtime_ns,
                    "columns": columns,
                    "version": 2,
                },
                sort_keys=True,
            ).encode()
        ).hexdigest()
        cache = (
            self.workbench.state_root
            / "analysis"
            / hashlib.sha256(job_id.encode()).hexdigest()
            / cache_key
        )
        cache.mkdir(parents=True, exist_ok=True)
        database = cache / "rows.sqlite"
        with submission_lock(cache), sqlite3.connect(database) as conn:
            conn.execute(
                "CREATE TABLE IF NOT EXISTS rows (ordinal INTEGER PRIMARY KEY, identity TEXT UNIQUE, ligand TEXT, rank INTEGER, payload TEXT)"
            )
            conn.execute("CREATE TABLE IF NOT EXISTS committed (value INTEGER)")
            if conn.execute("SELECT value FROM committed").fetchone() is None:
                conn.execute("DELETE FROM rows")
                numeric = {c["key"] for c in columns if c.get("type") == "number"}
                with path.open(newline="", encoding="utf-8") as handle:
                    for ordinal, row in enumerate(csv.DictReader(handle)):
                        for key in numeric:
                            row[key] = _number(row.get(key))
                        if source.get("kind") == "poses" and not row.get("pose_id"):
                            raise HTTPException(
                                422, "Pose manifest is missing a stable pose identity"
                            )
                        identity = row.get("pose_id") or f"row-{ordinal}"
                        if conn.execute(
                            "SELECT 1 FROM rows WHERE identity=?", (identity,)
                        ).fetchone():
                            raise HTTPException(
                                422, "Result manifest contains duplicate row identities"
                            )
                        raw_rank = row.get("pose_rank") if source.get("kind") == "poses" else None
                        rank = None
                        if raw_rank not in (None, ""):
                            try:
                                rank = int(raw_rank)
                                if rank < 1 or float(raw_rank) != rank:
                                    raise ValueError("Rank must be a positive integer")
                            except (ValueError, TypeError, OverflowError) as error:
                                raise HTTPException(
                                    422, "Result manifest contains an invalid pose rank"
                                ) from error
                        elif source.get("kind") == "poses":
                            raise HTTPException(
                                422, "Pose manifest is missing its within-ligand rank"
                            )
                        if source.get("kind") == "poses":
                            row["pose_rank"] = rank
                        row["pose_id"] = identity
                        conn.execute(
                            "INSERT INTO rows VALUES (?, ?, ?, ?, ?)",
                            (
                                ordinal,
                                identity,
                                row.get("ligand_id", row.get("ligand", "")),
                                rank,
                                json.dumps(row, allow_nan=False),
                            ),
                        )
                conn.execute("INSERT INTO committed VALUES (1)")
                conn.commit()
        clauses, params = [], []
        if search.strip():
            clauses.append("instr(lower(payload), lower(?)) > 0")
            params.append(search.strip())
        # Pose rank is assigned by the scientific producer, never by a global sort.
        if best_per_ligand:
            clauses.append("rank = 1")
        where = " WHERE " + " AND ".join(clauses) if clauses else ""
        sort_params: list[Any] = []
        order = "ordinal"
        if sort:
            order = (
                "json_extract(payload, ?) IS NULL, json_extract(payload, ?) "
                + ("ASC" if ascending else "DESC")
                + ", ordinal"
            )
            sort_params.extend(["$." + json.dumps(sort)] * 2)
        with sqlite3.connect(database) as conn:
            total = conn.execute("SELECT COUNT(*) FROM rows" + where, params).fetchone()[0]
            rows = conn.execute(
                "SELECT payload FROM rows" + where + " ORDER BY " + order + " LIMIT ? OFFSET ?",
                [*params, *sort_params, limit, offset],
            ).fetchall()
        items = []
        for (encoded,) in rows:
            row = json.loads(encoded)
            if source.get("kind") != "poses":
                items.append(row)
                continue
            scene = {}
            for component, column in (
                ("ligand", "pose_file"),
                ("receptor", "receptor_file"),
                ("complex", "complex_file"),
            ):
                value = row.get(column)
                if not value:
                    continue
                structure = Path(str(value))
                if not structure.is_absolute():
                    structure = Path(job.run_directory) / structure
                structure = structure.resolve()
                root = Path(job.run_directory).resolve()
                if root not in structure.parents or not structure.is_file():
                    row["scene_error"] = (
                        f"The recorded {component} artifact is missing or outside this job."
                    )
                    continue
                artifact = encode_artifact_id(structure.relative_to(root))
                fmt = structure.name.lower().removesuffix(".gz").rsplit(".", 1)[-1]
                if fmt == "sdfgz":
                    fmt = "sdf"
                if fmt == "cif":
                    fmt = "mmcif"
                if component == "ligand" and fmt != "sdf":
                    row["scene_error"] = (
                        "A chemistry-preserving SDF ligand is required for this view."
                    )
                    continue
                record_index = None
                if component == "ligand" and fmt == "sdf":
                    try:
                        record_index = int(row["source_record_index"])
                        if record_index < 1:
                            raise ValueError("Invalid record index")
                    except (KeyError, TypeError, ValueError):
                        row["scene_error"] = (
                            "An exact one-based source record index is not recorded."
                        )
                        continue
                url = f"/api/v1/jobs/{job_id}/structures/{artifact}"
                if fmt == "sdf":
                    if record_index is None:
                        row["scene_error"] = "No exact structure record index is available."
                        continue
                    url += f"?record_index={record_index}"
                scene[component] = {
                    "url": url,
                    "format": fmt,
                    "artifact_id": artifact,
                    "source_record_index": record_index,
                    "name": structure.name,
                }
            if "ligand" not in scene:
                row.setdefault(
                    "scene_error", "No unambiguous ligand structure is recorded for this result."
                )
            row["scene"] = scene
            items.append(row)
        return finite_json({**base, "items": items, "total": total, "columns": columns})


def create_analysis_router(store: AnalysisStore, auth: Any) -> APIRouter:
    """Serve analysis and exact structure records under the same authorization."""
    router = APIRouter(prefix="/api/v1/jobs", dependencies=[Depends(auth)])

    @router.get("/{job_id}/analysis")
    def analysis(
        job_id: str,
        limit: int = Query(50, ge=1, le=500),
        offset: int = Query(0, ge=0),
        search: str = "",
        sort: str | None = None,
        ascending: bool = True,
        best_per_ligand: bool = False,
    ) -> dict[str, Any]:
        return store.page(
            job_id,
            limit=limit,
            offset=offset,
            search=search,
            sort=sort,
            ascending=ascending,
            best_per_ligand=best_per_ligand,
        )

    @router.get("/{job_id}/structures/{artifact_id}")
    def structure(job_id: str, artifact_id: str, record_index: int | None = Query(None, ge=1)):
        job = get_job(job_id, registry_path=store.workbench.config.registry_path)
        if job is None or job.run_directory is None:
            raise HTTPException(404, "Job not found")
        try:
            path = resolve_artifact_path(Path(job.run_directory), artifact_id)
        except (ValueError, UnicodeError) as error:
            raise HTTPException(400, "Invalid structure artifact") from error
        if not path.is_file():
            raise HTTPException(404, "The recorded structure artifact is missing")
        suffix = path.name.lower().removesuffix(".gz").rsplit(".", 1)[-1]
        if suffix == "sdfgz":
            suffix = "sdf"
        if suffix not in {"sdf", "pdb", "pdbqt", "cif", "mmcif", "mol2"}:
            raise HTTPException(415, "Unsupported molecular structure format")
        if suffix == "sdf":
            if record_index is None:
                raise HTTPException(422, "An exact one-based SDF record_index is required")
            for index, record in enumerate(iter_sdf_records(path), start=1):
                if index == record_index:
                    return Response(record, media_type="chemical/x-mdl-sdfile")
            raise HTTPException(404, "The recorded SDF record does not exist")
        if path.name.endswith(".gz"):

            def chunks():
                with gzip.open(path, "rb") as handle:
                    yield from iter(lambda: handle.read(1024 * 1024), b"")

            return StreamingResponse(chunks(), media_type="text/plain")
        return FileResponse(path, media_type="text/plain")

    return router
