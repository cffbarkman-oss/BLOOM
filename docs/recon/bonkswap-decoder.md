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

## Not reconstructed

The price is read from the pool's stored FixedPoint price field rather than derived. The program's fee and
curve arithmetic are not modelled, so there is no executable quote here - only the state.
