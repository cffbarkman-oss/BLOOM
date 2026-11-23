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

## A launchpad the brief does not name: stonkfun

The feed returned a venue id **stonkfun** and one of its pools. That is a new launchpad not in the twenty-one
named targets, found by reading a public feed rather than by looking for it. Its sampled token was rug by the
rule at capture. **Its program is not decoded:** the venue id is Gecko's label for the dex, and the pool's owner
program can only be confirmed with an RPC call, which this environment cannot make. It is recorded as a lead,
not as a decoded venue - and the map's build list asked for any new launchpad found, so the honest answer is
that one was found and not yet decoded.

## Evidence

- docs/evidence/gecko-new-pools.json: the first page, 20 pools with venue, reserve, creation time and base mint.
- Over three pages the feed showed pump.fun and Meteora DBC frequently, stonkfun once, and no Raydium LaunchLab
  pools in that window - a window, not a claim about the venue.

## Limits

GeckoTerminal is rate-limited (the script paces one request per page and one per token), the feed is paginated,
and a token absent from DexScreener is unlisted, not zero-liquidity. The sample is small; it adds labels, not a
census.
