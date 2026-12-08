"""Lazy, bounded selection of worker-published scientific result views."""

from __future__ import annotations

import csv
import hashlib
import json
import sqlite3
from pathlib import Path

from caddforge.core.execution_state import submission_lock


def _owned(root: Path, base: Path, name: str) -> Path:
    path = (base / name).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise ValueError("Indexed result resource is missing or outside the job")
    return path


def selected_view(
    source: dict, root: Path, state_root: Path, *, view_id: str, group_id: str, group_offset: int
) -> dict:
    """Index only small descriptors; never open scientific trajectories or CSV curves."""
    if not source.get("view_index"):
        return source
    index = _owned(root, root, source["view_index"])
    stat = index.stat()
    if stat.st_size > 64 * 1024 * 1024:
        raise ValueError("Result view index exceeds its budget")
    key = hashlib.sha256(f"{index}:{stat.st_size}:{stat.st_mtime_ns}".encode()).hexdigest()
    cache = state_root / "result-views" / key
    cache.mkdir(parents=True, exist_ok=True)
    with submission_lock(cache), sqlite3.connect(cache / "index.sqlite") as conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS entries(view_id TEXT, group_id TEXT, label TEXT, manifest TEXT, PRIMARY KEY(view_id,group_id))"
        )
        conn.execute("CREATE TABLE IF NOT EXISTS committed(value INTEGER)")
        if conn.execute("SELECT 1 FROM committed").fetchone() is None:
            conn.execute("DELETE FROM entries")
            with index.open(newline="") as handle:
                for row in csv.DictReader(handle):
                    if any(
                        not isinstance(row.get(k), str) or len(row[k]) > 4096
                        for k in ("view_id", "group_id", "label", "manifest")
                    ):
                        raise ValueError("Invalid result view descriptor")
                    conn.execute(
                        "INSERT INTO entries VALUES(?,?,?,?)",
                        tuple(row[k] for k in ("view_id", "group_id", "label", "manifest")),
                    )
            conn.execute("INSERT INTO committed VALUES(1)")
            conn.commit()
        views = [
            r[0]
            for r in conn.execute("SELECT DISTINCT view_id FROM entries ORDER BY rowid LIMIT 50")
        ]
        if not views:
            raise ValueError("Result view index is empty")
        view_id = view_id or views[0]
        if view_id not in views:
            raise ValueError("Unknown result view")
        total = conn.execute("SELECT COUNT(*) FROM entries WHERE view_id=?", (view_id,)).fetchone()[
            0
        ]
        groups = [
            {"id": r[0], "label": r[1]}
            for r in conn.execute(
                "SELECT group_id,label FROM entries WHERE view_id=? ORDER BY rowid LIMIT 50 OFFSET ?",
                (view_id, group_offset),
            )
        ]
        if not group_id and groups:
            group_id = groups[0]["id"]
        row = conn.execute(
            "SELECT manifest FROM entries WHERE view_id=? AND group_id=?", (view_id, group_id)
        ).fetchone()
        if row is None:
            raise ValueError("Unknown result group")
    manifest = _owned(root, index.parent, row[0])
    if manifest.stat().st_size > 8 * 1024 * 1024:
        raise ValueError("Selected result view exceeds 8 MiB")
    payload = json.loads(manifest.read_text())
    if not isinstance(payload, dict) or payload.get("version") != 1:
        raise ValueError("Invalid result view payload")

    def resource(value):
        return str(_owned(root, manifest.parent, value))

    if payload.get("table_path"):
        payload["table_path"] = resource(payload["table_path"])
    if payload.get("comparison"):
        payload["comparison"]["csv"] = resource(payload["comparison"]["csv"])
    if payload.get("network"):
        for node in payload["network"].get("nodes", []):
            if node.get("depiction_path"):
                node["depiction_path"] = resource(node["depiction_path"])
    for series in payload.get("series", []):
        series["csv"] = resource(series["csv"])
    for image in payload.get("images", []):
        image["path"] = resource(image["path"])
    for structure in payload.get("structures", []):
        structure["path"] = resource(structure["path"])
    for matrix in payload.get("matrices", []):
        matrix["path"] = resource(matrix["path"])
        matrix["csv"] = resource(matrix["csv"])
    return {
        **source,
        **payload,
        "views": views,
        "view_id": view_id,
        "groups": groups,
        "group_id": group_id,
        "groups_total": total,
        "group_offset": group_offset,
    }
