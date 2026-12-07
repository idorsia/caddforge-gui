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

from caddforge.config import BaseConfig
from caddforge.core.execution import load_result_for_job
from caddforge.core.execution_state import submission_lock
from caddforge.core.job import Job, JobStatus
from caddforge.core.job_registry import get_job, query_jobs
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
        entry = self.workbench.tools.get(f"{job.metadata.get('section', '')}/{job.tool_name}")
        diagnostic = entry and entry[0].terminal_diagnostics and job.status in {JobStatus.FAILED, JobStatus.CANCELLED}
        if job.status != JobStatus.COMPLETED and not diagnostic:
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
            try:
                return job, result, entry[0].analysis_adapter(job, result)
            except (OSError, ValueError, KeyError, TypeError) as error:
                raise HTTPException(422, f"Invalid committed analysis manifest: {error}") from error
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
            if view.kind in {"table", "poses", "alignments"}:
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
            elif view.kind == "structure":
                format = {".pdb": "pdb", ".cif": "mmcif", ".mmcif": "mmcif", ".sdf": "sdf"}.get(path.suffix.lower())
                if format:
                    source.setdefault("structures", []).append({"path": str(path), "label": view.title, "format": format})
                else:
                    source.setdefault("warnings", []).append(f"{view.title}: unsupported structure preview format")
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
        view_id: str = "", group_id: str = "", group_offset: int = 0,
        matrix_row_offset: int = 0, matrix_column_offset: int = 0,
    ) -> dict[str, Any]:
        job, result, source = self.source(job_id)
        from .indexed_views import selected_view
        try:
            if source.get("view_index"):
                source = selected_view(source, Path(job.run_directory).resolve(), self.workbench.state_root,
                                       view_id=view_id, group_id=group_id, group_offset=group_offset)
        except (ValueError, OSError, sqlite3.Error) as error:
            raise HTTPException(422, str(error)) from error
        base = {
            "kind": source.get("kind", "metrics"),
            "metrics": {**(result.metrics if result else {}), **source.get("metrics", {})},
            "warnings": list(source.get("warnings", [])),
            "images": [],
            "network": source.get("network"),
            "series": [],
            "matrices": [],
            "trajectories": [],
            "structures": [],
            "actions": [],
            "related_analyses": [],
            "source_job_ids": job.metadata.get("source_job_ids", []),
            "columns": source.get("columns", []),
            "items": [],
            "total": 0,
            "limit": limit,
            "offset": offset,
            **{k: source[k] for k in ("views", "view_id", "groups", "group_id", "groups_total", "group_offset") if k in source},
            "diagnostic_only": job.status != JobStatus.COMPLETED,
        }
        root = Path(job.run_directory).resolve()

        def resource(value, *, max_bytes=None):
            path = Path(value)
            path = (path if path.is_absolute() else root / path).resolve()
            if root not in path.parents or not path.is_file():
                raise HTTPException(422, "Declared analysis resource is missing or outside its job")
            if max_bytes is not None and path.stat().st_size > max_bytes:
                raise HTTPException(422, "Analysis resource exceeds the preview budget")
            artifact = encode_artifact_id(path.relative_to(root))
            return f"/api/v1/jobs/{job_id}/artifacts/{artifact}"

        if base["network"]:
            network = base["network"]
            if len(network.get("nodes", [])) > 2000 or len(network.get("edges", [])) > 10000:
                raise HTTPException(422, "Network preview is too large")
            for node in network.get("nodes", []):
                if node.get("depiction_path"):
                    node["depiction_url"] = resource(node.pop("depiction_path"), max_bytes=512 * 1024)
        downloads = source.get("downloads", [])
        base["downloads"] = [
            {"label": item["label"], "url": resource(item["path"]), "name": Path(item["path"]).name}
            for item in downloads[:10] if Path(item["path"]).is_file()
        ]
        if comparison := source.get("comparison"):
            points = comparison["points"]
            if len(points) > 500 or any(
                not isinstance(point.get("label"), str)
                or any(not isinstance(point.get(key), (int, float)) or not math.isfinite(point[key])
                       for key in ("x", "y"))
                or (point.get("error") is not None and
                    (not isinstance(point["error"], (float, int)) or not math.isfinite(point["error"]) or point["error"] < 0))
                for point in points
            ):
                raise HTTPException(422, "Invalid or unbounded comparison preview")
            base["comparison"] = {**comparison, "csv": resource(comparison["csv"])}
        entry = self.workbench.tools.get(f"{job.metadata.get('section', '')}/{job.tool_name}")
        if result is not None and entry:
            base["actions"] = [
                {"id": action.id, "title": action.title, "target_tool_id": action.target_tool_id}
                for action in entry[0].result_actions if job.status.value in action.source_statuses and action.id not in source.get("disabled_actions", [])
            ]
        if result is not None and job.status == JobStatus.COMPLETED:
            from .preparations import result_actions
            base["actions"].extend({"id": identity, "title": f"Use in {descriptor.title} ({spec.target_input})", "target_tool_id": identifier}
                for identity, (identifier, descriptor, spec) in result_actions(self.workbench, f"{job.metadata.get('section', '')}/{job.tool_name}").items())
        related_sources = [job.id]
        if job.metadata.get("primary_job_id"):
            primary = get_job(
                job.metadata["primary_job_id"], registry_path=self.workbench.config.registry_path
            )
            if (
                primary is not None
                and primary.metadata.get("parent_job_id") == job.id
                and primary.run_directory
                and root in Path(primary.run_directory).resolve().parents
            ):
                base["primary_job_id"] = primary.id
                related_sources.append(primary.id)
        related, count = query_jobs(
            registry_path=self.workbench.config.registry_path,
            source_job_ids=related_sources,
            limit=50,
        )
        base["related_analyses"] = [
            {
                "job_id": item.id,
                "title": item.metadata.get("job_name", item.id),
                "status": item.status.value,
            }
            for item in related
        ]
        base["related_analyses_total"] = count
        series = source.get("series", [])
        from .matrices import matrix_tile
        matrices = source.get("matrices", [])
        if len(matrices) > 4:
            raise HTTPException(422, "Too many matrices in one result view")
        for item in matrices:
            try:
                tile = matrix_tile(item, root, matrix_row_offset, matrix_column_offset)
                tile["csv"] = resource(item["csv"])
                base["matrices"].append(tile)
            except (ValueError, OSError, KeyError, TypeError) as error:
                raise HTTPException(422, str(error)) from error
        if len(series) > 4000:
            raise HTTPException(422, "Too many declared time series")
        if sum(len(item.get("points", [])) for item in series) > 20000:
            raise HTTPException(422, "Selected result view exceeds 20000 plotted points")
        for item in series:
            points = item.get("points", [])
            intervals = item.get("confidence_interval")
            if intervals is not None and (len(intervals) != len(points) or any(
                    pair is not None and (not isinstance(pair, list) or len(pair) != 2
                    or any(not isinstance(v, (int,float)) or not math.isfinite(v) for v in pair)
                    or pair[0] > pair[1]) for pair in intervals)):
                raise HTTPException(422, "Invalid confidence interval preview")
            if (
                not isinstance(points, list)
                or len(points) > 4000
                or any(
                    not isinstance(point, (list, tuple))
                    or len(point) != 3
                    or any(
                        not isinstance(value, (int, float)) or not math.isfinite(value)
                        for value in point
                    )
                    or not isinstance(point[2], int)
                    or point[2] < 0
                    for point in points
                )
            ):
                raise HTTPException(422, "Invalid or unbounded time-series preview")
            base["series"].append({**item, "csv": resource(item["csv"])})
        byte_total = 0
        frame_total = 0
        for item in source.get("trajectories", []):
            frames, atoms = item.get("frames", []), item.get("atom_count", 0)
            if not frames or len(frames) > 500 or not isinstance(atoms, int) or atoms < 1:
                raise HTTPException(422, "Invalid trajectory preview dimensions")
            frame_total += len(frames)
            if frame_total > 500:
                raise HTTPException(422, "Combined trajectory previews exceed 500 frames")
            size = atoms * len(frames) * 12
            byte_total += size
            if size != item.get("coordinate_bytes") or byte_total > 64 * 1024 * 1024:
                raise HTTPException(422, "Trajectory preview exceeds the coordinate budget")
            if any(
                not isinstance(f.get("source_frame"), int)
                or f["source_frame"] < 0
                or not isinstance(f.get("time_ns"), (int, float))
                or not math.isfinite(f["time_ns"])
                for f in frames
            ):
                raise HTTPException(422, "Invalid trajectory frame provenance")
            base["trajectories"].append(
                {
                    **item,
                    "topology": resource(item["topology"], max_bytes=32 * 1024 * 1024),
                    "coordinates": resource(item["coordinates"], max_bytes=64 * 1024 * 1024),
                }
            )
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
        for structure in source.get("structures", []):
            if len(base["structures"]) >= 10:
                raise HTTPException(422, "Too many structure previews")
            if structure.get("format") not in {"pdb", "mmcif", "sdf"}:
                raise HTTPException(422, "Unsupported structure format")
            path = Path(structure["path"])
            path = (path if path.is_absolute() else root / path).resolve()
            if not path.is_relative_to(root) or not path.is_file():
                raise HTTPException(422, "Structure preview must be a recorded job artifact")
            if path.stat().st_size > 32 * 1024 * 1024:
                base["warnings"].append(f"{structure['label']}: exceeds the 32 MiB preview budget; download it from Files")
                continue
            base["structures"].append({"label": structure["label"], "format": structure["format"], "url": resource(str(path), max_bytes=32 * 1024 * 1024), "name": path.name})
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
                    "version": 3,
                    "kind": source.get("kind"),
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
                        if source.get("kind") == "alignments" and not row.get("alignment_id"):
                            raise HTTPException(422, "Alignment manifest is missing a stable alignment identity")
                        identity = row.get("alignment_id") if source.get("kind") == "alignments" else row.get("pose_id") or f"row-{ordinal}"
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
            if source.get("kind") not in {"poses", "alignments"}:
                items.append(row)
                continue
            scene = {}
            alignment = source.get("kind") == "alignments"
            components = (("candidate", "candidate_file"), ("reference", "reference_file")) if alignment else (
                ("ligand", "pose_file"),
                ("receptor", "receptor_file"),
                ("complex", "complex_file"),
            )
            for component, column in components:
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
                if (component == "ligand" or alignment) and fmt != "sdf":
                    row["scene_error"] = (
                        "A chemistry-preserving SDF ligand is required for this view."
                    )
                    continue
                record_index = None
                if (component == "ligand" or alignment) and fmt == "sdf":
                    try:
                        record_index = int(row[f"{component}_record_index"] if alignment else row["source_record_index"])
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
            if ("candidate" if alignment else "ligand") not in scene:
                row.setdefault(
                    "scene_error", "No exact candidate structure is recorded for this result." if alignment else "No unambiguous ligand structure is recorded for this result."
                )
            if alignment and "reference" not in scene:
                row.setdefault("scene_error", "No exact reference structure is recorded for this alignment.")
            row["scene"] = scene
            items.append(row)
        return finite_json({**base, "items": items, "total": total, "columns": columns})


def create_analysis_router(store: AnalysisStore, auth: Any) -> APIRouter:
    """Serve analysis and exact structure records under the same authorization."""
    router = APIRouter(prefix="/api/v1/jobs", dependencies=[Depends(auth)])

    @router.post("/{job_id}/result-actions/{action_id}")
    def result_action(job_id: str, action_id: str):
        job, result, _ = store.source(job_id)
        if result is None:
            raise HTTPException(409, "A committed result is required")
        if action_id.startswith("prepared-"):
            from .preparations import result_draft
            try:
                return result_draft(store.workbench, job, result, action_id)
            except (OSError, KeyError, ValueError) as error:
                raise HTTPException(422, str(error)) from error
        entry = store.workbench.tools.get(f"{job.metadata.get('section', '')}/{job.tool_name}")
        action = (
            next((a for a in entry[0].result_actions if a.id == action_id), None) if entry else None
        )
        if action is None:
            raise HTTPException(404, "Unknown result action")
        if job.status.value not in action.source_statuses:
            raise HTTPException(409, "This action requires a committed successful source")
        section, name = action.target_tool_id.split("/")
        store.workbench.resolve(section, name)
        try:
            draft = action.config_builder(job, result)
        except (OSError, ValueError, KeyError) as error:
            raise HTTPException(422, str(error)) from error
        if not isinstance(draft, dict):
            raise HTTPException(422, "Result action did not return a configuration mapping")
        # Builders return scientific inputs only. Compute and ownership are host-owned.
        compute = set(BaseConfig.model_fields)
        clean = {
            key: value for key, value in draft.items() if key not in compute or key == "job_name"
        }
        return finite_json({"tool_id": action.target_tool_id, "config": clean})

    @router.get("/{job_id}/analysis")
    def analysis(
        job_id: str,
        limit: int = Query(50, ge=1, le=500),
        offset: int = Query(0, ge=0),
        search: str = "",
        sort: str | None = None,
        ascending: bool = True,
        best_per_ligand: bool = False,
        view_id: str = "", group_id: str = "", group_offset: int = Query(0, ge=0),
        matrix_row_offset: int = Query(0, ge=0), matrix_column_offset: int = Query(0, ge=0),
    ) -> dict[str, Any]:
        return store.page(
            job_id,
            limit=limit,
            offset=offset,
            search=search,
            sort=sort,
            ascending=ascending,
            best_per_ligand=best_per_ligand,
            view_id=view_id, group_id=group_id, group_offset=group_offset,
            matrix_row_offset=matrix_row_offset, matrix_column_offset=matrix_column_offset,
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
