# Measuring the latency users feel

Round 10 measured five public endpoints from one machine and found that three of the six questions
that decide whether a product feels fast could not be answered from outside: tap to signature,
submission to confirmation, and indexer lag. Those can only be measured from inside a running order.

packages/telemetry is that measurement, in its simplest honest form: named moments on one order and
the differences between them.

---

## Four intervals, each isolating one contributor

| Interval | From | To | Whose latency it is |
| --- | --- | --- | --- |
| quoteMs | requested | quoted | the provider's |
| signMs | quoted | signed | mostly the human |
| submitMs | signed | submitted | the wallet and the sender |
| confirmMs | submitted | confirmed | the chain |

The distinction that matters: **signMs is not a system metric.** A user who leaves the tab open for
two minutes is not a performance problem, and including that time in a p99 makes the product look
slow when it is not. My first draft of this module measured "quoted to signed" and called it quote
latency - which conflated the two and would have produced a misleading dashboard. Adding an
explicit requested phase fixed it.

---

## Moments are passed in, never read from a clock

measureOrder() takes timestamps. That makes a trace replayable in a test, and it means the
instrumentation cannot silently disagree with the data it describes.

Moments must be in order. An out-of-order trace is a bug in the instrumentation, and averaging over
it would hide the bug behind a plausible number.

---

## Percentiles are observed values

percentile() uses nearest-rank on a sorted copy, with no interpolation - so a reported p99 is a
latency that actually occurred, not a synthetic midpoint between two samples. When a number is going
to be put on a dashboard and argued about, "the slowest observed value at this rank" is a more
defensible claim than an interpolation.

---

## Budgets are checked against the tail

breaches() compares a summary to targets for p50, p90 and p99 and names the metric that missed. A
product with a 120ms median and a four second p99 is not "fast with occasional slowness" - it is
broken for exactly the users who matter most, the ones refreshing during a launch.

The bug reported in a summary is always the tail.

---

## What this cannot do

- **Indexer lag.** It needs an indexer to compare block time with ingest time. The span schema can
  carry it, but the measurement is the indexer's.
- **Sampling and export.** No sampling policy, no exporter. Those are operational decisions, and
  the shape of the data does not depend on them.
- **Clock skew across machines.** Timestamps from different hosts are not comparable without
  synchronisation; the honest default is to measure a whole order on one host.

---

## Tests

Seven tests cover the four intervals, nulls for unreached phases, refusal of out-of-order and empty
traces, phase-order validation, nearest-rank percentiles including the boundaries, a summary whose
tail is visible, and budget breaches naming the metric that missed.
