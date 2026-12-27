"""Common catalog, configuration, upload, and submission services."""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict
from pathlib import Path
from typing import Any
from uuid import uuid4

from caddforge.config import BaseConfig
from caddforge.core.execution import submit_workflow
from caddforge.core.execution_state import ExecutionUncertainError, submission_lock
from caddforge.core.filesystem import atomic_write_json, copy_verified
from caddforge.core.job import Job
from caddforge.core.job_registry import child_job_counts, get_job, query_jobs
from caddforge.core.job_restart import restart_recorded_job
from caddforge.core.lifecycle import JobPreparationError
from caddforge.core.reporting import read_progress
from caddforge.core.runtime_helpers import detect_available_backends
from caddforge.gui import GuiExtensionSpec, GuiToolSpec
from caddforge.plugins import ToolSpec, get_tool
from fastapi import APIRouter, Depends, HTTPException, Query, Request, UploadFile
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field, TypeAdapter, ValidationError, field_validator
from pydantic.fields import PydanticUndefined

from .config import GuiConfig
from .plugin_runtime import store_upload


class PreparationRequest(BaseModel):
    enabled: bool = False
    config: dict[str, Any] = Field(default_factory=dict)
    compute: dict[str, Any] | None = None


class ConfigRequest(BaseModel):
    """A complete draft expressed in the tool's existing configuration schema."""

    config: dict[str, Any] = Field(default_factory=dict)
    preparations: dict[str, dict[str, Any]] = Field(default_factory=dict, max_length=20)
    orchestration: dict[str, Any] = Field(default_factory=dict)

    @field_validator("orchestration")
    @classmethod
    def validate_orchestration(cls, value):
        from caddforge.pipeline.spec import OrchestrationConfig
        return OrchestrationConfig.model_validate(value).model_dump(mode="json", exclude_unset=True)

    @field_validator("preparations")
    @classmethod
    def validate_preparation_requests(cls, value):
        return {key: PreparationRequest.model_validate(item).model_dump() for key, item in value.items()}


class ProgressRequest(BaseModel):
    """Bounded, read-only progress lookup for the visible workspace."""

    job_ids: list[str] = Field(min_length=1, max_length=50)


class ImportRequest(BaseModel):
    """A bounded YAML or JSON configuration document."""

    document: str = Field(max_length=1024 * 1024)


def parse_configuration(document: str) -> dict[str, Any]:
    """Load a configuration mapping and bound nested YAML alias expansion."""
    import yaml

    try:
        value = yaml.safe_load(document)
        if not isinstance(value, dict) or not all(isinstance(key, str) for key in value):
            raise ValueError("Configuration must be a mapping with string field names")
        budget = 100000

        def check(node: Any, depth: int = 0) -> None:
            nonlocal budget
            budget -= 1
            if budget < 0 or depth > 50:
                raise ValueError("Configuration is too deeply nested or contains excessive aliases")
            if isinstance(node, dict):
                for item in node.values():
                    check(item, depth + 1)
            elif isinstance(node, list):
                for item in node:
                    check(item, depth + 1)

        check(value)
        return jsonable_encoder(value)
    except (ValueError, TypeError, yaml.YAMLError, RecursionError) as error:
        raise HTTPException(422, f"Invalid YAML/JSON configuration: {error}") from error


class RestartRequest(BaseModel):
    """A durable intent to retry one failed workflow as a fresh job."""

    idempotency_key: str = Field(min_length=16, max_length=200)


class FieldValidationRequest(BaseModel):
    field: str
    value: Any


class ResumeRequest(RestartRequest):
    fingerprint: str = Field(min_length=64, max_length=64)


class SubmissionRequest(ConfigRequest):
    """One durable submission intent; retries must retain its idempotency key."""

    idempotency_key: str = Field(min_length=16, max_length=200)


def record_settings_versions(descriptor: GuiToolSpec, config: dict[str, Any], job: Job) -> None:
    """Verify and persist the reviewed settings for either submission client."""
    versions = {}
    reviewed_versions = config.get("__gui_settings_versions", {})
    if not isinstance(reviewed_versions, dict) or len(reviewed_versions) > 50:
        raise ValueError("Invalid reviewed settings versions")
    for spec in descriptor.settings:
        described = spec.describe(config)
        actual = described["engine_version"]
        reviewed = reviewed_versions.get(spec.config_field)
        if reviewed is not None and reviewed != actual:
            raise ValueError("Settings version changed; review the configuration again")
        versions[spec.config_field] = actual
    if versions:
        job.metadata["settings_versions"] = versions


def _input_descriptors(extension, descriptor, tool, properties):
    """Allow a plugin to narrow the previous-job picker for a single file input."""
    providers = getattr(getattr(extension, "plugin", None), "previous_job_inputs", {}).get(
        descriptor.tool_id, {}
    )
    inputs = [asdict(port) for port in getattr(tool.plugin, "input_ports", ())]
    if set(providers) - {port["config_field"] for port in inputs}:
        raise ValueError(f"Unknown previous-job input for {descriptor.tool_id}")
    for port in inputs:
        key = port["config_field"]
        if key not in providers:
            continue
        provider = providers[key]
        if provider is False:
            port["previous_job"] = False
            continue
        endpoint = provider["endpoint"]
        if not endpoint.replace("-", "_").isidentifier():
            raise ValueError(f"Invalid previous-job endpoint for {descriptor.tool_id}:{key}")
        linked = set(provider["linked_fields"])
        if (
            linked - properties.keys()
            or linked & BaseConfig.model_fields.keys()
            or linked & descriptor.fixed_fields.keys()
        ):
            raise ValueError(f"Invalid linked fields for {descriptor.tool_id}:{key}")
        port["previous_job"] = {
            **provider,
            "endpoint": f"/api/v1/ext/{extension.plugin_id}/{endpoint}",
        }
    return inputs


class Workbench:
    """Application-scoped tool contracts and durable submission coordinator."""

    def __init__(self, config: GuiConfig, extensions: list[GuiExtensionSpec]) -> None:
        self.config = config
        self.tools: dict[str, tuple[GuiToolSpec, GuiExtensionSpec]] = {}
        self.state_root = config.runs_root.expanduser().resolve() / ".gui"
        for extension in extensions:
            for descriptor in extension.tools:
                if descriptor.tool_id in self.tools:
                    raise ValueError(f"Duplicate GUI tool: {descriptor.tool_id}")
                self.tools[descriptor.tool_id] = (descriptor, extension)
        from .pipeline_gui import pipeline_spec
        self.tools["pipeline/run"] = (pipeline_spec(), extensions[0] if extensions else None)

    def resolve(self, section: str, name: str) -> tuple[GuiToolSpec, GuiExtensionSpec, ToolSpec]:
        """Resolve only explicitly exposed tools, through the core registry."""
        identifier = f"{section}/{name}"
        entry = self.tools.get(identifier)
        if entry is None:
            raise HTTPException(404, "Tool is not exposed to the workbench")
        try:
            tool = get_tool(section, name)
        except (KeyError, ImportError) as error:
            raise HTTPException(503, f"Tool is unavailable: {error}") from error
        return entry[0], entry[1], tool

    def descriptor(self, section: str, name: str, *, include_preparations: bool = True) -> dict[str, Any]:
        """Generate defaults and schema from the model, never from examples."""
        descriptor, extension, tool = self.resolve(section, name)
        schema = tool.config_cls.model_json_schema()
        properties = schema.get("properties", {})
        distributable = any(callable(c.prepare) and callable(c.collect)
                            for c in getattr(tool.plugin, "split_contracts", ()))
        if set(descriptor.fixed_fields) - properties.keys():
            raise ValueError("Unknown fixed GUI configuration field")
        if set(descriptor.fixed_fields) & BaseConfig.model_fields.keys():
            raise ValueError("Tools cannot fix host compute or job configuration fields")
        groups = [asdict(group) for group in descriptor.groups]
        for group in groups:
            if any(key not in properties for key in group["show_when"]):
                raise ValueError("Unknown field in GUI group condition")
            for path in group["fields"]:
                if path not in properties:
                    raise ValueError(f"Unknown GUI config field {descriptor.tool_id}:{path}")
        for port in getattr(tool.plugin, "input_ports", ()):
            if port.config_field not in properties:
                raise ValueError(
                    f"Unknown GUI input field {descriptor.tool_id}:{port.config_field}"
                )
        for editor in descriptor.editors:
            if any(key not in properties for key in editor.config_fields):
                raise ValueError(f"Unknown editor config field in {descriptor.tool_id}:{editor.id}")
            if (
                not extension.frontend_dir
                or not (Path(extension.frontend_dir) / editor.module).is_file()
            ):
                raise ValueError(f"Missing editor module in {descriptor.tool_id}:{editor.module}")
        input_choices = [asdict(choice) for choice in descriptor.input_choices]
        for choice in input_choices:
            for alternative in choice["alternatives"]:
                if any(key not in properties for key in alternative["fields"]):
                    raise ValueError("Unknown input alternative field")
        for spec in descriptor.settings:
            if spec.config_field not in properties or set(spec.managed_fields) - properties.keys():
                raise ValueError("Unknown structured settings field")
            if {spec.config_field, *spec.managed_fields} & BaseConfig.model_fields.keys():
                raise ValueError("Structured settings cannot own shared compute or job fields")
        defaults = {}
        for field_name, model_field in tool.config_cls.model_fields.items():
            value = model_field.get_default(call_default_factory=True)
            if value is not PydanticUndefined:
                defaults[field_name] = jsonable_encoder(value)
        # Preset-controlled fields must remain unset until the user overrides them.
        # Apply this only to a fresh schema draft, never to imports or user edits.
        draft_defaults = getattr(getattr(extension, "plugin", None), "draft_defaults", None)
        if callable(draft_defaults):
            defaults = draft_defaults(descriptor.tool_id, defaults)
        defaults.pop("registry_path", None)
        defaults.pop("run_directory", None)
        input_editor = getattr(getattr(extension, "plugin", None), "input_editors", {}).get(
            descriptor.tool_id
        )
        if input_editor and not any(e.id == input_editor for e in descriptor.editors):
            raise ValueError(f"Unknown input editor for {descriptor.tool_id}")
        editors = []
        for editor in descriptor.editors:
            editors.append(
                {
                    **asdict(editor),
                    **({"placement": "inputs"} if editor.id == input_editor else {}),
                    "module": self.config.base_path
                    + f"/static/ext/{extension.plugin_id}/{editor.module}",
                }
            )
        from .preparations import descriptors as preparation_descriptors
        from caddforge.pipeline.spec import OrchestrationConfig
        setup_warnings = getattr(descriptor, "setup_warnings", None)
        return {
            "orchestration_schema": OrchestrationConfig.model_json_schema(),
            "tool_id": descriptor.tool_id,
            "title": descriptor.title,
            "description": descriptor.description,
            "setup_warnings": [asdict(warning) for warning in setup_warnings()] if setup_warnings else [],
            "category": descriptor.category or section,
            "icon": descriptor.icon,
            "contract_version": descriptor.contract_version,
            "schema": schema,
            "defaults": defaults,
            "groups": groups,
            "settings": [{"config_field": spec.config_field, "title": spec.title, "managed_fields": list(spec.managed_fields)} for spec in descriptor.settings],
            "input_choices": input_choices,
            "terminal_diagnostics": descriptor.terminal_diagnostics,
            "resumable": getattr(tool.plugin, "resume_spec", None) is not None,
            "preparations": preparation_descriptors(self, descriptor, tool) if include_preparations else [],
            "results": [asdict(view) for view in descriptor.results],
            "result_actions": [
                {"id": action.id, "title": action.title, "target_tool_id": action.target_tool_id}
                for action in descriptor.result_actions
            ],
            "editors": editors,
            "backends": list(descriptor.backends),
            "inputs": _input_descriptors(extension, descriptor, tool, properties),
            "outputs": [asdict(port) for port in getattr(tool.plugin, "output_ports", ())],
            "compute_fields": [
                key
                for key in BaseConfig.model_fields
                if key not in {"run_directory", "registry_path", "job_name"}
                and (key != "distribution" or distributable)
            ],
            "managed_fields": ["run_directory", "registry_path", *descriptor.fixed_fields,
                               *([] if distributable else ["distribution"])],
        }

    def validate(
        self, section: str, name: str, payload: dict[str, Any]
    ) -> tuple[BaseConfig | None, list[dict[str, Any]]]:
        """Validate the final model while retaining field-specific errors."""
        descriptor, _, tool = self.resolve(section, name)
        data = dict(payload)
        editor_state = data.pop("__gui_editor_state", {})
        data.pop("__gui_input_choices", None)
        data.pop("__gui_preparations", None)
        data.pop("__gui_orchestration", None)
        data.pop("__gui_source_job_ids", None)
        data.pop("__gui_settings_versions", None)
        for editor in descriptor.editors:
            if (
                isinstance(editor_state, dict)
                and isinstance(editor_state.get(editor.id), dict)
                and editor_state[editor.id].get("dirty")
            ):
                return None, [
                    {
                        "loc": [editor.id],
                        "msg": "Save the reviewed editor changes before submitting",
                    }
                ]
        # The service owns these fields regardless of imported YAML contents.
        data["registry_path"] = str(self.config.registry_path.expanduser().resolve())
        data["run_directory"] = None
        if descriptor.config_preparer is not None:
            try:
                data = descriptor.config_preparer(data, state_root=self.state_root)
            except ValueError as error:
                return None, [{"loc": [], "msg": str(error)}]
        for key, value in descriptor.fixed_fields.items():
            if key in data and data[key] != value:
                return None, [{"loc": [key], "msg": "This field is fixed by the selected GUI operation; use the corresponding tool or job action"}]
            data[key] = value
        try:
            validated = tool.config_cls.model_validate(data)
        except ValidationError as error:
            return None, jsonable_encoder(error.errors(include_context=False, include_url=False))
        if validated.backend not in descriptor.backends:
            return None, [{"loc": ["backend"], "msg": "Backend is not supported by this tool"}]
        if validated.distribution.enabled:
            from caddforge.core.distribution import resolve_contract
            try:
                resolve_contract(None, validated, tool=tool)
            except ValueError as error:
                return None, [{"loc": ["distribution"], "msg": str(error)}]
        return validated, []

    def _prior_intent(self, record_path: Path, fingerprint: str) -> Job | None:
        if not record_path.exists():
            return None
        record = json.loads(record_path.read_text())
        if record["fingerprint"] != fingerprint:
            raise HTTPException(409, "This submission key belongs to a different configuration")
        if record.get("phase") == "preparation_failed":
            # Core guarantees that this failure preceded all backend submission.
            return None
        if record.get("job_id"):
            job = get_job(record["job_id"], registry_path=self.config.registry_path)
            if job is not None:
                return job
        raise HTTPException(409, "Previous submission is uncertain; reconcile it before retrying")

    def _preparation_failed(
        self, path: Path, record: dict[str, Any], error: JobPreparationError
    ) -> None:
        """Record definite pre-submission failures separately from lost acknowledgements."""
        record.update(job_id=error.job.id, phase="preparation_failed", error=str(error))
        try:
            atomic_write_json(path, record)
        except OSError as persistence_error:
            raise HTTPException(
                409,
                f"{error}. Unable to save the failure acknowledgement; reconcile this intent before retrying. "
                f"Storage error: {persistence_error}",
            ) from persistence_error

    def restart(self, job: Job, key: str) -> Job:
        """Retry a workflow once, retaining the same guarantees as initial setup."""
        directory = self.state_root / "submissions" / hashlib.sha256(key.encode()).hexdigest()
        fingerprint = hashlib.sha256(f"restart:{job.id}".encode()).hexdigest()
        try:
            with submission_lock(directory):
                record_path = directory / "submission.json"
                prior = self._prior_intent(record_path, fingerprint)
                if prior is not None:
                    return prior
                entry = self.tools.get(f"{job.metadata.get('section', '')}/{job.tool_name}")
                record = {"fingerprint": fingerprint, "phase": "preparing", "source_job_id": job.id}
                atomic_write_json(record_path, record)

                def prepared(retried: Job) -> None:
                    record.update(job_id=retried.id, phase="prepared")
                    atomic_write_json(record_path, record)

                try:
                    retried = restart_recorded_job(
                        job,
                        registry_path=self.config.registry_path,
                        runs_root=self.config.runs_root,
                        local_async=job.backend == "local",
                        job_preparer=entry[0].job_preparer if entry else None,
                        prepared_job_callback=prepared,
                    )
                except JobPreparationError as error:
                    self._preparation_failed(record_path, record, error)
                    raise
                record.update(job_id=retried.id, phase="submitted")
                atomic_write_json(record_path, record)
                return retried
        except ExecutionUncertainError as error:
            raise HTTPException(409, str(error)) from error

    def submit(self, section: str, name: str, payload: SubmissionRequest) -> Job:
        """Submit once, preserving uncertain attempts instead of duplicating work."""
        descriptor, _, tool = self.resolve(section, name)
        identity = hashlib.sha256(payload.idempotency_key.encode()).hexdigest()
        directory = self.state_root / "submissions" / identity
        fingerprint = hashlib.sha256(
            json.dumps(
                {"tool": descriptor.tool_id, "config": payload.config, "preparations": payload.preparations, "orchestration": payload.orchestration},
                sort_keys=True,
                separators=(",", ":"),
                allow_nan=False,
            ).encode()
        ).hexdigest()
        try:
            with submission_lock(directory):
                record_path = directory / "submission.json"
                prior = self._prior_intent(record_path, fingerprint)
                if prior is not None:
                    return prior
                cfg, errors = self.validate(section, name, payload.config)
                if errors:
                    raise HTTPException(422, {"errors": errors})
                from . import preparations
                prepared_stages, errors = preparations.validate(self, section, name, cfg, payload.preparations)
                if errors:
                    raise HTTPException(422, {"errors": errors})
                availability = detect_available_backends()
                if cfg.backend not in availability["available"]:
                    raise HTTPException(
                        422,
                        {
                            "errors": [
                                {
                                    "loc": ["backend"],
                                    "msg": availability["details"]
                                    .get(cfg.backend, {})
                                    .get("reason")
                                    or "Backend unavailable",
                                }
                            ]
                        },
                    )
                record = {
                    "fingerprint": fingerprint,
                    "tool_id": descriptor.tool_id,
                    "phase": "preparing",
                }
                atomic_write_json(record_path, record)
                combined = bool(prepared_stages)
                if combined:
                    cfg, workflow = preparations.compile_workflow(self, section, name, cfg, prepared_stages)
                    from caddforge.pipeline.spec import OrchestrationConfig
                    cfg.pipeline.orchestration = OrchestrationConfig.model_validate(payload.orchestration)
                else:
                    workflow = tool.workflow_cls(cfg)

                def prepared(job: Job) -> None:
                    job.tool_name = "run" if combined else name
                    job.metadata["section"] = "pipeline" if combined else section
                    job.metadata["gui_contract_version"] = descriptor.contract_version
                    source_ids = payload.config.get("__gui_source_job_ids", [])
                    if not isinstance(source_ids, list) or len(source_ids) > 50:
                        raise ValueError("Invalid source provenance")
                    from caddforge.core.job_provenance import merge_source_job_ids

                    job.metadata["source_job_ids"] = merge_source_job_ids(
                        job.metadata.get("source_job_ids"), source_ids
                    )
                    record_settings_versions(descriptor, payload.config, job)
                    if combined:
                        preparations.retain_inputs(self, cfg, job)
                    else:
                        self._retain_uploads(cfg, job)
                        self._retain_sources(cfg, job, source_ids=source_ids)
                    if not combined and descriptor.job_preparer is not None:
                        descriptor.job_preparer(cfg, job)
                    workflow.config = cfg
                    record.update(job_id=job.id, phase="prepared")
                    atomic_write_json(record_path, record)

                try:
                    job = submit_workflow(
                        workflow,
                        cfg,
                        backend_name=cfg.backend,
                        runs_root=self.config.runs_root,
                        registry_path=self.config.registry_path,
                        local_async=cfg.backend == "local",
                        input_ports=() if combined else tuple(getattr(tool.plugin, "input_ports", ())),
                        prepared_job_callback=prepared,
                        defer_submission=True,
                    )
                except JobPreparationError as error:
                    self._preparation_failed(record_path, record, error)
                    raise HTTPException(409, str(error)) from error
                record.update(job_id=job.id, phase="submitted")
                atomic_write_json(record_path, record)
                return job
        except ExecutionUncertainError as error:
            raise HTTPException(409, str(error)) from error

    def _retain_sources(self, cfg: BaseModel, job: Job, *, source_ids: list[str] | None = None) -> None:
        """Retain explicit draft inputs; provenance alone never requests a file copy."""
        from caddforge.core.job_restart import rebase_restart_bound_paths

        for identifier in (
            source_ids if source_ids is not None else job.metadata.get("source_job_ids", [])
        ):
            source = get_job(identifier, registry_path=self.config.registry_path)
            if (
                source is None
                or not source.run_directory
                or not Path(source.run_directory)
                .resolve()
                .is_relative_to(self.config.runs_root.resolve())
            ):
                raise ValueError("Source job is outside the workspace or unavailable")
            rebase_restart_bound_paths(
                cfg,
                old_run_dir=Path(source.run_directory),
                new_run_dir=Path(job.run_directory) / "retained-sources" / identifier,
            )

    def _retain_uploads(self, cfg: BaseModel, job: Job) -> None:
        """Copy staged uploads into the job using verified shared copy helpers."""
        staging = (self.state_root / "uploads").resolve()
        destination = Path(job.run_directory) / "uploads"

        def retain(value: Any) -> Any:
            if isinstance(value, Path):
                resolved = value.expanduser().resolve()
                if staging in resolved.parents and resolved.is_file():
                    # Include the upload identity to retain duplicate basenames.
                    target = destination / resolved.parent.name / resolved.name
                    copy_verified(resolved, target)
                    return target.resolve()
            elif isinstance(value, BaseModel):
                for key in type(value).model_fields:
                    setattr(value, key, retain(getattr(value, key)))
            elif isinstance(value, list):
                return [retain(item) for item in value]
            elif isinstance(value, tuple):
                return tuple(retain(item) for item in value)
            elif isinstance(value, dict):
                return {key: retain(item) for key, item in value.items()}
            return value

        retain(cfg)


def create_workbench_router(workbench: Workbench, auth: Any) -> APIRouter:
    """Create host-owned endpoints shared by all exposed tool plugins."""
    router = APIRouter(prefix="/api/v1", dependencies=[Depends(auth)])

    # Progress changes independently of registry status; cache only small visible-job snapshots.
    import threading
    import time
    from collections import OrderedDict

    cache = OrderedDict()
    cache_lock = threading.Lock()

    @router.post("/jobs/progress")
    def progress(payload: ProgressRequest) -> dict[str, Any]:
        from caddforge.core.reporting import read_progress

        from .serialization import finite_json

        items = {}
        for identifier in dict.fromkeys(payload.job_ids):
            job = get_job(identifier, registry_path=workbench.config.registry_path)
            if job is None:
                items[identifier] = {"progress": None, "children": {}, "active": False}
                continue
            key = (identifier, job.metadata.get("attempt_id"), job.status.value)
            with cache_lock:
                hit = cache.get(key)
            if hit and time.monotonic() - hit[0] < 5:
                items[identifier] = hit[1]
                continue
            children = child_job_counts(job, registry_path=workbench.config.registry_path)
            registered_active = bool(children.get("PENDING", 0) + children.get("RUNNING", 0))
            snapshot = read_progress(job)
            task_label = "Tasks"
            if not children and snapshot:
                children = dict(snapshot.get("task_counts", {}))
                if job.status.value not in {"PENDING", "RUNNING"}:
                    children["INTERRUPTED"] = children.pop("RUNNING", 0)
                    children["NOT_RUN"] = children.pop("PENDING", 0)
                task_label = snapshot.get("task_label", "Tasks")
            item = {
                "progress": snapshot,
                "children": children,
                "task_label": task_label,
                "reused_tasks": job.metadata.get("reused_edges", 0),
                "active": job.status.value in {"PENDING", "RUNNING"} or registered_active,
            }
            items[identifier] = item
            with cache_lock:
                cache[key] = (time.monotonic(), item)
                cache.move_to_end(key)
                while len(cache) > 1000:
                    cache.popitem(last=False)
        return finite_json({"items": items, "poll_interval_seconds": 5})

    @router.get("/gui/tools")
    def catalog() -> dict[str, Any]:
        items = []
        for descriptor, _ in workbench.tools.values():
            if not descriptor.catalog_visible:
                continue
            items.append(
                {
                    key: value
                    for key, value in asdict(descriptor).items()
                    if key
                    not in {
                        "result_actions",
                        "settings",
                        "setup_warnings",
                        "preparations",
                        "analysis_adapter",
                        "config_preparer",
                        "review_adapter",
                        "job_preparer",
                        "groups",
                        "editors",
                    }
                }
            )
        return {"items": items}

    @router.get("/gui/backends")
    def backends() -> dict[str, Any]:
        return detect_available_backends()

    @router.get("/gui/artifacts")
    def input_artifacts(
        kind: str = "file", search: str = "", limit: int = Query(200, ge=1, le=500)
    ) -> dict[str, Any]:
        """Offer compatible committed output ports from recent completed jobs."""
        from caddforge.core.execution import load_result_for_job
        from caddforge.core.job_registry import initialize_registry

        initialize_registry(workbench.config.registry_path)
        jobs, _ = query_jobs(
            registry_path=workbench.config.registry_path, statuses=["COMPLETED"], limit=100
        )
        items = []
        for job in jobs:
            entry = workbench.tools.get(f"{job.metadata.get('section', '')}/{job.tool_name}")
            if entry is None:
                continue
            try:
                _, _, tool = workbench.resolve(*entry[0].tool_id.split("/"))
                result = load_result_for_job(job)
                if result is None:
                    continue
                for port in getattr(tool.plugin, "output_ports", ()):
                    port_kind = getattr(port.kind, "value", port.kind)
                    path = result.paths.get(port.result_path_key)
                    compatible = (
                        kind == "file"
                        or kind == port_kind
                        or (
                            kind == "molecule_collection"
                            and port_kind == "pose_collection"
                            and port.path_collection_column
                        )
                    )
                    if not path or not compatible:
                        continue
                    from caddforge.core.artifacts import iter_manifest_paths

                    root = Path(job.run_directory).resolve()
                    concrete = Path(path)
                    concrete = (concrete if concrete.is_absolute() else root / concrete).resolve()
                    candidates = (
                        iter_manifest_paths(concrete, port.path_collection_column)
                        if port.path_collection_column
                        else [concrete]
                    )
                    for candidate in candidates:
                        candidate = candidate.resolve()
                        label = f"{job.metadata.get('job_name') or job.id} / {port.name} / {candidate.name}"
                        if (
                            root not in candidate.parents
                            or not candidate.is_file()
                            or search.casefold() not in label.casefold()
                        ):
                            continue
                        items.append(
                            {
                                "id": f"{job.id}:{port.name}:{candidate}",
                                "label": label,
                                "path": str(candidate),
                                "kind": port_kind,
                            }
                        )
                        if len(items) >= limit:
                            return {"items": items, "truncated": True}
            except (ValueError, KeyError, OSError):
                continue
        return {"items": items}

    @router.get("/gui/tools/{section}/{name}")
    def tool_descriptor(section: str, name: str) -> dict[str, Any]:
        return workbench.descriptor(section, name)

    @router.post("/gui/tools/{section}/{name}/import")
    def import_configuration(section: str, name: str, payload: ImportRequest) -> dict[str, Any]:
        _, _, tool = workbench.resolve(section, name)
        data = parse_configuration(payload.document)
        unknown = set(data) - set(tool.config_cls.model_fields)
        if unknown:
            raise HTTPException(422, "Unknown configuration fields: " + ", ".join(sorted(unknown)))
        data.pop("registry_path", None)
        data.pop("run_directory", None)
        return {"config": data}

    @router.post("/gui/tools/{section}/{name}/validate")
    def validate(section: str, name: str, payload: ConfigRequest) -> dict[str, Any]:
        cfg, errors = workbench.validate(section, name, payload.config)
        prepared = []
        if cfg is not None:
            from .preparations import validate as validate_preparations
            prepared, issues = validate_preparations(workbench, section, name, cfg, payload.preparations)
            errors.extend(issues)
        return {
            "valid": not errors,
            "errors": errors,
            "config": cfg.model_dump(mode="json") if cfg is not None else None,
            "review": workbench.resolve(section, name)[0].review_adapter(cfg) if cfg is not None and workbench.resolve(section, name)[0].review_adapter else None,
            "preparations": {spec.id: {"enabled": True, "config": prep.model_dump(mode="json"), "compute": payload.preparations[spec.id].get("compute")} for spec, prep, _ in prepared},
            "preparation_review": [{"title": spec.title, "tool_id": spec.tool_id, "config": prep.model_dump(mode="json"), "compute_inherited": not payload.preparations[spec.id].get("compute")} for spec, prep, _ in prepared],
        }

    @router.post("/gui/tools/{section}/{name}/preparation-options")
    def preparation_options(section: str, name: str, payload: ConfigRequest):
        from .preparations import options
        return {"items": options(workbench, section, name, payload.config)}

    @router.post("/gui/tools/{section}/{name}/settings/{field}")
    def structured_settings(section: str, name: str, field: str, payload: ConfigRequest):
        descriptor, _, _ = workbench.resolve(section, name)
        spec = next((spec for spec in descriptor.settings if spec.config_field == field), None)
        if spec is None:
            raise HTTPException(404, "Unknown structured settings field")
        try:
            return jsonable_encoder(spec.describe(payload.config))
        except (ValueError, TypeError, ImportError) as error:
            raise HTTPException(422, str(error)) from error

    @router.post("/gui/tools/{section}/{name}/validate-field")
    def validate_field(section: str, name: str, payload: FieldValidationRequest):
        descriptor, _, tool = workbench.resolve(section, name)
        if (
            payload.field not in tool.config_cls.model_fields
            or payload.field in BaseConfig.model_fields
            or payload.field in descriptor.fixed_fields
        ):
            raise HTTPException(422, "Unknown editable scientific field")
        try:
            field = tool.config_cls.model_fields[payload.field]
            value = TypeAdapter(field.rebuild_annotation()).validate_python(payload.value)
            return {"valid": True, "value": jsonable_encoder(value), "errors": []}
        except ValidationError as error:
            errors = error.errors(include_context=False, include_url=False)
            for item in errors:
                item["loc"] = [payload.field, *item["loc"]]
            return {"valid": False, "errors": jsonable_encoder(errors)}

    @router.post("/gui/tools/{section}/{name}/submit")
    def submit(section: str, name: str, payload: SubmissionRequest) -> dict[str, Any]:
        from .app import _job_to_summary

        return {"item": _job_to_summary(workbench.submit(section, name, payload))}

    @router.post("/gui/uploads")
    async def upload(request: Request) -> dict[str, Any]:
        form = await request.form()
        incoming = form.get("file")
        if not isinstance(incoming, UploadFile) and not hasattr(incoming, "filename"):
            raise HTTPException(422, "A file is required")
        identifier = uuid4().hex
        target = workbench.state_root / "uploads" / identifier
        target.mkdir(parents=True, exist_ok=True)
        # User filenames are labels, not authorized path components.
        incoming.filename = Path(str(incoming.filename or "upload.bin").replace("\\", "/")).name
        path = await store_upload(incoming, target)
        return {
            "asset_id": identifier,
            "name": path.name,
            "path": str(path.resolve()),
            "size_bytes": path.stat().st_size,
        }

    @router.get("/jobs/{job_id}/configuration")
    def job_configuration(job_id: str) -> dict[str, Any]:
        job = get_job(job_id, registry_path=workbench.config.registry_path)
        if job is None or job.run_directory is None:
            raise HTTPException(404, "Job or configuration not found")
        root = Path(job.run_directory)
        for filename in ("config.json", "config.yaml"):
            path = root / filename
            if path.is_file():
                import yaml

                data = (
                    json.loads(path.read_text())
                    if filename.endswith("json")
                    else yaml.safe_load(path.read_text())
                )
                if job.metadata.get("job_kind") == "pipeline" and data.get("source_tool_id"):
                    from .preparations import configuration_draft
                    return configuration_draft(workbench, data, job)
                return {
                    "tool_id": f"{job.metadata.get('section', '')}/{job.tool_name}",
                    "config": data,
                }
        raise HTTPException(404, "Recorded configuration not found")

    @router.get("/jobs/{job_id}/tasks")
    def job_tasks(
        job_id: str, limit: int = Query(50, ge=1, le=500), offset: int = Query(0, ge=0)
    ) -> dict[str, Any]:
        from .app import _job_to_summary

        job = get_job(job_id, registry_path=workbench.config.registry_path)
        if job is None:
            raise HTTPException(404, "Job not found")
        children, total = query_jobs(
            registry_path=workbench.config.registry_path,
            parent_job_id=job.id,
            limit=limit,
            offset=offset,
            sort="oldest",
        )
        if total == 0:
            identifiers = job.metadata.get("child_job_ids", [])
            total = len(identifiers)
            children = [
                get_job(str(identifier), registry_path=workbench.config.registry_path)
                for identifier in identifiers[offset : offset + limit]
            ]
        return {
            "items": [
                {**_job_to_summary(child, include_metadata=False), "progress": read_progress(child)}
                for child in children
                if child is not None
            ],
            "total": total,
            "limit": limit,
            "offset": offset,
            "status_counts": child_job_counts(
                job, registry_path=workbench.config.registry_path, include_descendants=True
            ),
            "job_id": job.id,
        }

    return router
