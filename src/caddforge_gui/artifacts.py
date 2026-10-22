"""Helpers for collecting and streaming artifacts from job runs."""

from __future__ import annotations

import asyncio
import base64
import json
import mimetypes
from collections.abc import AsyncGenerator, Iterable
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path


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
        ("worker.log", run_directory / "worker.log"),
        ("progress.json", run_directory / "results/progress.json"),
        ("stdout.log", run_directory / "stdout.log"),
        ("stderr.log", run_directory / "stderr.log"),
        ("metadata.json", run_directory / "metadata.json"),
        ("config.json", run_directory / "config.json"),
        ("config.yaml", run_directory / "config.yaml"),
        ("result_record.json", run_directory / "results" / "result_record.json"),
        ("execution_attempt.json", run_directory / "execution_attempt.json"),
        ("execution_handle.json", run_directory / "execution_handle.json"),
        ("results.json", run_directory / "results" / "results.json"),
        ("results.csv", run_directory / "results" / "results.csv"),
    ]
    for label, path in candidates:
        if path.exists() and path.is_file():
            artifacts.append(_artifact_from_path(run_directory, path, label=label))

    # Include declared scientific outputs, independent of tool-specific naming.
    from caddforge.core.execution import load_result_for_job
    from caddforge.core.job import Job

    metadata_path = run_directory / "metadata.json"
    if metadata_path.is_file():
        try:
            canonical = run_directory / "results" / "result_record.json"
            if canonical.is_file() and canonical.stat().st_size > 64 * 1024 * 1024:
                raise ValueError("Oversized legacy result record")
            result = load_result_for_job(
                Job.from_metadata_dict(json.loads(metadata_path.read_text()))
            )
        except (KeyError, TypeError, ValueError, OSError):
            result = None
        if result is not None:
            known = {artifact.path.resolve() for artifact in artifacts}
            for key, raw_path in result.paths.items():
                path = Path(raw_path)
                path = (path if path.is_absolute() else run_directory / path).resolve()
                if run_directory.resolve() in path.parents and path.is_file() and path not in known:
                    artifacts.append(
                        _artifact_from_path(
                            run_directory.resolve(), path, label=key + ": " + path.name
                        )
                    )
                    known.add(path)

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


def iter_log_lines(
    path: Path, *, from_end: bool = False, poll_interval: float = 0.5
) -> Iterable[str]:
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


async def stream_job_log_events(
    job,
    stream: str,
    poll_interval: float,
    *,
    registry_path: Path,
    initial_tail_bytes: int = 128 * 1024,
):
    """Follow declared task logs with bounded reads and shared rotation cursors.

    Reconnection intentionally replaces the client tail, avoiding replayed lines.
    Metadata refresh discovers children added after the parent was submitted.
    """
    from caddforge.core.job_logs import LogCursor, iter_job_log_sources
    from caddforge.core.job_registry import get_job

    cursors = {}
    yield f"data: {json.dumps({'reset': True})}\n\n"
    while True:
        current = get_job(job.id, registry_path=registry_path) or job
        declared = list(iter_job_log_sources(current))
        sources = {source.path: source.label for source in declared if stream == "all" or source.stream == stream}
        terminal_sources = {source.path for source in declared if source.terminal}
        per_source_tail = max(1024, initial_tail_bytes // max(1, len(sources)))
        for path, label in sources.items():
            try:
                if not path.is_file():
                    continue
                if path not in cursors:
                    cursor = LogCursor()
                    size = path.stat().st_size
                    if initial_tail_bytes and size > per_source_tail:
                        with path.open("rb") as handle:
                            handle.seek(size - per_source_tail)
                            handle.readline()
                            cursor.offset = handle.tell()
                    cursors[path] = cursor
                cursor = cursors[path]
                for line in cursor.read(
                    path,
                    final=path in terminal_sources,
                    max_bytes=64 * 1024,
                ):
                    yield f"data: {json.dumps({'line': (f'[{label}] ' if label else '') + line.rstrip(chr(10)), 'source': label})}\n\n"
            except OSError:
                continue  # Retry transient shared-filesystem outages on next poll.
        yield ": heartbeat\n\n"
        await asyncio.sleep(max(0.1, min(poll_interval, 10)))
