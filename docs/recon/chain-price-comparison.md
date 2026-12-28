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
- It was **not atomic.** Its requests ran in parallel, not in one slot, so part of the 23.8 bps is
  time, not disagreement. The reader now takes all four prices from one bank (below); the
  table has not been measured again with it.
- It **is evidence the rules are right.** Four different curves, three different pricing rules and four
  independent decoders landing within a quarter of a percent is what agreement looks like when the
  maths is correct; a wrong offset or a wrong rule would land orders of magnitude away, as the Orca
  reserve-ratio attempt did (7.5, 1.1 and 71.09 before the sqrt correction).

## Bark's implementation

packages/venues/src/chain-prices.ts: SOL_USDC_VENUES (four pool addresses), readSolUsdcChainQuotes and
spreadBps/summarizeQuotes. A spread needs at least two positive finite prices; anything else is refused.

readSolUsdcChainQuotes makes two requests, both at `confirmed`:

1. getAccountInfo on the Raydium AMM v4 pool, only to learn its two vault addresses.
2. getMultipleAccounts on the four pools and both vaults. The node answers from one bank. Every price
   comes from this answer alone, through that venue's own decoder and rule.

The whole set is refused when any of these holds:

- An account is missing, or it has the wrong owner, size or discriminator.
- A vault holds a mint that the pool does not name.
- The Raydium pool names other vaults in the second answer than in the first.
- The Whirlpool's mint A is not SOL or its mint B is not USDC. The account stores no decimals, so the
  two mints are what justifies using 9 and 6.

## Tests

Unit tests on the spread and summary maths (packages/venues/test/chain-prices.test.ts), offline tests of
the two requests, the prices and every refusal (chain-prices-one-bank.synthetic.test.ts beside it), plus
the live read above.

## Next steps

1. Return the slot of the shared answer beside the quotes, so a stale set can be refused.
2. Add CPMM (SOL/USELESS today, so a SOL/USDC pool must be found first) and LaunchLab.
3. Feed this into basis as a chain column beside the DEX Screener aggregate, with each rule named.
