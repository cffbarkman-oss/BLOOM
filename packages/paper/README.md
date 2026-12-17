# @bark/paper

## Purpose

Isolate paper accounts, simulated receipts, orders, resets and disclosed reference reporting from live balances. See [paper.md](../../docs/paper.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `PaperLedger`, `ReferenceSimulator`, `PaperRecords`, `exportPaperRecords`, `paperRecordsPerformance` and `PaperCompetitionPort`; the test-kit subpath is fixture-only.

- Constant-product price impact ([src/slippage.ts](src/slippage.ts)): `simulateConstantProductFill`, `constantProductQuoteUnits`, `constantProductDisclosure` and `CONSTANT_PRODUCT_IMPACT_MODEL`. Reserves are caller-supplied observations, never fetched; the disclosure names the impact model and stays simulated, not verified.
- Limit and stop triggers ([src/trigger-orders.ts](src/trigger-orders.ts)): `evaluatePaperTrigger` over a strictly ascending series of supplied price observations, returning `triggered` with a simulated receipt, `waiting`, `undecided` (for example a stale or missing price), `rejected` or `refused`. `PAPER_TRIGGER_BARK_FEE_BPS` is 0. A paper trigger is not a stop-loss or any other protection and cannot place, sign or send an order.

## Stability

Private 0.1.0 workspace; Simulation only; synthetic fills and reports cannot prove executable prices, live PnL, or permission to trade. Public competitions/refills and retention are subject to pending policy. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F14, F15. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/paper/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
