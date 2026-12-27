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

The root also exports the LaunchLab modules of the [devnet rehearsal](../../docs/bark/backend/DEVNET-E2E-REHEARSAL.md) and the venue fee-config decoders. These five are exported by name, not with `export *`, so a helper added to one of them later stays internal until [the index](src/index.ts) lists it. None of their 90 names collides with another root export. None of them signs, sends or holds a key, and none adds a Bark fee (Bark's fee is 0 bps). The four LaunchLab modules accept only Raydium's devnet program ids and never take a mainnet Raydium id. Their evidence is recorded devnet program behaviour, not a qualification of the mainnet program.

- [launchlab-trade-ix](src/launchlab-trade-ix.ts): `buildLaunchLabBuyExactIn`, `buildLaunchLabSellExactIn`, `LAUNCHLAB_DEVNET_PROGRAM_ID`, `LaunchLabTradeIxError`. Unsigned `buy_exact_in` and `sell_exact_in` instructions as plain data, rehearsal steps D6 and D7. It refuses a non-zero `share_fee_rate`, a `minimum_amount_out` of 0, a pool that is not funding, Token-2022 mints and any pool it cannot tie to its seeds.
- [launchlab-launch-ix](src/launchlab-launch-ix.ts): `buildLaunchLabInitializeV2`, `checkLaunchLabLaunchSigners`, `LaunchLabLaunchIxError`. The unsigned `initialize_v2` launch instruction of step D5, with exactly two signers: creator and fresh mint. It refuses unless the PlatformConfig and the plan both set fee rates of 0 and the platform takes nothing when the curve graduates.
- [launchlab-claim-read](src/launchlab-claim-read.ts): `readLaunchLabClaimBalance`, `launchLabFeeVaultAddresses`, `LaunchLabClaimReadError`. Read-only creator or platform fee-vault balance for the zero-amount claim drill of step D10, summed over the current and the legacy vault. Only `observed` carries an amount, so `unknown` and `unavailable` never pass for 0. The injected port picks the cluster and commitment, and the caller checks both.
- [launchlab-graduation-observe](src/launchlab-graduation-observe.ts): `observeLaunchLabGraduation`, `DEVNET_SCALED_LABEL`, `LaunchLabGraduationError`. Pure record of one devnet graduation, step D8: curve state, migration, successor CPMM pool, its live fee config and caller-decoded LP facts. Every record carries the label "devnet-scaled: not Config A". A missing, failed or unfinalized read is `unknown` with a reason, never a default.
- [venue-fee-configs](src/venue-fee-configs.ts): `observeVenueFees`, `decodeDbcPoolConfigFees`, `decodeDammV2ConfigFees`, `decodeDammV2PoolFees`, `decodeLaunchLabGlobalConfigFees`, `decodeLaunchLabPlatformConfigFees`, `decodeCpmmAmmConfigFees`, `VenueFeeConfigError`. Fee fields of six venue config account kinds, each checked by exact length and Anchor discriminator. A failed or missing read gives `unknown` for every field, never 0 bps (F5), while malformed bytes always throw. The caller checks the account's owner program first. The LaunchLab offsets come from the deployed devnet IDL and are not verified against program source.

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
