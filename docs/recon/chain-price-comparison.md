# Four Solana venues, one pair, 23.8 bps apart

**Confidence:** OBSERVED (one simultaneous read of four live pools).

## Result (2026-11-21)

| Venue | Pool | Price USDC/SOL | Curve rule |
| --- | --- | --- | --- |
| Raydium AMM v4 | 58oQChx4… | 67.7368 | reserve ratio (constant product) |
| Raydium CLMM | 3ucNos4N… | 67.7793 | sqrt price |
| Orca Whirlpool | 3PRT79bw… | 67.6185 | sqrt price |
| Meteora DLMM | 5rCf1DM8… | 67.7547 | active bin |

Low 67.6185, high 67.7793, **spread 23.8 bps**.

## What the spread means

- It is **not arbitrage profit.** Each price is a mid; executing moves each curve, and fees (4 to 65 bps
  on these pools) are the same order as the spread.
- It is **not atomic.** The four reads happen in parallel but not in one slot, so some of the 23.8 bps
  is time, not disagreement. A tighter claim needs slot-stamped reads.
- It **is evidence the rules are right.** Four different curves, three different pricing rules and four
  independent decoders landing within a quarter of a percent is what agreement looks like when the
  maths is correct; a wrong offset or a wrong rule would land orders of magnitude away, as the Orca
  reserve-ratio attempt did (7.5, 1.1 and 71.09 before the sqrt correction).

## Bark's implementation

packages/venues/src/chain-prices.ts: SOL_USDC_VENUES (four pool addresses), readSolUsdcChainQuotes
(parallel reads, each through its own decoder and rule) and spreadBps/summarizeQuotes. A spread needs at
least two positive finite prices; anything else is refused.

## Tests

Three unit tests on the spread and summary maths, plus the live read above.

## Next steps

1. Stamp each quote with the slot it was read at, then report spread against a single slot.
2. Add CPMM (SOL/USELESS today, so a SOL/USDC pool must be found first) and LaunchLab.
3. Feed this into basis as a chain column beside the DEX Screener aggregate, with each rule named.
