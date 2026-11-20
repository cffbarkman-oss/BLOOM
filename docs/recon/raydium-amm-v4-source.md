# Raydium AMM v4: where the layout actually lives

**Confidence:** VERIFIED (program id from the published package) / INFERRED (layout location).

## What was found

Raydium's AMM v4 program id is `675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8`, read from the
published `raydium-idl-amm` npm package (Apache-2.0, version 0.3.124).

That package is a **generated Anchor coder**, not an IDL: it exports `RaydiumAmmAccountsCoder` which
requires an `Idl` at construction time. The tarball contains no `amm.json`, and the
`raydium-io/raydium-amm` GitHub tree exposes no committed IDL either (checked at HEAD).

So the sequence an engineer needs is: obtain the IDL JSON first, then decode `LiquidityStateV4` with
Anchor's account coder, then verify against a live pool account. The program id is settled; the layout
source is the next step.

## What this rules out

- Guessing the layout from AMM v4 documentation: the struct is large (hundreds of bytes, with a
  status/param block and a base/quote vault pair), and a wrong offset silently misprices a pool.
- Using the npm package without an IDL: its decoder cannot run, which is exactly why the package asks
  for one.

## Planned decoder

| Step | Evidence to pin |
| --- | --- |
| Fetch `amm.json` from the repo's `target/idl` or from `@raydium-io/raydium-sdk-v2` | file hash, account names |
| Decode `LiquidityStateV4` | pool key, base/quote vault, base/quote need take, swap fee denominator |
| Golden test | one live pool account via getAccountInfo, values pinned |

## Why it matters for Bark

Raydium AMM v4 is the deepest Solana liquidity for many tokens; a price from it is needed for the venue
comparison that currently uses DEX Screener's aggregate. A decoder also gives the pool fee denominator
directly, instead of assuming the published 25 bps.

## Shipped in round 17

packages/venues/src/raydium-amm.ts decodes AmmInfo at the offsets computed from the Apache-2.0 program source (Raydium SDK v2 is GPL-3.0 and was deliberately not used). A live SOL/USDC pool (58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2, 752 bytes) decoded with status 6, decimals 9/6, trade and swap fees 25/10000, coin mint wSOL, pc mint USDC. Two synthetic tests plus a golden fixture pin every returned field; evidence in docs/evidence/raydium-amm-v4-2026-11-21.json.
