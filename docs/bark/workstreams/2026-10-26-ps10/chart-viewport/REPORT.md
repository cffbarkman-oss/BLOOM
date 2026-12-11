# PS10-P06 preserve manual same-interval chart window

The original issue is confirmed and frozen at `53a474394eee2f276862fcbdd61117d4d78b1a10`: actual Moss zoom changed the horizontal range from the full0–119 to30.345–88.655, then a manual EMA toggle on the same dataset/interval reset it to0–119. Candles were unchanged. The normal explicit Fit control separately worked. The first Fit oracle used strictzero and saw1.4e-14 native rounding; its raw error was retained, the oracle was corrected to1e-6 and the actual reset failure reproduced unchanged.

## Narrow behavior change

Only existing `chart-study/app.js` runtime behavior changes. Manual scale/SMA/ROC/EMA/RSI/Bollinger/MACD changes request retention only if an existing chart has the same selected interval. The current native logical range is retained during existing alignment/render frames. A presentation-intent guard prevents an older pending restoration from overriding a later Fit, zoom, interval or deliberate layout/profile action. Initial startup, interval control changes, explicit Fit and deliberate presentation/profile apply retain their previous fit semantics.

The range is transient; no new field, file format, validator, storage key, library behavior, dataset, study formula, order/account/journal or financial permission is added. Source/drawing math, existing v1–v4 presentations, device codec and existing standalone/project routes remain unchanged. Parent owns source-guard/assembly composition; historical current-source receipts were not rewritten or exempted by this task.

## Final focused evidence

`corrected/exact-repro` reruns the frozen original proof successfully, with the exact same repro source. `corrected/final-browser-3` passes the final full four scenarios: Moss and P04 project at1440px and390px. Each exercises six manual study toggles, log/linear changes, actual native horizontal-wheel pan followed by a display toggle, exact current values/drawings, drawing undo/redo, visible study equal-timestamp geometry, explicit Fit, interval15, deliberate saved-presentation restore and a newer Fit/zoom during pending display rendering. Workspace2/8 compatibility confirms selectedA keeps its toggle window while other/hidden/mobile presentations and its save slot stay unchanged.

The actual configured width/clientWidth, not expanding innerWidth, bounds reflow. Tests use a disposable browser; each explicit fixture Save/Restore is asserted before only those test-created presentation keys are removed for the next isolated scenario. No real user profile is reset. Persisted output contains no viewport/range field.

Native wheel events are trusted and reach the actual canvas; actual changed ranges are asserted before preservation. Pointer/touch diagnostic attempts and every unsuccessful driver run are retained. A separate old-versus-new embedded390 diagnostic demonstrates native pointer and wheel panning in both versions. The extended touch sequence itself did not establish a pan, so this task makes no physical-touch or native-device acceptance claim. The final four-surface result uses the reliable measured native-wheel path explicitly labelled in every scenario.

An intermediate full driver hit the unchanged browser helper's first-target startup race while restarting a browser between cases. The final driver uses one disposable browser with controlled fixture cleanup, avoiding a new shared-helper change/retry framework. Another intermediate oracle read the latest zoom before native rendering settled; the final newer-intent assertion checks the settled visible result. These were test-driver failures, not silently relabelled product results.

## Resource observation

A proportional three-toggle standalone MACD observation uses the same fixed fixture,1440px viewport, renderer and metrics driver before and after. Exact app hashes bind the samples. Before elapsed observations were121.2/89.4/90.5ms; after123.7/92.3/92.1ms (rawprecision retained). Heap/task/layout/DOM observations and deltas are in the rawresource receipts. Three local emulation observations do not establish a performance budget, production speed, native result or statistical regression verdict. No full-layout benchmark or previously accepted financial campaign was rerun.

## Scope and integration

Requirements: CH01 viewport interaction; CH05/CH06 optional-study changes; CH17/S07/S41 reusable chart workspace behavior. This closes the same-interval reset defect, not the complete chart catalogue, linked-symbol/comparison/sharing, production or financial qualification.

Integrate the original repro commit53a4743 and the final correction commit. Independent review is required. Root must bind the new app SHA in an explicit source/assembly successor and account for its separately owned project-status CSS correction; this component receipt describes its exact tested base only. Server/launcher/old source guards and original P04/P05/I02 branches were not edited. No new package, model/resource setting, provider/chain call, signing, funds, spending, deployment, publication, merge, protected-project or financial-stage work occurred.
