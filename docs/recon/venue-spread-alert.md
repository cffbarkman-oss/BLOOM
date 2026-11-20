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
- **Wired to channels, not to a scheduler.** packages/alerts/src/spread-delivery.ts turns a firing signal
  into a Delivery addressed to the pair (SOL/USDC) rather than a mint, and counts sends and failures the same
  way the graduation adapter does. Something still has to call it on a poll; the adapter does not own time.

## Bark implementation

packages/venues/src/spread-alert.ts: spreadAlert reuses spreadBps from the chain-price module, refuses
fewer than two venues and a non-positive threshold, and reports the spread whether or not it fires.
packages/alerts/src/spread-delivery.ts maps a firing signal to the existing channel adapter: quiet signals
are null, a firing signal without text throws, an unmatched channel throws, and a channel exception is
counted as a failure rather than swallowed.

## Tests

Three on the rule: below-threshold silence, a crossing that names both venues and then stays quiet on the
next read, and the refusals. Four on delivery: quiet is null, a firing signal names the pair and bps, a
firing signal without text throws, an unmatched channel throws, and an exception is counted as a failure.

## The scheduler

`prices --alert-bps <n>` keeps previousAbove between polls, mirroring launchlab --watch, and
`--fixture` plus `--iterations` make it testable without a node:

```
poll 1: spread 100.0 bps SIGNAL venue spread 100.0 bps (threshold 50): raydium-amm-v4 100.0000 vs orca-whirlpool 101.0000
poll 2: spread 100.0 bps (no new signal: still above threshold)
```

A cli-check case asserts exactly that pair of lines, so the quiet second poll is covered by the same harness
as the command itself.

## The JSON shape, now under test

The same fixture closes the last unchecked --json shape in the CLI: a second case asserts pair, quotes, low,
high, spreadBps and alert from a recorded read. That is 39 cases, and every command that declares --json
now either has a shape assertion or a stated reason it cannot have one.
