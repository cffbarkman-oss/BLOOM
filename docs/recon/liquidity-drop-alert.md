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
missing: persistence, rounds that never overlap, failure isolation per mint, and a provider injected so the
package keeps no HTTP client. Within a round it reads at most four mints at once. Baselines, readings, alerts
and failures are applied in list order after the last read settles, so a slow provider cannot reorder them.
Each round still sends one request per mint, in bursts of up to four.

`--iterations` and `--interval` turn the script into a loop that prints only what each round saw:

```
round 1: observed 1 of 1, failed 0, alerts 0
round 2: observed 1 of 1, failed 0, alerts 0
```

The current report also includes an **observed subtotal** drawn exclusively from accepted readings
in that round. Coverage is given by `observed N of M`; missing pairs and failures cannot contribute
stale baseline values, and a round without fresh observations reports the subtotal as unavailable,
not zero. Moves compare readings only when both consecutive rounds measured that mint. Failed or
unavailable readings retain their last-good baselines and peaks for the next successful comparison.

**Intervals under 60 seconds are refused** with exit 2. DexScreener is public infrastructure; a watchlist is
not a reason to hammer it, and a token's liquidity does not change meaningfully faster than a once-a-minute
look. The guard was verified by trying an interval of five seconds and getting the refusal.

## The live run found a flaw in the baseline

A four-round watch over five volatile mints printed round-over-round moves above 5%:

```
round 2 | moves 8wn4Ly4P -21.2%, HSCin3B2 +6.8%
round 3 | moves Cz1bmoA8 +6.3%, 8wn4Ly4P -6.3%
round 4 | moves Cz1bmoA8 -5.3%, 8wn4Ly4P -21.3%, HSCin3B2 +6.7%
```

`8wn4Ly4P` lost **21.2%, then 6.3%, then 21.3%** - about **42% in total** - and the watcher stayed silent
for the whole run. The rule compared each reading with the **previous** one, so a slow bleed that never
crosses 30% in a single minute is invisible. That is exactly the shape of a gradual liquidity exit, and the
monitor was blind to it.

The watcher now keeps a **peak** per mint as well as the previous reading, and checks both. On the same
sequence the peak baseline fires on the fourth round: **4,193 bps from a peak of 6,091 USD**. Nine watcher
tests cover this, including the exact three-step bleed and a legacy state file whose entries have no peak.

Two things this section is careful to say: the live run was **not** repeated to watch the fixed version fire,
because that means another four minutes of a public service and the data may not cooperate; and the peak is
reset when a mint's baseline is reset, because carrying a stale peak across days would turn ordinary growth
and retreat into an alert.

## Alert fatigue is a correctness problem

Once the peak baseline made slow bleeds visible, a new failure appeared: a pool that keeps bleeding crosses
the threshold **every round**, so a once-a-minute monitor would page fifteen times for one event. That trains
the reader to ignore the channel, which is the same as not monitoring.

`minAlertIntervalSeconds` (default **900**) suppresses repeated alerts for the same mint while the baseline and
peak keep updating, so the suppression does not blind the rule after the window. Eleven watcher tests now
include a sustained bleed that alerts at round one, stays quiet for two more rounds, and alerts again after
the window - plus per-mint isolation and reset clearing the cooldown. The watch state now saves an
optional `lastAlertAt` timestamp alongside each mint's baseline; legacy state without it remains
loadable, and the cooldown applies across consecutive invocations. This is the last rule fire, not
an acknowledgement that a notification arrived.

## Discovery: which mints are worth watching

A watchlist spends one request per mint per round, so `selectVolatileTokens` ranks by **turnover** (24h volume
/ liquidity) rather than raw size, excludes mints under a liquidity floor, keeps the deepest row when a mint
appears twice, and drops malformed rows instead of ranking them as zero.

```
mints scanned 8, selected 5
  Cz1bmoA8... liq 6324 vol24 464202 turnover 73.41
  3umHFkiM... liq 24486 vol24 210746 turnover 8.61
  8wn4Ly4P... liq 10626 vol24 79548 turnover 7.49
  2DQbV7hs... liq 19375 vol24 125178 turnover 6.46
  FQMPPXW... liq 7246 vol24 3901 turnover 0.54
```

`scripts/watchlist.mjs` produces that list from the latest profiles, and the watcher consumes it directly:
`round 1: observed 5 of 5, failed 0, alerts 0`. Four tests pin the ranking, the liquidity floor, the
duplicate rule and the malformed-row rule.

The floor is a judgement worth naming: below roughly 5,000 USD a pair can move 30% on a single small trade,
which is noise rather than a rug, and a monitor that fires on noise trains its reader to ignore it.

## First live watch run: five mints, three rounds, no alert

The watchlist was seeded from the latest token profiles, keeping the five mints with liquidity above 5,000 USD
that had the highest volume-to-liquidity ratio - the population most likely to move:

| mint | liquidity | 24h volume | volume / liquidity |
| --- | --- | --- | --- |
| Cz1bmoA8... | 6,260 | 462,640 | **73.9** |
| 93uamrbD... | 86,439 | 958,953 | 11.1 |
| 3umHFkiM... | 25,015 | 210,512 | 8.4 |
| 2DQbV7hs... | 19,084 | 121,372 | 6.4 |
| FQMPPXWq... | 7,561 | 3,869 | 0.5 |

Three one-minute rounds:

```
round 1: observed 5 of 5, failed 0, alerts 0
round 2: observed 5 of 5, failed 0, alerts 0
round 3: observed 5 of 5, failed 0, alerts 0
```

**No alert is the correct outcome.** A 30% liquidity collapse in two minutes is a rug in progress, not a
routine move; the point of the run was the pipeline, and it observed every mint every round with no provider
failures and persisted baselines. The alert path itself is covered by tests, not by manufacturing a drop in
production data.

This is the difference between "the feature works" and "the feature fired": the first is demonstrated here,
the second needs a mint that actually dies while being watched.

## Persistence, and a state file that cannot lie

`LiquidityWatch.toJSON()` returns plain baselines; `LiquidityWatch.fromJSON(saved)` restores them from
untrusted data, **skipping and counting** malformed entries and returning a status of valid, partial or
unreadable. An invalid root is not an empty map. Legacy entries without a peak remain readable; an explicitly
supplied inconsistent or invalid peak is counted as a malformed row. A fabricated baseline would turn the next
honest reading into a false alert, which is worse than a cold start.
Library polls serialize across overlapping requests. The observation timestamp is the caller's round
time in seconds; an older timestamp cannot replace a newer baseline.

Both the script and CLI distinguish a missing baseline (cold start), a valid baseline, a partially invalid
baseline, and an unreadable baseline. By default, a partially invalid or unreadable file is refused with a
diagnostic, preserving its original bytes and avoiding comparisons based on incomplete state:

```
state written to /tmp/watch2.json
state not written; no fresh observations
liquidity-watch: baseline unreadable: skipped 1 invalid state entries; existing baselines left untouched (use --recover-baseline to recover explicitly)
```

To recover deliberately, pass `--recover-baseline` to either entry point. If the original bytes can be read,
this permits salvage of valid rows from a partial file (or a cold baseline when none can be recovered).
Only after accepting a fresh observation, the writer stages new state, preserves the original bytes in a
unique sibling `<state>.unreadable-*/state.json` archive, reports that archive's path, and atomically replaces
the original. Previous archives are not overwritten. An I/O failure, including a non-regular file at the state
path, is not recoverable this way; diagnose it manually. Neither entry point writes a new state file, replaces
an existing one, or archives damaged bytes just because a read round yielded no accepted observations.

## From the CLI

The rule is reachable without writing code: `bark-recon liqalert <mint> [--state f] [--fixture pairs.json]
[--min-drop-bps 3000] [--recover-baseline] [--json]`. The first run seeds a baseline and says `no alert`; a later run whose reading
has fallen past the threshold prints the alert. `--fixture` makes it offline and deterministic, which is how the
four CLI cases run; without it the command reads DexScreener with a 15-second timeout. No pair exits 1 rather
than pretending the liquidity is zero.

The state file is the same JSON the watcher round-trips, so a scheduled script and a manual check share baselines.
Only one writer may use a state file at a time. Both commands acquire a sibling `<state>.lock` directory
(at the resolved state path) before reading baselines, and atomically replace the state file when saving.
The script holds ownership for its entire run, including intervals between rounds. Reads (including body parsing)
are bounded by `--request-timeout-ms` (default 15000). SIGINT and SIGTERM cancel pending reads or sleeps,
discard an interrupted partial round, release the lock and exit nonzero while retaining the last saved round.
Unreadable or partially invalid existing state is an error in either command unless deliberate recovery is
enabled, as described above. Recovery diagnostics, including in CLI JSON mode, go to stderr.
An overlapping command exits nonzero with a lock diagnostic; retry after the owner finishes. An abrupt exit can leave the lock
directory behind: only after confirming no writer is running, remove that directory (including any staged
file) and retry. Locks are never automatically stolen, and the last successfully saved state remains usable.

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
