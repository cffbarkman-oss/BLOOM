# Maestro: copytrade, and the latency floor it admits

**Confidence:** VERIFIED (Maestro's documentation) / INFERRED (Solana behaviour).

## What it does

Maestro copies buys and sells of tracked wallets across EVM chains and Solana. The documentation is
unusually explicit about how the speed is achieved and where it cannot be.

## Documented rules (https://docs.maestrobots.com/sniper/copytrade/index)

| Rule | Detail |
| --- | --- |
| Wallet limit | **5 wallets per chain**, **12** for premium users |
| What to follow | the wallet **receiving** the tokens, not the one starting the transaction |
| EVM pre-mine path | detect the swap in the mempool; match gas when the leader is sniping a launch, frontrun or match otherwise |
| EVM guard | if the required gas exceeds **Max Gas Price**, the copy is **blocked** rather than overpaid |
| Everywhere else | detect **after** the transaction is mined, then buy/sell in the next block with your own gas settings |

Two implications are drawn straight from the text:

1. **Frontrunning needs a public mempool.** The doc says the pre-mine scenario "is only valid on
   Ethereum and BSC". Solana has no public mempool, so the frontrun branch does not exist there - the
   follower lands in a later slot, not earlier.
2. **The receiver rule is about attribution, not speed.** Following the wallet that receives tokens
   avoids copying routers, aggregators and bots that appear as the transaction starter but never hold
   the asset.

## Bark's implementation

`packages/execution/src/copy-trade.ts` is a validation and sizing layer, no signing and no speed claim:

- `validateCopyTradeConfig` enforces the 5/12 wallet limits, unique wallets, positive fixed sizing,
  proportional share in basis points within 0..10000, and a non-negative priority-fee ceiling.
- **Frontrun on Solana is refused with a reason**, because pretending the EVM mempool path exists on
  Solana would be the kind of overclaim this repository avoids.
- `planCopyTrade` sizes the follower trade as fixed or proportional, refuses when the observed priority
  fee exceeds the ceiling, when the balance cannot fund it, or when the sized amount rounds to zero -
  each with a sentence explaining which.

## Tests

Four unit tests: the documented wallet limits at 5 and 12, the Solana frontrun refusal, sizing math
with the fee-ceiling and balance refusals, and duplicate/invalid sizing.

## What is not measured

- **The latency from leader trade to follower landing.** The documentation describes the mechanism,
  not a measured delay; on Solana the floor is the next slot, but the real number needs an experiment
  with two funded wallets, which is outside this repo's limits.
- **Whether the follower's copy is profitable.** Copy-trading alpha is not assumed here: earlier
  research in this repo found followers losing in all measured configurations.

## Next step

Read the Copytrade Buys/Sells sub-pages for the per-wallet settings (sizing, take-profit, stop-loss)
and encode them as a per-wallet policy instead of one global one.
