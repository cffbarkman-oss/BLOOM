# Sampling launchpad pools when the RPC is throttled

**Confidence:** OBSERVED (feed responses and labels written).

## Why this exists

The uniform launchpad sampler reads program accounts, which needs the public RPC, which throttled this host. The
GeckoTerminal **new-pools feed** is a working alternative: it lists recently created pools with their venue, base
token, reserve and creation time, no key and no RPC. `scripts/sample-pools.mjs` turns that into labels.

## What it samples, and the bias it carries

The feed only sees tokens that **reached a pool**. A launch that never traded does not appear, so this sample is
uniform over **created pools**, not over **created tokens** - a different population from the program-account
sampler. The verifier records it as `gecko-new-pool-sample`, and the notes name the venue, so the strata can be
kept apart instead of silently pooled.

The first run wrote **7 labels: 6 rug and 1 unclear**, from four pump.fun pools, two Meteora DBC pools and one
stonkfun pool. Labels use the same classification rule as every other capture (no pair or under 500 USD is rug;
25,000 USD plus volume is survivor; between is unclear).

## Second batch: nine more, all rug

A wider run (five pages, up to six tokens per venue) wrote **9 labels, all rug**: six pump.fun, one Meteora DBC
and **two Raydium LaunchLab** pools. LaunchLab had shown none in the earlier window, which is why a window is not
a claim about a venue. The method has now produced **16 labels**, and 15 of them are rug - what a feed of
just-created pools should look like, since most die before anyone trades them.

## Third batch: quote tagging

The sampler now parses each pool's name with `parsePoolName` and records the quote side in the label notes, e.g.
`(dex pump-fun, quote SOL)`, adding `stock-paired` when the quote follows the observed xStock convention. A run
of four pages wrote **5 labels** - four rug and one unclear, all quoted in SOL in this window - taking the
dataset to **279**. The tag is a naming convention, not a chain fact, and the doc says so where the classifier
lives.

## Fourth batch, after the limit window

Once the 429 window had passed, a small run - two pages, two tokens per venue - wrote **3 more labels**: two
pump.fun rugs and one **Raydium LaunchLab** rug, taking the dataset to 282. The method has produced 19 labels, 18
of them rug. The run stayed small on purpose: a public feed that just refused is not a place to find out how much
it will tolerate.

## A launchpad the brief does not name: stonkfun

The feed returned a venue id **stonkfun** and one of its pools. That is a launchpad not in the twenty-one named
targets, found by reading a public feed rather than by looking for it. Its sampled token was rug by the rule at
capture.

A web search for the product found a documented answer without an RPC call: Bitquery's API page for StonkFun
states that **new launches run on Raydium LaunchLab and graduate into Raydium CPMM**, with older launches opening
CLMM pools directly, and that it indexes "all three programs" - the same LaunchLab program LetsBonk uses. It also
describes the product's twist: a launch is **paired with a tokenized stock, pre-IPO token, crypto asset or SOL**,
which is the xStocks side of its own API.

So the venue question is answered: **StonkFun is a front end and a stock-pairing layer over Raydium LaunchLab,**
whose decoder is already chain-confirmed in this repository. What remains undecoded is the pairing layer and any
StonkFun-specific program - and that needs the pool's owner account, which needs an RPC. The honest status is:
launch venue known from third-party documentation (OBSERVED, not chain-verified here), pairing layer unknown.

## Evidence

- docs/evidence/gecko-new-pools.json: the first page, 20 pools with venue, reserve, creation time and base mint.
- Over three pages the feed showed pump.fun and Meteora DBC frequently, stonkfun once, and no Raydium LaunchLab
  pools in that window - a window, not a claim about the venue.

## The feed rate-limits too

An eight-page sweep for non-SOL quote assets captured **21 stock-quoted pools**, but its sixth page returned
**429 Too Many Requests**, and a follow-up sweep was refused on page 1. The sampler already paces one request
per page and one per token; repeated runs in a day still trip the limit. The response was to stop, not to add a
jittered retry loop: the feed is a public service, and the data it produced is already recorded in
docs/evidence/gecko-quote-assets.json. Any future sweep starts after the limit window, not inside it.

## Limits

GeckoTerminal is rate-limited (the script paces one request per page and one per token), the feed is paginated,
and a token absent from DexScreener is unlisted, not zero-liquidity. The sample is small; it adds labels, not a
census.
