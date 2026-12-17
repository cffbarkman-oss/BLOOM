# Offline read API performance budgets

The performance lane measures the real compiled `@bark/server` request
listener over deterministic, explicitly synthetic local event journals. It is
not an integration load test, a database selection, a chain observation or
qualification evidence. No provider, live account, signing, sending, funds or
external connection is involved. The benchmark does not modify production
profiles, money calculations or the default-deny API policies.

## Running it

Build first with `npm run build` (Node 22 or 24). Run the expensive full-size
workload explicitly:

```sh
node scripts/bench-api.mjs --output /tmp/read-api.synthetic.json
```

For the gate, ordinary `npm run check` validates the committed budget artifact
and runs deterministic benchmark/budget selftests, without running the slow
workload. Set `BARK_PERF_RUN=1` to produce a fresh report in report-only mode;
set `BARK_PERF_ENFORCE=1` to also turn a measured budget breach into a nonzero
exit code. Enforcement is intended for comparisons on a comparable, quiet
machine, not arbitrary developer laptops or shared CI runners.

```sh
BARK_PERF_RUN=1 node scripts/perf-budgets.mjs
BARK_PERF_ENFORCE=1 node scripts/perf-budgets.mjs
```

A malformed/missing calibration, incomplete measurement, unexpected response
or benchmark failure is an error in either mode. A report-only timing breach
is explicitly reported, not interpreted as a pass against the measured budget.

## Workload and measurement

Three fixed sizes (1,000; 100,000; 1,000,000 accepted events) use the
real `FileEventStore` and its in-memory read indexes. Each journal is
created in a new temporary directory with the name `events.synthetic.jsonl`,
loaded through the normal reader, and removed after the run. In a full
run the parent owns that folder's lifecycle: it creates a private
`bark-api-perf-run-*` folder, points each size child's `TMPDIR` at it and
removes it after the child exits, whatever its exit status, signal or
timeout. A child killed by its timeout or a signal never runs its own
cleanup, and at 1M its journal is about 370 MB of RAM-backed `/tmp`. A
timed-out or killed child is still a benchmark failure. Every event
and payload has literal synthetic provenance. The same deterministic
prefix is used at each size: 100 fictional mints, the first 100 rows
launch observations (one per mint), the rest trades with constant recorded
amounts, 91 trader labels and monotonically ordered slots and event times.
The benchmark does not calculate its own economic outputs. The authenticated
wallet read uses a discarded in-process read-only API credential, never a
wallet or signing capability.

The in-process harness emits the actual request event and collects serialized
bodies and status codes, including completion observers; it does not listen on
a port or measure sockets, TLS, JSON parsing at the client or UI rendering.
Response validation outside the timing interval rejects errors, rate limits,
wrong MIME types and missing or empty synthetic data. The harness's request
and response envelope carries synthetic provenance without changing legacy
wire schemas. A deterministic synthetic clock advances one quota window per
request; the actual quota handling remains installed.

Each size is measured in its own fresh Node process (4 GiB old-space
limit). Three warmups precede 100 measured requests per route for 1k and
100k, and 20 at 1M. These are sequential warm reads, not concurrent
throughput, cold-start latency or an SLO. The nearest-rank percentile
is `sorted[ceil(n * p) - 1]`; at 20 samples p99 is the maximum. Files
are opened and indexed before the requests; journal generation and store
open times are reported separately. Peak RSS is the process resident
high-water mark reported by `process.resourceUsage().maxRSS` in KiB,
converted to bytes; it includes seeding, index construction, warmups,
all routes, garbage collection and native allocations. It is a per-size
process budget, not a per-route allocation attribution.

The measured inventory is the legacy event-backed GET slice:

- `/health`, `/trades` (scoped 50-item page), `/launches` (50-item page),
  `/tokens/search` (20-item result), `/wallets/:address` (read-only).
- `/tokens/:mint`, `/tokens/:mint/page`, `/tokens/:mint/candles`,
  `/tokens/:mint/markers`, `/tokens/:mint/metrics`, `/tokens/:mint/chart.svg`.

Other GET routes use independent repositories, owner-gated ports, or external
providers. They are not event-count-scaled by this workload. Admin metrics,
order lookup, R1/R2 release views, search, social, wallet-tracking and other
separately composed repositories need their own representative workload and
calibration before a performance claim about them. Existing contract and
system tests continue to cover their behavior. No refused or unconfigured
route is scored as a fast successful result.

## Calibration and interpretation

`docs/perf-budgets.json` retains the three complete local measurement
reports as synthetic evidence, including start times, Node version, OS,
architecture, CPU model, logical core count, memory and V8 heap limit.
For each route/size/percentile, the threshold is the **maximum of the
three measured quantiles times 1.30**, rounded upward to the nearest
microsecond (0.001 ms). For each size's peak RSS, the same 30% headroom
is rounded upward to a whole byte. No missing measurement becomes zero;
coverage and sample counts are checked exactly. The normal gate recomputes
and compares every threshold against the raw evidence; a changed budget
without its calibration is not accepted.

Recalibrate only after an intentional workload or implementation change,
not just to hide a breach. Run serially on an otherwise quiet machine:

```sh
node scripts/bench-api.mjs --output /tmp/perf-run-1.synthetic.json
node scripts/bench-api.mjs --output /tmp/perf-run-2.synthetic.json
node scripts/bench-api.mjs --output /tmp/perf-run-3.synthetic.json
node scripts/perf-budgets.mjs --calibrate /tmp/perf-run-1.synthetic.json /tmp/perf-run-2.synthetic.json /tmp/perf-run-3.synthetic.json > docs/perf-budgets.json
node scripts/perf-budgets.mjs --check
```

The gate writes `dist/perf-budgets-report.synthetic.json` with measurement,
limits, every breach and whether the machine matches calibration. The default
static-only check records `not-run` and null measurements/breaches, not an
observed within-budget claim. On trunk runs (a push, a manual dispatch, or
the trunk's own pull request) the Node 22/24 `gates` legs explicitly enable
`BARK_PERF_RUN=1` and upload this synthetic report under separate artifact
names for each Node version, alongside the other
[allowlisted gate reports](ci.md#gate-artifacts). On any other pull request
only `gates (22)` runs, with `BARK_PERF_RUN=0`, so its report records
`not-run` (owner pick Q3, 9 Dec 2026; see [CI](ci.md#automatic-workflow)).
CI never sets the enforcement flag. Inspect
breaches with the machine and workload evidence rather than treating
cross-machine variance as proof of an algorithmic problem.

## Profile-guided changes (S107)

A diagnostic 1M-event pass of the original handlers used three warmups
and three timed requests per route, ranking the routes by p95 (at this
small sample count, the maximum). The three highest were token metrics,
launches and token search. The unchanged wallet read was fourth; no
money calculation was modified. The baseline whole-process high-water
RSS was 3,919,925,248 bytes, with 3.00 s journal creation and 14.11 s
store opening. These are diagnostic measurements, not calibration runs.

For the three ranked hotspots, CPU profiles were recorded with Node's
in-process inspector at 100k events and ten measured iterations per
route after three warmups. This smaller diagnostic size still exercises
the same full-journal clone path; profiling startup and the initial
warmups was excluded. The baseline sampled self time attributed to
`structuredClone` plus garbage collection was 94.0% for token metrics,
92.2% for launches and 93.0% for token search. The profiles stayed in
local temporary files; the measurements and interpretation are retained
here. Reproduce a scoped profile, for example:

```sh
BARK_FRONTIER_PROFILE=test node --max-old-space-size=4096 scripts/bench-api.mjs --size 100000 --route '/tokens/:mint/metrics' --samples 10 --profile /tmp/metrics.cpuprofile --output /tmp/metrics.synthetic.json
```

The issue was copying every event and payload before reading a narrow
projection, not the existing economic formulas:

- Launch discovery and search now share one lazy **per accepted view**
  observation summary in `FileEventStore`. The first read after a view
  change scans the events without a full-journal clone; subsequent reads
  copy only the distinct mint summaries and retain the existing sorting,
  tie breaking, filtering and cursor semantics. Acknowledged append and
  verified replay invalidate the cache; reopening/recovery replaces the
  view; a rejected refresh retains the last observed view without
  promoting stale data. Creator evidence retains original append order,
  including late enrichment. No new lifecycle status or identity is inferred.
- Token metrics use the existing mint trade bucket to make a detached
  mint-local snapshot. Incomplete and malformed observations and replay
  enrichment are retained. The unchanged metrics function still owns
  ordering, denomination and amount validation; no economic computation
  was changed. The index also admits an occurrence when replay supplies
  its previously missing trade kind.

Let N be events, M distinct observed mints, and K trades for the
requested mint. The prior warm discovery path copied and scanned N rows
per request; the revised warm path copies O(M) summaries and retains
O(M log M) sorting. Refresh/rebuild may still scan N. The prior metrics
route copied N rows and filtered them; now it copies K rows and uses the
same downstream derivation. No latency bound is implied for a high-mint-
cardinality workload, one extremely hot mint, active appends or disk
refresh recovery. The wallet read still scans global coverage, retaining
its missing/unknown counts; it was not one of the three p95 hotspots.

Matched 100k diagnostics (same fixture, warmups, sample count and
profiler before and after):

| Route | Before p50 / p95 / p99 (ms) | After p50 / p95 / p99 (ms) | Clone self time before → after (10 iterations) |
| --- | ---: | ---: | ---: |
| `/tokens/:mint/metrics` | 606.80 / 787.94 / 787.94 | 8.59 / 17.44 / 17.44 | 5,137.29 → 63.30 ms |
| `/launches` | 671.64 / 890.91 / 890.91 | 1.17 / 2.29 / 2.29 | 5,365.49 → 2.20 ms |
| `/tokens/search` | 601.06 / 803.17 / 803.17 | 1.13 / 1.92 / 1.92 | 5,074.85 → 4.40 ms |

The after profiles no longer spend seconds copying full journals; the
short profiles include inspector overhead, so their sampling proportions
are not directly comparable to those of the long baseline profiles.
The regression tests check structural work reduction (no full snapshot
request) and response equivalence rather than asserting these timings.
They also exercise append, replay enrichment, corrections of malformed
rows, stale/torn journals, uncertain writes and detached results.

### Recorded local calibration, 6 December 2026

The runs started at 15:29:56, 15:34:34 and 15:39:14 UTC. They ran
serially on Node v22.23.5, Linux x64 (kernel 6.12.118+deb13-amd64),
QEMU Virtual CPU version 2.5+, 16 logical CPUs, 33,659,371,520 bytes
of reported system RAM and a 4,345,298,944-byte V8 heap limit.
Each full run completed in under five minutes. All three reports are
recorded, not just the selected thresholds.

| Accepted events | Max observed peak RSS (bytes) | Budget (bytes) |
| ---: | ---: | ---: |
| 1,000 | 127,983,616 | 166,378,701 |
| 100,000 | 1,018,040,320 | 1,323,452,416 |
| 1,000,000 | 3,928,862,720 | 5,107,521,536 |

The 1M diagnostic and subsequent three full runs are also useful for
illustrating the reduced warm read cost, but are not matched sample
counts (baseline 3, final 20 per route). The complete per-route p50,
p95 and p99 measurements and thresholds for all sizes are in
[perf-budgets.json](perf-budgets.json).

| Route | Diagnostic before p95 (ms) | Max final run p95 (ms) | Calibrated p95 budget (ms) |
| --- | ---: | ---: | ---: |
| `/tokens/:mint/metrics` | 9,325.21 | 87.382 | 113.597 |
| `/launches` | 9,257.23 | 4.128 | 5.367 |
| `/tokens/search` | 9,186.94 | 1.346 | 1.750 |
| `/wallets/:address` (unchanged) | 8,710.49 | 9,716.079 | 12,630.903 |

Peak RSS includes the journal and unchanged wallet read.
These discovery fixes do not establish a whole-process memory reduction.
The advisory comparison helps detect
later regressions; a separate integration/load study is needed for real
concurrency, production storage selection and latency requirements.
