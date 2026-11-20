# BonkSwap: the IDL said 409, the chain said 417

**Confidence:** VERIFIED (published IDL field order) / OBSERVED (one live pool).

## Where the pieces came from

LetsBonk's DEX is BonkSwap. The published bonkswap IDL carries no program address and no discriminators,
but its Carbon decoder names the program: BSwp6bEBihVLdqJRKGgzjcGLHkcTuzmSo1TQkHepzH8p. The Pool fields are
six pubkeys, ten u64 reserve/share amounts, two lp accumulators, a product constant, a price, four fee
accumulators, a farm count and a bump - 409 bytes by the walk.

## What the chain corrected

A filter for 409-byte accounts returned zero. Sampling the program showed 193-byte accounts with Provider's
discriminator, and **82 accounts of 417 bytes** whose first eight bytes are f19a6d0411b16dbc -
sha256("account:Pool") truncated. So the Pool is 8 + 409 = 417 bytes, and the IDL omitted the discriminator,
as the Moonshot IDL did.

The collision is worth recording: f19a6d0411b16dbc is also Meteora's Pool discriminator, because both
accounts are named Pool. Program id disambiguates; a decoder keyed only on the discriminator would not.

## Evidence

Live pool 13F1PzRarrhNW7JYRdmSDT8Anh8hmHqE8ApGigpPWc53: tokenX is BONK (DezXAZ8z...), tokenY is SNSNkV...,
reserves 1 and 14 in raw fixed-point units, stored price 2500000000, farm count 0, bump 253. Fixture pins
every field; docs/evidence/bonkswap-pool-2026-11-21.json records the capture.

## Bark implementation

packages/venues/src/bonkswap.ts: program id, size, discriminator, decodeBonkswapPool and
bonkswapReserveRatio. Wrong length or discriminator is refused; a zero reserve cannot produce a ratio.

## Tests

Two synthetic tests (offsets at the 8-byte shift, refusals) and one golden test pinning the live account.

## Storage semantics, and a field that is not a price

The first pool a filtered query returned was dust: its vaults held 1 BONK and 14 SNS, and its reserves
matched. That is why the fixture was replaced with the deepest of the 82 pools, 3siFX23u...: reserves
127,150,538,200,881 X and 257,048,955,874,074 Y.

Two facts about that pair are worth more than the numbers:

1. **Reserves lag the vault balances.** The same pool's vaults held 153,657,989,824,807 X and
   293,148,285,170,280 Y - about 20% and 14% more than the stored reserves. The reserves are a snapshot, not
   a live balance; a quote built on them is stale by however much has traded since the last sync.
2. **The stored price is not a market price.** Both the dust pool and the deep pool store exactly
   2,500,000,000. Two pools with different reserves, different mints and different decimals cannot share a
   market price; the field is a constant in this deployment, and reporting it as a price would be a 1000x-
   class error waiting to happen.

So bonkswapReserveRatio is a ratio of stored reserves, useful for a sanity check only.

## The price, read from the vaults

bonkswapSpotPrice reads the pool, then both vaults through getTokenAccountBalance (which returns decimals
with the amount), and divides the UI values. On the deep pool:

```
price 0.001907797215781052 Y per X
X 153,657,989,824,807 raw (5 decimals)  Y 293,148,285,170,280 raw (8 decimals)
```

That is the vault ratio, which is the only defensible market number here; the stored reserves and stored
price are not used for it. Three tests cover the decode and the vault arithmetic, including an empty vault
and non-integer decimals.

## Not reconstructed

The program's fee and curve arithmetic are not modelled, so this is a spot ratio from balances, not an
executable quote: a swap moves the vaults, and the fee is not applied.
