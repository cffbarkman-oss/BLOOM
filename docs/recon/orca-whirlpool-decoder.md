# Orca Whirlpool: a 653-byte pool decoded from the program source

**Confidence:** VERIFIED (program source) / OBSERVED (one live pool).

## What it is
Orca is the concentrated-liquidity venue most Solana aggregators route through. Its pool account, Whirlpool, is 653 bytes under the program whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc.

## How it is laid out
From the Apache-2.0 program source (programs/whirlpool/src/state/whirlpool.rs), the account is an 8-byte Anchor discriminator (3f95d10ce1806309) followed by config, bump, tick spacing, fee-tier seed, fee rate, protocol fee rate, liquidity, sqrt price, tick, two owed fees, mint/vault pairs, growth counters and reward info. The walk sums to exactly 653 bytes.

**Unit trap:** fee_rate is in hundredths of a basis point (3000 = 30 bps) while protocol_fee_rate is in basis points. Mixing them misprices a swap by 100x.

## Evidence
The first live pool returned by getProgramAccounts (dataSize 653 + discriminator filter): 11Lz3PqPTEiqJoe7GU9gA7T34GbBGHDUjJ6JmKsx4cA, 653 bytes, decoded as tick spacing 64, fee rate 3000 (30 bps), protocol 1300 bps, sqrt price 456517990420724000, tick -73984, token B USDC, liquidity 0 (an empty pool). Fixture: packages/venues/test/fixtures/orca-whirlpool.json.

## Bark implementation
packages/venues/src/orca-whirlpool.ts exports ORCA_WHIRLPOOL_PROGRAM_ID, WHIRLPOOL_ACCOUNT_SIZE, WHIRLPOOL_DISCRIMINATOR and decodeOrcaWhirlpool. Wrong discriminator and wrong length are refused rather than decoded.

## Tests
Three synthetic tests (offsets, discriminator refusal, length refusal) and one golden test pinning every field of the live account.

## Next
The pool's token vault balances are needed for a price; that is two getTokenAccountBalance calls or two token-account decodes away, and is the next step for using Orca in the basis comparison.
