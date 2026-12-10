# @bark/market

## Purpose

Expose read-only marketplace discovery, listings, visibility-filtered search and watchlists, observed candles, and venue-route preview contracts.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`MarketService`, `MarketSearchIndex`, `PrivateWatchlistStore`, `ListingWorkflow`, `MarketDataSeries` and `VenueQuoteReport` are representative entry-point contracts.

The separate `@bark/market/test-kit` subpath exports development-only test
adapters; it is not the shared recon public index for frontier implementations.

## Stability

Local reference read models and synthetic listing workflows. Admission/removal policy awaits Q07/Q05; route previews exclude wallet or transaction parameters and require provider qualification. Candles are display-only observations, not executable prices; missing evidence stays unknown.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F14.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Offline discovery/search, listing visibility and workflow, private watchlists, evidence previews, denomination and candle replay tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/market/dist/test/*.test.js
```

## Further reading

- [market](../../docs/market.md)
- [market admission options](../../docs/market-admission-options.md)
- [listing workflow](../../docs/listing-workflow.md)
- [candles market data](../../docs/candles-market-data.md)
