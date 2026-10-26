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
