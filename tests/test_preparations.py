"""Authenticated setup and composition using installed plugin contracts, no engines."""

import asyncio

import httpx
import pytest
from caddforge.gui import discover_gui_extensions

from caddforge_gui.app import create_app
from caddforge_gui.config import GuiConfig
from caddforge_gui.preparations import compile_workflow, configuration_draft, validate
from caddforge_gui.workbench import Workbench


@pytest.fixture(autouse=True)
def require_preparation_plugins(require_plugin_versions):
    """These integration tests exercise actual scientific plugin declarations."""
    require_plugin_versions({"caddforge-md": "0.15.0", "caddforge-docking": "0.8.0"})


def fixture(tmp_path, monkeypatch):
    extensions = [e for e in discover_gui_extensions() if e.plugin_id in {"md", "docking"}]
    monkeypatch.setattr("caddforge_gui.app.discover_gui_extensions", lambda: extensions)

    async def inline(fn, /, *args, **kwargs):
        return fn(*args, **kwargs)

    monkeypatch.setattr("fastapi.routing.run_in_threadpool", inline)
    monkeypatch.setattr("fastapi.dependencies.utils.run_in_threadpool", inline)
    cfg = GuiConfig(
        runs_root=tmp_path / "runs",
        registry_path=tmp_path / "registry.sqlite",
        auth_mode="token",
        auth_token="synthetic-token",
    )
    return cfg, extensions, create_app(cfg)


def test_preparation_validation_and_catalog_do_not_submit_and_preserve_compute(
    tmp_path, monkeypatch
):
    cfg, extensions, app = fixture(tmp_path, monkeypatch)
    source = tmp_path / "source.pdb"
    source.write_text("synthetic input")

    async def exercise():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
            headers={"Authorization": "Bearer synthetic-token"},
        ) as client:
            catalog = (await client.get("/api/v1/gui/tools")).json()["items"]
            assert "md/fix-structure" in {x["tool_id"] for x in catalog}
            assert "pipeline/run" not in {x["tool_id"] for x in catalog}
            desc = (await client.get("/api/v1/gui/tools/md/plain-md")).json()
            prep = desc["preparations"][0]
            assert prep["provider"]["defaults"]["protonation_policy"] == "preserve"
            assert prep["provider"]["defaults"]["termini_policy"] == "charged"
            assert prep["provider"]["defaults"].get("forcefields") is None
            payload = {
                "config": {
                    "system_pdb_path": str(source),
                    "backend": "local",
                    "slurm_cpus_per_task": 7,
                },
                "preparations": {
                    prep["id"]: {"enabled": True, "config": {"forcefields": ["amber14-all.xml"]}}
                },
            }
            response = await client.post("/api/v1/gui/tools/md/plain-md/validate", json=payload)
            assert response.status_code == 200, response.text
            result = response.json()
            assert result["valid"], result
            effective = result["preparations"][prep["id"]]["config"]
            assert effective["slurm_cpus_per_task"] == 7 and effective["input_pdb"] == str(source)
            payload["preparations"][prep["id"]]["compute"] = {"slurm_cpus_per_task": 1}
            result = (
                await client.post("/api/v1/gui/tools/md/plain-md/validate", json=payload)
            ).json()
            assert result["preparations"][prep["id"]]["config"]["slurm_cpus_per_task"] == 1
            assert result["config"]["slurm_cpus_per_task"] == 7
            payload["config"]["checkpoint_path"] = str(source)
            result = (
                await client.post("/api/v1/gui/tools/md/plain-md/validate", json=payload)
            ).json()
            assert not result["valid"] and any(
                "checkpoint_path" in e["msg"] for e in result["errors"]
            )
            assert not cfg.runs_root.exists()

    asyncio.run(exercise())


def test_composition_binds_chemistry_pair_and_clones_the_original_setup(tmp_path, monkeypatch):
    cfg, extensions, _ = fixture(tmp_path, monkeypatch)
    source = tmp_path / "source.pdb"
    source.write_text("synthetic input")
    host = Workbench(cfg, extensions)
    main, errors = host.validate(
        "md", "gamd", {"protein_pdb_path": str(source), "production_ns": 1}
    )
    assert not errors
    prepared, errors = validate(
        host,
        "md",
        "gamd",
        main,
        {"repair-protein": {"enabled": True, "config": {"forcefields": ["amber14-all.xml"]}}},
    )
    assert not errors
    config, workflow = compile_workflow(host, "md", "gamd", main, prepared)
    stages = config.pipeline.stages
    assert stages[1].inputs == {
        "protein": "prepare.repaired_structure",
        "protein_states": "prepare.protein_states",
        "protein_links": "prepare.protein_links",
    }
    assert config.backend == "local" and stages[1].config["backend"] == main.backend
    draft = configuration_draft(host, config.model_dump(mode="json"))
    assert draft["tool_id"] == "md/gamd"
    assert draft["config"]["__gui_preparations"]["repair-protein"]["enabled"]


@pytest.mark.parametrize("tool", ["gnina", "unidock", "idockya"])
def test_docking_preparation_is_pdb_only_and_does_not_require_md_imports(
    tool, tmp_path, monkeypatch
):
    cfg, extensions, _ = fixture(tmp_path, monkeypatch)
    host = Workbench(cfg, extensions)
    descriptor = host.descriptor("docking", tool)
    assert descriptor["preparations"][0]["available"]
    from caddforge_gui.preparations import options

    blocked = options(host, "docking", tool, {"receptor_path": "prepared.pdbqt"})
    assert blocked[0]["reasons"]
    assert not options(host, "docking", tool, {"receptor_path": "protein.pdb"})[0]["reasons"]
    host.tools.pop("md/fix-structure")
    assert not host.descriptor("docking", tool)["preparations"][0]["available"]


def test_prepared_result_actions_verify_artifacts_and_retain_independent_inputs(
    tmp_path, monkeypatch
):
    from caddforge.core import Job, JobStatus, Result
    from caddforge.core.filesystem import file_sha256
    from caddforge.core.job_registry import record_job

    from caddforge_gui.preparations import result_actions, result_draft

    cfg, extensions, _ = fixture(tmp_path, monkeypatch)
    host = Workbench(cfg, extensions)
    root = cfg.runs_root / "source"
    root.mkdir(parents=True)
    paths = {}
    for key in ("output_pdb", "protein_states", "protein_links"):
        path = root / (key + (".pdb" if key == "output_pdb" else ".json"))
        path.write_text("synthetic " + key)
        paths[key] = path
    source = Job(
        "source",
        "fix-structure",
        status=JobStatus.COMPLETED,
        run_directory=root,
        metadata={"section": "md"},
    )
    record_job(source, cfg.registry_path)
    source.save_metadata(root / "metadata.json")
    result = Result(
        source.id,
        source.tool_name,
        JobStatus.COMPLETED,
        paths=paths,
        extra={"artifact_sha256": {key: file_sha256(path) for key, path in paths.items()}},
    )
    action = next(
        identity
        for identity, (target, _, _) in result_actions(host, "md/fix-structure").items()
        if target == "md/plain-md"
    )
    draft = result_draft(host, source, result, action)
    assert draft["config"]["protein_states_path"] == str(paths["protein_states"])
    assert draft["config"]["protein_links_path"] == str(paths["protein_links"])
    typed, errors = host.validate("md", "plain-md", draft["config"])
    assert not errors
    destination = Job(
        "target",
        "plain-md",
        run_directory=cfg.runs_root / "target",
        metadata={"source_job_ids": [source.id]},
    )
    host._retain_sources(typed, destination)
    assert typed.system_pdb_path.is_relative_to(destination.run_directory)
    assert typed.protein_states_path.read_text() == "synthetic protein_states"
    paths["output_pdb"].write_text("changed")
    with pytest.raises(ValueError, match="verification"):
        result_draft(host, source, result, action)
    paths["protein_states"].unlink()
    assert typed.protein_states_path.is_file()


def test_static_structure_capability_is_authenticated_bounded_and_job_owned(tmp_path, monkeypatch):
    from dataclasses import replace

    from caddforge.core import Job, JobStatus, Result
    from caddforge.core.job_registry import record_job
    from caddforge.gui import GuiResultView

    from caddforge_gui.analysis import AnalysisStore

    cfg, extensions, app = fixture(tmp_path, monkeypatch)
    host = Workbench(cfg, extensions)
    root = cfg.runs_root / "source"
    root.mkdir(parents=True)
    structure = root / "input.pdb"
    structure.write_text("synthetic structure")
    source = Job(
        "source",
        "fix-structure",
        status=JobStatus.COMPLETED,
        run_directory=root,
        metadata={"section": "md"},
    )
    record_job(source, cfg.registry_path)
    source.save_metadata(root / "metadata.json")
    result = Result(source.id, source.tool_name, source.status, paths={"output_pdb": structure})
    result.save(root / "results/result_record.json")
    previous, extension = host.tools["md/fix-structure"]
    host.tools["md/fix-structure"] = (
        replace(
            previous,
            analysis_adapter=None,
            results=(GuiResultView("structure", "Prepared structure", "output_pdb"),),
        ),
        extension,
    )
    store = AnalysisStore(host)
    page = store.page(source.id)
    assert len(page["structures"]) == 1 and page["structures"][0]["format"] == "pdb"
    with structure.open("wb") as stream:
        stream.truncate(32 * 1024 * 1024 + 1)
    page = store.page(source.id)
    assert not page["structures"] and any(
        "preview budget" in warning for warning in page["warnings"]
    )
    external = tmp_path / "not-owned.pdb"
    external.write_text("synthetic")
    host.tools["md/fix-structure"] = (
        replace(
            previous,
            analysis_adapter=lambda *a: {
                "structures": [{"path": str(external), "label": "External", "format": "pdb"}]
            },
        ),
        extension,
    )
    from fastapi import HTTPException

    with pytest.raises(HTTPException, match="recorded job artifact"):
        store.page(source.id)

    async def unauthorized():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            assert (await client.get("/api/v1/jobs/source/analysis")).status_code == 401
            assert (
                await client.post("/api/v1/jobs/source/result-actions/prepared-invalid")
            ).status_code == 401

    asyncio.run(unauthorized())


@pytest.mark.parametrize("legacy", [False, True])
def test_analysis_links_survive_submission_and_cover_prepared_workflow(
    tmp_path, monkeypatch, legacy
):
    import json

    from caddforge.core import Job, JobStatus, Result
    from caddforge.core.execution import persist_config
    from caddforge.core.filesystem import file_sha256
    from caddforge.core.job_registry import get_job, record_job
    from caddforge.core.lifecycle import persist_result
    from caddforge.core.maintenance import MaintenanceController

    cfg, _, app = fixture(tmp_path, monkeypatch)
    root = cfg.runs_root / "prepared-md"
    calculation = root / "stages/calculate/native-md"
    calculation.mkdir(parents=True)
    topology = calculation / "system.pdb"
    topology.write_text("synthetic topology")
    trajectory = calculation / "trajectory.xtc"
    trajectory.write_text("synthetic trajectory")
    manifest = calculation / "simulation.json"
    manifest.write_text(
        json.dumps(
            {
                "version": 1,
                "sources": [
                    {
                        "id": "replica",
                        "topology_path": str(topology),
                        "trajectory_path": str(trajectory),
                        "source_job_id": "md-calculation",
                    }
                ],
            }
        )
    )
    parent = Job(
        "prepared-md",
        "run",
        backend="local",
        status=JobStatus.COMPLETED,
        run_directory=root,
        metadata={
            "section": "pipeline",
            "job_kind": "pipeline",
            "primary_job_id": "md-calculation",
        },
    )
    source = Job(
        "md-calculation",
        "plain-md",
        backend="local",
        status=JobStatus.COMPLETED,
        run_directory=calculation,
        metadata={"section": "md", "parent_job_id": parent.id},
    )
    parent.metadata.update(
        child_job_ids=[source.id], child_run_directories={source.id: str(calculation)}
    )
    for job in (parent, source):
        job.save_metadata(job.run_directory / "metadata.json")
        record_job(job, cfg.registry_path)
        Result(
            job.id,
            job.tool_name,
            job.status,
            paths={"simulation_manifest": manifest} if job is source else {},
        ).save(job.run_directory / "results/result_record.json")
    submitted = []

    def submit(workflow, typed, **kwargs):
        typed.run_directory = cfg.runs_root / "independent-analysis"
        job = workflow.prepare_job()
        assert job.metadata["source_job_ids"] == [source.id]
        kwargs["prepared_job_callback"](job)
        assert job.metadata["source_job_ids"] == [source.id]
        assert typed.sources[0].trajectory_path == trajectory
        assert not (job.run_directory / "retained-sources").exists()
        persist_config(typed, job.run_directory)
        analysis_manifest = job.run_directory / "results/analysis.json"
        analysis_manifest.parent.mkdir(parents=True, exist_ok=True)
        analysis_manifest.write_text(json.dumps({"version": 1, "series": [], "trajectories": []}))
        persist_result(
            job,
            Result(
                job.id,
                job.tool_name,
                JobStatus.COMPLETED,
                paths={"analysis_manifest": analysis_manifest},
            ),
            registry_path=cfg.registry_path,
        )
        submitted.append(job)
        return job

    monkeypatch.setattr("caddforge_gui.workbench.submit_workflow", submit)

    async def exercise():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
            headers={"Authorization": "Bearer synthetic-token"},
        ) as client:
            response = await client.post(
                "/api/v1/jobs/md-calculation/result-actions/analyze-trajectory"
            )
            assert response.status_code == 200, response.text
            draft = response.json()
            assert draft["config"]["source_job_ids"] == [source.id]
            validation = await client.post(
                "/api/v1/gui/tools/md/trajectory-analysis/validate",
                json={"config": draft["config"]},
            )
            assert validation.status_code == 200 and validation.json()["valid"], validation.text
            response = await client.post(
                "/api/v1/gui/tools/md/trajectory-analysis/submit",
                json={
                    "config": validation.json()["config"],
                    "idempotency_key": "analysis-provenance-regression-123",
                },
            )
            assert response.status_code == 200, response.text
            analysis = submitted[0]
            if legacy:
                # Reproduce the old host's empty metadata while retaining its exact config.
                analysis.metadata["source_job_ids"] = []
                analysis.save_metadata(analysis.run_directory / "metadata.json")
                record_job(analysis, cfg.registry_path)
                immutable = {
                    path: file_sha256(path)
                    for path in [
                        analysis.run_directory / "config.json",
                        analysis.run_directory / "results/results.json",
                    ]
                    if path.exists()
                }
                MaintenanceController(cfg.registry_path).tick(work_limit=0)
                assert immutable == {path: file_sha256(path) for path in immutable}
            page = (await client.get(f"/api/v1/jobs/{analysis.id}/analysis")).json()
            assert page["source_job_ids"] == [source.id], page
            assert not get_job(analysis.id, registry_path=cfg.registry_path).metadata.get(
                "parent_job_id"
            )
            for identifier in (source.id, parent.id):
                page = (await client.get(f"/api/v1/jobs/{identifier}/analysis")).json()
                assert [item["job_id"] for item in page["related_analyses"]] == [analysis.id], page
                assert page["related_analyses_total"] == 1

    asyncio.run(exercise())
