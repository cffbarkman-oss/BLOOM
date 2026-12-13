# P12 newer native-wheel correction

The frozen visible consumer `5e07ecc587e2b55c64c74dd7e5d4dcf8afcd2ba9` reintroduced a stale horizontal-range write during manual same-interval refresh. The native renderer queues that write; a subsequent trusted horizontal wheel changes the current range, then the queued write restores the older captured range. The original reviewer failure and exact unchanged driver are retained here. This is a demonstrated P2 regression, not a vendor defect or financial action.

The correction removes the captured-range write. Existing native same-domain retention preserves candles/OHLC and study-control windows; initial/load/profile/interval paths still explicitly Fit. No delayed restoration, generation rebasing, private renderer API or vendor/source-data/math change is added. The already-reviewed active price-series/marker bindings, schema budgets and rollback remain unchanged. Only `app.js` is changed at runtime; the server/static manifest bytes are unchanged.

## Actual checks

- The unchanged independent three-case wheel driver passes: plain wheel, held wheel-only positive control, and held EMA-toggle then trusted wheel. New range survives all four later checks.
- A derived six-case driver adds OHLC+EMA, candles→OHLC and OHLC→candles before the trusted wheel. Every display-change case retains the immediate native wheel range after releasing held frames and across four late observations. These are local Chromium/CDP controls, not physical-device performance measurements.
- The existing five visible-consumer browser groups pass again: native BarSeries/data/window/markers/drawings, 390/320 keyboard controls, v4 default and explicit v5 reload, import/named/current-view, and exact project-bound save/restore.
- The existing three device-profile groups pass: original two-pane, eight desktop with hidden panes, and independent two-mobile/eight-desktop current-view roundtrip. Old save bytes remain unchanged except their explicitly requested existing save operations.
- The separately versioned source checker validates frozen5e evidence historically, current changed app plus unchanged inherited runtime, all correction artifacts, and two corruption controls. Original `EVIDENCE.json`, results, captures and source checker are not overwritten.

The 390px corrected capture was inspected: native OHLC bars, visible price-view control/focus, study panes and drawings remain readable with no horizontal overflow. Browser reports record server/browser cleanup. Tests are scoped to the changed manual refresh boundary; unchanged pure codec/math/security/financial suites were not rerun. Independent review remains required; this document does not accept its own correction or claim complete CH01/catalogue/production qualification.

Run source validation with `node phase-a/launchpad/overnight/chart-study/price-view-newer-wheel-source-check.mjs`; add `--runtime-commit <corrected-commit>` to validate immutable integration bytes. Use the original source checker with `--runtime-commit 5e07ecc587e2b55c64c74dd7e5d4dcf8afcd2ba9` only for its historical candidate.
