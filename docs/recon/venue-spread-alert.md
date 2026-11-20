# Venue spread alerts: tell someone when the market disagrees

**Confidence:** OBSERVED (the two spreads that motivated it) / VERIFIED (transition logic pinned by tests).

## The two observations

The four-price read produced **23.8 bps** on one pass and **108.7 bps** on another for the same pair
(Raydium AMM v4, Raydium CLMM, Orca, Meteora DLMM). Some of that difference is time - the reads are
parallel, not atomic - but a spread that widens past a threshold is exactly when a routing or execution
decision changes. That is worth an alert.

## The rule

`spreadAlert(quotes, thresholdBps, previousAbove)` fires only when the spread **crosses** the threshold:

| Previous | Current | Fire |
| --- | --- | --- |
| below | below | no |
| below | **above** | **yes** |
| above | above | no |

The text names both extremes: `venue spread 100.0 bps (threshold 50): raydium-amm-v4 100.0000 vs
orca-whirlpool 101.0000`.

**Still above alerts nothing** for the same reason the graduation alert does not: a watcher that repeats
a level is a watcher users mute.

## What the alert does not mean

- **Not profit.** Fees on these pools run 4 to 65 bps, the same order as the spread, and every quote is a
  mid. The gap is information about disagreement, not a risk-free trade.
- **Not atomic.** Four parallel reads are not one slot; part of any measured spread is clock, not market.
- **Not wired to a channel yet.** The graduation adapter shows the pattern; the same `Delivery` mapping
  applies here and is a small next step.

## Bark implementation

packages/venues/src/spread-alert.ts: `spreadAlert` reuses `spreadBps` from the chain-price module, refuses
fewer than two venues and a non-positive threshold, and reports the spread whether or not it fires.

## Tests

Three: below-threshold silence, a crossing that names both venues and then stays quiet on the next read,
and the refusals.

## Next step

A `prices --alert-bps <n>` that keeps `previousAbove` between polls, mirroring `launchlab --watch`.
