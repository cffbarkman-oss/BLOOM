# @bark/pnl

## Purpose

Reference reporting from observed fills, including FIFO position records and separate reporting analytics. See [pnl.md](../../docs/pnl.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `Fill`, `computePosition`, `fillsFromEvents`, `portfolio`, `walletLeaderboard`, `weightedAverageCost` and `xirr`.

## Stability

Private 0.1.0 workspace; Legacy integer reporting/reference paths, not authoritative reconciliation, tax advice or settlement. Missing valuation inputs remain unavailable. Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/pnl/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
