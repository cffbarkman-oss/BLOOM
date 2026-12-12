# P12 price-view codec dependency only

26 October 2026. Base frozen P10 `714e1e0426f4db1c1e43c198b924a14b61977bfa`. The approved first-release sequence says Candles/OHLC; CH01 explicitly lists OHLC bars. Existing chart data and equivalent OHLC table were already present, but the renderer had only CandlestickSeries and no OHLC-bar choice. This phase prepares the saved-format dependency only. **No visible OHLC renderer/UI was implemented, no consumer is accepted, and this codec must not be reported as delivered OHLC viewing.** Parent retains the runtime-release/integration gate.

Only `presentation.mjs` and its two existing presentation test files changed. App/index/server, vendor, data, studies, drawing algorithms, workspace, named library, project/current-view and all other runtime files remain exact base bytes. P10's branch retains its v4 codec and original receipts. Historical source guards continue to describe their exact frozen revisions; this versioned source overlay does not rewrite their hashes.

## Exact contract

- Raw v5 requires the existing complete presentation controls plus `priceView:'candles'|'ohlc'`. Unknown enum values, missing/extra/hidden/accessor controls and unsupported versions fail closed.
- Raw v1–v4 keep **their exact old fields and raw UTF-8 limits**. They cannot smuggle the new field. Parsing normalizes **in memory** to v5 with `priceView:'candles'`; existing controls, canonical anchors, drawing text/order/visibility/edit locks remain. This function writes no browser data or files and truncates nothing.
- The old exported v4 maximum is retained as `V4_PRESENTATION_BYTES=80591`. New `PRESENTATION_BYTES=80613`; the maximum added field is exactly the22 UTF-8 bytes of `,"priceView":"candles"`. `ohlc` is three bytes shorter. Existing per-drawing lock overhead remains unchanged. Validation removes only the new field when enforcing every legacy capacity; the v5 ceiling adds only that fixed22-byte allowance.
- `presentation()` infers v5 when the explicit new field is present; complete v5 controls remain strict. Legacy callers without the field still normalize through their original inferred control shape and default to candles. All raw/saved-format evolution is explicit; no unsupported option silently becomes candles.

## Focused evidence

`node --test --test-reporter=tap phase-a/launchpad/overnight/chart-study/presentation.test.mjs phase-a/launchpad/overnight/chart-study/bands-macd-2026-10-26/presentation.test.mjs`

**19 groups pass.** Existing annotation/history/missing-anchor/coordinate/strict-array behavior is retained. New cases cover explicit candles/OHLC round trips, unknown enum/version/fields, getter/symbol/sparse corruption, existing1000-row rejection boundary, source nonmutation and every v1–v4 maximum raw payload. Near-limit layouts retain all300 drawings and round-trip normalized v5; one extra byte still fails each old raw limit and the new maximum. The original accepted v1 near-limit counterexample still saves/reimports without loss, with only fixed new overhead.

One test loads the **actual frozen714 v4 parser source** read-only from Git, not a chart stub or reimplemented acceptance model. It verifies the same maximum old raw bytes are accepted, extra bytes rejected, and normalized old content is identical after stripping only the v5 field/version. No vendor, renderer, browser, provider, financial model or storage executes.

Two initial author failures remain: `INITIAL-FAILURE.txt` records a local duplicate variable name caught before tests executed; `SECOND-FAILURE.txt` records14 passing/two failing cases caused by incomplete new v5 test fixtures (missing existing required optional-study flags). The variable and fixtures were corrected without relaxing strict raw fields. Final `NODE-RESULTS.txt` passes. This history is not runtime/production evidence.

## Next gate and remaining obligations

After the P10 runtime owner releases files, the actual BarSeries consumer must consume this codec with a default-preserving Candles/OHLC control. It must prove unchanged OHLCV/source identity, optional studies, markers, neutral flat bars, canonical price↔coordinate anchors, drawings and visible windows on switch/resize/log. Project/device panes and saved-current-window wrappers must consume the explicit nested version safely. Existing named-library aggregate byte budgets and payload hashes must be assessed against normalization overhead before claiming compatibility; this phase neither edits nor qualifies them. Full current/project/device restore, original stale-import/startup fences and true local visual checks need the later consumer candidate and independent review.

No app/renderer integration, fake consumer, new module/helper, package/vendor install, new price/study/indicator/pane policy, model/provider call, financial code/action/authority, new spending, deployment, merge or protected-project access occurred. Compute usage/cost is unmeasured. `EVIDENCE.json` binds changed sources/tests/results plus exact historical and untouched runtime pins; `VALIDATION.json` reports the local documentation/source check, not independent acceptance.
