# Local synthetic chart workspace

Candles/OHLC, volume, 1/5/15-minute aggregation, linear/log price scale, fit/zoom, optional 10-bar SMA and 10-bar rate of change, synthetic launch/trade markers, and an equivalent accessible table/event list. Prices and volume are generated offline. There are no live feeds, signals, order entry, replay/backtest, Pine, external accounts or transactions.

The wrapper requires an **explicit local path** to the already admitted Lightweight Charts 5.2.1 standalone bundle, SHA-256 `e21cc5caa0226ef30bd8549c50b9ef926615f2a4ee6b4e486353477a55f598cf`. The third-party runtime is not committed or redistributed. Missing/wrong bytes fail closed; there is no download or install fallback.

```sh
node --test phase-a/launchpad/overnight/chart-study/data.test.mjs
node phase-a/launchpad/overnight/chart-study/server.mjs --bundle /absolute/path/to/reviewed/lightweight-charts.standalone.production.js
node phase-a/launchpad/overnight/chart-study/browser-check.mjs /absolute/path/to/reviewed/lightweight-charts.standalone.production.js
```

The existing cache used for the recorded local run is `/workspace/BARK-a02-evaluation/phase-a/evaluation/a02/.package-review/lightweight-charts/package/dist/lightweight-charts.standalone.production.js`. Availability on another host is not assumed. The temporary HTTP server binds only literal loopback and auto-stops after 15 minutes when started through its CLI. The browser runner closes the server/browser and removes its temporary profile.

## Reuse and source-use boundary

Approach C: same already reviewed and locally executed standalone distribution, not a new package integration or production vendor award. The exact Apache 2.0 license, TradingView NOTICE, upstream README and package metadata supplied in the earlier source review are retained under `notices/`. The UI retains the renderer's attribution logo and a visible TradingView notice/link. The upstream README also notes incorporated tslib under BSD Zero Clause and the package declares fancy-canvas 2.1.0 under MIT.

The previously inspected fancy-canvas tarball contains metadata but no separate full license/copyright text. No text was invented or fetched. Runtime redistribution/production source-use completeness, including embedded notices, remains a dependency. This checkpoint only uses caller-supplied previously admitted bytes for private local execution. `REUSE-RECEIPT.json` records the exact current evidence; old audit artifacts stay unchanged.

## Data and limits

Fixture OHLC uses integers at scale 10,000; chart rendering converts those bounded values to display numbers. Aggregation retains first open, maximum high, minimum low, last close and summed volume. Missing minutes are not filled. SMA/ROC retain unavailable warm-up values, and the exact numerator/denominator is available in the calculation result. These illustrations are not validated market analytics or predictions.

All data comes from this repository's fixed fixture. UI controls and HTML tables are local. `style-src 'unsafe-inline'` is scoped to this loopback harness because the admitted renderer sets inline layout styles; scripts remain self-only, no eval or external fetch. No persistent server, secrets or production CSP decision is introduced.

Implementer checks cover deterministic calculations, malformed bars, exact aggregation/volume, warm-up, control interactions, table/markers, desktop/mobile sizing, keyboard controls, missing/wrong runtime rejection and absence of external requests. Screenshots are in [previews](previews/index.html). This is browser-level evidence only; independent review, native devices, assistive technology, full catalogue, production performance and licensing qualification remain separate.

Visual identity follows the admitted Obsidian & Champagne tokens: neutral page/card/control surfaces and borders, champagne accents, Arial wordmark. Green is confined to strictly positive price candles and corresponding volume bars; unchanged open/close candles, their borders/wicks and their volume bars are neutral. Browser checks inspect computed backgrounds and actual screenshot pixels outside that financial plot.

## N13 annotations and saved presentation

Horizontal price levels, two-anchor trend segments and literal text annotations use exact UTC seconds and four-decimal fixture prices. The accessible object list supports selection, editing, deletion, hide/show and drawing-only undo/redo. Pointer picking only fills editable coordinates; it never creates an object or an order automatically. Invalid coordinates reject visibly. Neutral/champagne SVG presentation sits outside the renderer's series data and cannot modify candles or financial state.

The admitted renderer maps integer bar indexes and rounds its inverse. The owned adapter interpolates adjacent supported coordinates to retain anchors between bars, including aggregation and missing-bar gaps. Overlay projection is refreshed after renderer layout, resize, scale and pointer interactions. Objects outside the current view remain listed with their original coordinates.

Explicit browser Save stores a versioned presentation for that origin: interval, linear/log scale, SMA/ROC visibility, annotation visibility and annotation objects. Reload at the same origin restores it. A random-port server restart creates a different origin; **export/import is the explicit portable restore path**, not automatic cross-origin persistence. Unsupported/corrupt input leaves the valid view intact and never silently replaces saved bytes. Imports do not change browser saves until explicit Save. Viewport zoom/pan, selection and undo history are temporary; they are not part of this supported saved format. The local 64-KiB/1,000-object defensive file bounds are harness resource limits, not product limits or pane counts.

```sh
node --test phase-a/launchpad/overnight/chart-study/data.test.mjs phase-a/launchpad/overnight/chart-study/presentation.test.mjs
node phase-a/launchpad/overnight/chart-study/drawings-browser-check.mjs /absolute/path/to/reviewed/lightweight-charts.standalone.production.js
```

The new browser runner does not rewrite old captures. Add `--capture` only to refresh the separate `DRAWINGS-BROWSER-RESULTS.json` and `previews/drawings-*.png` evidence. [New annotation captures](previews/drawings.html) and `DRAWINGS-EVIDENCE.json` preserve the changed scope separately from the original receipt/PNGs. Source mapping covers a bounded subset of CH12/14/17/21, not the complete chart catalogue. Independent acceptance, native devices/assistive technology and production source-use qualification remain separate.

## N21 optional EMA and Wilder RSI

Optional EMA10 and Wilder RSI14 extend the CH05/CH06 common-study families only. Both plots start off for a new view. These fixture periods do not select production defaults or the final indicator count. Values always remain available in the accessible data table, independent of plot visibility. There is no order/alert/financial dependency, signal, recommendation, backtest or live feed.

`common-studies.mjs` defines completed-close formulas at the existing scale 10,000. EMA10 uses an SMA seed of 10 contiguous closes, then alpha = 2/(10+1). Wilder RSI14 seeds mean gain/loss over 14 contiguous close changes (15 closes), then alpha = 1/14 smoothing. The explicit fixture convention is 100 with gains/no loss, 0 with loss/no gains, 50 when both are zero; no universal library convention is implied. Version identifiers are `FIXTURE_EMA_SMA_SEED_V1` and `FIXTURE_RSI_WILDER_SMA_SEED_V1`. Recurrences use binary64 without internal decimal rounding; EMA displays 4 decimals and RSI to 2. These are display calculations, not exact money/settlement arithmetic.

Missing/invalid close, missing interval and incomplete aggregate buckets restart the independent span and full warm-up. They never become zero. Each valid span has its own renderer line, preventing a line across unavailable segments. Whitespace entries retain observed timestamps, including warm-up, so RSI's logical time indexes align with the main chart; no missing OHLC bar is synthesized. Seed/warm-up/available counts and limitations remain visible; full formulas are in expandable details.

Presentation version 2 adds `ema`/`rsi` flags. Version 1 files explicitly normalize to version 2 with both flags false and all prior controls/drawings retained. The existing storage key remains for compatibility; old saved bytes are not rewritten until explicit Save. Version 2 reload/export/import and invalid-data retention use the existing latest-intent/startup race protections. A new port still requires explicit portable import; no automatic cross-origin restoration.

```sh
node --test phase-a/launchpad/overnight/chart-study/data.test.mjs phase-a/launchpad/overnight/chart-study/presentation.test.mjs phase-a/launchpad/overnight/chart-study/common-studies.test.mjs
node phase-a/launchpad/overnight/chart-study/studies-browser-check.mjs /absolute/path/to/reviewed/lightweight-charts.standalone.production.js
```

`--capture` on the **new** runner updates only `STUDIES-BROWSER-RESULTS.json` and `previews/studies-*.png`. [Common-study captures](previews/studies.html) and `STUDIES-EVIDENCE.json` remain separate from every older receipt/PNG. 27 Node tests, nine new Chromium groups and the existing 16 drawing/import/startup regression groups pass. The tests include hand-calculated golden vectors, rising/falling/flat/gaps, unknown and partial input, stream-prefix/batch equality and no look-ahead. Fixed completed bars do not qualify a production forming-bar update protocol. Independent review and the prior renderer/source-use limitations still apply.

## N35 optional Bollinger bands and MACD

[The new study receipt](bands-macd-2026-10-26/README.md) specifies Bollinger20/2 population deviation and SMA-seeded MACD12/26/9, both off by default. Presentation v3 preserves exact v1/v2 maximum-size acceptance and adds only those flags. Separate tests and captures retain all earlier receipts; synthetic calculations are not trading signals or production qualification.

## N36 drawing duplication

The object-tree Duplicate action creates a selected independent copy at unchanged canonical coordinates, preserving hidden/type/text/tone fields. Existing history, byte limits and presentation schema apply. [The scoped receipt](drawing-duplicate-2026-10-26/README.md) records keyboard/emulated-touch, storage, rejection and import-race evidence.

## N37 drawing edit locks

[The v4 lock receipt](drawing-lock-2026-10-26/README.md) adds model-enforced drawing edit/delete locks, preserving viewing/hiding and lock state on copies. Legacy layouts restore unlocked with unchanged content/capacity. This is an editing convenience, not a security or financial control.

## N39 named local layouts

[The named-layout library](layout-library-2026-10-26/README.md) keeps independent origin-local snapshots in a separate key. Loading, replacing and deleting require explicit review; duplicate names never silently overwrite. Original single-save and single-layout export/import remain available. Library corruption or quota failures do not reset the chart or stored data.
