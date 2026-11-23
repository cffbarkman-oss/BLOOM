# Scoring pace: a policy for public endpoints

**Confidence:** OBSERVED (the throttle) / BUILT (the pacing module and its tests).

## What happened without pacing

On 2026-11-23 the matrix recompute sent holder scans to the public Solana RPC at about one per 1.2 seconds with
no jitter and no budget. It completed **72 mints**, then 178 of the next 180 requests failed at the connection
level: curl returned **000** in 0.25 s and node returned `fetch failed` in 250 ms, after single calls had been
taking 0.24 s minutes earlier. The endpoint was throttling the host.

## The policy, as code

`packages/eval/src/pacing.ts` provides:

- **`RateBudget`** - a sliding 60-second window, at most `maxPerMinute` grants (default **20**).
- **`pacingDelayMs`** - base delay plus uniform jitter (default 1200 ms + 0-400 ms), so requests do not
  arrive on a fixed beat.
- **`acquire`** - waits for the budget before a request is sent.

`scripts/score-signals.mjs` now uses all three, plus **stop-after-failures** (default 5 consecutive): when the
endpoint is refusing rather than slow, the run stops and says so instead of grinding through the remaining
batch and recording every failure.

## Pointing a run at an explicit list

The matrix evidence lists every unscored decidable mint. `--mints <file>` takes that list - a JSON array of mints
or the JSONL rows themselves - and restricts the run to it, printing `targets: requested N, matched N, missing N`
before doing any work. `selectTargets` is tested, including the case where a requested mint matches no row: a typo
is reported rather than silently shrinking the run.

```
node scripts/score-signals.mjs --mints /tmp/unscored-mints.json --new-limit 60
```

A dry run with `--new-limit 0` against the current list reports 60 requested, 60 matched, 0 missing - the queue is
consistent with the labels before a single request is made.

## Exit codes say what happened

A run that finishes cleanly exits 0. A run that stops because the endpoint refused exits **3** and says so on
stdout - the distinction matters when a wrapper script decides whether to retry later or to treat the cache as
complete. Before this, a refused run exited 0 with a lower cached count, which is exactly the shape of a silent
failure.

## The arithmetic, stated before running

191 decidable mints x 2 calls each = **382 requests**. At 20 per minute that is at best **19 minutes**, and
the budget only counts requests the script itself sends. That is the honest cost of not being throttled; a
burst is not faster, it is a burst followed by a lockout.

## What was deliberately not done

- **No endpoint rotation.** Using a second public RPC to dodge the first one's limit would be the same
  behaviour with extra steps.
- **No TLS or DNS workaround**, which the earlier certificate-shaped failures invited.
- **No unbounded retry loop.** Failures are cached as failures and retried on a later run.

## Tests

Four tests pin the delay bounds, the sliding window and its refill, the refusal of negative or zero inputs,
and the defaults themselves - because a default is a policy and should fail loudly if someone changes it
without thinking.
