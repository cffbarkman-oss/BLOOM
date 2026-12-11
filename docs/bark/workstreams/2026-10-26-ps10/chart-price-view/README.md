# P12 optional native OHLC bar view

26 October 2026. This consumer builds on independently accepted codec `8b22222dee875870f2ac085494ec0b254ad33152` and P10's accepted natural-width correction `e8b66e7` (locally cherry-picked as `89abcc39b152e2c36a18a0f5f1887b830ce08781`). The earlier codec-only receipt remains historical. This is a new visible consumer candidate requiring independent review; it is not full CH01/catalogue, live market, production/performance or release qualification.

The source-backed missing boundary was **OHLC bars as a price presentation choice**, not OHLC data. Approved first-release sequencing says Candles/OHLC and CH01 names OHLC bars. Existing generated data and equivalent table were already available. No other CH01/22-family type, indicator count or pane count is newly selected.

## Renderer and interaction

The existing chart document now has `select#price-view` with exactly `candles|ohlc`. Legacy/default is Candles. Native Home/End/Enter operates it. The active series is the already admitted LightweightCharts5.2.1 `CandlestickSeries` or `BarSeries`; no vendor, data generator, study mathematics or new renderer was introduced. Both receive the same existing OHLC/time/color inputs. BarSeries legitimately omits candle-only `borderColor`/`wickColor` in its returned native data; comparisons exclude only those two style properties and compare all OHLC/time/color values exactly.

Markers detach/rebind to the active native price series. All existing price→coordinate and coordinate→price drawing paths use that active series, preserving canonical anchors. Same-interval manual type changes retain the native horizontal window and existing latest-intent/generation handling. Flat bars retain neutral color; green remains positive open→close movement. Standalone synthetic events remain, and project-bound data has no invented Moss events.

A real integration finding arose during visual inspection: replacing the first price series at the end of the series order let SMA become the price-scale source, coarsening price-axis labels. The fix uses native `next.setSeriesOrder(previous.seriesOrder())` before removal. Final checks assert active order0 and matching native formatter; final screenshots retain four-decimal price labels. Earlier pass-results and screenshots showing the issue remain separately preserved. No price values or custom formatter were changed to conceal it.

Read-only evidence contract: `chartStudy.snapshot()` adds `priceView`, actual native `priceSeriesType` (`Candlestick|Bar`), `priceSeriesOrder`, `priceFormatSample`, and actual active `renderedMarkers`. Existing `candles` is active native OHLC data, with the type-specific style distinction above. `chartStudy.whenSettled()` is unchanged. No new route or server code is needed.

## Saved-format compatibility

The accepted v5 codec is unchanged. Raw v1–v4 fields and capacities remain exact; in-memory normalization defaults Candles, with no automatic save/truncation. Explicit v5 carries `controls.priceView`. Its maximum overhead is22 UTF-8 bytes per retained presentation; `ohlc` is shorter. Earlier accepted19 codec groups are reused by exact source pin, not rerun or counted as new execution.

Original four-slot and current eight-desktop/two-mobile workspace parsers now distinguish legacy raw ceilings from envelopes containing explicit nested v5. The old raw maxima are exported separately; raw old envelopes plus one excess byte still reject. Project presentation parsing does the same. Current-view aggregate checking explicitly distinguishes original normalized capacity from the new22-byte-per-slot allowance; its source, exact windows and schema binding stay intact.

The named-library engine and its **1,000,000-byte** raw bound are unchanged. A real near-quota version2 current-view library test reaches exactly that limit using valid old nested content. Read/validation retains its exact raw bodies/hashes. Explicit replacement by a normalized v5 view that would overrun quota rejects and preserves stored bytes; no hidden widening, truncation or automatic migration occurs. Five legacy functional test fixtures now remove `priceView` when deliberately manufacturing raw v1–v4 and expect v5 normalization; old test/receipt bytes remain at their frozen Git pins.

P10's full working-state checkpoint/rollback now naturally carries `priceView` through presentation capture/install. An OHLC extension of the exact accepted rejection driver tests rejected natural-width loads with complete current controls/drawings/selection/editor/undo/redo/windows retained, plus newer trusted wheel input while old callbacks are held. Workspace atomic rejection retains all ten slots and old/raw saved bytes. No old driver or source guard was rewritten.

## Focused validation

- **5 new pure consumer groups**: four/ten-slot old/new raw limits; project envelope; exact current windows and all ten choices; 1MB old library bodies/quota/hash protection; exact single/workspace aggregate22-byte overhead.
- **5 targeted legacy functional cases**: existing original-device, current-device, project, current-view and library cases updated only for explicit v5 normalization. No broad38/14/480 campaign ran.
- **5 visible-renderer/browser groups**: actual native BarSeries and changed canvas; identical OHLC/studies/markers/drawings/nondefault window; desktop390/320 native keyboard/AX; old v4 load with no automatic write and explicit v5 reload; actual valid/invalid file import, named layout and saved current window; project-bound reviewed restore with exact source and no Moss substitution.
- **3 actual device groups**: original two-pane v5 explicit save/reload; eight desktop slots including retained hiddenH/drawings and explicit V2 save; independent mobileA/B choices with reviewed current-view load, return to eight desktop slots and unchanged V1/V2 raw keys.
- **3 OHLC rejection/newer-input groups** extend the accepted e8 P10 reproduction, preserving full single/workspace working state and late native-wheel intent.

Final results are `NODE-COMPAT-RESULTS.txt`, `NODE-LEGACY-RESULTS.txt` and `evidence/final-{browser,device,rejection}`. Four single/project PNGs and the eight-pane image were visually inspected. These are local Chromium emulation/AX observations, not physical devices, human assistive technology, participants or fullWCAG/performance acceptance. Browser/server/temp cleanup completes; no blocked external request, uncaught page exception or console error was observed in final component/device runs.

Initial evidence is retained: `attempt-01` failed on overcomparison of candle-only style metadata; `device-attempt-01` failed because a new test command used top-level await instead of an async IIFE. Neither required a runtime data change. Subsequent pre-order-fix results in `attempt-02`, `device-attempt-02`, `rejection-attempt-01` are intermediate evidence, not final-source acceptance. Visual discovery/fix of primary order justified the separately named final runs.

## Source and remaining gates

Run `node phase-a/launchpad/overnight/chart-study/price-view-source-check.mjs` (or `--runtime-commit <this candidate>` after later work). It composes frozen714/P10 correction/codec pins with this explicit current-source overlay and preserves historical receipts. Root owns launcher/manifest and the separate actual-started I07 journey. I06 remains frozen on its own accepted e8/v4 source; no P12 source is mixed into it by this task.

No data/study math, library engine, financial/interface/launcher code, provider/SDK/model calls, package/network fetch, accounts/signing/funds, new spending, P1/P2/Q1–Q6, deployment, merge or protected-project access changed. Existing renderer bundle hash remains admitted `e21cc5caa0226ef30bd8549c50b9ef926615f2a4ee6b4e486353477a55f598cf`; usage/cost is unmeasured. The qualified security, release and other capability gates remain independent of this synthetic chart work.
