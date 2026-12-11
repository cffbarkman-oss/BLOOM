# Believe's platform token: liquidity without trading

**Confidence:** OBSERVED (pool and candle data from one aggregator).

## What was measured

GeckoTerminal's token-pools endpoint for LAUNCHCOIN returned **20 pools**. The deepest one by USD reserve is
**USELESS / LAUNCHCOIN**, which is a different token's pair and says nothing about LAUNCHCOIN's own
liquidity - a distinction the first pass got wrong and the note below fixes. Restricting to LAUNCHCOIN / SOL:

| Pool | Venue | Reserve USD | 24h volume |
| --- | --- | --- | --- |
| YrrUStgP... | raydium-clmm | 16,477 | **176** |
| (second) | raydium-clmm | 59,868 | **0.0** |
| (third) | meteora | 51,547 | **0.0** |
| (fourth) | meteora | 50,256 | **0.0** |
| (fifth) | meteora | 34,878 | **0.0** |

Eight LAUNCHCOIN / SOL pools in total, and every one except the first reports **zero** 24-hour volume.

## The price series

Thirty daily candles for the Raydium CLMM pool used above:

| | Value |
| --- | --- |
| First close | 0.0000397 USD |
| Last close | 0.0000280 USD |
| Peak close | 0.0000456 USD |
| Drawdown from peak | **-36.7%** |
| 30-day volume | **20,755 USD** |

The platform token did not collapse to zero. It retains **~200,000 USD** of pooled reserves across its own
pairs while trading a few hundred dollars a day - the shape of a product that has wound down but whose token
still exists.

## What this does and does not support

- **Supports:** the platform token is dormant, not dead; liquidity is parked across many pools with no volume.
- **Does not support:** any revenue estimate. Fee flows are a different measurement, and daily candles from
  one aggregator cannot stand in for them.
- **Correction recorded:** the first pass treated the deepest pair by reserve as the platform token's pool. It
  was USELESS / LAUNCHCOIN - a different token - so the evidence file records the pool actually used and the
  note that it describes one venue, not the token total.

Evidence: docs/evidence/believe-platform-pool.json (candles and the eight LAUNCHCOIN / SOL pools).
