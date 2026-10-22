# Scientific workbench implementation

Implemented from the approved [interactive design](mockup/CADDForge-preview.html).
This is coordinated, unreleased source work across core, GUI, docking, MD, FEP and
documentation. No release version, tag, remote push or publication was made.

## Delivered behavior

- Common light/dark shell (dark by default, preserving saved preferences), overview,
  searchable and paged jobs, tool catalog and settings.
- Inputs → Method → Compute → Review for all six exposed tools: GNINA, UniDock,
  iDockYa, OpenBPMD, OpenFE ABFE and OpenFE RBFE SepTop. RBFE inserts a scientific
  network step with the existing planner, node/edge inspection, editing and undo.
- Schema-derived, complete configuration controls; model validation; YAML/JSON
  import; YAML export; browser drafts; shared Local/Slurm controls and compute profiles.
  Inputs support server paths, retained uploads and compatible published job artifacts.
- Durable submission/retry intents, shared core cancellation/restart, child task
  navigation, bounded aggregated logs with reconnect, recorded progress, config and files.
  GUI polling reads execution evidence and never invokes legacy scientific aggregation.
- Common result tables and locally bundled Mol* viewer. Docking producers record stable
  ligand/pose identities, exact SDF records and corresponding receptor artifacts.
  Flexible receptor states are paired explicitly. Ambiguous legacy poses are marked
  unavailable. Rendering preserves recorded coordinates and ligand chemistry.
  Display models share one structure so native ligand focus shows nearby receptor
  residues; canvas and controls follow live GUI theme changes.
- OpenBPMD plots, top-level ABFE estimates, and RBFE topology with committed edge
  results. Submission-only campaign parents say “Submitted”; child execution remains
  visible. Partial or uncommitted edge estimates are not presented as final results.

The [authoring contract](../docs/plugin-gui-authoring.md) defines registration,
configuration groups, artifact/result capabilities, specialized editor lifecycle,
validation and required scientific provenance. Ordinary new tools need metadata and
existing config/artifact contracts; the host supplies setup and job interaction.

## Job deletion and viewer follow-up

Job details now expose **Delete job** for terminal workflows. The confirmation
previews the family and keeps files by default; optional recursive file removal
lists verified directories. Core rejects active/uncertain descendants, serializes
against submission/resume and rechecks the family atomically. Deleted IDs are
retired so late status refreshes cannot recreate them. Files are quarantined before
registry removal; rename/transaction failures restore them, and failed final cleanup
returns explicit recovery directories. Unrelated and out-of-root files are protected.

The viewer startup color regression is corrected: `Viewer.create` receives a CSS
color string, while live Canvas3D updates retain numeric colors. A regression test
now covers the startup API distinction as well as the real-engine focus checks.
The current frontend production assets include both fixes.

## OpenBPMD and restart fixes (2026-10-22, unreleased)

Generated MOL2 normalization keeps its `1e-8 e` total limit. The Amber round-trip
check now derives per-atom `E16.8` serialization bounds and accumulates them for the
component total, while retaining atom identity and charge-integrity checks. The
retained failed job's 49-atom topology passes without changing any charges.

Restart files and directory inputs use core verified byte-copy helpers, without
requiring timestamps or modes on CIFS/SMB. Core records confirmed pre-backend
callback failures as failed preparations with canonical results and worker logs.
The GUI returns an explanatory conflict and records a retryable `preparation_failed`
intent. Lost acknowledgements and legacy unresolved intents remain blocked pending
reconciliation. Existing job records were not edited or resubmitted.

Validation: full core **354 passed**, full GUI **39 passed** (in-process ASGI
transport), affected MD regressions **124 passed**, and two real Amber preparation
checks passed (OpenBPMD and minimization). New copy/charge tests cover metadata
restrictions, corrupted copies, idempotent recovery and Amber serialization.
Core, GUI and MD wheels were rebuilt and installed into an isolated target;
**65 focused tests passed** against verified packaged imports.
Worker deployment still requires updating the packed Slurm environment; the old
`caddforge-v0.24.0` archive does not acquire fixes from a GUI server update.
For a legacy retry intent stranded at `preparing`, retain its evidence and reconcile
it or use **Use configuration** to create a fresh draft/submission intent. These old
ambiguous records are not automatically discarded or resubmitted by the fix.

## Standardized logging and progress

All six exposed tools now use shared core reporting. GaMD also uses the same
reporting infrastructure without changing its scientific protocol or exposing it
as another GUI tool. The authoring contract and workspace `AGENTS.md` make this
mandatory for future GUI tools.

- Canonical version-2 stage snapshots record attempt/session identity, trustworthy
  counters, measured stage ETAs, activity and actual advancement separately.
  Opaque engine stages remain indeterminate; replica/edge outcomes are separate
  from within-stage progress. Scheduler waiting is excluded from ETA estimates.
- UTC activity events, quiet-stage heartbeats and live engine output share core
  discovery in the GUI and `caddforge logs <job_id> --follow`. Declared child logs
  remain discoverable while a submission-only campaign parent is already terminal.
- Scratch-local reporting uses resilient synchronization. Final publication is
  verified before success; unresolved failures retain scratch and recovery evidence.
  Resumed attempts archive their prior snapshots and declared logs.
- The GUI polls bounded progress independently of job-registry changes, pauses
  when hidden, stops when execution finishes and labels stale snapshots. It shows
  unknown ETAs explicitly and distinguishes failed, interrupted and unstarted work.

GaMD review identified separate logging handlers, domain-only snapshots, opaque
preparation/analysis phases and missing common lifecycle reporting. These now use
shared reporting, including convergence-driven ETA-to-maximum labels. OpenBPMD's
parser now handles the actual OpenMM progress header and partial final rows.
OpenFE quickruns expose live output and heartbeats without inventing iteration
counters; UniDock retries count settled batch attempts without double counting.

## Validation performed

- Full core suite plus workbench/log/runtime checks: **348 passed**.
- After deletion changes, the full core suite plus GUI workbench checks: **363 passed**.
- Docking/FEP non-HTTP suites: **154 passed**.
- Six affected OpenBPMD suites and seven GaMD suites: **176 passed, 2 skipped**.
- Follow-up reporting, publication, FEP and MD regressions: **97 passed, 2 skipped**;
  subsequent focused checks cover advancement timestamps, cached log discovery,
  UTF-8/partial-line handling, child log following and terminal snapshot status.
- Existing GUI, docking, FEP and OpenBPMD HTTP regression checks: **32 passed** using a
  temporary in-process ASGI transport. This bypasses this sandbox's blocked thread
  wakeups; it does not exercise real socket serving or production concurrency.
- Frontend schema/default/nullable controls, YAML, base-path/auth, draft identity,
  network rendering, submission acknowledgement, progress polling and molecular
  viewing and deletion: **14 passed**. The bundled Mol* engine headlessly verifies ligand focus
  across source models, nearby/distant residue selection, unchanged coordinates,
  preserved SDF double bonds and pocket cleanup. Strict TypeScript
  checking and the production Vite build passed.
- Built all five affected runtime wheels. **40 focused tests passed** with those
  packaged modules on the import path. Verified module origins, all six complete
  packaged tool contracts including inherited reporting settings, current hashed
  frontend entries, Mol* and licence assets.
- Rebuilt core and GUI wheels after deletion and viewer-startup fixes: **32 focused
  tests passed** against packaged imports; current frontend entries were verified.
- New Python modules pass Ruff checks. Whitespace checks passed in all affected repos.

Counts above describe separate runs and overlap; they are not a unique test total.
Production docking/OpenFE workloads and real scheduler submissions were not exercised.
Lightweight scientific regressions include local OpenMM execution. Existing scientific
library deprecation/binary-size warnings occurred in the MD environment.

## Remaining qualification

This sandbox could not launch a usable browser or socket server. No production browser
screenshots or WebGL validation are claimed. Before merging, verify the actual GUI in
light/dark and narrow layouts, keyboard navigation/focus, rapid pose switching, missing
receptors, molecular measurements, upload/import/draft recovery, RBFE save/reload, and a
local and Slurm job with cancellation, interrupted acknowledgement and log reconnect.

The previous-job input picker deliberately searches the most recent 100 completed jobs
and returns at most 200 matches by default. Legacy result records embedding more than
64 MB are offered as files instead of loaded for analysis; current docking records keep
large tables in separate artifacts. The RBFE result preview bounds topology size and
reports truncation. These limits keep normal browsing bounded.

## Run the source locally

Use a compatible scientific environment with the toolbox and GUI dependencies installed.
From the parent workspace, the coordinated source checkouts can be selected without
reinstalling the currently published bundle:

```bash
export PYTHONPATH="$PWD/caddforge-core/src:$PWD/caddforge-gui/src:$PWD/caddforge-docking/src:$PWD/caddforge-md/src:$PWD/caddforge-fep/src"
export CADD_FORGE_GUI_HOST=127.0.0.1
export CADD_FORGE_GUI_PORT=8000
# Set these to the intended existing registry and runs directory.
export CADD_FORGE_GUI_RUNS_ROOT="$PWD/runs"
export CADD_FORGE_GUI_REGISTRY_PATH="$PWD/runs/job_registry.sqlite"
python -c 'from caddforge_gui.app import main; main()'
```

Open `http://127.0.0.1:8000`. Built frontend assets are already included; frontend
changes require `npm ci`, `npm test` and `npm run build` in `caddforge-gui/frontend`.

The development dependency floors are core `>=0.23.1.dev0` for the modified packages
and GUI `>=0.6.1.dev0` for plugin GUI extras. Source builds supply these interfaces;
the old tagged core does not. Choose actual release versions and publish core before
GUI and plugins, then update/test bundle pins and the documentation version matrix
before any future bundle release.
