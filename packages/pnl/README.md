# @bark/pnl

## Purpose

Reference reporting from observed fills, including FIFO position records and separate reporting analytics. See [pnl.md](../../docs/pnl.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `Fill`, `computePosition`, `fillsFromEvents`, `portfolio`, `walletLeaderboard`, `weightedAverageCost` and `xirr`.

- Fees paid ([fee-breakdown.ts](src/fee-breakdown.ts)): `fillFeeBreakdown(fill)` returns one `FillFeeBreakdown` per `FeeFill` (a `Fill` with its observed network, priority and venue `FillFees`), adding Bark's line; `positionFees(fills, wallet, mint)` totals one position's fees (`PositionFees`, with `sharedTransactions` for transactions that also hold another mint's fills); `periodFees(fills, wallet, window)` totals one wallet's fees in a half-open `FeeWindow`, each transaction once (`PeriodFees`). Each component is a `FeeAmount` (known, or unknown with a reason; unknown is never 0). A `FeeTotal` with an unknown part is `incomplete` and carries only `knownAmount`, a lower bound, never `amount`. Venue fees stay per quote denomination (`VenueFeeTotal`); `totalLamports` is null unless every venue fee is in native SOL. `BARK_FEE_BPS` is 0 and the `BarkFee` line is always 0 by owner zero-fee policy, stated rather than observed. Reporting only: no conversion between assets, not settlement, accounting or tax advice.
- Realized PnL per period ([period.ts](src/period.ts)): `realizedPnlByPeriod(fills, wallet, mint, options)` buckets `computePosition`'s realized PnL into local days, ISO weeks or months (`PnlPeriodUnit`) of an explicit IANA `timeZone` (no default; the process zone is never read). The `PnlPeriodReport` lists every half-open `PnlPeriod` from the one containing `from` to the one containing `to - 1`, empty ones included, and `realizedBefore` plus the periods plus `realizedAfter` always equals the position's `realizedPnl`. `oversold`, `orderUnknown` and `timestampConflict` mark figures as incomplete or provisional. `MAX_PNL_PERIODS` and `MAX_PNL_PERIOD_TIME` bound the range; bad options throw `PnlError`.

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
