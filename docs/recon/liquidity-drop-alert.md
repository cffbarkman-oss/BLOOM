# Liquidity-drop alerts: the rug signal that needs no RPC

**Confidence:** OBSERVED (rule and tests) / mock-only tests; not yet fed by a live scheduler.

## Why this rule exists now

Every holder-based detector needs `getProgramAccounts`, which the environment has been unable to reach since
2026-11-23 (docs/recon/environment-rpc-block.md). Liquidity does not: DexScreener's token response carries it,
and that host works. So a drop between two observations is a pure comparison, and the alert layer can ship it
while the RPC path is down.

## The rule

`liquidityDrop({ previousUsd, currentUsd }, { minDropBps })` returns the drop in basis points and whether it
crossed the threshold (default **3000 bps = 30%**).

| Observation | Result |
| --- | --- |
| 100,000 -> 50,000 | 5000 bps, **fires** |
| 100,000 -> 90,000 | 1000 bps, quiet |
| 100,000 -> 140,000 | 0 bps, a rise is never a drop |
| previous 0 | **throws** - a zero baseline is not a 100% drop |

The refusal matters: DexScreener reports `liquidity: null` for tokens that never had a pair, and silently
treating that as a complete loss would fire an alert on every freshly created mint.

`liquidityDropAlert` adds the mint and a one-line message, and returns null when nothing happened.
`deepestLiquidityUsd` picks the deepest pair from a token response and ignores malformed ones, because a mint
can trade on several venues.

## What it deliberately does not claim

A drop is not a cause. A migration, a withdrawal, an LP burn that re-quotes, or a plain exit all look the
same to this rule, and the message says only what was observed: liquidity fell from X to Y.

## The watchlist, and a live run

`scripts/liquidity-watch.mjs` keeps baselines in a JSON state file and polls DexScreener for each mint. Two
consecutive runs:

```
observed 1 of 2, failed 0, alerts 0
state written to /tmp/bark-watch.json

observed 1 of 2, failed 0, alerts 0
state written to /tmp/bark-watch.json
```

Only SOL had a DexScreener pair; the second mint returned `null`, was not counted as observed, and did **not**
get a baseline - so a later pair appearing will seed rather than alert. That is the same distinction the rule
tests, now demonstrated end to end.

An alert needs a real drop between two runs. The watchlist is the scheduler the earlier section said was
missing: persistence, sequential polling, failure isolation per mint, and a provider injected so the package
keeps no HTTP client.

`--iterations` and `--interval` turn the script into a loop that prints only what each round saw:

```
round 1: observed 1 of 1, failed 0, alerts 0
round 2: observed 1 of 1, failed 0, alerts 0
```

**Intervals under 60 seconds are refused** with exit 2. DexScreener is public infrastructure; a watchlist is
not a reason to hammer it, and a token's liquidity does not change meaningfully faster than a once-a-minute
look. The guard was verified by trying an interval of five seconds and getting the refusal.

## Persistence, and a state file that cannot lie

`LiquidityWatch.toJSON()` returns plain baselines; `LiquidityWatch.fromJSON(saved)` restores them from
untrusted data, **skipping and counting** anything malformed instead of throwing or inventing a baseline. A
fabricated baseline would turn the next honest reading into a false alert, which is worse than a cold start.

The script demonstrates all three paths:

```
state written to /tmp/watch2.json
skipped 1 invalid state entries
state file unreadable; starting from cold baselines
```

Seven tests cover the watcher, including the round-trip and a state object with two bad entries and one good
one.

## Delivery

`liquidityDelivery(alert, { channels, at })` maps an alert into the same `Delivery` shape graduation uses:
rule id `liquidity-drop`, the mint, the channels, the alert's **own message unchanged**, and the timestamp. A
null alert yields **null delivery**, which is the package's way of separating "nothing to send" from "sent
nothing successfully". Two tests cover both branches; a wrong `Channel` shape was caught by the compiler before
the test could run, because channels are a string union rather than objects.

## Wiring that is still missing

The rule and its payload are built and tested; a scheduler that polls a watchlist and remembers the previous
observation is not. That is the same shape as the graduation and spread alerts, which already have schedulers -
so the missing piece is a watchlist source, not the delivery path.
