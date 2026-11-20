# Raydium CLMM: 1544 bytes, and the fourth venue price to agree

**Confidence:** VERIFIED (source layout) / OBSERVED (one live pool).

## What it is
Raydium's concentrated-liquidity program (CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK). PoolState is 1544 bytes: discriminator, bump, seven pubkeys (config, owner, two mints, two vaults, observation), two decimals, tick spacing, liquidity, sqrt price, current tick, growth and fee counters, three reward infos, bitmap, padding, fund fees, timestamps, dynamic fee info and reserved space. The LEN expression in the source sums to exactly 1544.

## Price rule
Concentrated liquidity: the price comes from sqrtPriceX64, not reserves - the same correction the Orca decoder needed. On the live SOL/USDC pool the sqrt price gives 67.7971 USDC per SOL, consistent with Raydium AMM v4 (67.26), Orca (67.2-68.9) and Meteora DLMM (67.5-67.83) on the same day. Four venues, four curves, four rules, one market.

## Evidence
Live account 3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv (WSOL/USDC, 1544 bytes) under the CLMM program: tick spacing 1, tick -26914, liquidity 44,027,139,289,513. Fixture pins every field; docs/evidence/raydium-clmm-2026-11-21.json records the capture.

## Bark implementation
packages/venues/src/raydium-clmm.ts: decodeRaydiumClmmPool with program id, size and discriminator exported. packages/venues/src/onchain-price.ts already had clmmPriceFromSqrtPrice from the Orca round, so no new price code was needed - the rule was already right.

## Tests
Two synthetic tests (offsets, refusals) plus one golden test that decodes the live account and asserts the 67.7971 price.

## Next
LaunchLab (Raydium's launchpad) and tick-array reads for executable CLMM quotes.
