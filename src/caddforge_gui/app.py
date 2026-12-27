"""FastAPI app for the CADDForge GUI."""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncGenerator, Iterable
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import typer
from caddforge.core.job import Job, JobStatus
from caddforge.core.job_registry import (
    get_job,
    initialize_registry,
    list_jobs,
    query_jobs,
    summarize_jobs,
)
from caddforge.core.status_refresh import refresh_job_family_status, refresh_job_status
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from caddforge.gui import discover_gui_extensions

from .artifacts import (
    collect_artifacts,
    resolve_artifact_path,
    stream_job_log_events,
)
from .config import GuiConfig, apply_env_overrides, load_config
from .serialization import finite_json
from .workbench import RestartRequest, ResumeRequest

MAX_INLINE_RESULTS_BYTES = 5 * 1024 * 1024


def build_config(
    *,
    config_path: Path | None = None,
    host: str | None = None,
    port: int | None = None,
    base_path: str | None = None,
    cors_origins: list[str] | None = None,
    auth_mode: str | None = None,
    auth_token: str | None = None,
    runs_root: Path | None = None,
    registry_path: Path | None = None,
) -> GuiConfig:
    config = load_config(config_path)
    config = apply_env_overrides(config)
    if runs_root and registry_path is None:
        registry_path = Path(runs_root) / "job_registry.sqlite"
    return config.with_overrides(
        host=host,
        port=port,
        base_path=base_path,
        cors_origins=cors_origins if cors_origins else None,
        auth_mode=auth_mode,
        auth_token=auth_token,
        runs_root=runs_root,
        registry_path=registry_path,
    )


def _auth_dependency(config: GuiConfig):
    def _check(request: Request) -> None:
        if config.auth_mode == "none":
            return
        if config.auth_mode == "token":
            token = (request.headers.get("Authorization") or "").replace("Bearer ", "")
            if not token or token != config.auth_token:
                raise HTTPException(status_code=401, detail="Unauthorized")
            return
        raise HTTPException(status_code=500, detail="Unsupported auth mode.")

    return _check


def _job_to_summary(job: Job, *, include_metadata: bool = True) -> dict[str, Any]:
    job_name = (job.metadata or {}).get("job_name") if job.metadata else None
    return {
        "job_id": job.id,
        "job_name": job_name,
        "tool_name": job.tool_name,
        "plugin_section": job.metadata.get("section") if job.metadata else None,
        "backend": job.backend,
        "status": job.status.value,
        "created_at": job.created_at.isoformat(),
        "started_at": job.started_at.isoformat() if job.started_at else None,
        "finished_at": job.finished_at.isoformat() if job.finished_at else None,
        "run_directory": str(job.run_directory) if job.run_directory else None,
        "metadata": job.metadata if include_metadata else {},
        "completion_scope": job.metadata.get("completion_scope"),
    }


def _load_results(run_directory: Path | None) -> dict[str, Any] | None:
    if not run_directory:
        return None
    from caddforge.core.execution import load_result_for_job

    canonical = run_directory / "results" / "result_record.json"
    if canonical.is_file() and canonical.stat().st_size > MAX_INLINE_RESULTS_BYTES:
        return None
    metadata = run_directory / "metadata.json"
    if metadata.is_file():
        try:
            job = Job.from_metadata_dict(json.loads(metadata.read_text()))
            result = load_result_for_job(job)
            if result is not None:
                return finite_json(result.to_dict())
            from caddforge.core.execution_state import read_state

            if read_state(job):
                return None
        except (ValueError, KeyError, TypeError):
            if (run_directory / "execution_attempt.json").exists():
                return None
    results_path = run_directory / "results" / "results.json"
    if not results_path.exists():
        return None
    if results_path.stat().st_size > MAX_INLINE_RESULTS_BYTES:
        return None
    try:
        return json.loads(results_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None


def _results_metadata(run_directory: Path | None) -> dict[str, Any]:
    if not run_directory:
        return {"available": False, "size_bytes": 0, "inline_loaded": False}
    results_dir = run_directory / "results"
    results_path = results_dir / "result_record.json"
    if not results_path.exists():
        results_path = results_dir / "results.json"
    if not results_path.exists():
        return {"available": False, "size_bytes": 0, "inline_loaded": False}
    size_bytes = results_path.stat().st_size
    return {
        "available": True,
        "size_bytes": size_bytes,
        "inline_loaded": size_bytes <= MAX_INLINE_RESULTS_BYTES,
    }


def _build_artifact_payload(job_id: str, run_directory: Path | None) -> list[dict[str, Any]]:
    return _build_artifact_payload_limited(job_id, run_directory, include_tool_specific=True)


def _build_artifact_payload_limited(
    job_id: str,
    run_directory: Path | None,
    *,
    include_tool_specific: bool,
    max_tool_specific_files: int = 200,
) -> list[dict[str, Any]]:
    if not run_directory:
        return []
    artifacts = collect_artifacts(
        run_directory,
        include_tool_specific=include_tool_specific,
        max_tool_specific_files=max_tool_specific_files,
    )
    return [artifact.to_dict(job_id) for artifact in artifacts]


def _resolve_run_directory(job: Job, runs_root: Path) -> Path | None:
    if job.run_directory:
        return Path(job.run_directory)
    if not runs_root.exists():
        return None
    matches = list(runs_root.glob(f"*/{job.id}"))
    if matches:
        return matches[0]
    return None


def _submission_cwd_from_job(job: Job) -> Path | None:
    if not job.metadata:
        return None
    submission_cwd = job.metadata.get("submission_cwd")
    if not isinstance(submission_cwd, str) or not submission_cwd.strip():
        return None
    return Path(submission_cwd).expanduser().resolve()


def _list_jobs(registry_path: Path, statuses: list[JobStatus] | None) -> list[Job]:
    initialize_registry(registry_path)
    return list(list_jobs(registry_path=registry_path, statuses=statuses))


def _filter_jobs(jobs: Iterable[Job], *, search: str | None, status: list[str] | None) -> list[Job]:
    filtered = []
    for job in jobs:
        if status and job.status.value not in status:
            continue
        if search:
            metadata = job.metadata or {}
            haystack = " ".join(
                str(value or "")
                for value in (
                    job.id,
                    metadata.get("job_name"),
                    job.tool_name,
                    metadata.get("section"),
                    job.backend,
                )
            ).lower()
            if search.lower() not in haystack:
                continue
        filtered.append(job)
    return filtered


def _jobs_response(
    registry_path: Path,
    *,
    status: list[str] | None,
    search: str | None,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    initialize_registry(registry_path)
    items, total = query_jobs(
        registry_path=registry_path, statuses=status, search=search, limit=limit, offset=offset
    )
    return {
        "items": [_job_to_summary(job) for job in items],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


def _dashboard_totals(jobs: list[Job]) -> dict[str, int]:
    now = datetime.now().astimezone()
    today = now.date()
    last_24h = now - timedelta(hours=24)

    active_statuses = {JobStatus.PENDING, JobStatus.RUNNING}
    return {
        "total_jobs": len(jobs),
        "active_jobs": sum(1 for job in jobs if job.status in active_statuses),
        "running_jobs": sum(1 for job in jobs if job.status == JobStatus.RUNNING),
        "pending_jobs": sum(1 for job in jobs if job.status == JobStatus.PENDING),
        "completed_today": sum(
            1
            for job in jobs
            if job.status == JobStatus.COMPLETED
            and job.finished_at
            and job.finished_at.astimezone().date() == today
        ),
        "failed_today": sum(
            1
            for job in jobs
            if job.status == JobStatus.FAILED
            and (job.finished_at or job.created_at).astimezone().date() == today
        ),
        "created_last_24h": sum(1 for job in jobs if job.created_at >= last_24h),
        "tools_seen": len({job.tool_name for job in jobs}),
        "backends_seen": len({job.backend for job in jobs}),
    }


def _dashboard_summary(jobs: list[Job]) -> dict[str, Any]:
    by_status: dict[str, int] = {}
    by_backend: dict[str, int] = {}
    by_tool: dict[str, int] = {}
    for job in jobs:
        by_status[job.status.value] = by_status.get(job.status.value, 0) + 1
        by_backend[job.backend] = by_backend.get(job.backend, 0) + 1
        by_tool[job.tool_name] = by_tool.get(job.tool_name, 0) + 1

    active_statuses = {JobStatus.PENDING, JobStatus.RUNNING}
    active_jobs = [job for job in jobs if job.status in active_statuses][:6]
    recent_failures = [job for job in jobs if job.status == JobStatus.FAILED][:5]

    return {
        "updated_at": datetime.now().astimezone().isoformat(),
        "totals": _dashboard_totals(jobs),
        "status": by_status,
        "backend": by_backend,
        "tool": by_tool,
        "active_jobs": [_job_to_summary(job) for job in active_jobs],
        "recent_jobs": [_job_to_summary(job) for job in jobs[:8]],
        "recent_failures": [_job_to_summary(job) for job in recent_failures],
    }


async def _status_stream(registry_path: Path, interval: float) -> AsyncGenerator[str, None]:
    """Notify on registry revisions without deserializing the whole registry."""
    initialize_registry(registry_path)
    previous = None
    while True:
        paths = [registry_path, Path(str(registry_path) + "-wal")]
        revision = tuple(
            (p.stat().st_mtime_ns, p.stat().st_size) if p.exists() else (0, 0) for p in paths
        )
        if previous != revision:
            previous = revision
            active, _ = query_jobs(
                registry_path=registry_path, statuses=["PENDING", "RUNNING"], limit=500
            )
            message = {
                "updated_at": datetime.now().astimezone().isoformat(),
                "revision": revision,
                "jobs": {job.id: job.status.value for job in active},
            }
            yield f"data: {json.dumps(message)}\n\n"
        else:
            yield ": heartbeat\n\n"
        await asyncio.sleep(max(0.5, min(interval, 30)))


def _reconcile_active_jobs(config: GuiConfig, offset: int = 0) -> int:
    """Bound backend polling to one page per application, not one per browser."""
    initialize_registry(config.registry_path)
    jobs, total = query_jobs(
        registry_path=config.registry_path,
        statuses=["PENDING", "RUNNING"],
        limit=25,
        offset=offset,
        include_children=True,
    )
    for job in jobs:
        try:
            refresh_job_status(
                job, registry_path=config.registry_path, allow_legacy_finalizer=False
            )
        except Exception:
            logging.getLogger(__name__).exception("Unable to reconcile job %s", job.id)
    return offset + 25 if offset + 25 < total else 0


@asynccontextmanager
async def _application_lifespan(app: FastAPI):
    async def monitor():
        offset = 0
        while True:
            try:
                offset = await asyncio.to_thread(
                    _reconcile_active_jobs, app.state.workbench.config, offset
                )
            except Exception:
                logging.getLogger(__name__).exception("Job monitoring refresh failed")
            await asyncio.sleep(10)

    from caddforge.core.maintenance import MaintenanceController

    controller = MaintenanceController(app.state.workbench.config.registry_path)
    app.state.maintenance = controller

    async def maintain():
        while True:
            try:
                await asyncio.to_thread(controller.tick)
            except Exception:
                logging.getLogger(__name__).debug("Workspace maintenance deferred", exc_info=True)
            await asyncio.sleep(5)

    maintenance_task = asyncio.create_task(maintain())
    task = asyncio.create_task(monitor())
    try:
        yield
    finally:
        task.cancel()
        maintenance_task.cancel()
        with suppress(asyncio.CancelledError):
            await task
        with suppress(asyncio.CancelledError):
            await maintenance_task


def create_app(config: GuiConfig) -> FastAPI:
    app = FastAPI(title="CADDForge GUI", root_path=config.base_path, lifespan=_application_lifespan)

    if config.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=config.cors_origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )

    auth_dependency = Depends(_auth_dependency(config))

    extensions = discover_gui_extensions()
    for ext in extensions:
        if ext.router is not None:
            app.include_router(
                ext.router, prefix=f"/api/v1/ext/{ext.plugin_id}", dependencies=[auth_dependency]
            )
        if ext.frontend_dir:
            app.mount(
                f"/static/ext/{ext.plugin_id}",
                StaticFiles(directory=ext.frontend_dir),
                name=f"ext-{ext.plugin_id}",
            )

    from .analysis import AnalysisStore, create_analysis_router
    from .workbench import Workbench, create_workbench_router

    workbench = Workbench(config, extensions)
    app.state.workbench = workbench
    app.include_router(create_workbench_router(workbench, _auth_dependency(config)))
    app.include_router(create_analysis_router(AnalysisStore(workbench), _auth_dependency(config)))

    static_root = Path(__file__).parent / "static"
    app.mount("/static", StaticFiles(directory=static_root), name="static")

    @app.get("/api/v1/health", dependencies=[auth_dependency])
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/v1/jobs", dependencies=[auth_dependency])
    def jobs(
        status: list[str] | None = Query(None),
        search: str | None = None,
        limit: int = Query(200, ge=1, le=500),
        offset: int = Query(0, ge=0),
        tool: str | None = None,
        include_children: bool = False,
        backend: str | None = None,
        sort: str = Query("newest", pattern="^(newest|oldest|name)$"),
    ) -> dict[str, Any]:
        initialize_registry(config.registry_path)
        items, total = query_jobs(
            registry_path=config.registry_path,
            statuses=status,
            include_active_campaigns=bool(status and any(value.upper() in {"PENDING", "RUNNING"} for value in status)),
            search=search,
            tool=tool,
            backend=backend,
            sort=sort,
            limit=limit,
            offset=offset,
            include_children=include_children,
        )
        return {
            "items": [_job_to_summary(job, include_metadata=False) for job in items],
            "total": total,
            "limit": limit,
            "offset": offset,
        }

    @app.get("/api/v1/jobs-stream", dependencies=[auth_dependency])
    async def job_stream(interval: float = 2.0) -> StreamingResponse:
        return StreamingResponse(
            _status_stream(config.registry_path, interval), media_type="text/event-stream"
        )

    @app.get("/api/v1/jobs/{job_id}", dependencies=[auth_dependency])
    def job_detail(
        job_id: str,
        include_tool_specific_artifacts: bool = False,
    ) -> dict[str, Any]:
        job = get_job(job_id, registry_path=config.registry_path)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        run_directory = _resolve_run_directory(job, config.runs_root)
        payload = _job_to_summary(job)
        payload["run_directory"] = str(run_directory) if run_directory else None
        payload["artifacts"] = _build_artifact_payload_limited(
            job_id,
            run_directory,
            include_tool_specific=include_tool_specific_artifacts,
        )
        payload["results"] = _load_results(run_directory)
        payload["results_meta"] = _results_metadata(run_directory)
        from caddforge.core.execution_state import read_state

        payload["metadata"]["execution"] = read_state(job)
        from caddforge.core.reporting import read_progress
        payload["progress"] = finite_json(read_progress(job))
        entry = workbench.tools.get(f"{job.metadata.get('section', '')}/{job.tool_name}")
        payload["terminal_diagnostics"] = bool(entry and entry[0].terminal_diagnostics)
        try:
            from caddforge.plugins import get_tool
            payload["resumable"] = entry is not None and getattr(get_tool(job.metadata.get("section", ""), job.tool_name).plugin, "resume_spec", None) is not None
        except (KeyError, ImportError):
            payload["resumable"] = False
        from caddforge.core.results_export import export_status
        payload["export"] = export_status(job).to_dict()
        return payload

    def export_job(job_id: str) -> Job:
        job = get_job(job_id, registry_path=config.registry_path)
        if job is None:
            raise HTTPException(404, "Job not found")
        if (not job.run_directory or
                not Path(job.run_directory).resolve().is_relative_to(config.runs_root.resolve())):
            raise HTTPException(409, "Export source is outside this workspace")
        return job

    @app.get("/api/v1/jobs/{job_id}/export", dependencies=[auth_dependency])
    def job_export_status(job_id: str) -> dict[str, Any]:
        from caddforge.core.results_export import export_status

        return export_status(export_job(job_id)).to_dict()

    @app.post("/api/v1/jobs/{job_id}/export", dependencies=[auth_dependency], status_code=202)
    def job_export_retry(job_id: str) -> dict[str, Any]:
        from caddforge.core.maintenance import MaintenanceController
        from caddforge.core.results_export import export_status

        job = export_job(job_id)
        try:
            # This only writes an intent/index. The application worker copies.
            MaintenanceController(config.registry_path).enqueue(job, fallback=config.runs_root.parent)
        except (ValueError, RuntimeError, OSError) as error:
            raise HTTPException(409, str(error)) from error
        return export_status(job).to_dict()

    @app.post("/api/v1/jobs/{job_id}/refresh-status", dependencies=[auth_dependency])
    def job_refresh_status(job_id: str) -> dict[str, Any]:
        job = get_job(job_id, registry_path=config.registry_path)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        previous_status = job.status
        refresh_job_family_status(job, registry_path=config.registry_path, allow_legacy_finalizer=False)
        refreshed = get_job(job_id, registry_path=config.registry_path) or job
        return {
            "item": _job_to_summary(refreshed),
            "changed": previous_status != refreshed.status,
        }

    @app.post("/api/v1/jobs/refresh-status", dependencies=[auth_dependency])
    def jobs_refresh_status(
        status: list[str] | None = None,
        only_active: bool = True,
        limit: int = 500,
    ) -> dict[str, Any]:
        jobs, _ = query_jobs(
            registry_path=config.registry_path,
            statuses=status or (["PENDING", "RUNNING"] if only_active else None),
            limit=min(500, max(1, limit)),
            include_children=False,
        )
        if status:
            allowed = {value.upper() for value in status}
            jobs = [job for job in jobs if job.status.value in allowed]
        elif only_active:
            jobs = [job for job in jobs if job.status in {JobStatus.PENDING, JobStatus.RUNNING}]

        if limit > 0:
            jobs = jobs[:limit]

        changed = 0
        errors: list[dict[str, str]] = []
        refreshed_items: list[dict[str, Any]] = []
        for job in jobs:
            before = job.status
            try:
                refresh_job_status(
                    job, registry_path=config.registry_path, allow_legacy_finalizer=False
                )
                refreshed = get_job(job.id, registry_path=config.registry_path) or job
                if refreshed.status != before:
                    changed += 1
                refreshed_items.append(_job_to_summary(refreshed))
            except Exception as exc:  # pragma: no cover - defensive
                errors.append({"job_id": job.id, "error": str(exc)})

        return {
            "total": len(jobs),
            "changed": changed,
            "errors": errors,
            "items": refreshed_items,
        }

    @app.get("/api/v1/jobs/{job_id}/artifacts", dependencies=[auth_dependency])
    def job_artifacts(job_id: str, include_tool_specific: bool = True) -> dict[str, Any]:
        job = get_job(job_id, registry_path=config.registry_path)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        run_directory = _resolve_run_directory(job, config.runs_root)
        if not run_directory:
            raise HTTPException(status_code=404, detail="Run directory not found")
        return {
            "items": _build_artifact_payload_limited(
                job_id,
                run_directory,
                include_tool_specific=include_tool_specific,
            )
        }

    @app.get("/api/v1/jobs/{job_id}/artifacts/{artifact_id}", dependencies=[auth_dependency])
    def job_artifact_download(job_id: str, artifact_id: str) -> Response:
        job = get_job(job_id, registry_path=config.registry_path)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        run_directory = _resolve_run_directory(job, config.runs_root)
        if not run_directory:
            raise HTTPException(status_code=404, detail="Run directory not found")
        try:
            path = resolve_artifact_path(run_directory, artifact_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not path.exists():
            raise HTTPException(status_code=404, detail="Artifact not found")
        return FileResponse(path)

    @app.get("/api/v1/jobs/{job_id}/results", dependencies=[auth_dependency])
    def job_results(job_id: str) -> Response:
        job = get_job(job_id, registry_path=config.registry_path)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        run_directory = _resolve_run_directory(job, config.runs_root)
        if not run_directory:
            raise HTTPException(status_code=404, detail="Run directory not found")
        results = _load_results(run_directory)
        if results is None:
            raise HTTPException(status_code=404, detail="Results not available")
        return JSONResponse(results)

    @app.get("/api/v1/jobs/{job_id}/resume-plan", dependencies=[auth_dependency])
    def job_resume_plan(job_id: str, limit: int = Query(50, ge=1, le=50), offset: int = Query(0, ge=0)) -> dict[str, Any]:
        from caddforge.core.job_resume import plan_job_resume

        job = get_job(job_id, registry_path=config.registry_path)
        if not job:
            raise HTTPException(404, "Job not found")
        try:
            payload = plan_job_resume(
                job, registry_path=config.registry_path, runs_root=config.runs_root
            ).to_dict()
            payload["tasks_total"] = len(payload["tasks"])
            payload["task_offset"] = offset
            payload["tasks"] = payload["tasks"][offset : offset + limit]
            payload["blockers_total"] = len(payload["blockers"])
            payload["blockers"] = payload["blockers"][:50]
            return payload
        except (LookupError, ValueError, RuntimeError, OSError) as error:
            raise HTTPException(409, str(error)) from error

    @app.post("/api/v1/jobs/{job_id}/resume", dependencies=[auth_dependency])
    def job_resume(job_id: str, payload: ResumeRequest) -> dict[str, Any]:
        from caddforge.core.job_resume import resume_recorded_job

        job = get_job(job_id, registry_path=config.registry_path)
        if not job:
            raise HTTPException(404, "Job not found")
        try:
            resumed = resume_recorded_job(
                job,
                registry_path=config.registry_path,
                runs_root=config.runs_root,
                idempotency_key=payload.idempotency_key,
                expected_fingerprint=payload.fingerprint,
            )
            return {"item": _job_to_summary(resumed)}
        except (LookupError, ValueError, RuntimeError, OSError) as error:
            raise HTTPException(409, str(error)) from error

    @app.post("/api/v1/jobs/{job_id}/restart", dependencies=[auth_dependency])
    def job_restart(job_id: str, payload: RestartRequest | None = None) -> dict[str, Any]:
        job = get_job(job_id, registry_path=config.registry_path)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        if job.status != JobStatus.FAILED:
            raise HTTPException(status_code=400, detail="Only failed jobs can be restarted.")
        if job.metadata.get("parent_job_id"):
            raise HTTPException(409, "Retry from the parent workflow to preserve task dependencies")
        try:
            from uuid import uuid4
            from caddforge.core.lifecycle import JobPreparationError

            restarted = workbench.restart(job, payload.idempotency_key if payload else uuid4().hex)
        except (JobPreparationError, OSError) as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except (LookupError, FileNotFoundError, typer.BadParameter, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"item": _job_to_summary(restarted)}

    @app.post("/api/v1/jobs/{job_id}/cancel", dependencies=[auth_dependency])
    def job_cancel(job_id: str) -> dict[str, Any]:
        job = get_job(job_id, registry_path=config.registry_path)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        if job.status in {
            JobStatus.COMPLETED,
            JobStatus.FAILED,
            JobStatus.CANCELLED,
        } and not job.metadata.get("child_job_ids"):
            raise HTTPException(status_code=400, detail="Job is not running or pending.")
        from caddforge.config import BaseConfig
        from caddforge.core.job_control import cancel_workflow_job

        try:
            cancel_workflow_job(job, BaseConfig(registry_path=config.registry_path))
        except (RuntimeError, ValueError, NotImplementedError) as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        return {"cancelled": True, "job_id": job.id}

    @app.get("/api/v1/jobs/{job_id}/deletion", dependencies=[auth_dependency])
    def job_deletion_preview(job_id: str) -> dict[str, Any]:
        from caddforge.core.job_deletion import plan_job_deletion

        try:
            return plan_job_deletion(
                job_id, registry_path=config.registry_path, runs_root=config.runs_root
            ).to_dict()
        except LookupError as error:
            raise HTTPException(404, str(error)) from error
        except (ValueError, RuntimeError, OSError) as error:
            raise HTTPException(409, str(error)) from error

    @app.delete("/api/v1/jobs/{job_id}", dependencies=[auth_dependency])
    def job_delete(job_id: str, delete_files: bool = False) -> dict[str, Any]:
        from caddforge.core.job_deletion import delete_workflow_job

        try:
            return delete_workflow_job(
                job_id,
                registry_path=config.registry_path,
                runs_root=config.runs_root,
                delete_files=delete_files,
            )
        except LookupError as error:
            raise HTTPException(404, str(error)) from error
        except (ValueError, RuntimeError) as error:
            raise HTTPException(409, str(error)) from error
        except OSError as error:
            logging.getLogger(__name__).exception("Unable to delete job %s", job_id)
            raise HTTPException(409, "Deletion could not complete; job records were retained. " + str(error)) from error

    @app.get("/api/v1/jobs/{job_id}/logs/{stream}", dependencies=[auth_dependency])
    async def job_logs(
        request: Request,
        job_id: str,
        stream: str,
        interval: float = 0.5,
        tail_kb: int = 256,
    ) -> StreamingResponse:
        job = get_job(job_id, registry_path=config.registry_path)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        run_directory = _resolve_run_directory(job, config.runs_root)
        if not run_directory:
            raise HTTPException(status_code=404, detail="Run directory not found")
        if stream not in {"stdout", "stderr", "all"}:
            raise HTTPException(status_code=400, detail="stream must be all, stdout or stderr")
        clamped_tail_kb = max(0, min(tail_kb, 4096))

        async def _stream() -> AsyncGenerator[str, None]:
            async for event in stream_job_log_events(
                job,
                stream,
                interval,
                registry_path=config.registry_path,
                initial_tail_bytes=clamped_tail_kb * 1024,
            ):
                if await request.is_disconnected():
                    break
                yield event

        return StreamingResponse(_stream(), media_type="text/event-stream")

    @app.get("/api/v1/dashboard", dependencies=[auth_dependency])
    def dashboard() -> dict[str, Any]:
        initialize_registry(config.registry_path)
        now = datetime.now().astimezone()
        summary = summarize_jobs(
            registry_path=config.registry_path,
            today=now.date().isoformat(),
            since=(now - timedelta(hours=24)).isoformat(),
            include_children=False,
        )
        active, _ = query_jobs(
            registry_path=config.registry_path,
            statuses=["PENDING", "RUNNING"],
            include_active_campaigns=True,
            limit=6,
            include_children=False,
        )
        recent, _ = query_jobs(
            registry_path=config.registry_path,
            statuses=["COMPLETED"],
            limit=8,
            include_children=False,
        )
        failures, _ = query_jobs(
            registry_path=config.registry_path, statuses=["FAILED"], limit=5, include_children=False
        )
        return {
            **summary,
            "updated_at": now.isoformat(),
            "active_jobs": [_job_to_summary(job, include_metadata=False) for job in active],
            "recent_jobs": [_job_to_summary(job, include_metadata=False) for job in recent],
            "recent_failures": [_job_to_summary(job, include_metadata=False) for job in failures],
        }

    @app.get("/api/v1/gui/extensions", dependencies=[auth_dependency])
    def gui_extensions() -> dict[str, Any]:
        manifest = []
        for ext in extensions:
            remote_entry = None
            if ext.frontend_dir and ext.remote_entry:
                remote_entry = f"{config.base_path}/static/ext/{ext.plugin_id}/{ext.remote_entry}"
            manifest.append(
                {
                    "plugin_id": ext.plugin_id,
                    "display_name": ext.display_name,
                    "api_version": ext.api_version,
                    "ui_compat_version": ext.ui_compat_version,
                    "nav_items": [
                        {
                            "path": item.path,
                            "label": item.label,
                            "module": item.module,
                            "export": item.export,
                            "icon": item.icon,
                            "order": item.order,
                            **(
                                {"show_in_workspace": False}
                                if item.module == "catalog" and getattr(ext.plugin, "catalog_in_workspace", True) is False
                                else {}
                            ),
                            **(
                                {"catalog_groups": ext.plugin.catalog_groups}
                                if item.module == "catalog" and getattr(ext.plugin, "catalog_groups", None)
                                else {}
                            ),
                        }
                        for item in ext.nav_items
                    ],
                    "remote_entry": remote_entry,
                    "remote_modules": [
                        {"module": module.module, "export": module.export}
                        for module in ext.remote_modules
                    ],
                }
            )
        return {"items": manifest}

    def _index_html() -> str:
        index_path = static_root / "index.html"
        html = index_path.read_text(encoding="utf-8")
        if config.base_path:
            html = html.replace('href="/static/', f'href="{config.base_path}/static/')
            html = html.replace('src="/static/', f'src="{config.base_path}/static/')
            html = html.replace(
                'window.__BASE_PATH__ = "";', f'window.__BASE_PATH__ = "{config.base_path}";'
            )
        return html

    @app.get("/", response_class=HTMLResponse)
    def index() -> HTMLResponse:
        return HTMLResponse(_index_html())

    @app.get("/{path:path}", response_class=HTMLResponse)
    def spa_fallback(path: str) -> HTMLResponse:
        if path.startswith("api") or path.startswith("static"):
            raise HTTPException(status_code=404, detail="Not found")
        return HTMLResponse(_index_html())

    return app


def run_gui(config: GuiConfig) -> None:
    import uvicorn

    app = create_app(config)
    uvicorn.run(app, host=config.host, port=config.port)


def main() -> None:
    config = build_config()
    run_gui(config)
