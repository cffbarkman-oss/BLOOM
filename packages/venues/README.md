# @bark/venues

## Purpose

Unify provider observations and venue capabilities, including versioned read decoders and unavailable results. See [venues.md](../../docs/venues.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `VenueAdapter`, `VenueUnavailableError`, `Observation`, `DexScreenerVenue`, `validateVenuePairIdentity` and Raydium migration read decoders.

The root also exports these read-only quote, evidence and consensus modules. Amounts are bigint atomic units. None of them builds a transaction, signs or adds a Bark fee (Bark's fee is 0 bps). Each module's header comment states its sources, rounding and what it does not cover; anything it does not cover stays unknown, never zero.

- [rugcheck](src/rugcheck.ts): `createRugCheckVenue`, `decodeRugCheckReport`. The RugCheck token report as a labelled second safety source (owner picks M2, M4): on-chain `facts` kept apart from RugCheck's own `providerView`, neither a Bark verdict. The venue makes one keyless read through the shared read client (inject `fetch` in tests); callers keep mainnet reads behind the `BARK_MAINNET_READ` opt-in, and nothing user-facing uses it before the legal answers (B9).
- [lp-protection](src/lp-protection.ts): `evaluateLpProtection`, `LP_LOCKERS`, `LP_BURN_ADDRESSES`. Pure: splits a pool's LP into burned, burn-address and counted-lock parts from caller-decoded facts and a caller clock; the rest is `notKnown`, uncounted locks are listed with their reason, and there is no safe or protected label (M1).
- [raydium-cpmm-quote](src/raydium-cpmm-quote.ts): `quoteRaydiumCpmmExactIn`, `quoteRaydiumCpmmExactOut`. Pure exact-in and exact-out quotes against a decoded Raydium CPMM pool, with the venue trade and creator fees; returns a result union with a typed error code.
- [meteora-dlmm-quote](src/meteora-dlmm-quote.ts): `quoteDlmmExactIn`, `decodeDlmmFeeParameters`, `dlmmBinPrice`, `dlmmFeeRates`. Pure exact-in bin walk over caller-supplied Meteora DLMM bins with base and variable fees; throws `DlmmQuoteError` or `DlmmInsufficientLiquidityError` at the first bin it was not given, never extrapolating.
- [whirlpool-quote](src/whirlpool-quote.ts): `quoteWhirlpoolExactIn`, `quoteWhirlpoolExactOut`, `readWhirlpoolQuoteInput`, `whirlpoolSqrtPriceAtTick`. Pure Orca Whirlpool quotes inside the current tick-spacing interval; a trade that would cross it is refused as `crosses-tick` with the largest amount that stays inside.
- [launchlab-quote](src/launchlab-quote.ts): `quoteLaunchLabBuyExactIn`, `quoteLaunchLabSellExactIn`, `launchLabGraduationDistance`. Pure Raydium LaunchLab constant-product curve quotes and the distance to the end of the curve; rounding pinned by recorded devnet trades, missing fee rates refuse the quote.
- [route-table](src/route-table.ts): `buildRouteTable`, `canonicalPair`. Every pool for one mint pair as one deterministic table, ranked by one mint's reserve; pools with unreported, stale or conflicting reserves are listed with liquidity unknown and the reason. A depth proxy, not a quote.
- [price-consensus](src/price-consensus.ts): `priceConsensus`, `DEFAULT_MIN_AGREEING`. One reference price from several sources by exact integer median, with stale, future and outlier sources set aside and named; too few agreeing sources gives no consensus, never a midpoint.

No exported name of these modules collides with another root export, so they are re-exported whole.

## Stability

Private 0.1.0 workspace; Reference adapters only; each declared capability is evidence-scoped. Read layouts/provider parity remain unqualified where recorded; legacy money paths are protected regions. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F16. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/venues/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
