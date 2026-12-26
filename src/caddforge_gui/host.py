"""Optional Host API adapter over the standalone Workbench."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from caddforge.config import BaseConfig
from caddforge.core.job import Job
from caddforge.core.tool import ToolSpec
from caddforge.gui import discover_gui_extensions
from fastapi.encoders import jsonable_encoder

from .config import GuiConfig
from .workbench import Workbench, record_settings_versions


class WorkbenchService:
    """Bind one tool to an isolated host workspace without starting FastAPI."""

    def __init__(self, root: Path, tool: ToolSpec):
        self.workbench = Workbench(
            GuiConfig(runs_root=root / "runs", registry_path=root / "registry.sqlite"),
            discover_gui_extensions(),
        )
        self.tool = tool
        self.descriptor, _, _ = self.workbench.resolve(tool.section, tool.name)

    def describe(self) -> dict[str, Any]:
        """Expose presentation data only. Editor modules require separate handoff."""
        data = self.workbench.descriptor(self.tool.section, self.tool.name)
        keys = (
            "tool_id",
            "title",
            "description",
            "contract_version",
            "defaults",
            "groups",
            "settings",
            "input_choices",
            "managed_fields",
            "preparations",
            "results",
            "backends",
            "setup_warnings",
        )
        return jsonable_encoder({key: data[key] for key in keys})

    def validate(self, values: dict[str, Any]) -> tuple[BaseConfig, dict[str, Any]]:
        """Use the standalone validators, preparation callbacks and scientific review."""
        from caddforge.host.assets import ProtocolError

        cfg, errors = self.workbench.validate(self.tool.section, self.tool.name, values)
        if cfg is None or errors:
            fields = [".".join(map(str, error.get("loc", ()))) for error in errors]
            raise ProtocolError("invalid_workbench_fields:" + ",".join(fields))
        config = cfg.model_dump(mode="json")
        settings = {spec.config_field: spec.describe(config) for spec in self.descriptor.settings}
        adapter = self.descriptor.review_adapter
        return cfg, jsonable_encoder(
            {"settings": settings, "review": adapter(cfg) if adapter else None}
        )

    def prepared(self, config: BaseConfig, job: Job, review: dict[str, Any]) -> None:
        """Retain reviewed settings and run producer preparation before submission."""
        values = config.model_dump(mode="json")
        values["__gui_settings_versions"] = {
            key: value["engine_version"] for key, value in review["settings"].items()
        }
        record_settings_versions(self.descriptor, values, job)
        job.metadata["gui_contract_version"] = self.descriptor.contract_version
        if self.descriptor.job_preparer:
            self.descriptor.job_preparer(config, job)
