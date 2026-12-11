# Bloom: the product was never at bloom.trade

**Confidence:** VERIFIED (docs and the parked-domain policy file) / REPORTED (security incident).

## Correction

The audit called Bloom "Blocked - parked lander, no product" because bloom.trade returned 114 bytes.
That is true of the domain and false of the product. bloom.trade publishes an llms.txt that says, in
its own words, that the domain "is currently listed for sale on GoDaddy's aftermarket" and its
sitemap contains only /lander. Bloom is a Telegram bot plus a web Manager; the documentation index is https://docs.bloombot.app/llms.txt.

This is the second time a competitor was judged by a domain it no longer uses - Maestro was the first
(F72). The lesson repeats: fetch the product's documentation host before writing "blocked".

## What Bloom documents

| Area | Evidence |
| --- | --- |
| Telegram commands | /start /home /positions /copy /afk /social /orders /settings /wallets /withdraw /bridge /referral /calendar /pumpfun /bots /chains (docs.bloombot.app/solana/basics/getting-started-new/commands-and-links) |
| Task types | Copy Trade, AFK tasks, Social (Twitter) tasks, Limit Orders, Sniper (documentation index) |
| Limit order triggers | price, market cap, time, or a token event (docs index, manager limit-orders page) |
| Fee | **1% of every buy and sell**; **0.9%** through a referral link (fees-structure page) |
| Growth surfaces | referrals, cashback, PnL calendar, PF cashback, presets, a Chrome extension |
| Chains | Solana bot plus a separate EVM bot and Manager |

## Security context

A public article reports that Bloom paused services after a $954K Solana drain and pledged
reimbursement (https://coinmarketcap.com/community/zh/articles/6adf15653a6629069af9cb09/). This is REPORTED, not observed here, and it is
recorded because a trading product's operational history belongs in a build-or-borrow decision.

## What is not known

- The wallet or program Bloom uses on Solana, so no on-chain attribution yet.
- Sniper configuration details: the documented path moved and the pages sampled did not include them.
- Whether the 0.9% referral fee splits between referrer and platform, and by how much.

## Bark's implementation

No new Bark code this round: the documented features map onto models that already exist - limit-order
triggers in @bark/orders, copy trade in @bark/execution (round 12), and a referral splitter in
@bark/rewards. What is missing is the Telegram surface itself, which is in the build backlog.

## Next step

Read Bloom's manager task pages (copy trade, AFK, social) for their per-task settings and compare them
with Maestro's copytrade settings, then encode the union as one task policy.
