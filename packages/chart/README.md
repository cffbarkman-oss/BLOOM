# @bark/chart

## Purpose

Provide candle data, interval and event marker contracts and the legacy static chart representation.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`Trade`, `Candle`, `Interval`, `buildCandles`, `mergeCandles`, `Marker` and `assertCandles` describe historical chart aggregation and validation.

## Stability

Reference visualization data, not an executable price. The static SVG helper is not a production charting UI or a statement of market depth, finality or trading authority. Historical observations and their coverage must be preserved.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../docs/frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../docs/frontier/README.md)
for upstream and related review obligations.

## Tests

Offline candle-bucketing, marker and static SVG contract tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/chart/dist/test/*.test.js
```

## Further reading

- [chart contract](../../docs/chart-contract.md)
- [chart renderer](../../docs/chart-renderer.md)
- [candles market data](../../docs/candles-market-data.md)
