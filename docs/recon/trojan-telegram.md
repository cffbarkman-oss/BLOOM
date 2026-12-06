# Trojan: rewards-first Telegram trading, with a citation to correct

**Confidence:** OBSERVED (homepage, Cloudflare 403, documentation) / INFERRED (execution flow).

## A correction to this repository's own table

The coverage audit's dossier table cites **F23 and F70** for Trojan. Neither finding mentions Trojan: F23
lists Banana Gun, Padre, Kolscan and BullX, and F70's certificate sweep covers Photon, Maestro, Backpack and
Bloom. The real evidence for Trojan is **F06** (the Telegram bot class), **F28** (bot economics) and **F30**
(multi-level referral), all from documentation and homepage observation. The table is wrong and this doc says
so rather than inheriting the error.

## What is known

- **Bot-first**: trojan.com sits behind Cloudflare and answers 403 to an unauthenticated request (F06). No US
  App Store listing exists (F40).
- **Monetization** is not a headline swap fee: Trojan monetises through an **Arena rank system plus referrals**
  (F28).
- **Referral depth is the product**: a **five-layer** system it claims to have pioneered on chain, with
  Referral Honors levels starting at **27.5% total revenue share** and rising with rank and quests, and
  **cashback up to 45%** promoted through the Arena (F30).

## Reconstruction

The bot executes swaps for users who paste a contract address, and the growth loop is a **rank ladder**: trade
or refer, climb, and earn a larger share of revenue. That is the same shape as BONKbot's tiers, pushed further
into gamification - five referral layers instead of three, and cashback nearly double.

What is **not** known: the swap fee (the docs fetched did not state it), the execution path, custody, priority
fees, and its command set. An earlier draft of the map listed shared wallet and telemetry components for
Trojan; that claim is not supported by the cited findings and is not repeated here.

## Bark's version

| Trojan element | Bark status | Where |
| --- | --- | --- |
| Multi-level referral arithmetic | **built** - three tiers modeled | @bark/rewards |
| Rank/cashback ladder | **built** - centi-bps tiers | @bark/rewards |
| Telegram command surface | **partial** - payload builders only | @bark/alerts |
| Five-layer referral | not built - three is the modeled depth | - |
| Custody | **deliberately not built** | - |

Bark should not copy five layers without modelling the unit economics; the market's referral depth is a
growth claim, not evidence of sustainable margins.

## Evidence

- Bot-first flow and Cloudflare 403 (F06).
- Arena ranks and referral monetization (F28).
- Five-layer referral, 27.5% floor and 45% cashback (F30).
- No US App Store listing (F40).

## What is still unknown

Swap fee, execution path, custody model, command set and actual user numbers. Trojan remains the thinnest of
the Telegram bots in public evidence, and this profile is correspondingly short.
