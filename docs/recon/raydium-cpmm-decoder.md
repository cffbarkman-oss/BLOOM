# Raydium CPMM: a 637-byte pool decoded from the program source

**Confidence:** VERIFIED (source layout) / OBSERVED (one live pool).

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

## Live confirmation

The dead end was the API contract, not the decoder: Raydium's public list endpoint accepts only
poolType=all and requires sortType. With those it returned 50 pools, four of them under the CPMM
program id. One of those accounts, Q2sPHPdUWFMg7M7wwrQKLrn619cAucfRsmhVJffodSp (WSOL/USELESS), decodes as
637 bytes with status 0, decimals 9/6, lp supply 3,645,103,615,939 and no creator fees. The golden
fixture pins every field.

The earlier getProgramAccounts timeout is still recorded: on this program the ordered route is the API
first, then getAccountInfo by id.
