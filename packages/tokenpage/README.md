# @bark/tokenpage

## Purpose

Compose a token read view-model from supplied evidence and retain legacy rendering contracts. See [token-page.md](../../docs/token-page.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `TokenPage`, `TokenPageInput`, `composeTokenPage`, `assertPageSubject`, `renderHtmlPage` and `parseBelieveCoinRecord`.

Page sections, each a pure builder over supplied facts (nothing is fetched, nothing is rendered):

- [Risk section](src/risk-section.ts): `buildRiskSection` turns `RiskFact` values into a `RiskSection` of independent, named flags, each observed (present or absent), unknown or unavailable. There is no combined score, and an observed absence is never shown as "safe".
- [Holders section](src/holders-section.ts): `composeHoldersSection` turns a `HoldersSectionInput` into a `HoldersSection` with top holders, concentration against `HOLDER_CONCENTRATION_THRESHOLDS` and wallet clusters. Shares are floored bigint basis points of supply. A partial scan, or balances keyed by token account, gives only "at least" bounds. Missing evidence stays "unknown" or "unavailable" and never reads as an empty list or as 0%.
- [Venues section](src/venues-section.ts): `buildVenuesSection` turns `VenueRouteFact` values into a `VenuesSection` listing each pool with its liquidity and venue fee as a `PoolFact`. A value the source did not report is "unknown", not 0. Bark's fee is the constant `BARK_POOL_FEE_BPS` (0 bps, zero-fee policy) and is not an input.

## Stability

Private 0.1.0 workspace; Legacy reference view, not the frontier UI or a source of financial truth; it does not fetch evidence or confer execution authority. Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/tokenpage/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
