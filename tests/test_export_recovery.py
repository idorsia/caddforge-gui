"""Common authenticated export API queues optional work without copying in HTTP."""

import asyncio
import json

import httpx
from caddforge.core.job import Job, JobStatus
from caddforge.core.job_registry import record_job
from caddforge.core.maintenance import MaintenanceController
from caddforge.core.results_export import export_status

from caddforge_gui.app import create_app
from caddforge_gui.config import GuiConfig


def test_export_endpoints_are_authenticated_and_only_enqueue(tmp_path, monkeypatch):
    monkeypatch.setattr("caddforge_gui.app.discover_gui_extensions", lambda: [])

    async def inline(function, /, *args, **kwargs):
        return function(*args, **kwargs)

    monkeypatch.setattr("fastapi.routing.run_in_threadpool", inline)
    monkeypatch.setattr("fastapi.dependencies.utils.run_in_threadpool", inline)
    root = tmp_path / "runs/job"
    (root / "results").mkdir(parents=True)
    (root / "results/data.txt").write_text("synthetic result")
    job = Job("job", "dummy", status=JobStatus.COMPLETED, run_directory=root)
    job.save_metadata(root / "metadata.json")
    config = GuiConfig(
        runs_root=tmp_path / "runs",
        registry_path=tmp_path / "registry.sqlite",
        auth_mode="token",
        auth_token="synthetic-token",
    )
    record_job(job, config.registry_path)
    app = create_app(config)

    async def exercise():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            url = "/api/v1/jobs/job/export"
            assert (await client.get(url)).status_code == 401
            headers = {"Authorization": "Bearer synthetic-token"}
            response = await client.get(url, headers=headers)
            assert response.json()["state"] == "not_requested"
            assert not (root / "results_export.json").exists()
            response = await client.post(url, headers=headers)
            assert response.status_code == 202
            assert response.json()["state"] == "pending"
            assert not list(tmp_path.glob("caddforge_*"))
            MaintenanceController(config.registry_path).tick()
            response = await client.get(url, headers=headers)
            assert response.json()["state"] == "complete"
            destination = response.json()["destination"]
            assert response.json()["verified_files"] >= 1
            assert (await client.post(url, headers=headers)).status_code == 202
            MaintenanceController(config.registry_path).tick()
            assert export_status(job).destination == destination

    asyncio.run(exercise())
    assert json.loads((root / "metadata.json").read_text())["status"] == "COMPLETED"
