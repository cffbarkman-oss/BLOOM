# Bloom advanced-charting catalogue

Owner decision on 25 October: Bloom-native tools at launch; evaluate Pine compatibility later. This includes native strategy analysis, not an implied arbitrary user-code runtime. The renderer is replaceable. No consumer TradingView subscription grants a Bloom integration or supplies market data. All groups below are public-target requirements, delivered through measured checkpoints rather than silently dropped. Named calculations are independently implemented or sourced through an approved component.

## CH01 — Price views

Candles, hollow candles, OHLC bars, line, step line, area, baseline, volume columns.

**Acceptance:** Every bar has canonical asset/venue/quote/time interval and data version; missing bars stay missing. Recompute OHLCV from the same trades and compare.

## CH02 — Derived price views

Heikin Ashi, Renko, line break, Kagi, point-and-figure.

**Acceptance:** Show synthetic-price badge; parameters and reconstruction method visible; real order triggers use executable market data, never synthetic bricks.

## CH03 — Time and scales

Second/minute/hour/day/week/month intervals; UTC/local display; linear/log/percentage/indexed/inverted scales; custom ranges.

**Acceptance:** No invented subsecond history; negative/zero data cannot enter log scale silently; daylight saving changes display, not event order.

## CH04 — Comparison

Multi-asset overlay, normalized returns, synchronized crosshair/time and independent axes.

**Acceptance:** Different history start dates and quote currencies explicit; compare net performance separately from raw price.

## CH05 — Trend studies

SMA, EMA, WMA, VWMA, HMA, Bollinger bands, Keltner channels, Donchian channels, Supertrend, Ichimoku.

**Acceptance:** Pin formula version, period, seed, warm-up, source field and rounding; unknown input yields unavailable span, not zero.

## CH06 — Momentum and volatility

RSI, MACD, stochastic, StochRSI, ROC, CCI, Williams %R, ATR, ADX/DMI, historical volatility.

**Acceptance:** Independent golden vectors and streaming-vs-batch equivalence; no look-ahead at forming bars.

## CH07 — Volume and flow

Volume, OBV, VWAP, anchored VWAP, MFI, CMF, accumulation/distribution, visible/fixed/session volume profile.

**Acceptance:** Trade-level inputs or named approximation required; wash-trade labels retained; session definitions 24/7 configurable.

## CH08 — Market microstructure

Order-book depth, time-and-sales, spread, footprint, volume delta, cumulative delta, liquidity heatmap.

**Acceptance:** Order-book tools only on real books; AMM depth is an explicitly estimated swap curve. Classifier/aggregation method shown.

## CH09 — Derivatives overlays

Funding, open interest, liquidation levels/events, margin and position risk.

**Acceptance:** Venue/instrument identity mandatory; do not infer hidden liquidations or account-wide margin from a spot chart.

## CH10 — Token intelligence overlays

Supply/mcap/FDV, launch/migration, liquidity change, authority change, developer events, holder flows.

**Acceptance:** Market-cap basis snapshot and source age visible; changed supply cannot silently move an accepted trigger.

## CH11 — Social overlays

Attributed Bloop/X/thesis markers, public source-wallet events, stream links.

**Acceptance:** Audience checked on retrieval and render; private trading activity cannot enter public chart annotations.

## CH12 — Geometric drawings

Trend/ray/extended/horizontal/vertical lines; channels; rectangles; circles; polyline; freehand; arrow; text; callout.

**Acceptance:** Anchors use time/price coordinates; undo/redo local drawings only; drawings do not place orders.

## CH13 — Analytical drawings

Fibonacci retracement/extension/fan/time zones; regression channel; pitchfork; long/short risk-reward; date/price range measurement.

**Acceptance:** Deterministic math and editable anchors; projected profit is hypothetical and excludes unspecified execution costs.

## CH14 — Drawing management

Magnet snapping, lock/hide/group/layers, styles, duplicate, templates, object tree.

**Acceptance:** Keyboard and touch editing with accessible equivalents; deleting chart object never cancels a real order without order workflow.

## CH15 — Orders on chart

Market/limit/stop/stop-limit, trailing trigger, ladder, bracket/OCO; drag-to-propose; partial-fill overlays.

**Acceptance:** Explicit capability flag native vs Bloom synthetic; proposal→review→authority→receipt; no silent auto-submit from dragging.

## CH16 — Alerts

Price/percentage/MC/study conditions, crossing direction, once/repeating, cooldown, notification channel.

**Acceptance:** Versioned predicate server-side; no duplicate alerts from reconnect; alerts are not trading permission. Server sampling limitations disclosed.

## CH17 — Layouts

Desktop 1/2/4/8 panes, saved per-device layouts, indicator/drawing presets, linked-symbol groups.

**Acceptance:** Mobile single focused chart plus comparison and full-screen tools; no paid-tier assumption introduced by pane count. Large layouts adapt to tested resources.

## CH18 — Replay

Step/play/pause/speed, point-in-time indicators, own trade reconstruction, paper practice replay.

**Acceptance:** Hide future candles, evidence and corporate/token metadata until known at replay time; distinguish corrected historical vs then-known dataset.

## CH19 — Native strategy analysis

Seven-family rule graph inspection, parameter scenarios, costs/exposure/benchmark comparison, walk-forward and out-of-sample views.

**Acceptance:** Backtests cannot be labelled live returns; parameter search data excluded from holdout; execution uses approved paper model. No unrestricted strategy-code execution in launch baseline.

## CH20 — Exports and flex

PNG square/portrait/landscape; transparent user-background overlay; 1080p 15/30/60s replay.

**Acceptance:** Always mode, period, fees, valuation/accounting version; redacted preview; copyright/permission input to legal team for user media.

## CH21 — Mobile interaction

Pinch/drag/crosshair, precise value input, landscape, haptics opt-out, screen reader summaries.

**Acceptance:** Gesture must not obscure trade confirmation; accessible table equivalent for evidence; background chart updates do not drain unbounded battery.

## CH22 — Resilience and performance

Incremental updates, bounded history window, cached gap markers, renderer isolation, layout conflict recovery.

**Acceptance:** Rendering cannot starve signing/monitoring; measure 60fps target with 30fps degraded floor on agreed devices and p95 input response <=100ms as pilot targets, not current results.

## Renderer selection experiment

Use one fixed trace per regime: liquid spot, thin new launch, empty history, reorg, order book, multiple scales, 8-pane desktop and mobile thermal run. Compare Bloom controls with Lightweight Charts, available licensed integration and an original-renderer spike only if a measured gap exists. Test same data, same machine, cold/warm loads and output numerics. Record p50/p95/p99 interaction, dropped frames, memory after 60 minutes, battery/thermal state, keyboard/screen-reader defects, exported image consistency and implementation effort. Reject numerical errors and leaked permissions before ranking speed. No renderer benchmark was run here.

## Study and drawing schema

Study: id, formula_version, parameters, input_series_ref, warmup_bars, update_policy(close_only|intrabar), pane_id, style, visibility, evidence_version. Drawing: id, owner, workspace_version, instrument_ref, anchors[{time_ns,price_decimal}], geometry, style, locked, audience, created_at, updated_at. Layout: id, owner, device_class, panels, link_groups, version, expected_previous_version. Imports are data, never executable script. Validate parameter ranges, maximum computational cost and schema; parameter limits protect service operation without silently disabling accepted orders.

Adding a new study/formula version cannot change already published backtest or event results. Existing saved objects retain original calculation version until explicitly migrated with a preview. Open questions that require rendered evidence: actual typography/art approval and gesture-comprehension results. These are design-review deliverables, not a missing vote on the product's direction.
