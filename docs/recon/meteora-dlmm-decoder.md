# Meteora DLMM: 904 bytes, decoded from the official IDL

**Confidence:** VERIFIED (IDL 0.12.0) / OBSERVED (two live pools).

## What it is
Meteora's dynamic liquidity market maker (lb_clmm 0.12.0, LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo) prices a pair on a ladder of bins rather than one curve. LbPair is 904 bytes: discriminator, StaticParameters, VariableParameters, seed bytes, pair type, active id, bin step, status, mints, reserves, protocol fee, 32 padding, reward infos, oracle, bitmap, timestamps, activation data, creator, token-program flags, version and reserved space. The IDL field walk sums to exactly 904.

## The price rule is different again
Reserves cannot price a DLMM: liquidity sits in bins. The price comes from the active bin: (1 + binStep/10,000)^activeId, then the mint decimals. For pool 5rCf1DM8... (wSOL/USDC, binStep 4, activeId -6730) that is ~67.83 USDC per SOL; for BGm1tav5... (binStep 10, activeId -2693) ~67.5 - consistent with Raydium AMM v4 at 67.26 and Orca at 67.2-68.9 on the same day.

This is the third pricing rule in the repo: reserve ratio for constant product, sqrtPrice for concentrated liquidity, active bin for DLMM. Each decoder proving its fields does not prove a price; the rule has to match the curve.

## Evidence
Live accounts 5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6 and BGm1tav58oGcsQJehL9WXBFXF7D27vZsKefj4xJKD5Y, both 904 bytes under the DLMM program. Fixture pins the first; evidence record in docs/evidence/.

## Bark implementation
packages/venues/src/meteora-dlmm.ts exports METEORA_DLMM_PROGRAM_ID, LB_PAIR_SIZE, LB_PAIR_DISCRIMINATOR, decodeMeteoraLbPair. packages/venues/src/onchain-price.ts adds dlmmPriceFromActiveId. Wrong discriminator or length is refused; a non-positive bin step is refused.

## Tests
Two synthetic tests (offsets including a negative activeId, refusals), one golden test pinning the live account, one price test against the live bin values.

## Next
Read bin arrays to know liquidity per bin, which is what an executable quote needs; the active-bin price is a mid, not a fill.
