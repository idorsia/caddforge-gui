"""Optional Host API adapter over the standalone Workbench."""

from __future__ import annotations

import re
from inspect import signature
from pathlib import Path
from typing import Any

from caddforge.config import BaseConfig
from caddforge.core.job import Job
from caddforge.core.tool import ToolSpec
from caddforge.gui import discover_gui_extensions
from fastapi.encoders import jsonable_encoder
from pydantic import ValidationError
from pydantic_core import PydanticCustomError

from .config import GuiConfig
from .workbench import Workbench, record_settings_versions


def _invalid(errors: list[dict[str, Any]]) -> ValidationError:
    """Keep paths, exception text and raw inputs out of protocol diagnostics."""
    return ValidationError.from_exception_data(
        "Workbench",
        [
            {
                "type": PydanticCustomError(
                    error.get("type", "invalid_setting"), "Check the selected setting"
                ),
                "loc": tuple(error.get("loc") or ("configuration",)),
                "input": None,
            }
            for error in errors[:50] or [{}]
        ],
    )


def _portable(value: Any, root: Path | None = None) -> Any:
    """Reject callback content containing filesystem locations."""

    def check(item: Any) -> None:
        if isinstance(item, dict):
            for key, child in item.items():
                check(key)
                check(child)
        elif isinstance(item, list):
            for child in item:
                check(child)
        elif isinstance(item, str) and (
            (root is not None and str(root) in item)
            or re.search(r"(?:^|file://|[({<\s=:'\"])(?:/[^/\s]|[A-Za-z]:[\\/]|\.\./|~/)", item)
        ):
            raise _invalid([{"type": "unscoped_path", "loc": ["asset"]}])

    encoded = jsonable_encoder(value)
    check(encoded)
    return encoded


def _check_settings(value: Any, field: str) -> None:
    """Prevent local files from being interpreted as reviewed settings assets."""
    if isinstance(value, dict):
        for item in value.values():
            _check_settings(item, field)
    elif isinstance(value, (list, tuple)):
        for item in value:
            _check_settings(item, field)
    elif isinstance(value, (str, Path)) and value:
        try:
            path = Path(value)
            unsafe = path.is_absolute() or ".." in path.parts or path.is_file()
        except (ValueError, OSError):
            unsafe = True
        if unsafe:
            raise _invalid([{"type": "unscoped_path", "loc": [field]}])


class WorkbenchService:
    """Bind one tool to an isolated host workspace without starting FastAPI."""

    def __init__(self, root: Path, tool: ToolSpec):
        options = (
            {"isolate_failures": True}
            if "isolate_failures" in signature(discover_gui_extensions).parameters
            else {}
        )
        self.workbench = Workbench(
            GuiConfig(runs_root=root / "runs", registry_path=root / "registry.sqlite"),
            discover_gui_extensions(**options),
        )
        self.root = root.resolve()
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
        return _portable({key: data[key] for key in keys}, self.root)

    def validate(self, values: dict[str, Any]) -> tuple[BaseConfig, dict[str, Any]]:
        """Use the standalone validators, preparation callbacks and scientific review."""
        for spec in self.descriptor.settings:
            _check_settings(values.get(spec.config_field), spec.config_field)
        cfg, errors = self.workbench.validate(self.tool.section, self.tool.name, values)
        if cfg is None or errors:
            raise _invalid(errors)
        config = cfg.model_dump(mode="json")
        settings = {}
        for spec in self.descriptor.settings:
            try:
                _portable(config.get(spec.config_field), self.root)
                settings[spec.config_field] = spec.describe(config)
            except (ValueError, TypeError, ImportError) as exc:
                raise _invalid([{"type": "invalid_settings", "loc": [spec.config_field]}]) from exc
        adapter = self.descriptor.review_adapter
        try:
            review = adapter(cfg) if adapter else None
        except (ValueError, TypeError, ImportError) as exc:
            raise _invalid([{"type": "review_failed"}]) from exc
        return cfg, _portable({"settings": settings, "review": review}, self.root)

    def prepared(self, config: BaseConfig, job: Job, review: dict[str, Any]) -> None:
        """Retain reviewed settings and run producer preparation before submission."""
        values = config.model_dump(mode="json")
        values["__gui_settings_versions"] = {
            key: value["engine_version"] for key, value in review["settings"].items()
        }
        for spec in self.descriptor.settings:
            _check_settings(values.get(spec.config_field), spec.config_field)
        record_settings_versions(self.descriptor, values, job)
        job.metadata["gui_contract_version"] = self.descriptor.contract_version
        if self.descriptor.job_preparer:
            self.descriptor.job_preparer(config, job)
