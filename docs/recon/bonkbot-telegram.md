# BONKbot: a 1% take rate wrapped around a rewards flywheel

**Confidence:** VERIFIED (fee, cashback and referral documentation) / OBSERVED (homepage, no native app) /
INFERRED (execution flow).

## What it is

A Telegram-first Solana trading bot: no native app, no public terminal, and a product built around speed of
interaction rather than depth of analysis (F06, F40).

## Fees, cashback and referrals, as documented

| Element | Value |
| --- | --- |
| Swap fee | **1% per successful swap**, free to set up; unsuccessful transactions are not charged |
| Cashback | **5-25% of fees across 13 tiers** - Iron 5%; Bronze I-III 10/10.5/11%; Silver I-III 12.5/14/16%; Gold I-III 17.5/20/22%; Platinum I-III 23/24/25% |
| Tier driver | **trailing trading volume**; personal volume counts at a **5x multiplier** |
| Payout | instantly in **SOL**, no lockup |
| Referral | **30% revenue share across three tiers** (direct, level 2, level 3), combinable with cashback |

The pattern is not a discount: it is a **retention engine** whose cost appears only when someone trades, and it
stacks with referrals into a single claim (F29, F30). The detail that failed swaps are not charged is a trust
signal worth copying; most products charge on attempts, not outcomes.

## Reconstruction

Bot-first flow: a wallet is created or imported in-chat, a contract address is pasted, and the bot returns a
quote and a pre-signed transaction for one tap. Custody is **inferred**, not observed: the bot holds or delegates
signing, which is the largest honeypot in crypto and the thing Bark must not copy. The execution path (RPC,
sender, tips) is not public.

## Monetization math, stated as a formula rather than a number

Net revenue per trade = 1% x (1 - cashback tier) - referral share when the trader was referred. At Platinum
III the cashback alone is 25%, and a 30% referral can stack on top; the unit economics are only positive if
volume and retention compensate. **No revenue estimate is made** because fee-wallet flows were never
attributed on chain.

## Bark's version

| BONKbot element | Bark status | Where |
| --- | --- | --- |
| Tiered cashback in milli-bps | **built** | @bark/rewards |
| Multi-level referral arithmetic | **built** | @bark/rewards |
| Fee shown before signing | **built** | @bark/txbuilder, page |
| One-tap pre-computed order | **partial** | orderentry, txbuilder |
| Telegram bot loop | **partial** - payload builders only | @bark/alerts |
| Custodial wallet | **deliberately not built** | - |

Bark's differentiator is the opposite of custody: sign in the user's wallet, and show the fee and where it goes
before the signature. No bot in this set does the second part.

## Evidence

- docs.bonkbot.io fee structure (F28).
- docs.bonkbot.io rewards cashback - the full 13-tier table (F29).
- docs.bonkbot.io rewards referrals - three-tier 30% (F30).
- Homepage observation and App Store absence (F06, F40).

## What is still unknown

Execution path and priority-fee policy, custody model, partner API shape, fee-wallet address and revenue. All
require a session, partner access or on-chain attribution.
