# Raydium LaunchLab: 429 bytes, priced on virtual reserves

**Confidence:** VERIFIED (published IDL) / OBSERVED (one live pool).

## Where the layout came from

Raydium publishes no LaunchLab program repository I could find. The IDL that matches the on-chain
program id is published in bitquery/solana-idl-lib at raydium/launchpad.json: name raydium_launchpad,
address LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj, accounts GlobalConfig, PlatformConfig, PoolState,
VestingRecord.

**Licence caveat:** that repository declares no SPDX licence. Only field names, types and offsets were
read from it; the decoder here is written from those facts, with no IDL code copied. A layout fact is
not source code, but the provenance is recorded so a reader can judge it.

## The account

PoolState is 429 bytes: epoch, bump, status, decimals, migrate type, supply, total base sold, virtual
base and quote, real base and quote, total quote fund raising, four fee fields, a vesting schedule,
policies, mints, vaults, creator, token-program flag, an enum and 62 bytes of padding. The field walk
sums to exactly 429.

## The price rule

A launch pool is a bonding curve, so the price comes from the **virtual** reserves, not the real ones:

`price = (virtual_quote / 10^quote_decimals) / (virtual_base / 10^base_decimals)`

Using real reserves would understate the price by the virtual seed and, before the first buy, divide by
zero. This is the fourth pricing rule in the repo: reserve ratio, sqrt price, active bin, and now virtual
reserves for a pre-migration curve.

## Evidence

Discovery: getProgramAccounts with dataSize 429 and the PoolState discriminator returned **1,526,839**
pools - enough to confirm the account set is real, and enough to show that enumerating them is not a
sensible ingestion strategy. The first account, 114cttHr3d3LTZJhMFxmta14tXRtAyhC4e3i6ZJz17E, decodes
with base decimals 6, quote decimals 9, supply 1e15, virtual base 1,073,025,605,596,382, virtual quote
30,000,852,951 (about 30 SOL), real quote 1,968,421, fund-raising target 85 SOL, base mint
BrZsHBZP...bonk, quote mint wSOL. Price: 2.7959e-8 SOL per token.

## Bark implementation

packages/venues/src/raydium-launchlab.ts: program id, size, discriminator, decodeRaydiumLaunchPool and
launchPrice. Wrong discriminator or length is refused; a zero virtual base is refused rather than
returning Infinity.

## Tests

Two synthetic tests (offsets, virtual-reserve price, refusals) and one golden test pinning every field
of the live account and its price.

## Next steps

1. Add the graduation check: real_quote against total_quote_fund_raising decides whether the pool has
   migrated, which is what a migration sniper watches.
2. Verify the discriminator collision: PoolState hashes to the same eight bytes under three Raydium
   programs because the account name is the same. Program id disambiguates, but a decoder keyed only on
   discriminator would not.
