# A venue price read from chain, not an aggregator

**Confidence:** OBSERVED (one live Raydium pool, one slot).

## What it does

The Raydium AMM v4 decoder gives a pool's two vault addresses and the mints behind them. Reading those
two token-account balances gives the reserves, and the ratio gives a spot price in quote units per base
unit - without asking DEX Screener, Birdeye or any other index what the price is.

## Live result (2026-11-21)

Pool 58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2 (SOL/USDC, Raydium AMM v4):

| Field | Value |
| --- | --- |
| base reserve | 113,302.586 SOL |
| quote reserve | 7,621,289.109 USDC |
| spot price | **67.2649 USDC per SOL** |
| pool fee | 25 / 10,000 (reported, not applied) |

## What this price is, and is not

- It is a **spot mid** at one slot from x*y reserves. It is not an executable quote: a real trade moves
  the constant-product curve, and the fee is reported beside the price rather than baked into it,
  because a price and an execution price are different claims.
- It is one pool. Another pool for the same pair can disagree - as the DEX Screener work showed, that
  disagreement is data, not noise to average.
- Two RPC reads after the pool read; between them the reserves can move. The timestamp of each read is
  not in this shape yet, which is a gap for any consumer that needs freshness.

## Bark's implementation

packages/venues/src/onchain-price.ts: priceFromReserves (pure) and raydiumAmmSpotPrice (pool decode +
two getTokenAccountBalance calls). packages/solana gained getTokenAccountBalance. A zero reserve is
refused rather than producing Infinity.

## Tests

Two unit tests on the pure ratio (one exact price, one zero-reserve refusal), plus the live read above.

## Next steps

1. Add the same function for Orca (vaults already decoded) and Raydium CPMM, then let basis compare
   three on-chain prices and DEX Screener's aggregate side by side.
2. Carry a slot/timestamp with the price so a stale quote can be refused, the same rule the venue
   snapshot loader already enforces.

## Orca, and a correction worth keeping

The first Orca implementation priced a pool from its vault reserves, the same way Raydium AMM v4 works. It produced 7.51, 1.12 and 71.09 USDC per SOL for three live SOL/USDC whirlpools - numbers too far apart to be a market. The cause is structural: a concentrated-liquidity pool keeps positions in ranges, so when price leaves the ranges the vault balances skew toward one asset and the ratio stops being the price.

Pricing the same pools from sqrtPrice instead gave 67.21, 67.69 and 68.90 USDC per SOL - consistent with Raydium AMM v4 at 67.26 on the same day. packages/venues/src/onchain-price.ts now uses clmmPriceFromSqrtPrice for Orca; the reserve ratio stays for constant-product pools only.

Two lessons: a decoder proving fields does not prove a price, and the reserve ratio is only valid for pools whose curve is constant-product over the whole balance.
