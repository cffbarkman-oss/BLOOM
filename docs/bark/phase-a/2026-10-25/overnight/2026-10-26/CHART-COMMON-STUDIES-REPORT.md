# N35 optional common chart studies — implementer checkpoint

26 October 2026. New offline window only; independent review pending. Base: `1f30b0972905b21244f8c5793a047f07843fb190`.

Added the CH05 Bollinger and CH06 MACD common-study gap, using the existing synthetic chart, admitted renderer and local harness. Both controls default off. The approved catalogue, original source pins and exact bundle hash are in [SOURCE-RECORD.json](../../../../../../phase-a/launchpad/overnight/chart-study/bands-macd-2026-10-26/SOURCE-RECORD.json). No supplier, production default, extra package, financial action or broader chart family is selected.

Bollinger uses SMA20 ± 2 population standard deviations; MACD uses independent SMA-seeded EMA12/26 and an SMA-seeded EMA9 signal. Completed-close, gap, incomplete-bar, warm-up and binary64/display precision rules are explicit in the UI and [study README](../../../../../../phase-a/launchpad/overnight/chart-study/bands-macd-2026-10-26/README.md). All six values have an accessible tabular equivalent. No unavailable value becomes zero. Histogram and decorative colors are neutral.

All four visible plots preserve equal timestamp coordinates during native wheel zoom, horizontal pan, price-axis gutter growth, log display and responsive layout. The MACD plot retains an invisible autoscale-excluded actual-close time carrier when its entire study window is unavailable; without it the admitted renderer offset the short all-whitespace range. The new browser evidence verifies the correction instead of hiding the unavailable range.

Presentation v3 admits exact former maximum-size v1 (65,536 bytes) and v2 (65,560 bytes) payloads. New flags add a deterministic 31 bytes to the v2 maximum, yielding 65,591. Actual files retain all 300 synthetic drawings through import, Save, reload and export to a different origin. A delayed file read cannot reverse a newer study-checkbox intent. Original receipts and captures remain unchanged.

Validation: 39 Node tests pass, including unchanged old calculation tests, independent hand-derived nonlinear vectors, flat/small/gapped/incomplete/extreme-boundary inputs, streaming-prefix equality, future-data invariance, hostile shape rejection and exact layout limits. Seven actual Chromium groups pass with eight recorded equal-timestamp geometry samples and three new desktop/mobile/320px captures. Browser checks inspect actual renderer series values, accessible controls/table, current storage and delayed file import. No external requests or browser errors were observed. Commands and raw results are in the new study directory.

Only assigned chart files and this report changed. The original data/server, bundle gate, complete retained notices and browser helper remain source-identical; old upstream source-use/redistribution completeness remains unresolved. Existing cached runtime was reused without installation. Added authorized external spend: $0; exact existing compute cost is not observable here. Live/production performance, real devices, assistive technology and independent acceptance remain unqualified. No stage activation, release, merge, live data or execution authority follows.

## Independent-review correction: unavailable-pane time domain

The original `cac617b` receipt remains historical. Independent review identified shifted ROC and absent RSI time coordinates in the eight-bar fifteen-minute view. ROC and RSI now receive the same invisible, autoscale-excluded observed-close timestamp carrier as MACD. All carriers retain their domain while the corresponding pane is hidden, preserving alignment after toggling. No displayed study value, zero, scaling bound, calculation or presentation version changed.

Separate correction evidence is under `chart-study/bands-macd-2026-10-26/alignment-correction/`. The exact reviewer reproduction now passes; three focused Chromium groups record thirteen finite/equal-coordinate geometry samples including native zoom/pan, pane toggles, 320px and return to partial/long warm-up. Original full browser regression and 39 Node tests are repeated separately without overwriting prior evidence. Independent acceptance remains pending.
