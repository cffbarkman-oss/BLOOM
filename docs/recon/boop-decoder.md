# Boop: 125 bytes, and a decimals trap that would have mispriced it 1000x

**Confidence:** VERIFIED (published boop IDL) / OBSERVED (one live curve, mint decimals read on chain).

## What it is
Boop's bonding curve program (boop8hVGQGqehUK2iVEMEnMrL5RbjywRzHKBmBE7ry4) is covered by the published boop IDL: accounts AmmConfig, BondingCurve, Config and LockedCpLiquidityState. BondingCurve is 125 bytes: discriminator 17b7f83760d8ac60, creator, mint, virtual SOL and token reserves, graduation target and fee, real SOL and token reserves, damping term, swap fee bps, staker share bps, and a status enum.

## The decimals trap
The live curve holds 1,000,000,000,000,000,000 raw tokens. Assuming 6 decimals - the pump.fun habit - would price it against 1e12 tokens instead of 1e9. The mint's own account says 9 decimals and 1e9 supply, so the price is 29.7313958 SOL / 1e9 = **2.97313958e-8 SOL per token**. boopPrice now requires tokenDecimals explicitly and refuses a value outside 0..18; a default would have made the wrong answer the easy one.

## Graduation
Progress is sol_reserves against graduation_target, reported in bps and ppm like LaunchLab. The live curve has 0 raised against an 86 SOL target, so 0 in both units and eligible false.

## Evidence
49,932 Boop curves exist on this program; the first, 117pAGKngQjaXogSXNzhNPMucMGammcUZNrFGiG8Jxf, is pinned in packages/venues/test/fixtures/boop-bonding-curve.json with mint JsdAu467...boop, 9 decimals, 1e9 supply. Evidence record: docs/evidence/boop-curve-2026-11-21.json.

## Tests
Two synthetic tests (offsets, price refusals) and one golden test that pins every field, the price with the mint's real decimals, and the zero progress.

## Note on Moonshot
Moonshot's IDL is also published in the same library, but it carries no program address and uses a non-Anchor format, so it is not decoded here. It is the next launchpad target once a program id is confirmed from a source other than guesswork.
