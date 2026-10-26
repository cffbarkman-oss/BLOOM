# PS10-P01 — actual 1/2/4/8 chart workspace

26 October 2026. Frozen for independent product engineering review; no release/deployment or production/security acceptance is implied.

## Result and preserved work

`/workspace-v2` provides actual desktop1/2/4/8 independent price plots and one focused mobile chart, using the exact existing lightweight-charts5.2.1 bundle and existing data/study/drawing renderer. Compact price-first panes fit the tested desktop viewports. Tools opens the existing full editor for the focused pane, with modal/inert context, Tab/ShiftTab/Escape handling and restored focus. It does not build another chart engine or duplicate indicator math.

The accepted V2 codec remains byte-identical (`9c7d08b9df8f287e7e0ea5705c33dd333b1cf596aaedc58d3b48b9bc60476e43`). All eight desktop presentations are retained when switching down to1/2/4; mobile keeps independent A/B profiles and focus. Required renderers mount only as needed; already mounted hidden editors are retained. Same-device count/focus switches preserve unchanged editor history instead of reapplying identical presentations. Saved formats retain drawings/controls, not transient undo stacks or native time-window geometry; explicit profile loading/device reapplication retains the original presentation contract.

The original `/workspace` V1 controller, module, key/parser, HTML/CSS, old single-chart/named-library formats and original stored bytes stay separate. V2 uses `bark.local-chart.device-workspace.v2`, never an automatic rewrite of the V1 key. A fresh workspace requires explicit seed choice/review. V1 conversion requires the original source and an explicit C–H seed (fresh defaults or original desktop A/B); it preserves the original revision, desktop A/B and mobile profiles in the proposal. Loading any complete workspace explicitly replaces **both in-memory device profiles**, with complete proposed content available for review; it does not write a save. Reload likewise requires a deliberate saved-V2 review/apply.

Original V1 and single-chart links remain available. Actual browser proof restores original V1 user profiles even while the separate V2 slot is corrupt, leaving both raw keys unchanged.

## Context, persistence and authority boundaries

Source reviews bind the exact V1/V2 raw bytes, selected source/seed, current device, current presentations and intent generation. Guards run again after asynchronous renderer mounting. A device/source change refuses stale initial load/expansion without committing that proposal. Outer Save and profile transitions claim the existing pane import generation so older file reads cannot replace a newer view. Count reduction retains hidden settings; it is not an eviction or customer/paid-tier cap.

Save is explicit. Conflicting/corrupt input is not repaired or silently overwritten. Native quota refusal retains saved bytes; successful write with failed/mismatched confirmation is honestly unconfirmed, keeps the current valid view and blocks replacement until verified source review/apply. Revision overflow is refused before writing. Named layouts reuse the original library's **read** method and strict parser; review/confirm changes only the deliberately selected visible pane and leaves other panes/device/library/workspace bytes unchanged until a separate Save. Names/content remain inert text.

Same-origin fixed pane routes A–H are the only frameable documents. Original and V1/V2 workspace documents remain unframeable; only the two workspace entries admit same-origin child frames. Literal loopback, origin/credential, fixed path, GET-only and exact bundle-hash gates remain. No external URL/frame input, new data feed, backend mutation API, financial model/journal/account merge, signing or financial stage is added.

All views still use the explicitly synthetic Moss / MOCK-Q120-bar fixture. This is not a selected-project feed or proof that separate creator/order/account contexts share an asset. The accepted context contract is a subsequent consumer dependency; it is not duplicated here.

## Focused verification

- **11 Node checks:** four new V2 storage cases, current fixed route/CSP boundary, current/historical source integrity with a negative alteration control, and five existing strict V1 workspace/capacity cases. The accepted V2 codec is reused by exact hash; no unchanged financial-model or480-test campaign ran.
- **Four actual runtime browser groups:** explicit source/seed review; actual1/2/4/8 native price canvases; original Tools with keyboard focus and retained drawing/undo through8→1→8; independent mobile edits, explicit Save/reviewed reload and desktop-extra retention.
- **Seven failure/binding groups:** original V1 conversion/raw binding; stale same-revision saved body and device review; unconfirmed write/reread; quota/corruption; exact named destination/version; older file versus newer Save; original V1 fallback with corrupt V2.
- **Two held-renderer context races:** real viewport changes while known fixed pane bridges are instrumented unavailable. Both stale initial load and stale eight-pane expansion preserve prior profiles and make no save.
- **Three mobile/keyboard/AX groups:**320px outer/active-editor reflow, measured trusted browser touch focus, named modal with inert outside context, actual Tab/ShiftTab/Escape and restored focus.390px capture retained. CDP AX/emulated touch are not human screen-reader or physical/native-device acceptance; full WCAG2.2AA/16-locale/pilot qualification remains open.
- **Focused visual regression:** approved Obsidian/Champagne token values and actual screenshot pixel anchors; all eight actual plot rectangles fully within1280×900; zero green pixels outside financial plot areas. This supports the captures with assertions, but is not full-image/brand/native acceptance.

Exact commands are the `workspace-v2-*-check.mjs` scripts with the existing explicit admitted bundle path. `evidence/*RESULTS.json`, raw stdout, screenshots and `SOURCE-INTEGRATION.json` retain the exact scope. Current source verifies all three prior overlay receipts at their historical Git pins and19 immutable reused files, including V1, accepted codec, presentation/data/studies/library, notices, journal/models and shared verifier. Old receipt hashes are not overwritten or exempted.

## PS12 same-build resource/responsiveness evidence

`evidence/RESOURCE-RESPONSIVENESS.json` binds the exact measured runtime/test hashes, renderer SHA, installed browser version, UTC timestamps, per-sample metrics and before/after deltas. The final run checks source bytes remain stable throughout. Fixed workload: same generated120 completed candles per pane, same browser/fixture/settings, no real feed or user data. Readiness ends after controller completion, every visible pane's existing renderer-settle promise and two root animation frames. Resize also includes the CDP viewport round trip. No forced GC, new tool/capacity or selected performance threshold.

| Operation |2 visible |8 visible | Scope |
| --- | --- | --- | --- |
| First mount/application |671.6ms |898.7ms | One observed initial2 / first8 sample |
| Warm layout application |89.6–101.7ms |191.9–207.7ms | Three alternating repetitions |
| Warm focus change |94.3–95.4ms |94.2–112.1ms | Three repetitions |
| Warm resize |45.2–46.5ms |74.1–79.2ms | Three repetitions; actual1280×900, includes CDP |

These numbers are observations of this headless local workload, not a production/sub-half-second/native or universal capacity claim. Initial2 mounted2 frame documents,4,752 frame DOM elements and56 canvas layers; first8 mounted8 documents,19,008 elements and224 canvas layers. JS heap was8,892,924 versus14,622,332 bytes at those samples; this excludes process/GPU memory and is affected by GC. Warm2 keeps all8 previously mounted documents/presentations, so its DOM/memory is not a fresh two-pane baseline. Raw JS/task/layout/script metrics and deltas are retained; no threshold is invented from the samples.

Earlier intermediate measurements are retained under `evidence/historical/` as unqualified diagnostics: no exact build hash was captured then, and later controller corrections prevent attributing those samples to this final candidate.

## Material rework and remaining obligations

An actual strengthened assertion found that refused stale loads left their obsolete review panel visible. The correction clears reviews and returns error focus before a new attempt; before/after output and before-source hash are retained. Visual inspection caught a clipped second grid row and a mobile-hidden label overridden by CSS; actual final geometry/pixels/reflow verify their correction. A held-mount test originally bound to the wrong iframe initialization URL (`about:blank`); its diagnostic is retained separately as a **driver fault**, then bound to the fixed frame identity. It is not relabelled a product defect or passed race result.

Desktop counts and independent presentation/device storage are implemented; **linked symbols, comparison, sharing/link revocation, full saved viewport semantics and full CH17/S07/S41/product acceptance remain obligations**. Real selected-project context consumption is queued after this file lease is released and the separate contract is admitted. Production feeds/performance, native/human AT, legal/release and all financial protection/settlement qualification remain outside this implementation.

## Stamps and stop

Observed author start16:19:31 UTC. First provisional core run completed by16:34:10; final measured source/timestamps are in the resource receipt. Final candidate/review-ready UTC is reported at freeze. PS10 removes old work-time ceilings; none was reused as a stop condition. This checkpoint stops only to freeze coherent code for the existing independent reviewer. Existing model/resources/settings and $0 additional external spend remain; actual existing compute cost is unobserved. No new agent/package/provider/chain/signing/funds/deployment/merge/publication occurred. Root owns integration/assembly and the next file admission.
