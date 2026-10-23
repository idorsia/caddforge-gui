# Exposing a tool to the scientific workbench

This is the contract for new GUI tools. It is implemented by the host and the docking,
OpenBPMD and OpenFE extensions. The workbench is unreleased source work following GUI
0.6.0 and core 0.23.0; it requires these coordinated source changes. Installing the
previous public releases alone does not supply this contract. No package versions or
release tags have been changed as part of this redesign.

## Ownership and registration

A tool continues to register its configuration, workflow, input ports and output ports
with `caddforge.tools`. Add a `GuiToolSpec` to the `tools` tuple on its existing GUI
extension, registered with `caddforge.gui_extensions`. Core owns the small, immutable
Python metadata classes; the GUI owns rendering and interaction. Core never imports
scientific packages to implement a GUI.

```python
from caddforge.gui import GuiToolSpec, GuiFieldGroup, GuiResultView

class ExampleGuiExtension:
    plugin_id = "example"
    display_name = "Example methods"
    api_version = "v1"
    ui_compat_version = "1"  # Existing extension-loader compatibility
    nav_items = []
    remote_modules = []
    router = None
    frontend_dir = None
    remote_entry = None
    tools = (
        GuiToolSpec(
            tool_id="example/calculation",  # Exactly the installed section/name
            title="Example calculation",
            description="Describe the scientific purpose in one sentence.",
            category="Example methods",
            groups=(
                GuiFieldGroup("Structures", ("molecules",), step="inputs"),
                GuiFieldGroup("Protocol", ("temperature", "replicas")),
            ),
            results=(GuiResultView("metrics"),),
        ),
    )
```

```toml
[project.entry-points."caddforge.gui_extensions"]
example = "example_package.gui_extension:ExampleGuiExtension"
```

For a normal tool, no custom form, submit endpoint, job list, backend panel, log
follower, molecular renderer, or React dependency is needed. Existing extension pages
remain available through the [legacy runtime](plugin-gui-legacy.md); new tools use the
host-owned flow.

## Configuration and setup

Every tool uses **Inputs → Method → Compute → Review**. File inputs come from its
existing `InputPort.config_field`; nested paths use `runtime_selector`, including
selectors such as `complexes[].protein_pdb`. Artifact kinds drive the compatible
previous-job output picker. Exact paths remain visible. Files can also be uploaded
or selected by server path. Uploads are copied into the registered job before execution.

The host generates controls from `config_cls.model_json_schema()` and obtains actual
model defaults, including factories. Required fields without defaults stay empty.
Examples and CLI templates are not defaults. All fields remain accessible, including
inherited backend fields, nested objects, lists, dictionaries, nullable values, and
explicit `false` and `0`. Free-form dictionaries use a JSON editor that blocks
continuation while its value is invalid. The server validates using the original
Pydantic model and returns field locations; client controls are presentation aids.

Groups contain top-level config field names and must reference real fields. Use
`step="inputs"` to arrange input fields; `advanced=True` hides auxiliary inputs in an
expander. Unassigned method fields appear in advanced settings automatically. Do not
copy field definitions, validators, defaults, or Slurm settings into GUI metadata.

Workflow preparation should call the shared
`caddforge.core.execution.default_run_directory(Path("runs"), job_id)` helper when
`config.run_directory` is unset. Core scopes the caller's configured runs root during
preparation, so CLI and GUI jobs both use the real `YYYY-MM-DD/<job-id>` directory
without first writing to an unrelated default directory.

The host owns `registry_path` and `run_directory`; imported values cannot redirect
execution. Backend controls are shared across tools and use actual availability.
GPU/memory requests remain scheduler options, for example `--gres=gpu:1` and
`--mem=32G`, rather than invented configuration fields. Browser drafts are isolated by
base path and tool; compute profiles are browser preferences. Draft submission keys
survive reloads. Repeated submission with the same key and configuration returns the
same job. Uncertain submissions are retained for reconciliation, not automatically
resubmitted. An edited configuration creates a new submission intent.

## Specialized steps

Use `GuiEditorSpec` only for interactions that cannot be represented by a configuration
form, such as the RBFE network. Specialized editors extend the common flow between
Inputs and Method; they do not replace compute, review, validation, submission, or job
monitoring. Editor IDs cannot shadow standard steps. Modules are relative JavaScript
assets in the extension's `frontend_dir`.

```python
GuiEditorSpec("network", "Network", "workbench_network.js",
              config_fields=("existing_network_path",))
```

```js
export function mount(host, context) {
  // context.config: current draft
  // context.onChange(patch): update and persist draft fields
  // context.apiGet / apiPost: base-path-aware, authenticated services
  // context.errors: model validation errors
  // context.signal: aborted when this editor unmounts
  // context.ui: shared plugin_uikit.js primitives
  // context.setBusy(boolean): balance each asynchronous operation
  // context.setDirty(boolean): reviewed editor changes require saving
  return {
    update(nextContext) { context = nextContext; },
    dispose() { /* abort work, release listeners and owned resources */ },
  };
}
```

Retain an unsaved editor draft locally if a user leaves the step. The reserved
`__gui_editor_state` draft field carries dirty flags; it is checked and stripped before
model validation and never reaches scientific configuration. Clear the flag only when
a validated scientific artifact has been saved and attached to the draft. Do not turn
pan/zoom or table selection into scientific config fields.

Editor contexts also supply `draftId`, a stable browser draft identity. Namespace
editor draft storage by this ID so importing or cloning another configuration cannot
restore an unrelated unsaved network.

Scientific planning, atom mapping, edge scoring and input preparation stay in the
plugin. RBFE reuses its existing planner and network serialization; the saved reviewed
network is the authoritative execution input. `job_preparer(config, job)` may retain
and rewrite scientific input references into the already registered job, before the
shared submission helper persists the final config. It must not submit jobs itself.
`config_preparer(data, state_root=...)` is an optional deterministic normalization hook;
it runs during validation and must not perform expensive science or submit work.

## Results and molecular scenes

Write canonical `Result` objects and declare scientific artifacts through `OutputPort`
and `Result.paths`. A `GuiResultView` describes a capability: metrics, table, poses,
images, or network. Tables and images can be rendered directly from a `path_key`, without an adapter.
Use `columns=(GuiResultColumn("score", "Score", type="number", unit="kcal/mol"),)`
on a table view to declare numeric meaning and units. Undeclared CSV columns are
rendered as strings; the host never guesses units or numerical semantics. A normalized
pose manifest can also be exposed directly this way. Network formats require a
scientific adapter to return the normalized topology described below.

A plugin may supply `analysis_adapter(job, result) -> dict` to
normalize its scientific output. It must read committed results; it must not start
analysis jobs or change execution status. The host checks commit evidence before
invoking adapters. Scalar metrics default to `Result.metrics`; missing or non-finite
measurements appear as unavailable, never zero.

Adapter source dictionary:

| Key | Contract |
| --- | --- |
| `kind` | `metrics`, `table`, `poses`, or `network` |
| `table_path` | CSV artifact within the recorded job directory |
| `columns` | List of `{key, label, type: "string" or "number", unit?, ascending?}` |
| `metrics` | Optional replacement metric dictionary |
| `warnings` | Actionable strings explaining incomplete or legacy data |
| `images` | `{path, label}` records for existing PNG/JPEG/WebP artifacts |
| `network` | Bounded `{nodes: [{id, smiles, charge}], edges: [{id, source, target, kind, scores}]}` |

The host indexes CSV rows in SQLite and pages, searches, and sorts them on the server.
Numeric columns must be declared numeric. Rows need stable unique `pose_id` values
(for generic tables the host can provide ordinal row IDs). Molecular manifests use:

| Field | Meaning |
| --- | --- |
| `pose_id` | Stable unique pose identity; selection is never a table row offset |
| `ligand_id`, `ligand` | Stable ligand identity and display label |
| `pose_rank` | Producer's rank **within a ligand**; never a global ranking |
| `pose_file` | Exact chemistry-preserving SDF artifact in the job |
| `source_record_index` | Exact **one-based** SDF record index |
| `receptor_file` | Exact corresponding receptor, including its flexible state |
| `complex_file` | Optional recorded assembled complex |
| `coordinate_frame` | Scientific coordinate provenance |
| `scene_error` | Why an exact scene or receptor is unavailable |

Pose-level values belong to the actual pose. A ligand's best score must not be copied
to every pose. Never pick the first SDF record, guess a receptor from filenames, assign
bonds from atom distances, or silently align a ligand. Flexible docking requires its
per-pose receptor; show a clearly labelled ligand-only view when it is unavailable.
Ambiguous legacy mappings remain unavailable. Docking's `pose_manifest.py` is the
reference producer and adapter. It is not imported into core or the GUI host.

The host serves job-scoped structure resources, selects the exact SDF record, handles
authorization and base paths, and loads the locally bundled Mol* viewer. Scene changes
are serialized and stale loads are masked. The original SDF chemistry and coordinates
are preserved. Viewer measurements use Mol* controls. No invented contact annotations
are displayed. Resource consumers must release viewers, observers and object URLs.
The shared viewer combines ligand and matched receptor models for display so native
ligand focus can show surrounding receptor residues. Preserve model identities,
coordinates and bonds when combining; do not convert the SDF ligand to PDB or load
unrelated receptor states. Viewer canvas and controls follow the host theme, with
dark as the default and explicit light preferences retained.


## Mandatory logging and progress reporting

Every GUI-exposed tool must use core `JobReporting`, `worker_logging` and
`StageProgress`; the same records must be available in the GUI and through
`caddforge logs <job_id>` (including `--follow`). Scientific protocols supply stages
and trustworthy counters; core owns formatting, heartbeat, persistence and discovery.

The canonical `results/progress.json` uses schema version 2: job/attempt/session and
stage-instance identity, UTC update/advancement timestamps, stage status and summary,
optional current/total/unit/percent, elapsed time, measured rate and stage-scoped ETA
or an explicit unavailable reason. A heartbeat indicates worker activity, not measured
scientific advancement. Unknown work is indeterminate. Never manufacture whole-job
percentages, estimate scheduler waits, equate stage completion with job completion,
or infer scientific progress from file sizes. Convergence-driven limits must label
ETAs to the maximum duration and retain actual counters when finishing early.

Discrete replica/edge outcomes may be published with `reporter.tasks(counts, label=...)`
and remain separate from stage counters. The GUI uses registered child jobs when
available, otherwise these recorded unit counts.

Use `@reported_workflow(logger_name)` on workflow execution methods and
`current_reporter()` to report stages/counters. The decorator reuses managed reporting
and supplies reporting for direct Python calls. For example:

```python
from caddforge.core.reporting import reported_workflow, current_reporter

@reported_workflow("example_package")
def run(self, job, context=None):
    reporter = current_reporter()
    reporter.stage("preparation", summary="Preparing scientific inputs")
    inputs = prepare_inputs()
    reporter.stage("calculation", total=len(inputs), unit="input attempts")
    for index, item in enumerate(inputs, 1):
        calculate(item)
        reporter.advance(index)
    reporter.stage("publication", summary="Publishing verified results")
    return publish_result(job)
```

Common runtime settings are `progress_update_interval_seconds` (5),
`heartbeat_interval_seconds` (30), and `log_sync_interval_seconds` (30). Report
stage entry/exit and failures immediately; rate-limit intermediate events. Defaults
and explicit inherited/tool settings must remain available in CLI templates and GUI
configuration. Work counters are monotonic within one stage instance; new stages and
resumed attempts reset timing without discarding retained scientific work.

Fixed-length production stages should provide measured ETAs when engine counters
are available. Prefer observational adapters that preserve integration call
boundaries, scientific settings, analysis cadence, stopping conditions and retry
policies. `StageProgress.update(..., measured_elapsed_seconds=...)` accepts an
engine's stage clock; `initial` excludes work from earlier attempts. Optional
`measurement_timeout_seconds` and `measurement_age_seconds` suppress ETAs after
engine measurements become old, independently of worker heartbeats. Duplicate
counters must not refresh freshness. Core `EngineTelemetry`/`EngineProgressReader`
support bounded invocation-scoped local sidecars, and `run_streaming(on_poll=...)`
can consume them without changing subprocess results. Keep opaque phases explicit.
Qualify version-specific engine adapters, delegate original calls exactly once,
and disable unsupported or failed observation without rerunning scientific work.
Use the existing schema-v2 fields and shared GUI renderer; do not add per-tool ETA
endpoints, components or background monitoring jobs.

Core activity events append to `worker.log`; original stdout/stderr and engine logs
remain available. Register additional persistent engine logs with
`reporter.register_log(path, label=..., stream=...)` before execution. Use the shared
streaming subprocess runner rather than buffering output until exit. Tool-specific
monitoring endpoints, file-name guessing, background monitoring jobs, and ad hoc
Slurm log followers are prohibited. Parent log discovery includes declared children;
submission-only parents do not terminate CLI following while their children run.

On allocated workers, write snapshots/events to local scratch and synchronize via
core `LogSync`. Atomic snapshots, retrying copy-back and retained scratch protect
against shared-filesystem outages. Complete final synchronization before reporting
success; preserve logs and failed-attempt evidence. Only committed execution evidence
authorizes terminal job success. Monitoring must never execute scientific analysis.

Continuously updated commit journals must not starve publication. Use core
`enqueue_snapshot(..., preserve_pending=True)` to keep a pending verified-publication
candidate and coalesce newer updates into one successor. Optional checkpoint cleanup
uses sync-worker maintenance, including idle and bounded final retries. Report cleanup
errors separately from missing scientific artifacts; a cleanup-only warning must not
invalidate safely persisted scientific results. Multi-job tools can opt into parent
metadata `results_export_include_children: true`, suppressing automatic child exports
and exporting declared child results/logs beneath one parent destination at completion.
Reuse core export locks, destination reservations, inventories and verified copies.

Optional exports are a separate publication state, never a scientific execution stage
that can invalidate or rerun completed science. Commit the execution attempt before
exporting. Use core `ExportReport`, `export_status`, `request_export`, `export_results`
and `MaintenanceController`. Durable job-side intents reserve one destination and
retain verified per-file progress. The shared controller adopts old partial exports,
indexes pending work, retries transient storage failures and continues other files
when one component fails. Slurm workers must not access SQLite. Unknown child state
keeps a family export incomplete; committed results and execution attempts take
precedence over stale metadata. Preserve foreign or modified destination files.
The common job export API/panel and `caddforge export ID --status` expose publication
state independently of calculation status; retrying export never restarts science.

Plugins replacing large artifacts must declare versioned coordinate/artifact sources,
precision and exact sample mappings. Verify replacements against original scientific
data, then use core `plan_retirement`/`retire_artifacts`: replacement files and manifests
must be durably verified before original files become eligible for deletion. Finish
producer scans first. Hash-guarded cleanup is optional, retryable maintenance; exports
omit authorized superseded files even while deletion is pending. Preserve incomplete
run recovery inputs and the storage policy of legacy/resumed jobs. Maintenance shares
resume/deletion locks and must stop when an execution becomes live or is deleted.


Every tool must report preparation, execution, analysis/postprocessing and publication
as applicable. Count failed attempts separately from successful calculations and avoid
double-counting retries. External engines without validated live counters still need
a named stage, heartbeat, live logs and an explicit unavailable ETA. Test direct/API,
local/Slurm worker paths, quiet work, failed units, retries/resume, parent/child logs,
partial writes, copy-back outages, terminal cleanup, and CLI/GUI agreement.

## Job behavior and verification

The common job workspace owns Overview, Results, Logs, Configuration and Files.
Interactive status refresh uses core reconciliation with
`allow_legacy_finalizer=False`; it must never run scientific analysis.
Cancellation uses verified core backend handles and cancels declared execution-graph
children. Logs discover declared child directories and use core `LogCursor` to handle
partial writes and copy-back replacements. SSE reconnects with a bounded replacement
tail. Retry creates a fresh job and copies old-run-bound inputs through shared core
restart helpers; the old evidence is retained.
Restart inputs use verified content copies for files and closed directory trees;
shared storage need not support timestamp or permission preservation. Core retains
pre-submission preparation errors as failed jobs with worker logs and canonical
results. The GUI records these intents as `preparation_failed` and returns an
actionable conflict response; the same intent may be retried after the input/storage
problem is fixed. This exception applies only to a confirmed failure before backend
submission. Lost acknowledgements and legacy unresolved intents remain uncertain
and require reconciliation, preventing duplicate live jobs.
Deletion is also host-owned: use core `job_deletion` for a terminal workflow and
its descendants, never a tool-specific filesystem remover. The confirmation keeps
files by default and explicitly lists directories when file removal is selected.
Active or uncertain tasks block deletion; child jobs are removed through their
parent. Core validates directory ownership, serializes against submission/resume,
checks records again atomically and prevents late status refreshes from recreating
deleted registry entries. Filesystem cleanup failures retain recovery paths.

Cancellation acknowledgement and verified worker exit are distinct. Terminal job
refresh must recheck stale monitoring uncertainty through the current native handle;
clear it only after a terminal backend observation. Deletion rechecks these stale
flags and stale submission phases too. Accepted Slurm jobs can remain recorded
as `submitting` if cancelled before their worker starts. A terminal observation of
the current acknowledged handle permits deletion; explicit status refresh closes
the cancelled attempt under the submission lock and retains its previous phase
and status in `stop_verification`. It never creates a scientific result. Missing
handles and unavailable/active execution remain blocked; an unavailable scheduler
is not evidence of absence. The explicit workflow reconciliation action includes terminal
children. Show cancellation actions using server-side status counts across every
descendant, including legacy declarations, independently of the visible task page.

Before adding a tool, verify discovery, schema completeness, defaults/required inputs,
nullable false/zero values, both backend configurations, field errors, retained uploads,
and repeated submission. Verify canonical result loading, numeric paging, duplicate
IDs, exact scene records, missing files, job-scope path checks, flexible receptors,
failed execution, and editor unmount cleanup. Run core tests, affected tool tests, GUI
tests, `npm run typecheck`, `npm run test`, and `npm run build`. Exercise light/dark,
keyboard focus and narrow layouts in a browser. Keep scientific-engine integration
checks separate from these lightweight contract checks.

## Conditional groups and result actions

`GuiFieldGroup.show_when` is an optional mapping from top-level config fields to
required values. All entries must match for the host to show that group. Hidden
values remain in the draft and the original configuration model remains authoritative;
conditions never remove scientific settings or bypass validation. Use these groups
for preparation modes and membrane-only parameters instead of a custom form.

Declare a `GuiResultActionSpec(id, title, target_tool_id, config_builder)` in a tool's
`result_actions` tuple to continue from published results. The lightweight builder
receives `(job, result)` and returns target configuration, including exact artifact
pairings. It must not run science, submit jobs or modify source outputs. Validate
manifest versions, size and ownership before reading paths. The host requires a
committed successful result and an exposed target tool, strips inherited compute
and managed settings, and returns a **draft**. Users review it through the normal
setup flow and select compute resources; analysis should normally use a CPU profile.
The existing submission-intent protocol still owns idempotency.

Derived analyses are independent registered tools, available from the catalog, CLI
and Python API as well as source results. Record `source_job_ids` as provenance,
never as `parent_job_id`; cancelling or deleting a source must not cascade into
independent analyses. Related analyses use a bounded registry query (50 per source
result response), separate from execution-graph descendants. A failed repeat parent
can expose its completed children through Tasks; analyze a successfully committed
child rather than pretending the parent has one combined trajectory.

## Time series and trajectory results

Declare `GuiResultView("timeseries")` / `GuiResultView("trajectory")` and provide a
lightweight `analysis_adapter`. HTTP handlers only read committed artifacts; streaming
analysis, fitting, periodic reconstruction and preview creation happen in a separate
worker job. The adapter may return:

```python
{
    "kind": "metrics",
    "series": [{
        "label": "Backbone RMSD", "x_label": "Time", "x_unit": "ns",
        "y_label": "RMSD", "y_unit": "Å",
        "points": [[0.0, 0.0, 0], [0.1, 0.7, 0]],  # x, y, segment ID
        "csv": "/job/results/analysis/rmsd.csv",
    }],
    "trajectories": [{
        "label": "Replica 1",
        "topology": "/job/results/analysis/preview.psf",
        "coordinates": "/job/results/analysis/preview.xtc",
        "atom_count": 1000, "coordinate_bytes": 24000,
        "frames": [{"source_frame": 0, "time_ns": 0.0, "segment": 0},
                   {"source_frame": 10, "time_ns": 0.1, "segment": 0}],
    }],
}
```

Current trajectory capability uses explicit PSF connectivity plus XTC coordinates.
Preserve exact atom ordering and a published map back to source atoms. PSF does not
encode chemical bond orders; label these as unspecified and retain the producer's
original topology record. Never infer connectivity by atom distance or silently
use an empty-bond fallback for periodic reconstruction. The shared pinned Mol* adapter
retains declared PSF bonds across frames, with a real-bundle parser regression test;
retest this adaptation when updating Mol*.

Across an analysis, previews share at most **500 frames**. Raw float32 coordinate
bytes (`atom_count × frame_count × 12`) must not exceed **64 MiB**. Server resources
remain job-scoped and authenticated; the client validates decoded frame/atom counts.
Raw full trajectories must never be loaded automatically in the browser. Reuse the
shared viewer loader, theme, resize handling, serialized updates and disposal.

Series may declare a `group` label (for example a replica ID); the host displays one
group at a time. Producers budget plotted points across sources as well as per series.
Series use finite numeric `[x, y, segment]` triples, explicit axis labels/units, at most
4,000 plotted points per series and a full-data CSV download. The host rejects larger
previews and invalid resources. This capability supports any numeric XY curve; x need
not represent time. Use the host's shared chart renderer rather than a per-tool plot
or tooltip implementation. The host provides nearest-sample hover inspection in card
and expanded views, touch inspection in the expanded view, and keyboard navigation
with Left/Right and Home/End. Tool metadata supplies all labels and units. Inspection
reports the supplied sample values without additional display rounding or interpolation,
and identifies separate segments with one-based display numbers (payload IDs remain
zero-based). It inspects only the bounded preview, not the full CSV, and never fetches
full scientific data implicitly. Overlapping segments and repeated or unsorted x-values
remain distinct; producers preserve sample order within each segment.

Producers downsample plots/previews independently
from scientific analysis stride and never draw across restart boundaries. Source frame
indices and physical time are required for playback. Publish full metrics, plots,
selections, reference identity, units, source hashes and software versions separately.
Do not automatically discard equilibration, join replicas/restarts or infer native
thermodynamics from trajectory coordinates. Protein defaults must state both fit and
measurement selections; nonprotein systems require explicit scientific selections.
