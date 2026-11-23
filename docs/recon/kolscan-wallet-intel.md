# Kolscan: pump.fun's own wallet-intelligence surface

**Confidence:** OBSERVED (bundle strings and API response) / INFERRED (data path).

## What it is, and the correction to the market's reading

Kolscan is treated as an independent KOL tracker. The shipped bundle says otherwise: it references
**kolscan-api.pump.fun**, **kolscan-images.pump.fun** and **join.pump.fun**, and the string pump appears **413
times in 1.05 MB** of JavaScript (F20). Kolscan is a **pump.fun surface**.

That changes the competitive read: pump.fun is not only a launchpad, it already runs the wallet-intelligence
layer Bark plans to compete on. The API host answers **403 Cloudflare** to an unauthenticated request, which is
consistent with a private surface behind the public product.

## The product shape

A **leaderboard of wallets ranked by PnL**, with trade history per wallet. That shape is the product, and it is
derivable from this repository's own decoders: pump.fun and PumpSwap trades are decoded here, and PnL is an
aggregation over fills.

The data path is inferred: a Helius marker on the page (F16) is consistent with DAS-based wallet enrichment,
and embedded-wallet references (Dynamic 18 hits, F22) fit a product that wants to convert viewers into
traders.

## Access and monetization

Closed source, free public leaderboard, no public API. **No revenue estimate is made**; the monetization is
pump.fun's launch fee, not a Kolscan subscription.

## Bark's version

| Kolscan element | Bark status | Where |
| --- | --- | --- |
| Trade decoding for pump.fun and PumpSwap | **built** | @bark/pumpfun, @bark/pumpswap |
| Wallet PnL from fills | **partial** - aggregation exists, no full history | @bark/pnl |
| Ranked leaderboard | **built (library)** | @bark/pnl walletLeaderboard |
| Wallet labels | **partial** - provenance records | @bark/labels |

The lesson is speed to ship, not technique: the data is the same chain everyone sees, and the leaderboard is a
view over decoders Bark already has. `walletLeaderboard(fills)` sums per-mint realized PnL per wallet, ranks by
PnL then volume then address - so two exports of the same fills cannot disagree - and marks a wallet
**incomplete** when any mint shows a sell larger than recorded holdings, rather than ranking a number it knows
is understated. Three tests cover the ranking, the incomplete flag and the limit.

The differentiator remains **evidence on each rank** - cluster, bundle, funding source - instead of a bare PnL
number.

It is reachable from the CLI too: `bark-recon leaderboard fills.jsonl [--top 10] [--json]` reads a JSONL fills
file, ranks the wallets and prints PnL, volume and trade count, appending INCOMPLETE where the history is
short. Three CLI cases cover the ranking, the JSON shape and a missing file, and the command reference is
generated like the rest.

## Evidence

- Bundle host references and the 413 pump occurrences (F20).
- Helius marker and access-model comparison (F16).
- Embedded-wallet references (F22).

## What is still unknown

Leaderboard eligibility and ranking method, PnL accounting (realized vs unrealized), and whether the API is
open to partners. All need a session or partner access.
