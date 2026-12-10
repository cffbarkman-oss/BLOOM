# DEX Screener: the cheapest cross-venue snapshot, with no fee model

**Confidence:** VERIFIED (endpoints called and documentation read) / OBSERVED (response fields) / INFERRED
(adapter design).

## What it is

An aggregator, and the default chart tab in most Telegram bots. It documents an API reference and a
**WebSockets API**, plus trending, boosting, metas and TradingView charts (F48). Its native app carries
**5,519 ratings at 4.86** - one of the few products in this set with a real mobile audience (F40).

## The verified surface

| Endpoint | Status | Returns |
| --- | --- | --- |
| /latest/dex/tokens/{mint} | 200 | **30 pairs** for BONK across several venues |
| /latest/dex/search?q=SOL/USDC | 200 | cross-chain search results |
| /token-pairs/v1/solana/{mint} | 200 | the same pair set on the newer path |

**Per-pair fields:** chain, dex, pair address, base and quote tokens, price in USD and native, liquidity in
base/quote/USD, FDV, market cap, **volume and price change at h24/h6/h1/m5**, buys and sells per window,
pair creation time in milliseconds, labels, and an info block with image and socials (F75).

One unauthenticated request returns a **multi-venue snapshot**: the top BONK pair alone carried 212,623 USD
of liquidity and 303,030 USD of 24h volume at capture. That is the cheapest cross-venue liquidity and activity
source found in this research.

## Reconstruction, and the one rule that matters

The adapter maps pairs onto Bark's venue shape (chain, venue, liquidity, volume, price) and stores the raw
pair list beside a derived summary with a capture time. The non-obvious rule: **a token with no pairs is
unlisted, not zero-liquidity**. The dataset already had to learn that distinction; an aggregator forces it
again, because an empty result is an absence of coverage, not a measurement of the market.

What it cannot do: **no fee model, no per-trade records, no order book**. That is why the missing fee tables
for six competitors remain missing after this probe - an aggregator's depth is breadth (F75).

## Monetization

Free unauthenticated access at a rate limit that was **not measured** and is therefore not claimed; the
product monetises ads/boosts elsewhere. **No revenue estimate is made.**

## Bark's version

| DEX Screener element | Bark status | Where |
| --- | --- | --- |
| Token pairs adapter | **built** | @bark/venues dexscreener-pairs |
| Spread across venues | **built** | @bark/venues chain-prices, spread-alert |
| Discovery feed | **built** - profile feed plus volatility selector | scripts/watchlist, liquidity-watch |
| Liquidity watch + alerts | **built** | @bark/alerts liquidity watch |
| WebSockets API | not used | - |

## Evidence

- API reference and WebSockets documentation (F48).
- Endpoint responses, fields and the BONK example (F75).
- App Store rating (F40).

## What is still unknown

The actual rate limits, pagination caps and WebSocket payload shapes. A measured limit study would need
sustained requests, which this project deliberately avoids.
