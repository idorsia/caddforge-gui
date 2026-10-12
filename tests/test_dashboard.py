from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from caddforge.core.job import Job, JobStatus
from caddforge.core.job_registry import record_job
from caddforge_gui.app import (
    MAX_INLINE_RESULTS_BYTES,
    _dashboard_summary,
    _jobs_response,
    _list_jobs,
    _load_results,
    _results_metadata,
    build_config,
    create_app,
)


def _job(
    *,
    job_id: str,
    tool_name: str,
    backend: str,
    status: JobStatus,
    created_at: datetime,
    started_at: datetime | None = None,
    finished_at: datetime | None = None,
    run_directory: Path | None = None,
    section: str | None = None,
) -> Job:
    metadata = {"section": section} if section else {}
    return Job(
        id=job_id,
        tool_name=tool_name,
        backend=backend,
        status=status,
        created_at=created_at,
        started_at=started_at,
        finished_at=finished_at,
        run_directory=run_directory,
        metadata=metadata,
    )


def test_dashboard_returns_richer_summary(tmp_path: Path) -> None:
    registry_path = tmp_path / "job_registry.sqlite"
    now = datetime.now().astimezone()

    jobs = [
        _job(
            job_id="job-running",
            tool_name="md",
            backend="slurm",
            status=JobStatus.RUNNING,
            created_at=now - timedelta(minutes=8),
            started_at=now - timedelta(minutes=6),
            section="openbpmd",
        ),
        _job(
            job_id="job-pending",
            tool_name="qm",
            backend="local",
            status=JobStatus.PENDING,
            created_at=now - timedelta(minutes=20),
            section="solvation",
        ),
        _job(
            job_id="job-failed",
            tool_name="docking",
            backend="slurm",
            status=JobStatus.FAILED,
            created_at=now - timedelta(hours=2),
            finished_at=now - timedelta(hours=1, minutes=30),
            section="glide",
        ),
        _job(
            job_id="job-completed",
            tool_name="descriptors",
            backend="local",
            status=JobStatus.COMPLETED,
            created_at=now - timedelta(days=2),
            finished_at=now - timedelta(hours=4),
            section="esol",
        ),
    ]
    for job in jobs:
        record_job(job, registry_path=registry_path)

    payload = _dashboard_summary(_list_jobs(registry_path, None))

    assert payload["totals"]["total_jobs"] == 4
    assert payload["totals"]["active_jobs"] == 2
    assert payload["totals"]["running_jobs"] == 1
    assert payload["totals"]["pending_jobs"] == 1
    assert payload["totals"]["completed_today"] == 1
    assert payload["totals"]["failed_today"] == 1
    assert payload["totals"]["created_last_24h"] == 3
    assert payload["totals"]["tools_seen"] == 4
    assert payload["totals"]["backends_seen"] == 2

    assert payload["status"] == {
        "RUNNING": 1,
        "PENDING": 1,
        "FAILED": 1,
        "COMPLETED": 1,
    }
    assert payload["backend"] == {"slurm": 2, "local": 2}
    assert payload["tool"] == {"md": 1, "qm": 1, "docking": 1, "descriptors": 1}

    assert [item["job_id"] for item in payload["active_jobs"]] == ["job-running", "job-pending"]
    assert [item["job_id"] for item in payload["recent_failures"]] == ["job-failed"]
    assert [item["job_id"] for item in payload["recent_jobs"]] == [
        "job-running",
        "job-pending",
        "job-failed",
        "job-completed",
    ]


def test_job_stream_route_uses_non_conflicting_path(monkeypatch) -> None:
    monkeypatch.setattr("caddforge_gui.app.discover_gui_extensions", lambda: [])

    config = build_config(
        runs_root=Path("/tmp/caddforge-routes"),
        registry_path=Path("/tmp/caddforge-routes/job_registry.sqlite"),
    )
    app = create_app(config)
    paths = [getattr(route, "path", "") for route in app.router.routes]

    assert "/api/v1/jobs-stream" in paths
    assert "/api/v1/jobs/{job_id}" in paths
    assert "/api/v1/jobs/{job_id}/restart" in paths


def test_jobs_response_paginates_without_hiding_total(tmp_path: Path) -> None:
    registry_path = tmp_path / "runs" / "job_registry.sqlite"
    now = datetime.now().astimezone()

    registry_path.parent.mkdir(parents=True, exist_ok=True)
    rows = [
        (
            f"job-{index:03d}",
            "descriptors",
            "local",
            JobStatus.COMPLETED.value,
            (now - timedelta(seconds=index)).isoformat(),
            None,
            None,
            None,
            json.dumps({}),
        )
        for index in range(250)
    ]
    with sqlite3.connect(registry_path) as conn:
        conn.execute(
            """
            CREATE TABLE jobs (
                job_id TEXT PRIMARY KEY,
                tool_name TEXT NOT NULL,
                backend TEXT NOT NULL,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL,
                started_at TEXT,
                finished_at TEXT,
                run_directory TEXT,
                metadata_json TEXT
            )
            """
        )
        conn.executemany(
            """
            INSERT INTO jobs (
                job_id, tool_name, backend, status, created_at, started_at,
                finished_at, run_directory, metadata_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            rows,
        )
        conn.commit()

    first_payload = _jobs_response(
        registry_path,
        status=None,
        search=None,
        limit=200,
        offset=0,
    )
    assert first_payload["total"] == 250
    assert first_payload["limit"] == 200
    assert first_payload["offset"] == 0
    assert len(first_payload["items"]) == 200
    assert first_payload["items"][0]["job_id"] == "job-000"
    assert first_payload["items"][-1]["job_id"] == "job-199"

    last_payload = _jobs_response(
        registry_path,
        status=None,
        search=None,
        limit=100,
        offset=200,
    )
    assert last_payload["total"] == 250
    assert last_payload["limit"] == 100
    assert last_payload["offset"] == 200
    assert len(last_payload["items"]) == 50
    assert last_payload["items"][0]["job_id"] == "job-200"
    assert last_payload["items"][-1]["job_id"] == "job-249"


def test_jobs_response_filters_before_pagination(tmp_path: Path) -> None:
    registry_path = tmp_path / "runs" / "job_registry.sqlite"
    now = datetime.now().astimezone()

    alpha = _job(
        job_id="job-alpha",
        tool_name="gnina",
        backend="slurm",
        status=JobStatus.COMPLETED,
        created_at=now,
        section="docking",
    )
    alpha.metadata["job_name"] = "Alpha Dock"
    failed = _job(
        job_id="job-failed",
        tool_name="openbpmd",
        backend="local",
        status=JobStatus.FAILED,
        created_at=now - timedelta(minutes=1),
        section="md",
    )
    pending = _job(
        job_id="job-pending",
        tool_name="solvation",
        backend="local",
        status=JobStatus.PENDING,
        created_at=now - timedelta(minutes=2),
        section="qm",
    )
    for job in (alpha, failed, pending):
        record_job(job, registry_path=registry_path)

    search_payload = _jobs_response(
        registry_path,
        status=None,
        search="alpha",
        limit=200,
        offset=0,
    )
    assert search_payload["total"] == 1
    assert [item["job_id"] for item in search_payload["items"]] == ["job-alpha"]

    section_payload = _jobs_response(
        registry_path,
        status=None,
        search="docking",
        limit=200,
        offset=0,
    )
    assert section_payload["total"] == 1
    assert [item["job_id"] for item in section_payload["items"]] == ["job-alpha"]

    status_payload = _jobs_response(
        registry_path,
        status=["FAILED"],
        search=None,
        limit=200,
        offset=0,
    )
    assert status_payload["total"] == 1
    assert [item["job_id"] for item in status_payload["items"]] == ["job-failed"]


def test_large_results_are_not_loaded_inline(tmp_path: Path) -> None:
    run_dir = tmp_path / "run"
    results_dir = run_dir / "results"
    results_dir.mkdir(parents=True)
    payload = "x" * (MAX_INLINE_RESULTS_BYTES + 1024)
    (results_dir / "results.json").write_text(payload, encoding="utf-8")

    assert _load_results(run_dir) is None
    assert _results_metadata(run_dir) == {
        "available": True,
        "size_bytes": MAX_INLINE_RESULTS_BYTES + 1024,
        "inline_loaded": False,
    }


@pytest.mark.parametrize(("backend", "expected_local_async"), [("local", True), ("slurm", False)])
def test_restart_endpoint_reuses_core_restart_helper(
    monkeypatch, tmp_path: Path, backend: str, expected_local_async: bool
) -> None:
    monkeypatch.setattr("caddforge_gui.app.discover_gui_extensions", lambda: [])

    config = build_config(
        runs_root=tmp_path / "runs",
        registry_path=tmp_path / "runs" / "job_registry.sqlite",
    )
    app = create_app(config)
    client = TestClient(app)

    submission_cwd = tmp_path / "submission"
    failed_job = _job(
        job_id=f"job-{backend}",
        tool_name="md",
        backend=backend,
        status=JobStatus.FAILED,
        created_at=datetime.now().astimezone() - timedelta(minutes=10),
        finished_at=datetime.now().astimezone() - timedelta(minutes=1),
        run_directory=tmp_path / f"run-{backend}",
        section="openbpmd",
    )
    failed_job.metadata["submission_cwd"] = str(submission_cwd)
    record_job(failed_job, registry_path=config.registry_path)

    captured: dict[str, object] = {}

    def fake_restart(job: Job, **kwargs):
        captured["job"] = job
        captured["kwargs"] = kwargs
        return Job(
            id=f"{job.id}-retry",
            tool_name=job.tool_name,
            backend=job.backend,
            status=JobStatus.PENDING,
            created_at=datetime.now().astimezone(),
            run_directory=tmp_path / f"retry-{backend}",
            metadata={"section": "openbpmd", "job_name": "retry"},
        )

    monkeypatch.setattr("caddforge_gui.app._restart_recorded_job", fake_restart)

    response = client.post(f"/api/v1/jobs/{failed_job.id}/restart")

    assert response.status_code == 200
    payload = response.json()
    assert payload["item"]["job_id"] == f"{failed_job.id}-retry"
    assert payload["item"]["status"] == "PENDING"
    assert payload["item"]["backend"] == backend
    assert captured["job"] == failed_job
    kwargs = captured["kwargs"]
    assert kwargs["registry_path_override"] == config.registry_path
    assert kwargs["backend_override"] == backend
    assert kwargs["runs_root_override"] == config.runs_root
    assert kwargs["submission_cwd"] == submission_cwd.resolve()
    assert kwargs["emit"] is None
    assert kwargs["local_async"] is expected_local_async


def test_restart_endpoint_rejects_non_failed_jobs(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setattr("caddforge_gui.app.discover_gui_extensions", lambda: [])

    config = build_config(
        runs_root=tmp_path / "runs",
        registry_path=tmp_path / "runs" / "job_registry.sqlite",
    )
    app = create_app(config)
    client = TestClient(app)

    running_job = _job(
        job_id="job-running",
        tool_name="md",
        backend="local",
        status=JobStatus.RUNNING,
        created_at=datetime.now().astimezone() - timedelta(minutes=5),
        started_at=datetime.now().astimezone() - timedelta(minutes=4),
        section="openbpmd",
    )
    record_job(running_job, registry_path=config.registry_path)

    response = client.post(f"/api/v1/jobs/{running_job.id}/restart")

    assert response.status_code == 400
    assert response.json() == {"detail": "Only failed jobs can be restarted."}
