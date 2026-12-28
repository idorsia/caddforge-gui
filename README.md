# CADDForge GUI

Install this plugin with `python -m pip install caddforge-gui`. It depends directly
on `caddforge-core`; Python imports and CLI commands still use `caddforge`.
GUI 0.12.0 requires `caddforge-core>=0.27.0` and supports contextual field help and collapsible advanced settings in FEP setup.
For the complete public toolbox, including user-facing extras, install
`python -m pip install caddforge`. When migrating an existing environment, uninstall
the former `caddforge` core distribution before installing renamed core and updated plugins.

FastAPI server that hosts the CADDForge GUI and REST/SSE API.

## Structure in Workbench

Install the Structure plugin in the same Python environment as this GUI build.
Restart your usual Workbench with its existing configuration. Open **Tools**.
Choose **Folding & co-folding** for database downloads, predictions
and LigandMPNN, or **Structure preparation** for the PDB tools, preparation,
validation and alignment. **More tools** reveals specialist tasks. Search
includes those tasks even when the list is closed. In **Inspect Structure**,
choose **Previous job** to select a downloaded entry with its source record.
Use **Jobs** for progress, results, files and follow-up actions.

The Structure editor uses the Workbench Mol* viewer, theme, connection,
compute profiles and job registry. A single GUI process serves all plugins.
Existing bookmarks for `/structure` still open the grouped catalog.

## Documentation

- Plugin GUI authoring guide:
  - `docs/plugin-gui-authoring.md`
- Shared plugin UI kit module:
  - `src/caddforge_gui/static/assets/plugin_uikit.js`
- Shared plugin backend helpers:
  - `src/caddforge_gui/plugin_runtime.py`

## Development (frontend)

```bash
cd caddforge-gui/frontend
npm install
npm run build
```

This builds static assets into `caddforge-gui/src/caddforge_gui/static`.

## Testing

Test the built wheel in a fresh environment with the dependencies used by release CI:

```bash
python -m pip install dist/*.whl pytest packaging httpx
python scripts/run_ci_tests.py
python -m pip check
```

Host tests use lightweight tool declarations and do not require scientific plugins.
Integration tests for actual GaMD and preparation declarations additionally run when
MD >=0.15.0 and, for preparation, docking >=0.8.0 are installed. Older or absent
plugins produce explicit skips for those integrations; a broken compatible plugin
still fails. This keeps GUI publication before the plugins that depend on it.

## Run

```bash
caddforge gui --host 0.0.0.0 --port 8000
```

## Scientific workbench

GUI 0.12.0 provides the scientific workbench with core 0.27.0 and the compatible
plugin versions in bundle 0.30.0. The approved design lives in `design/mockup`.

- Overview, searchable/paged Jobs, Tools and Settings use a common light/dark shell.
- Every exposed tool uses Inputs → Method → Compute → Review. Models supply actual
  defaults and complete configuration schemas. Auxiliary inputs and method fields
  are progressively disclosed; YAML/JSON import and YAML export use the same config.
- Local/Slurm controls, saved compute profiles, retained uploads, previous-job
  artifacts, browser drafts, validation and submission are owned by the host.
- Jobs keep Overview, Results, Logs, Configuration and Files together. Declared child
  tasks have their own paged view and aggregated, reconnecting log tails. Backend
  reconciliation runs once per server, with bounded work per polling cycle.
  Job details include **Delete job** for terminal workflows: keep files by default
  or explicitly remove owned job directories and completed child records.
  Active or uncertain execution blocks deletion.
- GNINA, UniDock and iDockYa publish an explicit pose manifest and share one Mol*
  viewer. Exact SDF record indices and corresponding flexible receptor states are
  required; ambiguous data is labelled rather than guessed. Original chemistry and
  coordinates remain intact. Mol* 5.11.0 is bundled locally and needs no CDN.
  Clicking a ligand shows its surrounding receptor residues. The viewer follows
  the GUI theme; dark mode is the default unless a light preference is saved.
- OpenBPMD retains its scalar results and analysis plots. RBFE adds the existing
  scientific network planner/editor as a specialized setup step. Reviewed networks
  are saved and retained with the job; unsaved changes block submission.

Implementation scope, validation results, remaining browser checks and local startup
are recorded in the [implementation notes](design/IMPLEMENTATION.md).

New tools should follow the [tool authoring contract](docs/plugin-gui-authoring.md).
Normal tools need metadata and existing artifact ports, with no tool-specific submit
form or backend panel. The [legacy extension runtime](docs/plugin-gui-legacy.md)
remains available for older third-party extensions.

### Frontend development

```bash
cd frontend
npm ci
npm test
npm run typecheck
npm run build
```

Built frontend assets and vendor licences ship in the Python package. Run the GUI
with `caddforge gui` or `caddforge-gui`; choose the registry/runs root through the
server's existing configuration or environment variables. The running GUI shares
canonical jobs and results with the CLI. Drafts and compute profiles remain browser
preferences, and an optional API token is stored only for the browser session.

Before merging, exercise a local and a Slurm job, an interrupted submission, log
reconnection, two rapidly selected poses, a missing receptor, a reviewed RBFE network,
and light/dark/narrow layouts in a real browser. Automated tests cover the core
contracts, REST routing/authentication, numeric pagination and shared form rendering.

## Third-party notices

The bundled React frontend and Mol* viewer retain their upstream MIT licences. Copyright and full
licence text ship in [static/THIRD_PARTY_LICENSES](src/caddforge_gui/static/THIRD_PARTY_LICENSES/NOTICE.txt)
in source distributions and wheels. Preserve these files when redistributing the
frontend, and review them whenever frontend dependencies change.

## Continuous integration and releases

`.github/workflows/release.yml` builds a wheel and source archive, validates
metadata, and tests the installed wheel on Linux with Python 3.10 and 3.12.
The lightweight test selection is recorded in `scripts/ci_tests.json`;
external scientific engines are validated separately.

Pushing a matching `v*` release tag publishes the tested artifacts to PyPI.
Branch pushes, pull requests and manual runs never publish. Configure a
PyPI Trusted Publisher for the `idorsia` repository, `release.yml` workflow
and `pypi` environment before pushing release tags. Runtime CADDForge
dependencies must already be available publicly; publish core first,
and publish docking/descriptors before MD.

## Standard worker reporting

Workbench tools use common worker activity and canonical stage snapshots, including
PheSA, docking, OpenFE, plain MD, GaMD, structure preparation and trajectory analysis.
Measured work gets a current-stage percentage and ETA; opaque engine work shows its
stage, live output, heartbeat and an explicit unavailable ETA. Replica/edge/job counts
remain separate from scientific stage percentages. Heartbeats do not claim advancement.

Use the same registry as the GUI when inspecting work from the CLI:

```bash
caddforge logs JOB_ID
caddforge logs JOB_ID --follow
caddforge logs JOB_ID --registry-path /path/to/job_registry.sqlite --follow
```

The common source list includes `worker.log`, stdout/stderr, declared engine logs and
child jobs. Following a submitted campaign continues while children run and does not
execute scientific aggregation. Progress refresh is independent of backend status
changes. Stale snapshots lose their ETA, and cancellation does not leave replica/edge
units presented as live workers.

Runtime settings are `progress_update_interval_seconds: 5`,
`heartbeat_interval_seconds: 30` and `log_sync_interval_seconds: 30`; explicit existing
tool settings remain effective. Scratch data is synchronized resiliently and old
progress/activity/declared engine logs are retained with execution attempts. OpenFE
edges use the ordinary callable worker lifecycle and live log copy-back. Detailed
OpenFE iteration estimates are intentionally unavailable without validated counters.

### Optional Host API service

In a compatible installation the `caddforge.host_services` entry point
`workbench.v1` supplies setup metadata, model validation, retained-asset
preparation hooks and reviewed settings to the local Core bridge. A producer
declares the capability as required or optional for its operations. The
standalone Workbench and external service resolve the same GUI declaration,
model and settings providers. The service starts no HTTP listener. Core owns
asset handles, compute policy, submission and durable replay. Editors and
upstream pipelines require their own supported handoff.

### Scoped editor handoff

With editor-enabled Core, declare `editor.v1` as a required setup capability.
The installed Workbench provider resolves one existing `GuiEditorSpec`.
The tool plugin supplies `host_editor_module`, a bundled JavaScript file
relative to the extension frontend directory. Standalone editors continue
to use their original module. The portable module exports
`mount(host, {state, onChange, signal})` and returns a disposable object.
Call `onChange` with the complete JSON object on each scientific edit.
Do not pass paths, host handles or credentials to the module. Use
`host_editor_state(config)` for a portable projection and
`host_editor_patch(config, state)` to validate and convert edits.
Without callbacks the state is the editor's declared editable settings.
The patch may update only those settings. Core validates the full draft
again before save and checks the saved revision at review and submission.

Use the trusted host adapter in `static/assets/editor-handoff.js`.
Call `mountEditor(element, tool.workbench.editor, session, callbacks)`
on a secure origin after `editor` version 1 start or resume. Supply
`request(params)` for editor RPC only, rejecting with the protocol error
code and fields. Use `onDirty()` to revoke local submission, `onSaved(draft)`
to retain the latest reviewed inputs and settings, and `onCancel()` to drop
the receipt. Use `onFinish()` to enter review. Await `dispose()` before switching drafts. A rejected drain means edits were not confirmed. Resume from the last acknowledged state.
Cancel invalidates the session. To reopen from a saved draft, strip the
receipt and start again. Sessions expire one hour after creation.

The adapter hashes the document and runs it in a script-only sandbox
with a dedicated MessageChannel. Keep producer code out of the parent.
A saved draft still needs explicit review and submission. For browser
verification install Playwright and Chromium separately and run the
browser test with `python -m pytest tests/test_editor_browser.py` using an installed GUI and editor-enabled Core. Set `CADDFORGE_CHROMIUM` to select a Chromium executable.

Set `host_editor_fields` on a plugin to a nonempty tuple when the portable
editor should edit only a subset of its standalone `config_fields`. For
example, keep standalone file paths out of the portable patch and return
only reviewed record selections. Each name must also be editable in the
Host contract. The default projection follows this narrower scope. Custom
state callbacks remain responsible for producing safe, path-free state.

The shared lambda editor uses the producer's ordered schedule fields for
each row, plotted series and paste operation. Paste one full window per
line using commas, tabs, semicolons or spaces. Every value must be in [0, 1].

The installed Workbench service also supports an optional pure plugin
callback `validate_host_settings(settings)`. The service passes a copy of
the supplied editable method fields before standalone validation. Raise
a Pydantic validation error with a field location for settings that require
a more restrictive portable policy. The callback cannot rewrite the draft.
