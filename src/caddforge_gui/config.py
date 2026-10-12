"""Configuration handling for the GUI server."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml


@dataclass(frozen=True)
class GuiConfig:
    """Runtime configuration for the GUI server."""

    host: str = "0.0.0.0"
    port: int = 8000
    base_path: str = ""
    cors_origins: list[str] = None  # type: ignore[assignment]
    auth_mode: str = "none"
    auth_token: str | None = None
    runs_root: Path = Path("runs")
    registry_path: Path = Path("runs") / "job_registry.sqlite"

    def with_overrides(self, **kwargs: Any) -> "GuiConfig":
        data = {
            "host": self.host,
            "port": self.port,
            "base_path": self.base_path,
            "cors_origins": list(self.cors_origins or []),
            "auth_mode": self.auth_mode,
            "auth_token": self.auth_token,
            "runs_root": self.runs_root,
            "registry_path": self.registry_path,
        }
        data.update({key: value for key, value in kwargs.items() if value is not None})
        cors = data.get("cors_origins")
        if cors is None:
            data["cors_origins"] = []
        return GuiConfig(**data)


def _load_file(path: Path) -> dict[str, Any]:
    if path.suffix.lower() in {".yaml", ".yml"}:
        return yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    if path.suffix.lower() == ".json":
        return json.loads(path.read_text(encoding="utf-8"))
    raise ValueError(f"Unsupported config format: {path.suffix}")


def load_config(path: Path | None) -> GuiConfig:
    base = GuiConfig(cors_origins=[])
    if not path:
        return base
    data = _load_file(path)
    return base.with_overrides(
        host=data.get("host"),
        port=data.get("port"),
        base_path=data.get("base_path", ""),
        cors_origins=data.get("cors_origins", []),
        auth_mode=data.get("auth_mode", "none"),
        auth_token=data.get("auth_token"),
        runs_root=Path(data["runs_root"]) if data.get("runs_root") else None,
        registry_path=Path(data["registry_path"]) if data.get("registry_path") else None,
    )


def apply_env_overrides(config: GuiConfig) -> GuiConfig:
    cors_raw = os.environ.get("CADD_FORGE_GUI_CORS", "")
    cors_origins = [item.strip() for item in cors_raw.split(",") if item.strip()] if cors_raw else None
    runs_root = (
        Path(os.environ["CADD_FORGE_GUI_RUNS_ROOT"])
        if os.environ.get("CADD_FORGE_GUI_RUNS_ROOT")
        else None
    )
    registry_path = (
        Path(os.environ["CADD_FORGE_GUI_REGISTRY_PATH"])
        if os.environ.get("CADD_FORGE_GUI_REGISTRY_PATH")
        else None
    )
    if runs_root and registry_path is None:
        registry_path = runs_root / "job_registry.sqlite"
    return config.with_overrides(
        base_path=os.environ.get("CADD_FORGE_GUI_BASE_PATH"),
        auth_mode=os.environ.get("CADD_FORGE_GUI_AUTH_MODE"),
        auth_token=os.environ.get("CADD_FORGE_GUI_AUTH_TOKEN"),
        runs_root=runs_root,
        registry_path=registry_path,
        cors_origins=cors_origins,
        host=os.environ.get("CADD_FORGE_GUI_HOST"),
        port=int(os.environ["CADD_FORGE_GUI_PORT"]) if os.environ.get("CADD_FORGE_GUI_PORT") else None,
    )
