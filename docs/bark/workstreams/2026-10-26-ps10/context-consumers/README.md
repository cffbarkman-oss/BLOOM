# Selected-project context in the existing discovery and order studies

PS10-P03 implements read-only consumers of accepted contract `eb23f220c08e28c89364b3ffd33b768e10f07e81` (independent review `e5b139afed0c7add668f71c8c0a4a6123c201875`). Base `0c2b593a319aa6d83128f382ba33adc84b6de8e4`; first author work 26 October 2026 at 16:46:13 UTC. This candidate still requires its own independent engineering review and integrated journey checks.

The existing exact project page offers an identity-bound link to the existing manual-order document. The selected read-only instrument/dataset is visibly separate from the executing `mock-base` / `mock-quote` book. The card never supplies quantity, price reference, observation, balance, permission or order. Echo's duplicate ticker stays missing; unsupported identities stay unknown. Existing Moss remains a separate unbound chart context. Catalogue seed, generated chart close and real/live quote are distinct; this order card forwards no price at all.

The card updates only its own DOM slot. Changing context therefore leaves an already reviewed manual scenario, checked consent, pending/partial/unknown intent and cancellation/reconciliation controls intact. Async generation and exact selection checks fence stale resolutions. There are no new journal fields, initial-state hashes, reducer actions or writes. Safe missing/unknown states retain manual-book recovery. Malformed URL selectors are explicitly rejected, with a deliberate link to the standalone book; they do not silently select a different project.

## Runtime integration contract

- Existing `creatorHarness.setNavigation({kind:'orders', origin})` remains unchanged.
- Optional `creatorHarness.startHarness({directory, relatedChartStudy:{kind:'chart',origin}})` or returned `.setRelatedChartStudy({kind:'chart',origin})` configures the chart destination; setter accepts `null` to disconnect. It is runtime configuration outside the journal. Only strict literal loopback origins pass.
- Root should configure a chart destination only after its `/project` reader is accepted. Default `null` renders an honest unconnected message without a broken active chart link.
- Chart reader route: `/project?context=` plus `encodeURIComponent(encodeContextRequest(selection))`. Order reader route: `/?context=` plus that same canonical request. No arbitrary static/API query stripping or proxy route is admitted.
- New fixed static module aliases serve the accepted contract, authored fixture facts, chart data helper and existing pure digest helper. No chart runtime, provider or SDK executes in these consumers.
- Root owns launcher/workspace-index and exact server-manifest refresh. Interface and order server hashes are recorded in `EVIDENCE.json`; this work changes both.

## Verification and limits

Run `node --test --test-reporter=tap phase-a/launchpad/overnight/interface/context-links.test.mjs phase-a/launchpad/overnight/interface/navigation.test.mjs phase-a/launchpad/overnight/interface/action-response.test.mjs phase-a/launchpad/overnight/order-study/action-response.test.mjs` (19 tests), then `node phase-a/launchpad/overnight/interface/context-browser-check.mjs` (10 browser groups). The latter uses existing native CDP, loopback harnesses and temporary journals; it closes browsers/servers and removes test directories.

Browser checks cover actual native separate-view navigation; unchanged creator reviewed quote/consent; card-only manual review preservation; held stale validation; 40/100 partial then unknown intent/reservation; actual reload; missing/unknown maximum-length identity at 320px; deliberate malformed-selector recovery; exact Echo identity without relabelling the older quote; native Enter recovery navigation and named AX region/form. Screenshots at 1440, 390 and 320 CSS pixels were visually inspected. These are Chromium emulation and synthetic engineering checks, not native-device, participant, production capacity or financial qualification.

Two initial test-driver failures remain under `evidence/attempt-01` and `attempt-02`: scripted popup click lacked a browser gesture; a deliberately held Promise was inadvertently returned to CDP's awaitPromise evaluator. Native input and an explicitly nonawaited setup fixed the driver. No runtime defect or backend bypass is inferred from those failures. The successful run is recorded separately in `evidence/BROWSER-RESULTS.json`.

`node phase-a/launchpad/overnight/interface/context-source-check.mjs` binds the candidate's sources/results and selected immutable inherited dependencies. `--runtime-commit <commit>` checks these exact bytes at a frozen revision; it is a successor proof, not a rewrite of older receipts. It does not claim a complete transitive repository audit. P02 contract files, financial models, journal, primitive fee code and kernel remain unchanged; no package/provider/SDK/signing/funding, source fetch, deployment or public publication occurred. Resource cost is unmeasured; no new spending is authorized or asserted as measured zero usage.

The initial source-check attempt expected TAP totals while Node selected its terminal spec reporter. The preserved `SOURCE-FIRST-RESULT.txt` records that evidence-format failure. The documented test command now explicitly selects TAP; no runtime or acceptance assertion was relaxed.
