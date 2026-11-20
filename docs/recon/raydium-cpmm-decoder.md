# Raydium CPMM: a 637-byte pool decoded from the program source

**Confidence:** VERIFIED (source layout) / NOT YET OBSERVED on a live account.

## What it is

Raydium's constant-product pool program (CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C) is the pair
market next to AMM v4 and CLMM. PoolState is `8 + 10*32 + 5 + 7*8 + 2 + 6 + 2*8 + 28*8 = 637` bytes,
the LEN the program declares.

## Layout

Discriminator f7ede3f5d7c3de46, then amm_config, pool_creator, token_0/1 vaults, lp_mint, token_0/1
mints, token programs, observation key, five u8s (bump, status, three decimals), seven u64s
(lp supply, protocol fees 0/1, fund fees 0/1, open time, recent epoch), creator fee mode and flag,
six padding bytes, two u64 creator fees, then 28 u64 reserved.

**Status is a bitfield:** bit 0 disables deposit, bit 1 withdraw, bit 2 swap. Reading it as a boolean
would report a pool as 'off' while two of three operations still worked.

CPMM is constant-product over the whole pool, so **the vault ratio is the price here** - unlike a
concentrated-liquidity pool, where reserves skew when price leaves the ranges (the Orca correction in
docs/recon/onchain-venue-price.md).

## Bark's implementation

packages/venues/src/raydium-cpmm.ts: decodeRaydiumCpmmPool with program id, size and discriminator
exported. Wrong discriminator or wrong length is refused.

## Tests

Two synthetic tests: the offsets with known values, and both refusals.

## What was not obtained

- **A live CPMM pool account.** Two routes failed and both are recorded rather than retried around:
  getProgramAccounts on the CPMM program with dataSize 637 and the discriminator filter **timed out at
  20 seconds**, and Raydium's public API returned 500 'query poolType/sortType type error' for every
  enum I tried (all, Standard, Concentrated).

The layout claim rests on the source's LEN formula, which is strong, but it is not chain-confirmed.
The next step is one known CPMM pool address (from a transaction or the correct API parameters) and the
same golden fixture pattern used for AMM v4 and Orca.
