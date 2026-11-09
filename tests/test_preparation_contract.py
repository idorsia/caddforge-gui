"""Host preparation contracts using lightweight tools, independent of scientific plugins."""

import asyncio
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from caddforge.config import BaseConfig
from caddforge.core import ArtifactKind, InputPort, Job, JobStatus, OutputPort, Result
from caddforge.core.filesystem import file_sha256
from caddforge.gui import GuiExtensionSpec, GuiPreparationSpec, GuiToolSpec

from caddforge_gui.app import create_app
from caddforge_gui.config import GuiConfig
from caddforge_gui.preparations import (
    compile_workflow,
    configuration_draft,
    result_actions,
    result_draft,
    validate,
)
from caddforge_gui.workbench import Workbench


class PrepareConfig(BaseConfig):
    input_path: Path
    policy: str = "preserve"


class CalculateConfig(BaseConfig):
    structure_path: Path
    record_path: Path | None = None


@pytest.fixture
def preparation_host(tmp_path, monkeypatch):
    preparation = GuiPreparationSpec(
        "prepare-input", "Prepare input", "demo/prepare", "structure",
        {"prepared": "structure", "record": "record"}, provider_input="source",
    )
    extension = GuiExtensionSpec(
        plugin_id="demo", display_name="Contract tools", api_version="v1",
        ui_compat_version="1", nav_items=[], remote_modules=[], router=None,
        frontend_dir=None, remote_entry=None, plugin=None,
        tools=(
            GuiToolSpec("demo/prepare", "Prepare", "Retain an input and a paired record"),
            GuiToolSpec("demo/calculate", "Calculate", "Consume a verified pair",
                        preparations=(preparation,)),
        ),
    )
    tools = {
        "prepare": SimpleNamespace(
            config_cls=PrepareConfig,
            plugin=SimpleNamespace(
                input_ports=(InputPort("source", ArtifactKind.FILE, "input_path"),),
                output_ports=(
                    OutputPort("prepared", ArtifactKind.FILE, "prepared_file"),
                    OutputPort("record", ArtifactKind.FILE, "paired_record", required=False),
                ),
            ),
        ),
        "calculate": SimpleNamespace(
            config_cls=CalculateConfig,
            plugin=SimpleNamespace(
                input_ports=(
                    InputPort("structure", ArtifactKind.FILE, "structure_path"),
                    InputPort("record", ArtifactKind.FILE, "record_path", required=False),
                ),
                output_ports=(),
            ),
        ),
    }
    from caddforge_gui import workbench as module

    original = module.get_tool
    monkeypatch.setattr(module, "get_tool", lambda section, name:
                        tools[name] if section == "demo" else original(section, name))
    monkeypatch.setattr("caddforge_gui.app.discover_gui_extensions", lambda: [extension])
    config = GuiConfig(runs_root=tmp_path / "runs", registry_path=tmp_path / "jobs.sqlite",
                       auth_mode="token", auth_token="contract-token")
    return Workbench(config, [extension])


def test_preparation_inherits_compute_and_compiles_required_coupled_outputs(preparation_host, tmp_path):
    host = preparation_host
    descriptor = host.descriptor("demo", "calculate")
    assert descriptor["preparations"][0]["available"]
    main, errors = host.validate("demo", "calculate", {
        "structure_path": str(tmp_path / "source.pdb"), "slurm_cpus_per_task": 7,
    })
    assert not errors
    requests = {"prepare-input": {"enabled": True, "config": {"policy": "custom"}}}
    prepared, errors = validate(host, "demo", "calculate", main, requests)
    assert not errors
    assert prepared[0][1].input_path == main.structure_path
    assert prepared[0][1].slurm_cpus_per_task == 7
    config, _ = compile_workflow(host, "demo", "calculate", main, prepared)
    provider, consumer = config.pipeline.stages
    assert provider.outputs["record"]["required"] is True
    assert consumer.inputs == {"structure": "prepare.prepared", "record": "prepare.record"}
    draft = configuration_draft(host, config.model_dump(mode="json"))
    restored = draft["config"]["__gui_preparations"]["prepare-input"]
    assert restored["enabled"] and restored["compute"] is None
    assert restored["config"]["policy"] == "custom"
    requests["prepare-input"]["compute"] = {"slurm_cpus_per_task": 2}
    overridden, errors = validate(host, "demo", "calculate", main, requests)
    assert not errors
    assert overridden[0][1].slurm_cpus_per_task == 2 and main.slurm_cpus_per_task == 7


def test_missing_provider_and_invalid_compute_are_explicit(preparation_host, tmp_path):
    host = preparation_host
    main = CalculateConfig(structure_path=tmp_path / "source.pdb")
    _, errors = validate(host, "demo", "calculate", main, {
        "prepare-input": {"enabled": True, "compute": {"run_directory": "/foreign"}},
    })
    assert errors and "Only shared compute" in errors[0]["msg"]
    host.tools.pop("demo/prepare")
    assert not host.descriptor("demo", "calculate")["preparations"][0]["available"]
    _, errors = validate(host, "demo", "calculate", main, {
        "prepare-input": {"enabled": True},
    })
    assert errors[0]["msg"] == "Preparation is unavailable"


def test_preparation_reuse_requires_checksums_for_both_outputs(preparation_host, tmp_path):
    host = preparation_host
    root = tmp_path / "producer"
    root.mkdir()
    paths = {"prepared_file": root / "structure.pdb", "paired_record": root / "record.json"}
    for path in paths.values():
        path.write_text("synthetic evidence")
    job = Job("producer", "prepare", status=JobStatus.COMPLETED,
              run_directory=root, metadata={"section": "demo"})
    result = Result(job.id, job.tool_name, job.status, paths=paths,
                    extra={"artifact_sha256": {key: file_sha256(path) for key, path in paths.items()}})
    action, = result_actions(host, "demo/prepare")
    draft = result_draft(host, job, result, action)
    assert draft["config"]["structure_path"] == str(paths["prepared_file"])
    assert draft["config"]["record_path"] == str(paths["paired_record"])
    assert draft["config"]["__gui_source_job_ids"] == [job.id]
    paths["paired_record"].write_text("changed")
    with pytest.raises(ValueError, match="verification"):
        result_draft(host, job, result, action)


def test_preparation_http_validation_is_authenticated_and_does_not_submit(preparation_host, tmp_path, monkeypatch):
    host = preparation_host

    def forbidden(*args, **kwargs):
        pytest.fail("Validation must not submit a workflow")

    monkeypatch.setattr("caddforge_gui.workbench.submit_workflow", forbidden)
    app = create_app(host.config)

    async def exercise():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                     base_url="http://test") as client:
            url = "/api/v1/gui/tools/demo/calculate/validate"
            assert (await client.post(url, json={"config": {}})).status_code == 401
            response = await client.post(url, headers={"Authorization": "Bearer contract-token"}, json={
                "config": {"structure_path": str(tmp_path / "source.pdb"), "slurm_cpus_per_task": 7},
                "preparations": {"prepare-input": {"enabled": True}},
            })
            assert response.status_code == 200, response.text
            payload = response.json()
            assert payload["valid"], payload
            prepared = payload["preparations"]["prepare-input"]["config"]
            assert prepared["input_path"] == str(tmp_path / "source.pdb")
            assert prepared["slurm_cpus_per_task"] == 7
            assert not host.config.runs_root.exists()

    asyncio.run(exercise())
