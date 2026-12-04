# CP-C03 candidate01 actual browser findings

**Candidate `74536f6d462695dc2ffc1ef15c4dee512bb3ba42` does not pass the focused consumer check. Two distinct P2 findings require the local author's correction.** No runtime code was changed by WORKING. The preserved run reports27 checks:24 pass and3 failing rows, with two rows reproducing the same event-display issue at different widths. These are two bugs, not three accepted/rejected product outcomes.

## W-1: offered clock control can run before native charts exist

The test delayed the first native `crypto.subtle.digest` completion while `makeViewSource` was awaited. The real32-byte SHA-256 ArrayBuffer was returned unchanged after release; no fabricated hash, unsupported crypto implementation or failed network was supplied. The actual390px form offered an enabled Display clock selector while `chartStudy` was not ready. Native End/Enter selected Browser local.

The handler at `app.js:25:215` raised `ReferenceError: Cannot access 'chart' before initialization`, because it accesses `[chart,mchart,rchart,dchart]` before their declarations below the awaited source binding. After release the chart becomes ready with clock mode local and rows/axis callbacks showing08:00 GMT-4, while the badge still says UTC and the table header UTC time. The uncaught exception and inconsistent UI are preserved in raw JSON and `startup-offered-clock-after-real-hash-release.png`.

Ordinary ready-state controls at1440/390/320 do not throw, providing the normal initialization control. The readiness checker permits either a safely disabled early control that later initializes UTC, or an offered early choice that is safely applied with matching Local chrome. It does not require enabling a not-ready control or silently discarding an offered choice. Local author retains implementation choice; WORKING made no fix.

## W-2: ordinary Local switch leaves standalone event times in UTC

After the ordinary ready-state switch to America/New_York, native tick/crosshair format callbacks and the OHLC table show local08:00/08:37/09:23 GMT-4, but the standalone event list still shows12:00/12:37/13:23 GMT+0. This repeats at1440 Candles and390 OHLC. The event list is initialized once outside `refresh`; clock changes refresh rows/summary but do not redraw that list. This is a supported ordinary control path, not an invalid input or fixture-qualification claim.

The grounded Orchard320px case correctly has no associated project event fixture and no standalone fallback events; it is a passing negative, not another failure. Reformat existing canonical event timestamps when the selected display mode changes; do not change event identity/order/history or infer new project events.

## Passing scope and limits

The actual cached5.2.1 renderer is used. Ready-state UTC default and native Local selection, America/New_York zone label, public native localization/time-scale format callbacks, changed native screenshot buffers, table output, Candles/OHLC modes, canonical candles/markers/order/source binding, logical window and drawings pass. Named native clock AX and root viewport reflow pass at1440/390/320. Explicitly validated mixed v1–v5 raw named records and the original v4 save slot remain byte-identical; reload returns UTC without auto-writing them. A controlled missing resolvedOptions zone disables Local without claiming a guessed Local mode; this does not claim the actual host lacks Intl. Pure author tests are run/reported separately by root.

The callback observations are from public native chart APIs captured by a pass-through createChart wrapper. No private method, renderer/source data change or new chart was used. This check does not independently certify a physical crosshair gesture, native-device behavior, human assistive technology, full WCAG/CH03, production, financial state or p95/FPS. No order/account engine is opened or prearmed; canonical bar/event order is checked, not production order execution.

One five-session run occurred,2026-10-27T16:48:59.520Z–16:49:07.282Z. All browsers and the loopback harness closed; no runtime write, package/install, provider/model/financial call or additional agent occurred. The startup image was visually inspected and corroborates the Local selection/UTC badge mismatch. No additional browser rerun was performed to seek a different result.

## Exact checker provenance

`EXECUTED-DRIVER.mjs.txt` is byte-identical to the driver SHA recorded in the raw failed run (`8adf312171c1e2bbd33ba2948918dbc51a79019bee535a097525bea11666fb46`). The current reusable checker has one explicitly disclosed source-only refinement: it permits a safely disabled early control. That is a valid prospective fix and did not occur in candidate01, whose actual early control was enabled. Three source-only readiness-predicate controls pass; the recorded candidate's exception/mismatched state still rejects. The reusable checker was syntax-checked but not re-executed after this predicate refinement. Do not relabel original raw evidence as a run of a different checker hash.

Command: `node phase-a/launchpad/overnight/chart-study/display-clock-browser-check.mjs --output <new absolute empty directory> --bundle <existing admitted bundle> --runtime-commit <exact source commit>`. Local Claude remains the sole runtime author. Candidate02 requires its own source-bound changed-boundary checks and independent acceptance; this report grants neither.
