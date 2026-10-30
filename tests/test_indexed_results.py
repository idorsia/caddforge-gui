"""Indexed result views remain bounded and terminal diagnostics require opt-in."""

import csv
import json
from pathlib import Path

import pytest
from caddforge.core import Job, JobStatus, Result
from caddforge.core.job_registry import record_job
from caddforge.gui import GuiExtensionSpec, GuiToolSpec
from fastapi import HTTPException

from caddforge_gui.analysis import AnalysisStore
from caddforge_gui.config import GuiConfig
from caddforge_gui.workbench import Workbench


def store(tmp_path, *, failed=False, opt_in=True):
    root = tmp_path / "runs/job"
    (root / "results/views").mkdir(parents=True)
    index = root / "results/views/index.csv"
    with index.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, ["view_id", "group_id", "label", "manifest"])
        writer.writeheader()
        for i in range(101):
            path = index.parent / f"{i}.json"
            path.write_text(
                json.dumps(
                    {
                        "version": 1,
                        "kind": "metrics",
                        "metrics": {"replica": i},
                        "series": [
                            {
                                "label": "test",
                                "x_label": "time",
                                "x_unit": "ns",
                                "y_label": "value",
                                "y_unit": "nm",
                                "points": [[0, 1, 0], [1, 3, 1]],
                                "confidence_interval": [[0, 2], [2, 4]],
                                "csv": "samples.csv",
                            }
                        ],
                    }
                )
            )
            writer.writerow(
                {
                    "view_id": "diagnostics",
                    "group_id": str(i),
                    "label": f"Replica {i}",
                    "manifest": path.name,
                }
            )
    (index.parent / "samples.csv").write_text("x,y\n0,1\n")
    job = Job(
        "job",
        "example",
        backend="local",
        status=JobStatus.FAILED if failed else JobStatus.COMPLETED,
        run_directory=root,
        metadata={"section": "demo"},
    )
    result = Result(job.id, job.tool_name, job.status, paths={"gui": index})
    result.save(root / "results/result_record.json")
    job.save_metadata(root / "metadata.json")
    cfg = GuiConfig(runs_root=tmp_path / "runs", registry_path=tmp_path / "registry.sqlite")
    record_job(job, cfg.registry_path)
    spec = GuiToolSpec(
        "demo/example",
        "Example",
        "Example",
        terminal_diagnostics=opt_in,
        analysis_adapter=lambda j, r: {"kind": "metrics", "view_index": str(r.paths["gui"])},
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
    return AnalysisStore(Workbench(cfg, [extension])), root


def test_result_selection_pages_descriptors_and_loads_only_requested_payload(tmp_path, monkeypatch):
    analysis, root = store(tmp_path)
    real = Path.read_text
    opened = []

    def read(path, *args, **kwargs):
        opened.append(path.name)
        return real(path, *args, **kwargs)

    monkeypatch.setattr(Path, "read_text", read)
    result = analysis.page("job", view_id="diagnostics", group_id="73", group_offset=50)
    assert result["metrics"]["replica"] == 73
    assert len(result["groups"]) == 50 and result["groups_total"] == 101
    assert "73.json" in opened and "72.json" not in opened
    assert result["series"][0]["confidence_interval"] == [[0, 2], [2, 4]]
    assert result["series"][0]["csv"].startswith("/api/v1/jobs/job/artifacts/")


def test_failed_terminal_diagnostics_are_explicit_and_not_default(tmp_path):
    analysis, _ = store(tmp_path / "enabled", failed=True)
    assert analysis.page("job")["diagnostic_only"] is True
    disabled, _ = store(tmp_path / "disabled", failed=True, opt_in=False)
    assert not disabled.page("job")["series"]


def test_indexed_paths_and_confidence_values_fail_closed(tmp_path):
    analysis, root = store(tmp_path)
    path = root / "results/views/0.json"
    payload = json.loads(path.read_text())
    payload["series"][0]["csv"] = "../../../../outside.csv"
    path.write_text(json.dumps(payload))
    with pytest.raises(HTTPException, match="outside|missing"):
        analysis.page("job")
    payload["series"][0]["csv"] = "samples.csv"
    payload["series"][0]["confidence_interval"] = [[2, 0], [2, 4]]
    path.write_text(json.dumps(payload))
    with pytest.raises(HTTPException, match="confidence"):
        analysis.page("job")


def test_matrix_tiles_are_exact_bounded_scoped_and_paginated(tmp_path):
    import struct

    analysis, root = store(tmp_path)
    directory = root / "results/views"
    with (directory / "matrix.f64").open("wb") as handle:
        for row in range(130):
            handle.write(
                struct.pack("<130d", *(row * 1000 + column + 0.125 for column in range(130)))
            )
    (directory / "matrix.csv").write_text("row,column,value\n")
    manifest = directory / "0.json"
    payload = json.loads(manifest.read_text())
    payload["matrices"] = [
        {
            "label": "Recorded matrix",
            "path": "matrix.f64",
            "csv": "matrix.csv",
            "rows": 130,
            "columns": 130,
        }
    ]
    manifest.write_text(json.dumps(payload))
    tile = analysis.page("job", matrix_row_offset=64, matrix_column_offset=128)["matrices"][0]
    assert len(tile["values"]) == 64 and len(tile["values"][0]) == 2
    assert tile["values"][0] == [64128.125, 64129.125]
    assert tile["row_offset"] == 64 and tile["total_rows"] == 130
    assert tile["rows"][0] == "64" and tile["columns"][0] == "128"
    assert tile["csv"].startswith("/api/v1/jobs/job/artifacts/")
    payload["matrices"][0]["rows"] = 131
    manifest.write_text(json.dumps(payload))
    with pytest.raises(HTTPException, match="byte count"):
        analysis.page("job")
    payload["matrices"][0]["path"] = "../../../../unowned.f64"
    manifest.write_text(json.dumps(payload))
    with pytest.raises(HTTPException, match="outside|missing"):
        analysis.page("job")
