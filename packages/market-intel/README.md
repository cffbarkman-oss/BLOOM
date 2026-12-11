# @bark/market-intel

## Purpose

Derive explainable research observations such as holder concentration, developer history, clustering, bundle signals, sentiment and recorded market risk.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`detectBundles`, `buildDevProfile`, `deriveTokenMetrics`, `buildHolderSnapshot`, `aggregateTokenAccounts`, `assessRisk` and `aggregateSentiment` are representative read/research primitives.

## Stability

Reference observations and heuristics, not verified identity, definitive scam labels or predictive financial advice. Preserve denomination, provenance, observation scope and coverage; partial holder samples and absent data cannot establish safety. RPC-facing helpers require a caller-provided source; no live provider qualification is asserted.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F16.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Offline bundle, chronology, denomination, holder conservation, risk, sentiment and mocked holder observation tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/market-intel/dist/test/*.test.js
```

## Further reading

- [derived metrics](../../docs/derived-metrics.md)
- [economic risk](../../docs/economic-risk.md)
- [evidence](../../docs/evidence.md)
