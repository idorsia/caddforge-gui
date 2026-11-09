"""Actual MD tool descriptors and common reviewed recovery APIs, without engines."""

import asyncio
from types import SimpleNamespace

import httpx
import pytest
from caddforge.core import Job, JobStatus
from caddforge.core.job_registry import record_job

from caddforge_gui.app import create_app
from caddforge_gui.config import GuiConfig


@pytest.fixture(autouse=True)
def require_gamd_plugin(require_plugin_versions):
    """The GUI can release before the optional GaMD plugin is installed."""
    require_plugin_versions({"caddforge-md": "0.15.0"})


def app_fixture(tmp_path, monkeypatch):
    from caddforge.gui import discover_gui_extensions

    extension = next(e for e in discover_gui_extensions() if e.plugin_id == "md")
    monkeypatch.setattr("caddforge_gui.app.discover_gui_extensions", lambda: [extension])

    async def inline(fn, /, *args, **kwargs):
        return fn(*args, **kwargs)

    monkeypatch.setattr("fastapi.routing.run_in_threadpool", inline)
    monkeypatch.setattr("fastapi.dependencies.utils.run_in_threadpool", inline)
    cfg = GuiConfig(
        runs_root=tmp_path / "runs",
        registry_path=tmp_path / "registry.sqlite",
        auth_mode="token",
        auth_token="synthetic-test-token",
    )
    return create_app(cfg), cfg


def test_actual_gamd_setup_and_partial_editor_validation_do_not_submit(tmp_path, monkeypatch):
    app, cfg = app_fixture(tmp_path, monkeypatch)

    async def exercise():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
            headers={"Authorization": "Bearer synthetic-test-token"},
        ) as client:
            response = await client.get("/api/v1/gui/tools/md/gamd")
            assert response.status_code == 200, response.text
            descriptor = response.json()
            assert descriptor["defaults"]["production_ns"] is None
            assert descriptor["defaults"]["analysis"]["cvs"] == []
            assert descriptor["resumable"] and len(descriptor["input_choices"]) == 1
            assert {"mode", "resume", "source_result_path"} <= set(descriptor["managed_fields"])
            response = await client.post(
                "/api/v1/gui/tools/md/gamd/validate-field",
                json={
                    "field": "analysis",
                    "value": {
                        "cvs": [
                            {
                                "name": "backbone",
                                "kind": "rmsd",
                                "selections": ["protein and backbone"],
                            }
                        ]
                    },
                },
            )
            assert response.status_code == 200 and response.json()["valid"]
            assert response.json()["value"]["cvs"][0]["units"] == "nm"
            response = await client.post(
                "/api/v1/gui/tools/md/gamd/validate-field",
                json={"field": "production_ns", "value": -1},
            )
            assert not response.json()["valid"]
            response = await client.post(
                "/api/v1/gui/tools/md/gamd/validate-field",
                json={"field": "mode", "value": "analyze"},
            )
            assert response.status_code == 422
            assert not cfg.runs_root.exists()
            response = await client.post(
                "/api/v1/gui/tools/md/gamd/validate",
                json={
                    "config": {
                        "protein_pdb_path": str(tmp_path / "protein.pdb"),
                        "production_ns": 2,
                        "repeats": 5,
                    }
                },
            )
            assert response.json()["valid"], response.text
            assert response.json()["review"]["rows"]["Total requested production (ns)"] == 10
            response = await client.post(
                "/api/v1/gui/tools/md/gamd/validate", json={"config": {"resume": True}}
            )
            assert not response.json()["valid"] and "Resume workflow" in response.text
            response = await client.post(
                "/api/v1/gui/tools/md/gamd/validate", json={"config": {"mode": "analyze"}}
            )
            assert not response.json()["valid"] and "separate GaMD analysis" in response.text

    asyncio.run(exercise())


def test_common_resume_routes_are_authenticated_and_page_review_tasks(tmp_path, monkeypatch):
    app, cfg = app_fixture(tmp_path, monkeypatch)
    root = cfg.runs_root / "job"
    root.mkdir(parents=True)
    job = Job(
        "job",
        "gamd",
        backend="local",
        status=JobStatus.FAILED,
        run_directory=root,
        metadata={"section": "md"},
    )
    job.save_metadata(root / "metadata.json")
    record_job(job, cfg.registry_path)
    tasks = [{"job_id": str(i), "label": str(i), "action": "reuse"} for i in range(70)]
    monkeypatch.setattr(
        "caddforge.core.job_resume.plan_job_resume",
        lambda *a, **k: SimpleNamespace(
            to_dict=lambda: {
                "eligible": True,
                "tasks": tasks,
                "blockers": [],
                "fingerprint": "f" * 64,
                "compute": {"backend": "local"},
            }
        ),
    )
    calls = []

    def resume(value, **kwargs):
        calls.append(kwargs)
        return value

    monkeypatch.setattr("caddforge.core.job_resume.resume_recorded_job", resume)

    async def exercise():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            assert (await client.get("/api/v1/jobs/job/resume-plan")).status_code == 401
            headers = {"Authorization": "Bearer synthetic-test-token"}
            response = await client.get("/api/v1/jobs/job/resume-plan?offset=50", headers=headers)
            assert len(response.json()["tasks"]) == 20 and response.json()["tasks_total"] == 70
            response = await client.post(
                "/api/v1/jobs/job/resume",
                json={"idempotency_key": "resume-api-intent-12345", "fingerprint": "f" * 64},
                headers=headers,
            )
            assert response.status_code == 200, response.text
            assert calls[0]["expected_fingerprint"] == "f" * 64

    asyncio.run(exercise())
