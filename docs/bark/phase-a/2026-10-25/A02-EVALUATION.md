# A02 source and runtime feasibility continuation

25 October 2026. Reviewed starting slice: `01bb17c35157db3ecf5f5447fc977f98572bd710`. This independent evaluation preserves the existing art, kernel and approved modular-shell direction. It does not award a framework or full application fork.

## What was actually evaluated

The archived research package intentionally delivers sampled source plus complete tree inventories. OpenTerminal's inventory has **89 blobs** (107 total tree entries) and 17 sampled files; Blix has **767 blobs** (823 total entries) and 18 samples. These are correctly delivered samples, not missing archive content.

Eight narrowly selected additional files were retrieved read-only at the exact pinned commits: OpenTerminal server manifest, root lock and startup entry; Blix web manifest/lock/config, root lock and startup entry. Their Git blob SHA-1 values match the archived pinned tree; SHA-256 values, URLs and retrieval time are recorded in [SOURCE-CAPSULE.json](../../../../phase-a/evaluation/a02/SOURCE-CAPSULE.json). Root MIT license texts accompany the quarantined source, stored as `.txt` data. **No upstream source, test, install hook, server or provider was executed.** No complete-tree download or dependency installation was performed.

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
