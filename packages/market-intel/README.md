# @bark/market-intel

## Purpose

Derive explainable research observations such as holder concentration, developer history, clustering, bundle signals, sentiment and recorded market risk.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`detectBundles`, `buildDevProfile`, `deriveTokenMetrics`, `buildHolderSnapshot`, `aggregateTokenAccounts`, `assessRisk` and `aggregateSentiment` are representative read/research primitives.

The entry also exports the research modules below, with their option, input and report types. Each is pure and offline over caller-supplied or recorded observations, keeps token amounts exact in integer base units, rejects malformed input with an error, and reports evidence it cannot establish as unknown or unavailable, never as a reassuring zero:

- `findEarlySlotBuyers` ([src/snipers.ts](src/snipers.ts)): buyers in or near the creation slot, with supply shares and cluster facts. A timing fact, never a misconduct verdict.
- `detectWashTrades` ([src/wash-trades.ts](src/wash-trades.ts)): same-wallet and same-cluster round trips, with a lower-bound share of volume.
- `analyseDevFlow` and `classifyRecipient` ([src/dev-flow.ts](src/dev-flow.ts)): creator and attributed wallet flow since launch, with the recipient-age evidence behind each outflow class; `DevFlowError` for invalid input.
- `analyseHolderChurn`, `holderObservationFromSnapshot` and `holderObservationFromFullHolders` ([src/holder-churn.ts](src/holder-churn.ts)): new, exited and retained holders per window above a caller-set dust threshold.
- `detectWhaleMoves` ([src/whale-moves.ts](src/whale-moves.ts)): top-holder balance changes between two snapshots, with counterparties when transfer evidence is supplied.
- `analyseLiquidityDepth` ([src/liquidity-depth.ts](src/liquidity-depth.ts)): constant-product price impact of standard sizes and the largest trade within each price-move limit; other curves are unavailable or unknown.
- `buildVolumeProfile` ([src/volume-profile.ts](src/volume-profile.ts)): traded volume by exact-price bin over one window, partial when a trade row cannot be placed.
- `explainRisk` ([src/risk-explain.ts](src/risk-explain.ts)): ordered, message-id explanations of every `assessRisk` component, over the same number-valued `RiskInput`; no score when no component was observed.
- `assessAuthorityFlags` ([src/authority-flags.ts](src/authority-flags.ts)): mint, freeze, metadata, permanent-delegate, transfer-fee and transfer-hook flags, each observed-true, observed-false, unknown or unavailable, with its source or reason code.

Export names are unique across the modules, so the entry re-exports each module whole.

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
