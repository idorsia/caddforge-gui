"""Helpers for collecting and streaming artifacts from job runs."""

from __future__ import annotations

import asyncio
import base64
import json
import mimetypes
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import AsyncGenerator, Iterable


@dataclass(frozen=True)
class Artifact:
    """Normalized artifact entry."""

    artifact_id: str
    label: str
    path: Path
    mime_type: str
    size_bytes: int
    modified_at: str | None

    def to_dict(self, job_id: str) -> dict[str, str | int | None]:
        return {
            "artifact_id": self.artifact_id,
            "label": self.label,
            "path": str(self.path),
            "mime_type": self.mime_type,
            "size_bytes": self.size_bytes,
            "modified_at": self.modified_at,
            "download_url": f"/api/v1/jobs/{job_id}/artifacts/{self.artifact_id}",
        }


def encode_artifact_id(relative_path: Path) -> str:
    payload = str(relative_path).encode("utf-8")
    return base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")


def decode_artifact_id(artifact_id: str) -> Path:
    padding = "=" * ((4 - len(artifact_id) % 4) % 4)
    decoded = base64.urlsafe_b64decode((artifact_id + padding).encode("ascii"))
    return Path(decoded.decode("utf-8"))


def _guess_mime(path: Path) -> str:
    mime, _ = mimetypes.guess_type(str(path))
    return mime or "application/octet-stream"


def _artifact_from_path(root: Path, path: Path, label: str | None = None) -> Artifact:
    relative = path.relative_to(root)
    stat = path.stat()
    modified = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat()
    return Artifact(
        artifact_id=encode_artifact_id(relative),
        label=label or str(relative),
        path=path,
        mime_type=_guess_mime(path),
        size_bytes=stat.st_size,
        modified_at=modified,
    )


def collect_artifacts(
    run_directory: Path,
    *,
    include_tool_specific: bool = True,
    max_tool_specific_files: int = 200,
) -> list[Artifact]:
    artifacts: list[Artifact] = []
    candidates = [
        ("stdout.log", run_directory / "stdout.log"),
        ("stderr.log", run_directory / "stderr.log"),
        ("metadata.json", run_directory / "metadata.json"),
        ("config.json", run_directory / "config.json"),
        ("config.yaml", run_directory / "config.yaml"),
        ("results.json", run_directory / "results" / "results.json"),
        ("results.csv", run_directory / "results" / "results.csv"),
    ]
    for label, path in candidates:
        if path.exists() and path.is_file():
            artifacts.append(_artifact_from_path(run_directory, path, label=label))

    if include_tool_specific:
        results_dir = run_directory / "results" / "tool_specific"
        if results_dir.exists():
            count = 0
            for path in results_dir.rglob("*"):
                if not path.is_file():
                    continue
                artifacts.append(_artifact_from_path(run_directory, path))
                count += 1
                if count >= max(0, max_tool_specific_files):
                    break

    return artifacts


def resolve_artifact_path(run_directory: Path, artifact_id: str) -> Path:
    relative = decode_artifact_id(artifact_id)
    candidate = (run_directory / relative).resolve()
    if run_directory.resolve() not in candidate.parents and candidate != run_directory.resolve():
        raise ValueError("Artifact path escapes run directory.")
    return candidate


def iter_log_lines(path: Path, *, from_end: bool = False, poll_interval: float = 0.5) -> Iterable[str]:
    if not path.exists():
        return []
    with path.open("r", encoding="utf-8", errors="ignore") as handle:
        if from_end:
            handle.seek(0, 2)
        while True:
            line = handle.readline()
            if line:
                yield line.rstrip("\n")
            else:
                yield ""


async def stream_log_events(
    path: Path,
    poll_interval: float,
    *,
    initial_tail_bytes: int = 256 * 1024,
) -> AsyncGenerator[str, None]:
    """Yield log lines as Server-Sent Event payloads.

    By default, initial output starts from the end of large files to avoid
    flooding clients with huge historical logs on first subscribe.
    """
    last_position: int | None = None
    while True:
        if path.exists():
            size = path.stat().st_size
            skip_partial = False
            if last_position is None:
                if initial_tail_bytes > 0 and size > initial_tail_bytes:
                    last_position = max(0, size - initial_tail_bytes)
                    skip_partial = last_position > 0
                else:
                    last_position = 0
            elif size < last_position:
                last_position = 0
            with path.open("r", encoding="utf-8", errors="ignore") as handle:
                handle.seek(last_position)
                if skip_partial:
                    # If we seek into the middle of the file, skip the partial line.
                    handle.readline()
                chunk = handle.read()
                last_position = handle.tell()
                if chunk:
                    for line in chunk.splitlines():
                        yield f"data: {json.dumps({'line': line})}\n\n"
        await asyncio.sleep(poll_interval)
