# Stream lag and throughput: two numbers a provider will not publish

**Confidence:** VERIFIED (arithmetic pinned by tests) / NOT MEASURED on a live feed.

## What was missing

The BUILD list asks for Yellowstone/Helius ingestion with backfill plus lag and throughput benchmarks.
The stream package could parse events and trades; it had no notion of how late an event arrived or how
many arrived per second. Those are the two numbers that decide whether a feed is usable for sniping,
and they are the two a provider never states in its marketing.

## The definitions, written down

- **lag** = `receivedAt - eventTime`. Negative lag means the two clocks disagree or the event was
  stamped ahead of the wall clock. Those samples are **counted separately** (`clockSkewCount`) instead of
  being folded into a percentile, because a stream of clock-skewed events is a different problem from a
  slow one.
- **throughput** = `(count - 1) / duration`, measured between first and last receipt. The first sample
  starts the clock rather than being counted as zero elapsed time.
- **maxGap** = the largest silence between consecutive receipts. A feed can have a healthy average and
  still stall for two seconds; the gap is what a sniping bot feels.

## A worked example (from the tests)

Four samples received at 10, 120, 230 and 340 ms after their event times of 1,000, 1,100, 1,200 and 1,300:

| Metric | Value |
| --- | --- |
| count | 4 |
| duration | 330 ms |
| throughput | 9.09 events/s |
| lag p50 | 20 ms |
| lag max | 40 ms |
| max gap | 110 ms |

`summarizeStream` and `ThroughputMeter` (record, size, summary) provide this; non-finite timestamps are
refused and an empty benchmark throws rather than reporting zeroes that look healthy.

## What is not measured

**No live feed was benchmarked.** The repository has no Yellowstone or Helius transport, by design: it
does not hold endpoints or keys, and the hard limits forbid leaning on anyone's systems. The harness is
the part that can be built and tested offline; the live numbers need an operator with a subscription,
and this doc says so instead of printing a number that was never observed.

## Next steps

1. A `--feed` adapter that wraps a real subscription and records arrivals into the meter, behind an
   operator-supplied endpoint.
2. Backfill gap detection: compare the event-time sequence against the receipt order and report
   reordering, not only lateness.
## Backfill planning, offline

The stream package already turned a live feed into ordered events and reported **slot gaps**. What was missing
was the step between a gap and a request, and it is now pure logic in packages/stream/src/backfill.ts:

- `planBackfill(gaps, { maxSlotsPerBatch })` splits each inclusive gap into bounded batches (500 slots by
  default), sorts them, and refuses inverted, negative or non-integer ranges.
- `missingSlotCount(gaps)` reports how many slots are actually missing, so a scheduler can decide whether a
  backfill is worth starting.
- `mergeBackfill(live, backfilled)` collapses replayed events by id and returns a slot-ordered set.

Three tests pin the split arithmetic, the range refusals and the merge. Nothing here opens a network
connection: a live integration still needs a provider query per batch and a rate budget - the same pacing
policy that governs the scoring scripts (docs/recon/scoring-pace.md) - and a scheduler that records which
batches completed so a restart does not replay them all.

The honest status of "stream ingestion with backfill" is therefore: **planning, dedupe and ordering are built
and tested; the transport is not.** No Yellowstone or Helius endpoint was available, and the harness measures
a feed that is simulated rather than subscribed.
## Restart state, so a backfill is not replayed

`BackfillProgress` keeps completed slot ranges merged and checks a batch against them. Three decisions are
deliberate:

- **A batch is remaining unless its whole range is covered.** Redoing part of a batch is cheaper than
  pretending a gap closed.
- **Adjacent and overlapping completions merge**, so the stored state stays small after many runs.
- **Restore takes untrusted JSON and skips invalid ranges** instead of throwing or trusting them; a corrupt
  state file degrades to redoing work, never to skipping it.

Three tests cover the merge and coverage, the conservative remaining rule, and the JSON round-trip with
corrupt entries. The scheduler that would call this still does not exist - but the state it needs to survive a
restart does, and it is tested.
## The loop, with the transport still injected

`runBackfill(gaps, progress, provider, save, options)` is the whole cycle: plan the batches, drop the ones
already covered, fetch each through the injected provider, mark it done and **save after every success**. A
provider failure stops the loop, leaves the failing batch undone and returns which batch failed, so a retry
resumes rather than restarts.

Two tests drive it with a fake provider: one asserts three batches fetched in order, three saves, full coverage,
and a second run that plans nothing; the other makes the provider fail on the second batch and asserts one save,
an uncovered failing range and the error surfaced.

The provider interface is the seam where a real Yellowstone or Helius client plugs in. What is missing is that
client, not the logic around it - and the logic is the part that would otherwise be re-written under pressure.