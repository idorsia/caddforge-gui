"""GUI-only runtime helpers for plugin extension routes."""

from __future__ import annotations

import base64
from datetime import datetime
from pathlib import Path
import shutil
import tempfile
from typing import Any, Protocol
from uuid import uuid4

from caddforge.config import BaseConfig
from caddforge.core.execution import submit_prepared_workflow_job
from caddforge.core.job import Job
from caddforge.core.job_registry import list_jobs
from caddforge.plugins import get_tool


class UploadLike(Protocol):
    """Protocol for uploaded file objects (e.g. FastAPI UploadFile)."""

    filename: str | None

    async def read(self, size: int = -1) -> bytes:
        """Read data bytes from the upload object."""


def encode_path_token(path: Path) -> str:
    """Encode a filesystem path into a URL-safe token."""
    payload = str(path).encode("utf-8")
    return base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")


def decode_path_token(token: str) -> Path:
    """Decode a URL-safe token back into a filesystem path."""
    padding = "=" * ((4 - len(token) % 4) % 4)
    decoded = base64.urlsafe_b64decode((token + padding).encode("ascii"))
    return Path(decoded.decode("utf-8"))


def list_tool_jobs(tool_name: str, section: str | None = None) -> list[dict[str, Any]]:
    """List serialized jobs for one tool, optionally scoped by section."""
    rows: list[dict[str, Any]] = []
    for job in list_jobs():
        if job.tool_name != tool_name:
            continue
        if section is not None and job.metadata and job.metadata.get("section") != section:
            continue
        rows.append(
            {
                "job_id": job.id,
                "job_name": (job.metadata or {}).get("job_name") if job.metadata else None,
                "status": job.status.value,
                "backend": job.backend,
                "created_at": job.created_at.isoformat(),
                "started_at": job.started_at.isoformat() if job.started_at else None,
                "finished_at": job.finished_at.isoformat() if job.finished_at else None,
                "run_directory": str(job.run_directory) if job.run_directory else None,
            }
        )
    return rows


def make_staging_dir(runs_root: Path | str = Path("runs")) -> Path:
    """Create and return a temporary upload staging directory."""
    del runs_root
    date_folder = datetime.now().astimezone().date().isoformat()
    staging_dir = Path(tempfile.gettempdir()) / "caddforge-uploads" / date_folder / uuid4().hex
    staging_dir.mkdir(parents=True, exist_ok=True)
    return staging_dir


def job_upload_dir(job: Job) -> Path:
    """Return the canonical upload directory for a prepared job."""
    if not job.run_directory:
        raise ValueError("Job is missing run directory.")
    upload_dir = Path(job.run_directory).resolve() / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)
    return upload_dir


def submit_gui_workflow(
    config: BaseConfig,
    workflow,
    job: Job,
    *,
    backend_name: str | None = None,
    local_async: bool = True,
) -> dict[str, Any]:
    """Submit a prepared GUI job through the shared backend helper."""
    resolved_backend = backend_name or config.backend or "local"
    input_ports = ()
    section = job.metadata.get("section") if isinstance(job.metadata, dict) else None
    if isinstance(section, str) and section:
        try:
            tool_spec = get_tool(section, job.tool_name)
        except KeyError:
            pass
        else:
            input_ports = tuple(getattr(tool_spec.plugin, "input_ports", ()) or ())
    submit_prepared_workflow_job(
        workflow,
        config,
        job,
        backend_name=resolved_backend,
        local_async=local_async,
        input_ports=input_ports,
    )
    response: dict[str, Any] = {
        "job_id": job.id,
        "run_directory": str(job.run_directory),
        "status": job.status.value,
        "backend": resolved_backend,
    }
    if job.metadata.get("local_pid") is not None:
        response["local_pid"] = job.metadata["local_pid"]
    if job.metadata.get("slurm_job_id") is not None:
        response["slurm_job_id"] = job.metadata["slurm_job_id"]
    if job.metadata.get("backend_job_id") is not None:
        response["backend_job_id"] = job.metadata["backend_job_id"]
    return response


async def store_upload(
    upload: UploadLike | None,
    staging_dir: Path,
    *,
    default_name: str = "upload.bin",
    chunk_size: int = 1024 * 1024,
) -> Path | None:
    """Stream one uploaded file to a staging directory."""
    if upload is None:
        return None
    filename = Path(str(upload.filename or default_name).replace("\\", "/")).name
    if filename in {"", ".", ".."}:
        filename = default_name
    staging_dir.mkdir(parents=True, exist_ok=True)
    target = staging_dir / filename
    with target.open("wb") as handle:
        while True:
            chunk = await upload.read(chunk_size)
            if not chunk:
                break
            handle.write(chunk)
    return target


def move_to_directory(path: Path | None, destination_dir: Path) -> Path | None:
    """Move one file into destination_dir and return absolute target path."""
    if path is None:
        return None
    destination_dir.mkdir(parents=True, exist_ok=True)
    target = destination_dir / path.name
    shutil.move(str(path), str(target))
    return target.resolve()


def ensure_job_within_run_dir(job: Job, target: Path) -> Path:
    """Resolve and validate target is inside job run directory."""
    if not job.run_directory:
        raise ValueError("Job is missing run directory.")
    run_dir = Path(job.run_directory).resolve()
    resolved = target.resolve()
    if run_dir not in resolved.parents:
        raise ValueError("Invalid file path.")
    return resolved
