# @bark/chart

## Purpose

Provide candle data, interval and event marker contracts and the legacy static chart representation.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`Trade`, `Candle`, `Interval`, `buildCandles`, `mergeCandles`, `Marker` and `assertCandles` describe historical chart aggregation and validation.

The entry also re-exports the chart modules below. Every exported name is unique across them, so
no export is renamed. Each module is pure and deterministic, and keeps unknown and unavailable
distinct from a value.

| Module | Main exports | What it does |
| --- | --- | --- |
| [bar-identity](src/bar-identity.ts) | `resolveBarIdentity`, `barIdentityKey`, `sameBarIdentity`, `combineBarSeries`, `barSlots`, `assertBarSeries` | Names what a bar series is (asset, venue, quote mint and decimals, interval, data version); a missing part is unavailable, and series combine only when their identities are equal. |
| [percent-scale](src/percent-scale.ts) | `declarePercentBasis`, `firstOpenPercentBasis`, `toPercent`, `fromPercent`, `percentCandles` | Percent axis against a declared or first-open basis; a missing or zero basis is unavailable, not 0%. |
| [studies](src/studies.ts) | `computeStudy`, `sma`, `ema`, `samplesFromCandles`, `unavailableSpans` | SMA and EMA with versioned formulas; warm-up and unknown input are explicit unavailable points. |
| [synthetic-views](src/synthetic-views.ts) | `deriveHeikinAshi`, `syntheticBadge`, `observedSeries`, `checkTriggerSource` | Heikin-Ashi bars carry a visible synthetic badge and are refused as an order trigger source. |
| [compare](src/compare.ts) | `compareSeries` | Overlays series on raw or performance axes and states whether their quotes match. |
| [annotations](src/annotations.ts) | `retrieveAnnotations`, `assertAnnotationRenderInput` | Keeps the viewer's own fills, orders and positions out of public annotation sets; fails closed. |
| [drawings](src/drawings.ts) | `emptyDrawings`, `applyDrawingEdit`, `startHistory`, `undoDrawing`, `redoDrawing`, `drawingsDocument`, `readDrawingsDocument`, `anchorCoverage` | Drawing model with bounded undo history and a versioned document format. |

Each module also exports its types, guards and limits (for example `MAX_DRAWINGS`,
`MAX_STUDY_PERIOD`, `MAX_BAR_SLOTS`); see the source file for the full list.

## Stability

Reference visualization data, not an executable price. The static SVG helper is not a production charting UI or a statement of market depth, finality or trading authority. Historical observations and their coverage must be preserved.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../docs/frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../docs/frontier/README.md)
for upstream and related review obligations.

## Tests

Offline candle-bucketing, marker and static SVG contract tests, plus one test file per chart module above.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/chart/dist/test/*.test.js
```

## Further reading

- [chart contract](../../docs/chart-contract.md)
- [chart renderer](../../docs/chart-renderer.md)
- [candles market data](../../docs/candles-market-data.md)
