# Lag, sampled

The first consumer of `@bark/series` that is not the venue spread. `bark-recon lag` polls a running
server's `/health` and writes the one number the latency claim actually needs.

~~~bash
bark-recon lag --server http://127.0.0.1:8080 --watch 300 --out lag.jsonl
bark-recon lag --summary lag.jsonl
~~~

~~~text
lag report /tmp/lag.jsonl

  samples   3 over 10s (expected every 5s)
  median    0.00s
  mean      0.00s
  range     0.00 .. 0.00s
  malformed 0 line(s)
  gaps      none: no interval exceeded twice the expected sampling period
~~~

---

## What it refuses to do

| Situation | Handling |
| --- | --- |
| server has no indexer | `/health` reports `null`; the line is written as `-1` and **filtered on read** |
| indexer has zero lag | written as `0` and **counted** |
| a fetch fails | counted and printed separately; **not written as a sample** |

`null` and `0` are different states and a latency series that confuses them is worse than no
series: one means "nothing is measuring", the other means "it is on time". Averaging the first into
the second is how a dashboard starts lying.

A failed fetch is not a zero either. It is printed as `fetch failures N (not written as samples)`,
because a gap in coverage and a measured zero are opposite facts.

---

## Limits

- Five-second sampling, no backfill, no percentile beyond median.
- The report's gaps mean **nobody was watching**, not that the indexer stopped.
- It reads whatever file it is given: hand-edited JSONL is indistinguishable from recorded JSONL.

---

## The metric label

Every line carries `"metric": "lag"` (or `"basis"`), and a summary refuses a file that names a
different metric:

~~~text
$ bark-recon basis --summary /tmp/lag2.jsonl
this file is a lag series, not a basis series        (exit 2)
~~~

Same shape, different meaning, so **shape is not identity**. Unlabelled lines are counted rather than
treated as agreement, and a file that mixes two metrics is refused rather than averaged.
