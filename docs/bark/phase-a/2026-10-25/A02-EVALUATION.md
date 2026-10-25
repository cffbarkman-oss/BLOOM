# A02 source and runtime feasibility continuation

25 October 2026. Reviewed starting slice: `01bb17c35157db3ecf5f5447fc977f98572bd710`. This independent evaluation preserves the existing art, kernel and approved modular-shell direction. It does not award a framework or full application fork.

## What was actually evaluated

The archived research package intentionally delivers sampled source plus complete tree inventories. OpenTerminal's inventory has **89 blobs** (107 total tree entries) and 17 sampled files; Blix has **767 blobs** (823 total entries) and 18 samples. These are correctly delivered samples, not missing archive content.

Eight narrowly selected additional files were retrieved read-only at the exact pinned commits: OpenTerminal server manifest, root lock and startup entry; Blix web manifest/lock/config, root lock and startup entry. Their Git blob SHA-1 values match the archived pinned tree; SHA-256 values, URLs and retrieval time are recorded in [SOURCE-CAPSULE.json](../../../../phase-a/evaluation/a02/SOURCE-CAPSULE.json). Root MIT license texts accompany the quarantined source, stored as `.txt` data. **No upstream application source, test, install hook, server or provider was executed during this source screen.** The later chart-primitive section separately records reviewed library execution. No complete-tree download or dependency installation was performed.

The reproducible [source audit](../../../../phase-a/evaluation/a02/source-audit.py) verifies all 35 original sampled file hashes, all 10 capsule files (eight additions plus two license copies), both inventories and dependency-group agreement between the five inspected manifests and their locks. [SOURCE-AUDIT.json](../../../../phase-a/evaluation/a02/SOURCE-AUDIT.json) contains exact counts and manifest data. After the additions, 69 OpenTerminal and 744 Blix inventory blobs still have no local source bytes. Full trees remain retrievable in principle; these counts describe this bounded source screen.

| Candidate / exact source pin | New source evidence | Consequence for a synthetic-only fork |
|---|---|---|
| OpenTerminal `aed097c680cd8ec1c391ae06966babe7d6d91fc6` | Server start imports market, portfolio and AI routers and binds a local API. Market route comments describe external fan-out; the server manifest includes Anthropic and SQLite dependencies. Web manifest uses Next/React, grid layout, chart libraries and Zustand. | Do not run its default server as the synthetic harness. A selective UI extraction must replace API calls and state ownership with synthetic interfaces first. Shared API-key auth and SQLite REAL financial fields remain failed Bark adoption gates, as previously observed. |
| Blix `f37ddcc89557a2eeb4de8e30ac916bffc547d015` | Vite proxies `/api` to the radar and `/api/account` to an account service. Default server startup invokes research, market-feed/chart, social and other processes; it can start a tunnel and timers. Root Node manifest declares no external dependencies; the web package is separate. | Root's tiny lock is not evidence of a dependency-free UI or isolated demo. Default startup is outside the synthetic-only checkpoint. A safe UI extraction must replace API/startup wiring, and exclude vault/session-relay/shared-intelligence paths. |
| Bark-owned shared kernel at reviewed slice | Strict ES2022/CommonJS compilation followed by identical ordinary-Node and isolated-context execution: three modes, 60 reservations/receipts, 60 resume/replay cycles, exact output hashes and foreign/live-mode denial. | The kernel currently needs no runtime imports and runs with standard JavaScript plus `structuredClone`. This supports retaining a separable contract boundary. It does **not** qualify React, Next, Expo, native devices, chart primitives or an upstream fork. |

Original sample locations and hashes are retained in each research `record.json`. Relevant source anchors: OpenTerminal `server/src/index.ts:30–49`, `server/src/auth.ts:10–30`, `server/src/db.ts:18–29`, `web/store/terminal.ts:86–145`; Blix `web/vite.config.ts:46–61`, `server/server.js:1945–2017`, `server/accounts.js:66`, `server/fomorelay.js`. The dates and startup comments are observations from these pins, not verified provider rights or runtime behavior.

## Dependency and license gate

OpenTerminal's root lock contains 437 package records including root/workspaces, with three `hasInstallScript` records (esbuild twice at different paths and fsevents). Blix's root lock has one root record; its separate web lock has 121 records and one `hasInstallScript` record (fsevents). These are lock records, including platform variants, **not unique installed-package counts**. Hook flags are metadata, not a complete list of executable lifecycle behavior.

The locks contain license metadata beyond root MIT: OpenTerminal includes MPL-2.0 and LGPL expressions (notably platform libvips/sharp entries); Blix web includes MPL-2.0 records. Presence is not a finding of incompatibility. Distribution form, selected platform, actual package bytes and obligations need review before reuse. Registry availability, vulnerabilities, package integrity and post-install behavior have not been qualified; no vulnerability-free or cleared-license claim is made. No candidate dependency was installed or paid service used.

## Reproduce locally

Use the already reviewed, project-local TypeScript 5.9.3 compiler; do not run any command from quarantined upstream manifests. From the repository root:

```sh
python3 phase-a/evaluation/a02/source-audit.py --research-root /workspace/BARK/production-plan/research/repositories
node phase-a/evaluation/a02/kernel-portability.mjs phase-a/node_modules/typescript/lib/tsc.js
```

The probe compiles only Bark's existing kernel into a fresh temporary directory, runs identical deterministic workloads with and without Node globals, checks the committed report, then removes the directory. The VM receives host `structuredClone`; it is a portability probe, **not a sandbox for untrusted code**. It opens no listener and performs no network requests. [PORTABILITY.json](../../../../phase-a/evaluation/a02/PORTABILITY.json) records environment and input/output hashes. To refresh an intentionally changed report, inspect the code/source change and add `--write`; do not silently regenerate evidence to hide drift.

## Remaining gates and next ready work

| Work | State / exact dependency | Recommendation |
|---|---|---|
| Pinned source/lock/startup feasibility | Complete for the stated sampled slice; no upstream execution | Preserve reproducible evidence and continue the reviewed Bark-owned contract boundary. |
| Full upstream selective UI build | Unrun. Needs narrowly bounded full UI closure, transitive dependency/license review, reviewed pinned install plan and replacement of default API/startup paths before any execution. | Do not broaden to a whole-server fork to obtain a benchmark. Coordinator should evaluate a small chart/grid primitive closure only if remaining Phase-A time justifies it. |
| Native compile/device comparison | Unrun. No native SDK/device qualification in this environment. | Carry candidate architecture forward without inventing native measurements. |
| Framework delivery/performance winner | Not established; no accepted equivalent upstream slices or controlled comparative timings | Keep A02 partial; no weighted scores, performance winner or time-to-accepted estimates from source counts. |
| Art selection | Owner review pending, independent of this work | Preserve all six existing previews; no new visual choice. |

This evaluation spent $0, installed nothing and left no services running. Token/cost/model effort/Fast telemetry is not observable and is not inferred. The retrieval timestamp in the capsule and Git commit time bound the recorded source-screen work; no precise total agent-time or comparative delivery-effort claim is made. Production acceptance/qualification rows remain unrun. No Phase B–F, provider contact, shared-intelligence implementation, protected-project access, merge or deployment occurred.

## Actual chart-primitive runtime continuation

After source screening, the coordinator reviewed the exact OpenTerminal-locked chart dependency closure and approved a private local synthetic experiment. **Lightweight Charts 5.2.1**, with its sole dependency **fancy-canvas 2.1.0**, passed an actual-library render/update/resize/disposal probe. Two package tarballs were verified against the original lock's SRI and every extracted file hash; no dependency install or application startup occurred. The standalone bundle was served only from ephemeral loopback with synthetic OHLC data, visible TradingView notice/link, restrictive CSP and page-request interception.

The probe produced 201 expected records after replacement/append, finite chart coordinates, no overflow at 1000/390 widths, disposal of all seven canvases, zero uncaught exceptions and zero external page requests in two same-profile lifecycles. This closes a small actual-library feasibility item; it does **not** close the full upstream/runtime/native comparison or select a production dependency. Read the [exact dependency review/protocol](../../../../phase-a/evaluation/a02/PRIMITIVE-PROPOSAL.md) and [runtime evidence](../../../../phase-a/evaluation/a02/CHART-RUNTIME.json). Chart-display numbers remain separate from the unchanged exact-integer kernel. Fancy-canvas has MIT metadata but no license text in its published tarball; distribution/production clearance remains open. No art direction or existing preview changed.

## Ready queue versus genuine blockers

The remaining desktop comparison is **not blocked by visual selection or a blanket requirement for fresh owner permission**. Existing Phase-A authority includes synthetic comparisons and reviewed pinned local dependencies. The following distinction prevents a review prerequisite from being misreported as a permanent block:

| Next task | Actual state | Bounded scope / gate |
|---|---|---|
| Qualify the actual OpenTerminal grid UI closure | **Ready now** for read-only package-byte/license/script review | [Lock-derived closure proposal](../../../../phase-a/evaluation/a02/GRID-CLOSURE-PROPOSAL.json): `react-grid-layout@1.5.4`, the exact pinned React/ReactDOM peers and their transitive runtime graph. Review a pinned local build tool or supported published artifact; do not hand-build a module bundler. Coordinator can accept reviewed pins within current authority. No visual decision required. |
| Execute an equivalent synthetic grid slice after that gate | **Ready after dependency review**, conditional on package compatibility and time remaining | Three generic resizable panels with synthetic table/chart/evidence, mode/account labels, keyboard alternatives and saved layout; mount the already-qualified chart primitive, retain exact-integer kernel, and run the same invariants. No upstream server, API routes, login, vault, intelligence engine or art rewrite. Record actual review/rework and failure findings; no need to build a whole fork. |
| Blix UI workflow extraction | **Ready source analysis**, dependent on a bounded module closure being selected | Inspect a small display-only component and enumerate its actual API/store/import edges. Replace external edges with labelled fixtures before execution. Do not run `server.js` or import broad page/startup trees merely to obtain a comparison. |
| Controlled desktop comparison of equivalent passing slices | **Dependent**, not intrinsically blocked | Requires those slices actually built and reviewed. Existing kernel/library timings cannot substitute for equivalent work. Use observed same-machine lifecycle measurements and report limitations; no invented winner. |
| Native/hardware qualification | **Blocked by environment/device capability** | No available native SDK/device qualification evidence. Desktop browser emulation is not a native or physical-device measurement. |
| Production redistribution/dependency award | **Blocked by unclosed rights/qualification evidence and outside this slice** | Fancy-canvas license text/source provenance remains incomplete. The local experiment was accepted without treating that as production clearance. No production adoption or public distribution follows. |

**Recommended next ready assignment:** the narrowly scoped grid package/build closure review above, followed—if review passes—by the generic synthetic grid slice. This is a review dependency within authorized A02, not a request to reapprove the product strategy. Retain the five-day/$0 cap and report incomplete comparison at the cap. A larger full application fork is unnecessary for this next task.

## Selective grid slice subsequently exercised

The next ready grid task above was carried out after coordinator review of the exact 14-runtime/two-build package closure. Actual React `19.3.0`, grid `1.5.4`, chart `5.2.1` and the current shared kernel now pass a generic three-panel synthetic slice: pointer/keyboard resizing, saved layout/reload, two-profile/three-mode isolation, exact reservation/receipt replay, storage-failure denial, evidence inspection and 390px layout. [GRID-EVALUATION.md](../../../../phase-a/evaluation/a02/GRID-EVALUATION.md) records exact dependencies, build/source hashes, reproducible checks, observed harness rework and limits; [GRID-RUNTIME.json](../../../../phase-a/evaluation/a02/GRID-RUNTIME.json) is the frozen runtime record. No application server, package lifecycle script, art redesign, new spend or production award occurred. The table above preserves the order in which this task became ready; it is now executed for the stated slice, awaiting independent review. Full upstream/native comparison remains partial. Next ready source work is a small Blix display-only workflow closure analysis.

## Blix workflow boundary subsequently isolated

Nine exact pinned source files were read for the [Blix display-only workflow closure](../../../../phase-a/evaluation/a02/BLIX-WORKFLOW-REVIEW.md). Aggregate fee inference, metric polling, global timers/stores, artwork, quote APIs, wallet actions and page-global confirmation policy were excluded. After coordinator source review, a newly authored props-only receipt display was exercised in the existing generic React/grid/chart slice, using the same reviewed dependency closure. It labels all outcomes `SIMULATED`, preserves correlation/provenance and uncertainty, rejects live mode/mismatched receipts, and cannot mutate the kernel through presentation. Neutral status text introduces no success-green or final palette choice. The current runtime report has 18 acceptance assertions; these are local synthetic checks, not production acceptance rows or a separate full Blix runtime comparison.

The coordinator subsequently caught a cross-worktree emitted-bundle hash mismatch. A [private staging correction and three-root reproducibility proof](../../../../phase-a/evaluation/a02/BUILD-REPRODUCIBILITY.md) closes the location dependence without ignoring bundle drift or changing the kernel. Input content, modes and modification times remain unchanged; only a private copied build binary is made executable. Full runtime verification still checks the bundle and now pins its build helper and staged input map.

A controlled [common-scenario comparison](../../../../phase-a/evaluation/a02/SCENARIO-PARITY.md) now verifies both interfaces against equal economic/evidence inputs, full persisted journals, policy revocation, historical replay and corrupt-state recovery. Charts/catalogues/layout controls still differ; this is functional parity, not an equal full-app or performance benchmark. The receipt diagnostic now includes the complete serialized journal, strengthening the earlier selected-fields assertion. [Finite queue disposition](../../../../phase-a/evaluation/a02/EVALUATION-DISPOSITION.json) lists completed selected work, genuine environment/evidence gaps and a still-ready finite synthetic feed-state probe; it does not falsely call unstarted desktop work blocked or full A02 complete.
