# GMGN: the API-first terminal, reconstructed from its documentation

**Confidence:** VERIFIED (first-party documentation, fetched 2026-11-19) / OBSERVED (App Store listing) /
INFERRED (order-model and architecture advice). No runtime session was ever obtained and nothing here is
copied from the product.

## What it is

A Solana-born terminal that became a multi-chain infrastructure provider: web app, mobile app, a Telegram
suite, and two public APIs. Its iOS listing claims **13 chains** - Solana, BNB Chain, Robinhood Chain, Base,
HyperEVM, Ethereum, X Layer, Arbitrum, Avalanche and others (F41). The listing has **196 ratings at 4.33**,
which is the honest counterweight to the chain count (F40).

## Features, as documented

| Area | What the documentation says | Finding |
| --- | --- | --- |
| Discovery | MEME / NEW PAIR / TRENDING / DISCOVER / HOLDING views, follow, watchlist | F36 |
| Automation | auto-buy, auto-buy-limit, auto-sell with **laddered take-profit and stop-loss**, presets for dev sell, migrated sell and migrated snipe | F36, F52 |
| Alerts | sniper-new, following, limit orders; categories for Dex Paid, Price (up, ATH, market cap) and Other (pump live, CTO), filterable by age, market cap and fees | F52 |
| Migrated snipe | fires on the dex-migration event, must exist before official liquidity, **one task per token**, trailing TP/SL, slippage, priority fee, anti-MEV toggle | F52 |
| Telegram | sniper bot, alert bot, wallet-tracking bot marketed as zero-latency, signal channel | F36 |
| CA security | LP burned, honeypot, renounced, mintable, blacklist, and **top-10 wallets under 30% of supply** | F36 |
| API | multi-chain quotes, sniper/insider/bundled-wallet labels, **hosted wallets**, **IP allowlist**, OpenAPI, data-crawling API | F36 |

## How it works, reconstructed

- **Orders are conditional, not just priced.** A limit order fires on price; a migration snipe fires on an
  **event that does not exist yet**. GMGN's docs make the three trigger families explicit by shipping all of
  them: price, time and chain event (F52). Any reconstruction that models only price is incomplete.
- **The fee is flat and visible: 1% per transaction**, with priority fee and slippage user-configurable. That
  matches the market's 1% norm (Axiom's gross is also 1%) and is why cashback, not headline fee, is the
  differentiator elsewhere.
- **The intelligence is sold as labels, not as method.** The agent API markets "sniper, insider, bundled
  wallets" with no published definition. The security page is the exception: top-10 under 30% is a concrete,
  checkable threshold.
- **The client is not the data path.** No websocket payloads or public endpoints were observable without a
  session; the docs describe private nodes, which is a claim, not a measurement.

## Evidence

- docs.gmgn.ai tutorial index - web, mobile, bots, APIs, fee and security pages (F36).
- Application and Auto-Sell / Alerts / Migrated Snipe pages (F52).
- App Store listing text for the 13 chains (F41) and rating count (F40).
- The map's finding entries F36, F40, F41 and F52 carry the same evidence.

## Bark's version

| GMGN feature | Bark status | Where |
| --- | --- | --- |
| Order state machine with TP/SL and trailing | **built (evaluator)** | packages/execution, @bark/orders |
| Chain-event triggers (migration) | **observed trigger**, not a keeper | packages/launch migration tests |
| Security flags | **built** | @bark/market-intel risk factors |
| Explainable labels | **built with provenance** | @bark/market-intel, @bark/labels |
| Public API | **partial** | @bark/api, 12 routes |
| Telegram surface | **partial** | payload builders, no bot loop |
| Mobile app | not built | - |
| Hosted wallets, IP allowlists | deliberately not copied | custody and lock-in |

The one thing Bark can do that GMGN's docs do not: attach **evidence** to every label (funding source, cluster,
bundle membership), so a score can be argued with. GMGN sells the label; Bark can sell the reason.

## What is still unknown

Execution latency and retry behaviour, the actual RPC/sender path, websocket payload shapes, and the method
behind insider/bundle labels. All require a session or on-chain attribution that the current environment
cannot reach.
