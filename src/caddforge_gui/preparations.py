"""Host-owned optional preparation, compiled into the core pipeline contract."""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import TYPE_CHECKING, Any

from caddforge.config import BaseConfig
from caddforge.core import Job, JobStatus, Result
from caddforge.core.filesystem import file_sha256
from caddforge.core.tool import ToolSpec
from caddforge.gui import GuiPreparationSpec, GuiToolSpec
from caddforge.pipeline import PipelineRunConfig, PipelineSpec, PipelineWorkflow
from fastapi import HTTPException

if TYPE_CHECKING:
    from .workbench import Workbench

Preparation = tuple[GuiPreparationSpec, BaseConfig, ToolSpec]


def descriptors(
    workbench: Workbench, descriptor: GuiToolSpec, tool: ToolSpec
) -> list[dict[str, Any]]:
    result = []
    inputs = {p.name: p for p in getattr(tool.plugin, "input_ports", ())}
    for spec in descriptor.preparations:
        if spec.target_input not in inputs:
            raise ValueError("Preparation references an unknown consumer port")
        item = {
            "id": spec.id,
            "title": spec.title,
            "tool_id": spec.tool_id,
            "target_field": inputs[spec.target_input].config_field,
            "available": spec.tool_id in workbench.tools,
        }
        if item["available"]:
            section, name = spec.tool_id.split("/")
            provider = workbench.descriptor(section, name, include_preparations=False)
            provider_port = next(
                (p for p in provider["inputs"] if p["name"] == spec.provider_input), None
            )
            if (
                provider_port is None
                or set(spec.output_bindings) - {p["name"] for p in provider["outputs"]}
                or set(spec.output_bindings.values()) - inputs.keys()
            ):
                raise ValueError("Preparation has invalid artifact bindings")
            item.update(provider=provider, provider_input_field=provider_port["config_field"])
        else:
            item["reason"] = "Install and expose the preparation tool to enable this option"
        result.append(item)
    return result


def options(
    workbench: Workbench, section: str, name: str, config: dict[str, Any]
) -> list[dict[str, Any]]:
    descriptor, _, tool = workbench.resolve(section, name)
    ports = {p.name: p for p in tool.plugin.input_ports}
    return [
        {
            "id": spec.id,
            "reasons": spec.compatibility(config) if spec.compatibility else [],
            "input_present": bool(config.get(ports[spec.target_input].config_field)),
            "suggested": spec.defaults(config) if spec.defaults else {},
        }
        for spec in descriptor.preparations
    ]


def validate(
    workbench: Workbench,
    section: str,
    name: str,
    main: BaseConfig,
    requests: dict[str, dict[str, Any]],
) -> tuple[list[Preparation], list[dict[str, Any]]]:
    descriptor, _, tool = workbench.resolve(section, name)
    definitions = {spec.id: spec for spec in descriptor.preparations}
    enabled = {key: value for key, value in requests.items() if value.get("enabled")}
    if len(enabled) > 1:
        return [], [{"loc": ["preparations"], "msg": "Select preparation for one structure input"}]
    prepared, errors = [], []
    ports = {p.name: p for p in tool.plugin.input_ports}
    data = main.model_dump(mode="json")
    for identity, request in enabled.items():
        spec = definitions.get(identity)
        if spec is None or spec.tool_id not in workbench.tools:
            errors.append({"loc": ["preparations", identity], "msg": "Preparation is unavailable"})
            continue
        blockers = spec.compatibility(data) if spec.compatibility else []
        if blockers:
            errors.extend(
                {"loc": ["preparations", identity], "msg": message} for message in blockers
            )
            continue
        provider_desc, _, provider_tool = workbench.resolve(*spec.tool_id.split("/"))
        input_field = next(
            p.config_field
            for p in provider_tool.plugin.input_ports
            if p.name == spec.provider_input
        )
        config = dict(request.get("config", {}))
        config = {k: v for k, v in config.items() if k not in BaseConfig.model_fields}
        overrides = request.get("compute") or {}
        forbidden = set(overrides) - (
            set(BaseConfig.model_fields)
            - {"run_directory", "registry_path", "job_name", "export_results"}
        )
        if forbidden:
            errors.append(
                {
                    "loc": ["preparations", identity, "compute"],
                    "msg": "Only shared compute fields may be overridden",
                }
            )
            continue
        config.update({k: v for k, v in data.items() if k in BaseConfig.model_fields})
        config.update(overrides)
        config[input_field] = data.get(ports[spec.target_input].config_field)
        cfg, issues = workbench.validate(*spec.tool_id.split("/"), config)
        errors.extend(
            {**issue, "loc": ["preparations", identity, *issue["loc"]]} for issue in issues
        )
        if cfg is not None:
            from caddforge.core.runtime_helpers import detect_available_backends

            if cfg.backend not in detect_available_backends()["available"]:
                errors.append(
                    {
                        "loc": ["preparations", identity, "compute", "backend"],
                        "msg": "Preparation backend is unavailable",
                    }
                )
            prepared.append((spec, cfg, provider_tool))
    return prepared, errors


def compile_workflow(
    workbench: Workbench, section: str, name: str, main: BaseConfig, prepared: list[Preparation]
) -> tuple[PipelineRunConfig, PipelineWorkflow]:
    descriptor, _, tool = workbench.resolve(section, name)
    spec, prep, provider = prepared[0]
    provider_outputs = {p.name: p for p in provider.plugin.output_ports}
    stages = [
        {
            "id": "prepare",
            "tool": spec.tool_id,
            "config": prep.model_dump(mode="json"),
            "outputs": {
                alias: {"path": port.result_path_key, "kind": port.kind, "required": port.required or alias in spec.output_bindings}
                for alias, port in provider_outputs.items()
                if alias != "output_dir"
            },
        },
        {
            "id": "calculate",
            "tool": descriptor.tool_id,
            "config": main.model_dump(mode="json"),
            "inputs": {
                target: f"prepare.{source}" for source, target in spec.output_bindings.items()
            },
        },
    ]
    cfg = PipelineRunConfig(
        pipeline=PipelineSpec.model_validate({"name": descriptor.title, "stages": stages}),
        primary_stage="calculate",
        source_tool_id=descriptor.tool_id,
        job_name=main.job_name or f"{descriptor.title} with preparation",
        registry_path=workbench.config.registry_path,
        export_results=main.export_results,
    )
    return cfg, PipelineWorkflow(cfg)


def configuration_draft(
    workbench: Workbench, data: dict[str, Any], job: Job | None = None
) -> dict[str, Any]:
    """Reconstruct the original setup, retaining preparation rather than cloning internals."""
    stages = {s["id"]: s for s in data["pipeline"]["stages"]}
    identifier = data.get("source_tool_id") or stages["calculate"]["tool"]
    descriptor, _, _ = workbench.resolve(*identifier.split("/"))
    calculation = dict(stages["calculate"]["config"])
    for spec in descriptor.preparations:
        if (
            spec.tool_id == stages["prepare"]["tool"]
            and {v: f"prepare.{k}" for k, v in spec.output_bindings.items()}
            == stages["calculate"]["inputs"]
        ):
            prep = dict(stages["prepare"]["config"])
            compute = {
                k: v
                for k, v in prep.items()
                if k in BaseConfig.model_fields
                and k not in {"run_directory", "registry_path", "job_name", "export_results"}
            }
            inherited = all(calculation.get(k) == v for k, v in compute.items())
            calculation["__gui_preparations"] = {
                spec.id: {
                    "enabled": True,
                    "config": prep,
                    "compute": None if inherited else compute,
                }
            }
            calculation["export_results"] = data.get("export_results", False)
            if job is not None:
                calculation["__gui_source_job_ids"] = [job.id]
            return {"tool_id": identifier, "config": calculation}
    raise ValueError("The original preparation contract is unavailable")


def retain_inputs(workbench: Workbench, config: PipelineRunConfig, job: Job) -> None:
    """Revalidate typed stage models so shared upload retention can find every Path."""
    for stage in config.pipeline.stages:
        descriptor, _, tool = workbench.resolve(*stage.tool.split("/"))
        typed = tool.config_cls.model_validate(stage.config)
        workbench._retain_uploads(typed, job)
        workbench._retain_sources(typed, job)
        if descriptor.job_preparer is not None:
            import copy

            descriptor.job_preparer(typed, copy.deepcopy(job))
        stage.config = typed.model_dump(mode="json")


def result_actions(
    workbench: Workbench, provider: str
) -> dict[str, tuple[str, GuiToolSpec, GuiPreparationSpec]]:
    actions = {}
    for identifier, (descriptor, _) in workbench.tools.items():
        for spec in descriptor.preparations:
            if spec.tool_id == provider:
                key = (
                    "prepared-"
                    + hashlib.sha256(f"{identifier}:{spec.id}".encode()).hexdigest()[:16]
                )
                actions[key] = (identifier, descriptor, spec)
    return actions


def result_draft(workbench: Workbench, job: Job, result: Result, action_id: str) -> dict[str, Any]:
    provider = f"{job.metadata.get('section', '')}/{job.tool_name}"
    action = result_actions(workbench, provider).get(action_id)
    if not action:
        raise HTTPException(404, "Unknown preparation result action")
    if job.status != JobStatus.COMPLETED or result.status != JobStatus.COMPLETED:
        raise HTTPException(409, "A verified successful preparation is required")
    identifier, descriptor, spec = action
    _, _, producer = workbench.resolve(*provider.split("/"))
    _, _, target = workbench.resolve(*identifier.split("/"))
    outputs = {p.name: p for p in producer.plugin.output_ports}
    inputs = {p.name: p for p in target.plugin.input_ports}
    draft = {"__gui_source_job_ids": [job.id]}
    for source, destination in spec.output_bindings.items():
        path = Path(result.paths[outputs[source].result_path_key]).resolve()
        if not path.is_relative_to(Path(job.run_directory).resolve()) or not path.is_file():
            raise ValueError("Prepared output is unavailable or outside its job")
        expected = result.extra.get("artifact_sha256", {}).get(outputs[source].result_path_key)
        if not expected or file_sha256(path) != expected:
            raise ValueError(
                "Prepared artifact verification is missing or changed. Re-run Fix Structure before automatic reuse"
            )
        draft[inputs[destination].config_field] = str(path)
    return {"tool_id": identifier, "config": draft}
