from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

from caddforge.config import BaseConfig
from caddforge.core import ArtifactKind, InputPort
from caddforge.core.job import Job
from caddforge_gui import plugin_runtime


def test_encode_decode_path_token_roundtrip(tmp_path: Path) -> None:
    target = tmp_path / "file.txt"
    token = plugin_runtime.encode_path_token(target)
    decoded = plugin_runtime.decode_path_token(token)
    assert decoded == target


def test_list_tool_jobs_filters(monkeypatch) -> None:
    jobs = [
        Job(id="a", tool_name="unidock", backend="local", metadata={"section": "docking"}),
        Job(id="b", tool_name="unidock", backend="local", metadata={"section": "other"}),
        Job(id="c", tool_name="fep", backend="local", metadata={"section": "fep"}),
    ]
    monkeypatch.setattr(plugin_runtime, "list_jobs", lambda: jobs)
    rows = plugin_runtime.list_tool_jobs("unidock", section="docking")
    assert len(rows) == 1
    assert rows[0]["job_id"] == "a"


def test_submit_gui_workflow_forwards_discovered_input_ports(monkeypatch, tmp_path: Path) -> None:
    ports = (InputPort("input", ArtifactKind.FILE, "input_path"),)
    captured = {}
    job = Job(
        id="gzip-input",
        tool_name="example",
        backend="local",
        run_directory=tmp_path / "run",
        metadata={"section": "demo"},
    )
    config = BaseConfig(backend="local", run_directory=job.run_directory)

    monkeypatch.setattr(
        plugin_runtime,
        "get_tool",
        lambda section, name: SimpleNamespace(plugin=SimpleNamespace(input_ports=ports)),
    )
    monkeypatch.setattr(
        plugin_runtime,
        "submit_prepared_workflow_job",
        lambda *args, **kwargs: captured.update(kwargs),
    )

    plugin_runtime.submit_gui_workflow(config, object(), job)

    assert captured["input_ports"] == ports
    assert captured["backend_name"] == "local"
