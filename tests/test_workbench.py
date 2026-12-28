"""Host contracts, submission replay and large result pages without scientific engines."""

from __future__ import annotations

import asyncio
import csv
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from caddforge.config import BaseConfig
from caddforge.core import ArtifactKind, InputPort
from caddforge.core.execution import default_run_directory
from caddforge.core.job import Job, JobStatus
from caddforge.core.job_registry import initialize_registry, record_job
from caddforge.core.result import Result
from caddforge.gui import GuiExtensionSpec, GuiFieldGroup, GuiToolSpec
from fastapi import HTTPException
from pydantic import Field

from caddforge_gui.analysis import AnalysisStore, create_analysis_router
from caddforge_gui.artifacts import collect_artifacts, encode_artifact_id, stream_job_log_events
from caddforge_gui.config import GuiConfig
from caddforge_gui.workbench import SubmissionRequest, Workbench


class ExampleConfig(BaseConfig):
    source: Path
    threshold: float = 0
    enabled: bool = False
    optional_enabled: bool | None = None
    options: dict[str, int] = Field(default_factory=dict)


def test_shared_settings_descriptor_endpoint_validation_and_review_versions(host, monkeypatch, tmp_path):
    from dataclasses import replace

    from caddforge.gui import GuiSettingsSpec

    from caddforge_gui.workbench import ConfigRequest, create_workbench_router
    workbench,_=host
    spec,extension=workbench.tools['demo/example']
    def describe(data):
        if data.get('options',{}).get('count',0)<0:raise ValueError('Invalid count')
        return {'engine_name':'Test engine','engine_version':'1.2','source':'installed','fields':[]}
    spec=replace(spec,settings=(GuiSettingsSpec('options','Test settings',describe,('threshold',)),))
    workbench.tools['demo/example']=(spec,extension)
    descriptor=workbench.descriptor('demo','example')
    assert descriptor['settings']==[{'config_field':'options','title':'Test settings','managed_fields':['threshold']}]
    assert 'describe' not in json.dumps(descriptor)
    endpoint=next(route.endpoint for route in create_workbench_router(workbench,lambda:None).routes if route.path.endswith('/settings/{field}'))
    assert endpoint('demo','example','options',ConfigRequest(config={}))['engine_version']=='1.2'
    with pytest.raises(HTTPException,match='Invalid count'):
        endpoint('demo','example','options',ConfigRequest(config={'options':{'count':-1}}))
    with pytest.raises(HTTPException,match='Unknown'):
        endpoint('demo','example','unknown',ConfigRequest(config={}))
    cfg,errors=workbench.validate('demo','example',{'source':str(tmp_path/'input'),'__gui_settings_versions':{'options':'1.2'}})
    assert not errors and '__gui_settings_versions' not in cfg.model_dump()
    observed=[]
    def submit(workflow,cfg,**kwargs):
        job=Job('settings-test','example',backend='local',run_directory=tmp_path/'owned')
        job.run_directory.mkdir(exist_ok=True)
        kwargs['prepared_job_callback'](job)
        observed.append(job)
        return job
    monkeypatch.setattr('caddforge_gui.workbench.submit_workflow',submit)
    monkeypatch.setattr('caddforge_gui.workbench.detect_available_backends',lambda:{'available':['local']})
    workbench.submit('demo','example',SubmissionRequest(config={'source':str(tmp_path/'input'),'__gui_settings_versions':{'options':'1.2'}},idempotency_key='settings-reviewed-123'))
    assert observed[0].metadata['settings_versions']=={'options':'1.2'}
    with pytest.raises(ValueError,match='version changed'):
        workbench.submit('demo','example',SubmissionRequest(config={'source':str(tmp_path/'input'),'__gui_settings_versions':{'options':'old'}},idempotency_key='settings-stale-1234'))
    assert len(observed)==1


@pytest.fixture
def host(tmp_path, monkeypatch):
    spec = GuiToolSpec(
        "demo/example",
        "Example",
        "A real schema",
        groups=(GuiFieldGroup("Method", ("threshold", "enabled")),),
    )
    extension = GuiExtensionSpec(
        plugin_id="demo",
        display_name="Demo",
        api_version="v1",
        ui_compat_version="1",
        nav_items=[],
        remote_modules=[],
        router=None,
        frontend_dir=None,
        remote_entry=None,
        plugin=None,
        tools=(spec,),
    )
    tool = SimpleNamespace(
        config_cls=ExampleConfig,
        workflow_cls=lambda cfg: SimpleNamespace(config=cfg),
        plugin=SimpleNamespace(
            input_ports=(InputPort("source", ArtifactKind.FILE, "source"),), output_ports=()
        ),
    )
    monkeypatch.setattr("caddforge_gui.workbench.get_tool", lambda *args: tool)
    config = GuiConfig(
        runs_root=tmp_path / "owned-runs", registry_path=tmp_path / "registry.sqlite"
    )
    initialize_registry(config.registry_path)
    return Workbench(config, [extension]), tool


def test_native_catalog_in_the_installed_workbench(host, monkeypatch):
    """The native tab, builder and global catalog share one authenticated session."""
    import os
    from dataclasses import replace
    from urllib.parse import urlsplit

    browser_api = pytest.importorskip("playwright.sync_api")
    from caddforge.gui import GuiNavItem
    from fastapi.testclient import TestClient

    from caddforge_gui.app import create_app

    workbench, _ = host
    example_spec, extension = workbench.tools["demo/example"]
    tab = GuiNavItem("/demo", "Demo", module="catalog", icon="molecule")
    groups = {
        "First": {"summary": "A first step"},
        "Second": {"featured": ["demo/example"]},
    }
    specs = (
        replace(example_spec, category="Second"),
        GuiToolSpec("demo/extra", "Extra", "A specialist tool", category="Second"),
        GuiToolSpec("demo/start", "Start", "Begin a job", category="First"),
    )
    plugin = SimpleNamespace(catalog_groups=groups)
    monkeypatch.setattr(
        "caddforge_gui.app.discover_gui_extensions",
        lambda: [replace(extension, nav_items=[tab], plugin=plugin, tools=specs)],
    )
    config = replace(workbench.config, base_path="/lab", auth_mode="token", auth_token="sample")
    client = TestClient(create_app(config))
    errors = []

    def serve(route):
        # Route browser requests to the installed app without opening a socket.
        request = route.request
        path = urlsplit(request.url).path
        if path == "/lab/api/v1/jobs-stream":
            route.fulfill(content_type="text/event-stream", body=": heartbeat\n\n")
            return
        headers = {"authorization": request.headers.get("authorization", "")}
        response = client.get(path, headers=headers)
        route.fulfill(
            status=response.status_code,
            content_type=response.headers["content-type"],
            body=response.content,
        )

    with browser_api.sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get("CADDFORGE_CHROMIUM"))
        page = browser.new_page()
        page.set_default_timeout(10000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.route("**/*", serve)
        page.goto("http://localhost/lab/settings")
        expect = browser_api.expect
        nav = page.get_by_role("navigation", name="Workspace")
        demo = nav.get_by_role("button", name="Demo")
        expect(demo).to_have_count(0)
        page.get_by_label("API token").fill("sample")
        page.get_by_role("button", name="Apply connection settings").click()
        demo.click()
        assert page.url == "http://localhost/lab/demo"
        page.reload()
        expect(page.get_by_role("heading", name="Demo", exact=True)).to_be_visible()
        expect(page.get_by_role("tab")).to_have_count(2)
        expect(page.get_by_role("button", name="All tools")).to_have_count(0)
        first = page.get_by_role("tab", name="First")
        second = page.get_by_role("tab", name="Second")
        expect(first).to_have_attribute("aria-selected", "true")
        expect(page.locator(".tool-card:visible")).to_have_count(1)
        first.press("ArrowRight")
        expect(second).to_be_focused()
        expect(second).to_have_attribute("aria-selected", "true")
        expect(page.locator(".tool-card:visible")).to_have_count(1)
        extra = page.get_by_role("region", name="Extra", exact=True)
        page.locator(".catalog-more summary").click()
        expect(extra).to_be_visible()
        page.locator(".catalog-more summary").click()
        expect(extra).to_have_count(0)
        search = page.get_by_role("searchbox", name="Search tools")
        search.fill("specialist")
        expect(extra).to_be_visible()
        search.fill("Begin")
        page.get_by_role("button", name="See matches in First").click()
        expect(page.get_by_role("region", name="Start", exact=True)).to_be_visible()
        search.fill("")
        second.click()
        example = page.get_by_role("region", name="Example", exact=True)
        example.get_by_role("button", name="Configure").click()
        expect(demo).to_have_attribute("aria-current", "page")
        page.get_by_label("Job name", exact=True).fill("Shared draft")
        page.get_by_role("button", name="Demo tools").click()
        expect(page.get_by_role("heading", name="Demo", exact=True)).to_be_visible()
        expect(second).to_have_attribute("aria-selected", "true")
        nav.get_by_role("button", name="Tools", exact=True).click()
        expect(page.get_by_role("heading", name="Choose a tool")).to_be_visible()
        expect(page.get_by_role("button", name="All tools")).to_have_attribute("aria-pressed", "true")
        example.get_by_role("button", name="Continue draft").click()
        expect(page.get_by_label("Job name", exact=True)).to_have_value("Shared draft")
        assert len(page.context.pages) == len(page.frames) == 1
        assert not errors
        browser.close()


def test_schema_defaults_validation_and_owned_paths(host, tmp_path):
    workbench, _ = host
    descriptor = workbench.descriptor("demo", "example")
    assert set(descriptor["schema"]["properties"]) == set(ExampleConfig.model_fields)
    assert "source" not in descriptor["defaults"]
    assert descriptor["defaults"]["enabled"] is False
    assert descriptor["defaults"]["threshold"] == 0
    assert descriptor["defaults"]["optional_enabled"] is None
    assert set(descriptor["compute_fields"]) == set(BaseConfig.model_fields) - {
        "job_name",
        "registry_path",
        "run_directory",
        "distribution",
    }
    cfg, errors = workbench.validate(
        "demo",
        "example",
        {
            "source": str(tmp_path / "x"),
            "registry_path": "/wrong",
            "run_directory": "/wrong",
            "enabled": False,
            "threshold": 0,
        },
    )
    assert not errors and cfg.registry_path == workbench.config.registry_path
    assert cfg.run_directory is None and cfg.enabled is False and cfg.threshold == 0
    cfg, errors = workbench.validate("demo", "example", {"enabled": "invalid"})
    assert cfg is None
    assert {e["loc"][0] for e in errors} == {"source", "enabled"}


def test_distribution_controls_follow_declared_capability_without_constructing_workflow(host, tmp_path):
    from caddforge.core import SplitContract
    workbench, tool = host
    assert "distribution" in workbench.descriptor("demo", "example")["managed_fields"]
    tool.plugin.split_contracts = (SplitContract("source", prepare=lambda *a: (), collect=lambda *a: None),)
    tool.workflow_cls = lambda cfg: (_ for _ in ()).throw(AssertionError("Validation must not construct a workflow"))
    descriptor = workbench.descriptor("demo", "example")
    assert "distribution" in descriptor["compute_fields"]
    assert "distribution" not in descriptor["managed_fields"]
    cfg, errors = workbench.validate("demo", "example", {"source": str(tmp_path / "input"),
        "distribution": {"enabled": True, "chunk_size": 100}})
    assert not errors and cfg.distribution.enabled


def test_submission_replay_is_durable_and_retains_upload(host, monkeypatch):
    workbench, _ = host
    uploaded = workbench.state_root / "uploads" / "asset-1" / "ligands.sdf"
    uploaded.parent.mkdir(parents=True)
    uploaded.write_text("input")
    calls = []

    def submit(workflow, cfg, **kwargs):
        job = Job(
            id="submitted",
            tool_name="example",
            backend="local",
            run_directory=default_run_directory(kwargs["runs_root"], "submitted"),
        )
        Path(job.run_directory).mkdir(parents=True)
        kwargs["prepared_job_callback"](job)
        assert Path(job.run_directory) in cfg.source.parents
        assert cfg.source.read_text() == "input"
        record_job(job, registry_path=cfg.registry_path)
        calls.append(job)
        return job

    monkeypatch.setattr("caddforge_gui.workbench.submit_workflow", submit)
    monkeypatch.setattr(
        "caddforge_gui.workbench.detect_available_backends",
        lambda: {"available": ["local"], "details": {}},
    )
    intent = SubmissionRequest(
        config={"source": str(uploaded)}, idempotency_key="one-intent-123456789"
    )
    first = workbench.submit("demo", "example", intent)
    # A fresh coordinator represents a restarted server with no in-memory cache.
    second = Workbench(workbench.config, [next(iter(workbench.tools.values()))[1]]).submit(
        "demo", "example", intent
    )
    assert first.id == second.id and len(calls) == 1
    with pytest.raises(HTTPException) as error:
        workbench.submit(
            "demo",
            "example",
            SubmissionRequest(config={"source": "changed"}, idempotency_key=intent.idempotency_key),
        )
    assert error.value.status_code == 409


def test_uncertain_submission_never_automatically_retries(host, monkeypatch):
    workbench, _ = host
    monkeypatch.setattr(
        "caddforge_gui.workbench.detect_available_backends",
        lambda: {"available": ["local"], "details": {}},
    )
    calls = []

    def fail(*args, **kwargs):
        calls.append(1)
        raise RuntimeError("lost worker acknowledgement")

    monkeypatch.setattr("caddforge_gui.workbench.submit_workflow", fail)
    intent = SubmissionRequest(
        config={"source": "/input"}, idempotency_key="uncertain-intent-123456"
    )
    with pytest.raises(RuntimeError):
        workbench.submit("demo", "example", intent)
    with pytest.raises(HTTPException) as error:
        workbench.submit("demo", "example", intent)
    assert error.value.status_code == 409 and len(calls) == 1


def analysis_fixture(host, rows=10000):
    workbench, _ = host
    root = workbench.config.runs_root / "job"
    root.mkdir(parents=True)
    pose = root / "poses.sdf"
    pose.write_text("first\nM  END\n$$$$\nsecond\nM  END\n$$$$\n")
    table = root / "poses.csv"
    with table.open("w", newline="") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "pose_id",
                "ligand_id",
                "ligand",
                "pose_rank",
                "pose_file",
                "source_record_index",
                "score",
            ],
        )
        writer.writeheader()
        for i in range(rows):
            writer.writerow(
                {
                    "pose_id": f"pose-{i}",
                    "ligand_id": f"ligand-{i // 2}",
                    "ligand": f"Compound {i // 2}",
                    "pose_rank": i % 2 + 1,
                    "pose_file": pose,
                    "source_record_index": i % 2 + 1,
                    "score": -i / 10,
                }
            )
    job = Job(
        id="analysis",
        tool_name="example",
        backend="local",
        status=JobStatus.COMPLETED,
        run_directory=root,
        metadata={"section": "demo"},
    )
    record_job(job, registry_path=workbench.config.registry_path)
    job.save_metadata(root / "metadata.json")
    result = Result(
        job_id=job.id,
        tool_name=job.tool_name,
        status=job.status,
        metrics={},
        paths={"pose_table": table},
    )
    (root / "results").mkdir()
    result.save(root / "results" / "result_record.json")
    spec = GuiToolSpec(
        "demo/example",
        "Example",
        "Analysis",
        analysis_adapter=lambda j, r: {
            "kind": "poses",
            "table_path": table,
            "columns": [{"key": "score", "label": "Score", "type": "number"}],
        },
    )
    workbench.tools["demo/example"] = (spec, workbench.tools["demo/example"][1])
    return AnalysisStore(workbench), job, pose


def test_large_analysis_numeric_sort_page_and_exact_record(host):
    store, job, pose = analysis_fixture(host)
    result = store.page(job.id, limit=3, offset=2, sort="score", ascending=False)
    assert result["total"] == 10000 and len(result["items"]) == 3
    assert result["items"][0]["pose_id"] == "pose-2"
    assert result["items"][1]["score"] == -0.3
    assert result["items"][1]["scene"]["ligand"]["source_record_index"] == 2
    best = store.page(job.id, limit=2, best_per_ligand=True)
    assert best["total"] == 5000 and [r["pose_rank"] for r in best["items"]] == [1, 1]
    router = create_analysis_router(store, lambda: None)
    structure = next(
        r.endpoint for r in router.routes if r.path.endswith("/structures/{artifact_id}")
    )
    response = structure(
        job.id, encode_artifact_id(pose.relative_to(job.run_directory)), record_index=2
    )
    assert response.body.startswith(b"second\n") and b"first" not in response.body
    with pytest.raises(HTTPException):
        structure(job.id, encode_artifact_id(Path("../outside.sdf")), record_index=1)
    with pytest.raises(HTTPException):
        structure(job.id, encode_artifact_id(Path("poses.sdf")), record_index=None)
    with pytest.raises(HTTPException):
        store.page(job.id, sort="injected SQL")
    assert any(a.label.startswith("pose_table:") for a in collect_artifacts(job.run_directory))


def test_uncommitted_outputs_are_never_analyzed(host):
    store, job, _ = analysis_fixture(host, 2)
    (job.run_directory / "execution_attempt.json").write_text(
        json.dumps({"phase": "running", "attempt_id": "current"})
    )
    page = store.page(job.id)
    assert page["total"] == 0 and page["warnings"]


def test_graph_logs_discover_children_and_reset_on_reconnect(host):
    workbench, _ = host
    root = workbench.config.runs_root / "parent"
    child = root / "child"
    child.mkdir(parents=True)
    (root / "stdout.log").write_text("parent line\n")
    (child / "stdout.log").write_text("first complete\npartial")
    job = Job(
        id="logs",
        tool_name="example",
        backend="local",
        run_directory=root,
        metadata={"child_run_directories": {"task-1": str(child)}},
    )
    record_job(job, registry_path=workbench.config.registry_path)

    async def run():
        stream = stream_job_log_events(
            job, "stdout", 0.1, registry_path=workbench.config.registry_path
        )
        try:
            first = await anext(stream)
            assert json.loads(first[6:])["reset"] is True
            parent = await anext(stream)
            assert "parent:stdout" in parent
            line = await anext(stream)
            assert "first complete" in line and "task-1" in line
            assert "partial" not in line
        finally:
            await stream.aclose()

    asyncio.run(run())


def test_http_contract_authorization_schema_and_validation(host, monkeypatch):
    """Exercise routing, request models and auth with an in-process ASGI client.

    Inline sync dispatch keeps this lightweight contract test independent of the
    container's restricted cross-thread event-loop notifications.
    """
    import httpx

    from caddforge_gui.app import create_app

    workbench, _ = host
    extension = workbench.tools["demo/example"][1]
    monkeypatch.setattr("caddforge_gui.app.discover_gui_extensions", lambda: [extension])

    async def inline(function, /, *args, **kwargs):
        return function(*args, **kwargs)

    monkeypatch.setattr("fastapi.routing.run_in_threadpool", inline)
    monkeypatch.setattr("fastapi.dependencies.utils.run_in_threadpool", inline)
    app = create_app(
        workbench.config.with_overrides(
            auth_mode="token", auth_token="test-token", base_path="/science"
        )
    )

    async def run():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            assert (await client.get("/api/v1/gui/tools")).status_code == 401
            client.headers["Authorization"] = "Bearer test-token"
            catalog = await client.get("/api/v1/gui/tools")
            assert catalog.status_code == 200
            assert catalog.json()["items"][0]["tool_id"] == "demo/example"
            descriptor = await client.get("/api/v1/gui/tools/demo/example")
            assert descriptor.status_code == 200
            assert descriptor.json()["defaults"]["enabled"] is False
            validation = await client.post(
                "/api/v1/gui/tools/demo/example/validate", json={"config": {}}
            )
            assert validation.status_code == 200 and validation.json()["valid"] is False
            assert validation.json()["errors"][0]["loc"] == ["source"]
            jobs = await client.get("/api/v1/jobs?limit=501")
            assert jobs.status_code == 422
            unknown = await client.get("/api/v1/gui/tools/demo/unknown")
            assert unknown.status_code == 404

    asyncio.run(run())


def test_job_deletion_http_preview_authorization_files_and_active_children(host, monkeypatch):
    import httpx

    from caddforge_gui.app import create_app

    workbench, _ = host
    monkeypatch.setattr("caddforge_gui.app.discover_gui_extensions", lambda: [])

    async def inline(function, /, *args, **kwargs):
        return function(*args, **kwargs)

    monkeypatch.setattr("fastapi.routing.run_in_threadpool", inline)
    monkeypatch.setattr("fastapi.dependencies.utils.run_in_threadpool", inline)
    app = create_app(workbench.config.with_overrides(auth_mode="token", auth_token="test-token"))

    def saved(identifier, status=JobStatus.COMPLETED, **metadata):
        root = workbench.config.runs_root / identifier
        root.mkdir(parents=True)
        job = Job(id=identifier, tool_name="example", backend="local", status=status,
                  run_directory=root, metadata=metadata)
        job.save_metadata(root / "metadata.json")
        (root / "stdout.log").write_text("Job output")
        record_job(job, registry_path=workbench.config.registry_path)
        return job

    kept, removed = saved("keep-files"), saved("remove-files")
    parent = saved("parent", child_job_ids=["child"])
    child = saved("child", status=JobStatus.RUNNING, parent_job_id=parent.id)

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.get(f"/api/v1/jobs/{kept.id}/deletion")).status_code == 401
            assert (await client.delete(f"/api/v1/jobs/{kept.id}")).status_code == 401
            client.headers["Authorization"] = "Bearer test-token"
            preview = await client.get(f"/api/v1/jobs/{kept.id}/deletion")
            assert preview.status_code == 200 and preview.json()["job_count"] == 1
            assert preview.json()["run_directories"] == [str(kept.run_directory)]
            assert (await client.delete(f"/api/v1/jobs/{kept.id}")).status_code == 200
            assert kept.run_directory.exists()
            assert (await client.get(f"/api/v1/jobs/{kept.id}")).status_code == 404
            response = await client.delete(f"/api/v1/jobs/{removed.id}?delete_files=true")
            assert response.status_code == 200 and response.json()["files_deleted"]
            assert not removed.run_directory.exists()
            assert (await client.get(f"/api/v1/jobs/{parent.id}/deletion")).status_code == 409
            assert (await client.delete(f"/api/v1/jobs/{parent.id}?delete_files=true")).status_code == 409
            assert child.run_directory.exists()
            assert (await client.delete("/api/v1/jobs/unknown")).status_code == 404

    asyncio.run(run())


def test_declared_table_capability_needs_no_scientific_adapter(host):
    from caddforge.gui import GuiResultColumn, GuiResultView

    store, job, _ = analysis_fixture(host, 4)
    extension = store.workbench.tools["demo/example"][1]
    store.workbench.tools["demo/example"] = (
        GuiToolSpec(
            "demo/example",
            "Example",
            "A declarative numeric table",
            results=(
                GuiResultView(
                    "table",
                    path_key="pose_table",
                    columns=(GuiResultColumn("score", "Score", type="number"),),
                ),
            ),
        ),
        extension,
    )
    page = store.page(job.id, limit=2, sort="score", ascending=True)
    assert page["kind"] == "table" and page["total"] == 4
    assert [item["score"] for item in page["items"]] == [-0.3, -0.2]


def test_configuration_import_and_dirty_editor_checks(host):
    from caddforge_gui.workbench import parse_configuration

    _workbench, _ = host
    assert parse_configuration("enabled: false\nthreshold: 0\noptions: {}") == {
        "enabled": False,
        "threshold": 0,
        "options": {},
    }
    with pytest.raises(HTTPException):
        parse_configuration("[1,2,3]")
    with pytest.raises(HTTPException):
        parse_configuration("cyclic: &cycle [*cycle]")


def test_extension_can_place_a_declared_editor_on_inputs(host, tmp_path):
    from dataclasses import replace

    from caddforge.gui import GuiEditorSpec

    workbench, _ = host
    original, extension = workbench.tools["demo/example"]
    (tmp_path / "choose.js").write_text("export function mount() {}")
    editor = GuiEditorSpec("choose", "Choose", "choose.js", config_fields=("source",))
    plugin = SimpleNamespace(input_editors={})
    workbench.tools["demo/example"] = (
        replace(original, editors=(editor,)),
        replace(extension, frontend_dir=str(tmp_path), plugin=plugin),
    )
    assert "placement" not in workbench.descriptor("demo", "example")["editors"][0]
    plugin.input_editors["demo/example"] = "choose"
    (declared,) = workbench.descriptor("demo", "example")["editors"]
    assert declared["placement"] == "inputs" and declared["id"] == "choose"
    plugin.input_editors["demo/example"] = "missing"
    with pytest.raises(ValueError, match="Unknown input editor"):
        workbench.descriptor("demo", "example")


def test_extension_can_scope_previous_job_inputs_without_changing_default_ports(host):
    from dataclasses import replace

    workbench, _ = host
    descriptor, extension = workbench.tools["demo/example"]
    assert "previous_job" not in workbench.descriptor("demo", "example")["inputs"][0]
    picker = {
        "endpoint": "downloads",
        "label": "Downloaded file",
        "search_hint": "Find a file",
        "linked_fields": ("threshold",),
    }
    mapping = {"source": picker}
    plugin = SimpleNamespace(previous_job_inputs={"demo/example": mapping})
    workbench.tools["demo/example"] = descriptor, replace(extension, plugin=plugin)
    (port,) = workbench.descriptor("demo", "example")["inputs"]
    assert port["previous_job"] == {**picker, "endpoint": "/api/v1/ext/demo/downloads"}
    assert picker["endpoint"] == "downloads"
    mapping["source"] = False
    assert workbench.descriptor("demo", "example")["inputs"][0]["previous_job"] is False
    for bad in ({"endpoint": "../elsewhere"}, {"linked_fields": ("run_directory",)},
                {"linked_fields": ("unknown",)}):
        mapping["source"] = {**picker, **bad}
        with pytest.raises(ValueError, match="Invalid"):
            workbench.descriptor("demo", "example")
    mapping["missing"] = picker
    with pytest.raises(ValueError, match="Unknown previous-job input"):
        workbench.descriptor("demo", "example")


def test_retry_reuses_a_durable_submission_intent(host, monkeypatch):
    workbench, _ = host
    original = Job(
        id="failed",
        tool_name="example",
        backend="local",
        status=JobStatus.FAILED,
        metadata={"section": "demo"},
    )
    calls = []

    def restart(job, **kwargs):
        retried = Job(
            id="retry", tool_name=job.tool_name, backend=job.backend, metadata={"section": "demo"}
        )
        record_job(retried, registry_path=kwargs["registry_path"])
        kwargs["prepared_job_callback"](retried)
        calls.append(job.id)
        return retried

    monkeypatch.setattr("caddforge_gui.workbench.restart_recorded_job", restart)
    first = workbench.restart(original, "retry-intent-123456789")
    second = workbench.restart(original, "retry-intent-123456789")
    assert first.id == second.id and calls == ["failed"]


def test_failed_retry_preparation_is_recorded_and_same_intent_can_retry(host, monkeypatch):
    from caddforge.core.job_registry import get_job
    from caddforge.core.lifecycle import JobPreparationError, persist_preparation_failure

    workbench, _ = host
    original = Job(id="original-failed", tool_name="example", backend="local",
                   status=JobStatus.FAILED, metadata={"section": "demo"})
    calls = []

    def restart(job, **kwargs):
        calls.append(job.id)
        root = workbench.config.runs_root / f"retry-{len(calls)}"
        root.mkdir(parents=True)
        retried = Job(id=root.name, tool_name="example", backend="local", run_directory=root,
                      metadata={"section": "demo"})
        if len(calls) == 1:
            error = PermissionError("Input storage unavailable")
            persist_preparation_failure(retried, error, registry_path=workbench.config.registry_path)
            raise JobPreparationError(retried, error)
        record_job(retried, registry_path=workbench.config.registry_path)
        kwargs["prepared_job_callback"](retried)
        return retried

    monkeypatch.setattr("caddforge_gui.workbench.restart_recorded_job", restart)
    key = "retry-preparation-failure-123456"
    with pytest.raises(JobPreparationError, match="before submission"):
        workbench.restart(original, key)
    record_path, = (workbench.state_root / "submissions").glob("*/submission.json")
    intent = json.loads(record_path.read_text())
    assert intent["phase"] == "preparation_failed" and intent["job_id"] == "retry-1"
    assert get_job("retry-1", registry_path=workbench.config.registry_path).status == JobStatus.FAILED
    other = Job(id="other", tool_name="example", backend="local", status=JobStatus.FAILED)
    with pytest.raises(HTTPException) as mismatch:
        workbench.restart(other, key)
    assert mismatch.value.status_code == 409 and len(calls) == 1
    # Recovery survives a fresh server coordinator and retains idempotency after success.
    fresh = Workbench(workbench.config, [workbench.tools["demo/example"][1]])
    assert fresh.restart(original, key).id == "retry-2"
    assert fresh.restart(original, key).id == "retry-2" and len(calls) == 2


def test_retry_copy_failure_is_an_actionable_http_conflict(host, monkeypatch):
    import httpx
    from caddforge.core.lifecycle import JobPreparationError

    from caddforge_gui.app import create_app

    workbench, _ = host
    monkeypatch.setattr("caddforge_gui.app.discover_gui_extensions", lambda: [])

    async def inline(function, /, *args, **kwargs):
        return function(*args, **kwargs)

    monkeypatch.setattr("fastapi.routing.run_in_threadpool", inline)
    monkeypatch.setattr("fastapi.dependencies.utils.run_in_threadpool", inline)
    app = create_app(workbench.config)
    original = Job(id="original", tool_name="example", backend="local", status=JobStatus.FAILED)
    record_job(original, registry_path=workbench.config.registry_path)

    def failure(job, key):
        raise JobPreparationError(Job(id="retry", tool_name="example"), PermissionError("Cannot retain input"))

    monkeypatch.setattr(app.state.workbench, "restart", failure)

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post("/api/v1/jobs/original/restart", json={"idempotency_key": "copy-failure-intent-123456"})
            assert response.status_code == 409
            assert "preparation failed before submission" in response.json()["detail"]
            assert "Cannot retain input" in response.json()["detail"]

    asyncio.run(run())


def test_prior_job_collections_offer_structure_files_not_the_csv_manifest(host):
    from caddforge.core import OutputPort

    from caddforge_gui.workbench import create_workbench_router

    workbench, tool = host
    root = workbench.config.runs_root / "producer"
    directory = root / "results"
    directory.mkdir(parents=True)
    for name in ("pose_1.pdb", "pose_2.pdb"):
        (directory / name).write_text("ATOM\n")
    manifest = directory / "complexes.csv"
    manifest.write_text("complex_file\npose_1.pdb\npose_2.pdb\n")
    job = Job(
        id="producer",
        tool_name="example",
        backend="local",
        status=JobStatus.COMPLETED,
        run_directory=root,
        metadata={"section": "demo", "job_name": "Docking"},
    )
    record_job(job, registry_path=workbench.config.registry_path)
    Result(
        job_id=job.id, tool_name=job.tool_name, status=job.status, paths={"complexes": manifest}
    ).save(directory / "result_record.json")
    tool.plugin.output_ports = (
        OutputPort(
            "complexes",
            ArtifactKind.COMPLEX_STRUCTURE,
            "complexes",
            path_collection_column="complex_file",
        ),
    )
    endpoint = next(
        route.endpoint
        for route in create_workbench_router(workbench, lambda: None).routes
        if route.path.endswith("/gui/artifacts")
    )
    response = endpoint(kind="complex_structure", search="", limit=200)
    assert {Path(item["path"]).name for item in response["items"]} == {"pose_1.pdb", "pose_2.pdb"}
    assert all(item["path"] != str(manifest) for item in response["items"])
    assert len(endpoint(kind="complex_structure", search="pose_2", limit=200)["items"]) == 1


def test_missing_numbers_sort_last_and_receptors_keep_their_real_format(host):
    store, job, _ = analysis_fixture(host, 4)
    table = job.run_directory / "poses.csv"
    with table.open(newline="") as handle:
        rows = list(csv.DictReader(handle))
    protein = job.run_directory / "receptor.pdbqt"
    protein.write_text("ATOM\n")
    for row in rows:
        row["receptor_file"] = str(protein)
    rows[3]["score"] = "nan"
    with table.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    page = store.page(job.id, sort="score", ascending=True)
    assert [row["score"] for row in page["items"]] == [-0.2, -0.1, 0, None]
    assert page["items"][0]["scene"]["receptor"]["format"] == "pdbqt"


def test_progress_batch_is_bounded_and_independent_of_registry_status(host):
    from caddforge.core.reporting import JobReporting
    from caddforge.core.runtime_context import context_from_job
    from pydantic import ValidationError

    from caddforge_gui.workbench import ProgressRequest, create_workbench_router
    workbench, _ = host
    root = workbench.config.runs_root / "progress-fixture"
    job = Job("progress-fixture", "example", run_directory=root, status=JobStatus.RUNNING)
    context = context_from_job(job, allocated_runtime=False)
    record_job(job, registry_path=workbench.config.registry_path)
    router = create_workbench_router(workbench, lambda: None)
    endpoint = next(route.endpoint for route in router.routes if route.path == "/api/v1/jobs/progress")
    with JobReporting(job, context) as reporter:
        reporter.stage("quickrun", summary="Engine counters unavailable")
        first = endpoint(ProgressRequest(job_ids=[job.id]))["items"][job.id]
        assert first["active"] and first["progress"]["percent"] is None
        # A new endpoint cache observes a scientific counter without a status transition.
        reporter.stage("docking", 10)
        reporter.advance(5, force=True)
        fresh = create_workbench_router(workbench, lambda: None)
        get = next(route.endpoint for route in fresh.routes if route.path == "/api/v1/jobs/progress")
        second = get(ProgressRequest(job_ids=[job.id]))["items"][job.id]
        assert second["progress"]["percent"] == 50
        assert second["active"]
    with pytest.raises(ValidationError):
        ProgressRequest(job_ids=["job"] * 51)


@pytest.mark.parametrize("stage,kind", [("Replica 2 · production", "stage"), ("Complex · repeat 1/2 · production", "maximum-duration")])
def test_engine_stage_eta_uses_existing_progress_endpoint(host, stage, kind):
    from caddforge.core.engine_progress import EngineProgressReader, EngineTelemetry
    from caddforge.core.reporting import JobReporting
    from caddforge.core.runtime_context import context_from_job

    from caddforge_gui.workbench import ProgressRequest, create_workbench_router

    workbench, _ = host
    root = workbench.config.runs_root / "engine-eta"
    job = Job("engine-eta", "example", run_directory=root, status=JobStatus.RUNNING)
    record_job(job, registry_path=workbench.config.registry_path)
    with JobReporting(job, context_from_job(job)) as reporter:
        path = root / "engine.jsonl"
        writer = EngineTelemetry(path, "invocation")
        reader = EngineProgressReader(path, "invocation", reporter)
        writer.emit(force=True, kind="sample", stage=stage, stage_id="attempt-1", current=50, initial=0,
                    total=100, elapsed_seconds=120, unit="steps", eta_kind=kind)
        reader.poll()

        def query():
            router = create_workbench_router(workbench, lambda: None)
            endpoint = next(r.endpoint for r in router.routes if r.path == "/api/v1/jobs/progress")
            return endpoint(ProgressRequest(job_ids=[job.id]))["items"][job.id]["progress"]

        result = query()
        assert result["percent"] == 50 and result["eta_seconds"] == 120
        assert result["stage"] == stage
        if kind == "maximum-duration":
            assert result["eta_kind"] == kind
        reporter.active_stage.last_measurement -= 400
        reporter._heartbeat()
        assert query()["eta_seconds"] is None
        assert query()["eta_unavailable_reason"] == "No recent engine measurements"


def test_completed_submission_does_not_flush_a_live_child_partial_log(host):
    workbench, _ = host
    parent_root = workbench.config.runs_root / "submission-parent"
    child_root = parent_root / "edge"
    child_root.mkdir(parents=True)
    child = Job("edge-live", "example", run_directory=child_root, status=JobStatus.RUNNING,
                metadata={"parent_job_id": "submission-parent"})
    parent = Job("submission-parent", "example", run_directory=parent_root,
                 status=JobStatus.COMPLETED,
                 metadata={"completion_scope": "submission", "child_run_directories": {child.id: str(child_root)}})
    for job in (parent, child):
        job.save_metadata(Path(job.run_directory) / "metadata.json")
        record_job(job, registry_path=workbench.config.registry_path)
    path = child_root / "stdout.log"
    path.write_text("partial α")
    async def check():
        events = stream_job_log_events(parent, "all", .1, registry_path=workbench.config.registry_path)
        try:
            assert '"reset": true' in await anext(events)
            assert await anext(events) == ": heartbeat\n\n"
            with path.open("a") as handle:
                handle.write(" complete\n")
            assert "partial α complete" in json.loads((await anext(events))[6:])["line"]
        finally:
            await events.aclose()
    asyncio.run(check())


@pytest.mark.parametrize("phase", ["cancelled", "submitting", "uncertain"])
def test_cancelled_family_http_reconciliation_and_deletion(host, monkeypatch, phase):
    import httpx
    from caddforge.core.backends.slurm import SlurmBackend
    from caddforge.core.execution_state import begin_attempt, read_state, save_handle, set_phase
    from caddforge.core.job_registry import get_job

    from caddforge_gui.app import create_app

    workbench, _ = host
    cfg = workbench.config
    monkeypatch.setattr("caddforge_gui.app.discover_gui_extensions", list)

    async def inline(function, /, *args, **kwargs):
        return function(*args, **kwargs)

    monkeypatch.setattr("fastapi.routing.run_in_threadpool", inline)
    monkeypatch.setattr("fastapi.dependencies.utils.run_in_threadpool", inline)

    class Backend(SlurmBackend):
        observed = None

        def observe_status(self, job):
            return self.observed

    backend = Backend()
    monkeypatch.setattr("caddforge.core.execution.build_backend", lambda *a, **k: backend)
    monkeypatch.setattr("caddforge.core.job_deletion.build_backend", lambda *a, **k: backend)
    jobs = []
    for identifier, metadata in [("parent", {"job_kind": "execution_graph", "child_job_ids": ["child"]}),
                                 ("child", {"parent_job_id": "parent"})]:
        job = Job(identifier, "example", backend="slurm", run_directory=cfg.runs_root / identifier,
                  metadata={**metadata, "execution_uncertain": True})
        job.run_directory.mkdir(parents=True)
        begin_attempt(job)
        save_handle(job, slurm_job_id=f"mock-{identifier}")
        set_phase(job, phase, **({"status": "CANCELLED"} if phase == "cancelled" else {}))
        job.status = JobStatus.CANCELLED
        job.save_metadata(job.run_directory / "metadata.json")
        record_job(job, registry_path=cfg.registry_path)
        jobs.append(job)
    app = create_app(cfg)

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.get("/api/v1/jobs/parent/deletion")).status_code == 409
            backend.observed = JobStatus.CANCELLED
            refreshed = await client.post("/api/v1/jobs/parent/refresh-status")
            assert refreshed.status_code == 200
            assert refreshed.json()["item"]["status"] == "CANCELLED"
            for job in jobs:
                assert "execution_uncertain" not in get_job(job.id, registry_path=cfg.registry_path).metadata
                assert read_state(job)["phase"] == "cancelled"
            counts = (await client.get("/api/v1/jobs/parent/tasks")).json()["status_counts"]
            assert counts == {"CANCELLED": 1}
            assert (await client.get("/api/v1/jobs/parent/deletion")).status_code == 200
            deleted = await client.delete("/api/v1/jobs/parent")
            assert deleted.status_code == 200 and deleted.json()["deleted"]
            assert all(job.run_directory.exists() for job in jobs)

    asyncio.run(run())


def test_task_action_counts_include_other_pages_mixed_legacy_and_nested_children(host, monkeypatch):
    import httpx

    from caddforge_gui.app import create_app

    workbench, _ = host
    cfg = workbench.config
    monkeypatch.setattr("caddforge_gui.app.discover_gui_extensions", list)

    async def inline(function, /, *args, **kwargs):
        return function(*args, **kwargs)

    monkeypatch.setattr("fastapi.routing.run_in_threadpool", inline)
    monkeypatch.setattr("fastapi.dependencies.utils.run_in_threadpool", inline)
    parent = Job("parent", "example", status=JobStatus.CANCELLED, metadata={"child_job_ids": ["legacy"]})
    record_job(parent, registry_path=cfg.registry_path)
    for index in range(51):
        child = Job(f"child-{index}", "example", status=JobStatus.CANCELLED,
                    metadata={"parent_job_id": parent.id})
        record_job(child, registry_path=cfg.registry_path)
    legacy = Job("legacy", "example", status=JobStatus.PENDING,
                 metadata={"child_job_ids": [parent.id]})  # A legacy cycle must not count twice.
    nested = Job("nested", "example", status=JobStatus.RUNNING, metadata={"parent_job_id": "child-50"})
    for job in (legacy, nested):
        record_job(job, registry_path=cfg.registry_path)
    app = create_app(cfg)

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            page = (await client.get("/api/v1/jobs/parent/tasks?limit=50")).json()
            assert len(page["items"]) == 50
            assert all(job["status"] == "CANCELLED" for job in page["items"])
            assert page["job_id"] == parent.id
            assert page["status_counts"] == {"CANCELLED": 51, "PENDING": 1, "RUNNING": 1}
            next_page = (await client.get("/api/v1/jobs/parent/tasks?limit=50&offset=50")).json()
            assert next_page["status_counts"] == page["status_counts"]

    asyncio.run(run())


def test_result_actions_build_drafts_without_compute_or_submission(host):
    from caddforge.gui import GuiResultActionSpec
    store, job, _ = analysis_fixture(host)
    workbench = store.workbench
    previous, extension = workbench.tools["demo/example"]
    action = GuiResultActionSpec("analyze", "Analyze", "demo/example", lambda *args: {
        "source": "exact-file", "threshold": 2, "backend": "slurm", "sbatch_options": ["--gres=gpu:1"],
        "registry_path": "/other-registry", "run_directory": "/other-run"})
    from dataclasses import replace
    workbench.tools["demo/example"] = (replace(previous, result_actions=(action,)), extension)
    page = store.page(job.id)
    assert page["actions"] == [{"id":"analyze", "title":"Analyze", "target_tool_id":"demo/example"}]
    router = create_analysis_router(store, lambda: None)
    endpoint = next(route.endpoint for route in router.routes if route.path.endswith("/result-actions/{action_id}"))
    before = set(workbench.config.runs_root.rglob("metadata.json"))
    draft = endpoint(job.id, "analyze")
    assert draft == {"tool_id":"demo/example", "config":{"source":"exact-file", "threshold":2}}
    assert set(workbench.config.runs_root.rglob("metadata.json")) == before
    with pytest.raises(HTTPException) as error:
        endpoint(job.id, "missing")
    assert error.value.status_code == 404


def test_trajectory_and_series_resources_are_scoped_and_bounded(host):
    from dataclasses import replace
    store, job, pose = analysis_fixture(host)
    previous, extension = store.workbench.tools["demo/example"]
    source = {"kind":"metrics", "series":[{"label":"RMSD", "points":[[0,1,0]], "csv":str(pose)}],
              "trajectories":[{"label":"replica", "topology":str(pose), "coordinates":str(pose),
                               "atom_count":4,"coordinate_bytes":48,"frames":[{"source_frame":10,"time_ns":.1,"segment":0}]}]}
    store.workbench.tools["demo/example"] = (replace(previous, analysis_adapter=lambda *args: source),extension)
    page = store.page(job.id)
    assert page["series"][0]["csv"].startswith(f"/api/v1/jobs/{job.id}/artifacts/")
    assert page["trajectories"][0]["frames"][0]["source_frame"] == 10
    source["trajectories"][0]["coordinate_bytes"] = 49
    with pytest.raises(HTTPException) as error:
        store.page(job.id)
    assert error.value.status_code == 422
    source["trajectories"][0]["coordinate_bytes"] = 48
    source["trajectories"][0]["coordinates"] = str(Path(job.run_directory) / "../escape")
    with pytest.raises(HTTPException) as error:
        store.page(job.id)
    assert error.value.status_code == 422
    source["trajectories"] = []
    source["series"][0]["points"] = [[0,1,0]] * 4001
    with pytest.raises(HTTPException) as error:
        store.page(job.id)
    assert error.value.status_code == 422


def test_submission_merges_native_sources_but_only_retains_explicit_draft_inputs(host, monkeypatch):
    workbench, _ = host
    source_root = workbench.config.runs_root / "draft-source"
    source_root.mkdir(parents=True)
    source_path = source_root / "input.pdb"
    source_path.write_text("synthetic input")
    source = Job("draft-source", "example", run_directory=source_root, status=JobStatus.COMPLETED)
    record_job(source, workbench.config.registry_path)

    def submit(workflow, cfg, **kwargs):
        job = Job(
            "target",
            "example",
            backend="local",
            run_directory=workbench.config.runs_root / "target",
            metadata={"source_job_ids": ["native-historical-source"]},
        )
        job.run_directory.mkdir()
        kwargs["prepared_job_callback"](job)
        assert job.metadata["source_job_ids"] == ["native-historical-source", source.id]
        assert cfg.source.is_relative_to(job.run_directory / "retained-sources" / source.id)
        assert cfg.source.read_text() == "synthetic input"
        record_job(job, cfg.registry_path)
        return job

    monkeypatch.setattr("caddforge_gui.workbench.submit_workflow", submit)
    job = workbench.submit(
        "demo",
        "example",
        SubmissionRequest(
            idempotency_key="provenance-merge-regression-123",
            config={"source": str(source_path), "__gui_source_job_ids": [source.id]},
        ),
    )
    assert job.metadata['source_job_ids']==['native-historical-source',source.id]


def test_alignment_scene_preserves_both_exact_records(host):
    from dataclasses import replace
    store, job, pose = analysis_fixture(host, rows=2)
    table = Path(job.run_directory)/'alignments.csv'
    with table.open('w', newline='') as stream:
        writer = csv.DictWriter(stream, ['alignment_id', 'candidate_id', 'candidate_file', 'reference_file', 'candidate_record_index', 'reference_record_index', 'score'])
        writer.writeheader()
        writer.writerow(dict(alignment_id='pair-a', candidate_id='a', candidate_file=pose, reference_file=pose,
                             candidate_record_index=2, reference_record_index=1, score=0.75))
    workbench, _ = host
    spec, extension = workbench.tools['demo/example']
    workbench.tools['demo/example'] = (replace(spec, analysis_adapter=lambda j,r: {
        'kind':'alignments', 'table_path':table, 'columns':[{'key':'score','label':'Similarity','type':'number'}]}), extension)
    row, = store.page(job.id)['items']
    assert row['alignment_id'] == 'pair-a' and row['score'] == 0.75
    assert row['scene']['candidate']['url'].endswith('record_index=2')
    assert row['scene']['reference']['url'].endswith('record_index=1')
    assert 'receptor' not in row['scene']


def test_optional_host_service_shares_standalone_model(host, tmp_path, monkeypatch):
    from dataclasses import replace

    from caddforge.gui import GuiSettingsSpec
    from caddforge_gui.host import WorkbenchService

    workbench, tool = host
    spec, extension = workbench.tools["demo/example"]
    tool.section, tool.name = "demo", "example"
    version = ["1.2"]
    spec = replace(
        spec,
        settings=(GuiSettingsSpec("options", "Options", lambda _: {"engine_version": version[0]}),),
        review_adapter=lambda cfg: {"threshold": cfg.threshold},
    )
    extension = replace(extension, tools=(spec,))
    workbench.tools["demo/example"] = (spec, extension)
    monkeypatch.setattr("caddforge_gui.host.discover_gui_extensions", lambda: [extension])
    service = WorkbenchService(tmp_path, tool)
    standalone = workbench.descriptor("demo", "example")
    external = service.describe()
    for field in ("groups", "settings", "managed_fields", "defaults", "results", "input_choices"):
        assert external[field] == json.loads(json.dumps(standalone[field]))
    source = tmp_path / "source.txt"
    source.write_text("example")
    config, review = service.validate({"source": source, "threshold": 2})
    assert review["review"] == {"threshold": 2}
    job = Job("test", "example")
    service.prepared(config, job, review)
    assert job.metadata["settings_versions"] == {"options": "1.2"}
    version[0] = "1.3"
    with pytest.raises(ValueError, match="Settings version changed"):
        service.prepared(config, job, review)


def test_external_provider_rejects_paths_and_preserves_field_errors(host, tmp_path, monkeypatch):
    from dataclasses import replace

    from caddforge.gui import GuiSettingsSpec
    from pydantic import ValidationError
    from caddforge_gui.host import WorkbenchService, _portable

    workbench, tool = host
    tool.section, tool.name = "demo", "example"
    spec, extension = workbench.tools["demo/example"]
    spec = replace(spec, review_adapter=lambda cfg: {"secret": cfg.source})
    monkeypatch.setattr("caddforge_gui.host.discover_gui_extensions",
                        lambda: [replace(extension, tools=(spec,))])
    service = WorkbenchService(tmp_path, tool)
    with pytest.raises(ValidationError) as error:
        service.validate({})
    assert error.value.errors()[0]["loc"] == ("source",)
    with pytest.raises(ValidationError, match="unscoped_path"):
        service.validate({"source": tmp_path / "private.txt"})

    def broken(config):
        raise ValueError("Invalid custom settings")

    spec = replace(spec, settings=(GuiSettingsSpec("options", "Settings", broken),))
    service = WorkbenchService(tmp_path, tool)
    with pytest.raises(ValidationError) as error:
        service.validate({"source": tmp_path / "private.txt"})
    assert error.value.errors()[0]["loc"] == ("options",)
    assert error.value.errors()[0]["type"] == "invalid_settings"
    assert _portable({"unit": "1 / picosecond"}) == {"unit": "1 / picosecond"}
    for message in ("file (/tmp/file.csv)", "file:///tmp/file.csv", f"embedded{tmp_path}/private"):
        with pytest.raises(ValidationError, match="unscoped_path"):
            _portable({"summary": message}, tmp_path)


def test_host_settings_cannot_reopen_unreviewed_local_files(tmp_path, monkeypatch):
    from caddforge_gui.host import _check_settings
    from pydantic import ValidationError

    monkeypatch.chdir(tmp_path)
    settings = {"custom": ["default.xml"]}
    _check_settings(settings, "options")
    (tmp_path / "default.xml").write_text("<ForceField/>")
    with pytest.raises(ValidationError, match="unscoped_path"):
        _check_settings(settings, "options")
