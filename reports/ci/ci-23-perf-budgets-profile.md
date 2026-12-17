# ci-23: where the perf-budgets time goes, and what was cut

Item `ci-23-perf-budgets-speed` (T3, 17 Dec 2026). Gate: `node scripts/perf-budgets.mjs --check`.
On BLOOM run 49993663967 it took 167.9 s on `gates (22)` and 96.0 s on `gates (24)`, both with
`BARK_PERF_RUN=1`. The gate stays exclusive: `POOL_SAFE_GATES` in `scripts/check-all.mjs` is untouched.

All numbers below come from netcup, measured under `nice`. The box was CPU-saturated during every run:
8 logical CPUs, 1-minute load average between 7.5 and 20.4, other queue lanes and CI runners active.
`/usr/bin/time` is not installed on this host, so wall and CPU seconds come from the bash `time`
keyword (`%R`, `%U + %S`, children included). The CI run's per-phase split could not be read:
agents may not download run artifacts, so the split is a local profile of the same code.

## 1. Profile (main, one instrumented full run)

An instrumented copy of `scripts/bench-api.mjs` (scratch folder, not committed) timed every phase
of each size child. Total run: 538.4 s wall. The three size children account for 537.1 s.

| Phase | 1k | 100k | 1M | Total | Share |
| --- | --- | --- | --- | --- | --- |
| Timed samples (the measured loop) | 4.37 s | 144.48 s | 279.56 s | 428.41 s | 79.6% |
| Warm-up requests (3 per route) | 0.21 s | 4.63 s | 57.61 s | 62.45 s | 11.6% |
| Store open (`FileEventStore` journal replay) | 0.08 s | 3.00 s | 31.17 s | 34.25 s | 6.4% |
| Journal generation (seed) | 0.01 s | 0.68 s | 6.21 s | 6.89 s | 1.3% |
| Child start and `@bark` module import | 1.16 s | 1.02 s | 1.24 s | 3.42 s | 0.6% |
| Spawn, exit and temp-folder removal | 0.13 s | 0.38 s | 1.17 s | 1.69 s | 0.3% |
| Response checks inside the loop, untimed | 0.06 s | 0.16 s | 0.02 s | 0.25 s | 0.05% |

Outside the children: the gate process and the full-run parent each import `bench-api.mjs`,
and on main that loads the whole `@bark` server module graph they never use (about 0.6 to 0.8 s
each, see section 3). There is no build step, no server start and no socket: the benchmark
emits requests straight into the real request listener.

One route dominates: `/wallets/:address` takes 413.3 s of the timed samples and 60.4 s of the
warm-ups (474 s, 88% of the run). That is product read-path cost, which this item may not change.

Fixed overhead outside every timed window is therefore about 47 s locally (store open 34 s,
seed 7 s, module loads 3.4 s plus about 1.3 s in the two parents, process lifecycle 1.7 s).
The store open is the `FileEventStore` replay in `packages/runner`, product code and outside
this item's areas; its in-memory indexes are what the benchmark measures.

## 2. What changed (`scripts/bench-api.mjs` only)

1. **Journal rows built without a generic serialiser.** `seedLine(i)` builds the journal line of
   `seedEvent(i)` by concatenation and is byte-identical to `JSON.stringify(seedEvent(i))`. Every
   variable part is a safe integer or a fixed ASCII literal with nothing to escape. Over all 1,000,000
   rows the two were compared and none differed; the selftests pin it on every branch and pin
   whole journal files across chunk flushes. Generating the strings alone fell from 3.0 s to 0.34 s
   per 1M rows. The journal each size child opens is byte for byte the same file as before.
2. **Server stack loaded only where it is measured.** `loadServerStack()` imports `@bark/auth`,
   `@bark/runner`, `@bark/server` and `@bark/telemetry` (in the order the former static imports
   evaluated). `runSize` calls it first, before any timed or reported window. The gate process
   and the full-run parent no longer load the server module graph.

Unchanged: the measured loop, `BENCH_SAMPLES`, `BENCH_WARMUPS`, `BENCH_SIZES`, routes and their
response checks, percentiles, the child timeout and heap limit, `docs/perf-budgets.json`, every
function in `scripts/perf-budgets.mjs` (byte-identical) and the pass/fail rule.

## 3. Overhead cut, in seconds

| Where | Before | After | Cut |
| --- | --- | --- | --- |
| Seed, all three sizes (mean of the 3+3 runs below) | 4.49 s | 2.01 s | 2.48 s |
| Gate process import (static mode, 6+6 runs, wall) | 0.72 to 0.87 s | 0.09 to 0.12 s | about 0.68 s |
| Full-run parent import of `bench-api.mjs` | 0.55 to 0.65 s | under 0.1 s | about 0.55 s |
| **Measured gate run (`BARK_PERF_RUN=1`), total** | | | **about 3.7 s** |
| **Static gate run (every other pull request and local `npm run check`)** | 0.78 s | 0.10 s | **0.68 s** |

The gate process figure is from the static mode, where the import is the whole cost.
Static-mode runs, wall seconds, interleaved: before 0.784, 0.869, 0.732, 0.767, 0.814, 0.718;
after 0.100, 0.102, 0.107, 0.090, 0.094, 0.116. CPU (user plus sys): before 0.84 to 0.94 s,
after 0.08 to 0.10 s.

The cut is about 1% of a measured run, which matches the profile: 91% of the gate is the timed
samples and warm-ups this item must keep, and most of the rest is product store replay.

`perf-budgets selftests` gained three tests (16 to 19) and kept its time: 9.76, 9.81, 9.56 s
before and 9.48, 9.20, 9.62 s after (wall, 3 runs each, interleaved).

## 4. Stability: 3 runs before, 3 after, interleaved on the same tree

`BARK_PERF_RUN=1 nice node scripts/perf-budgets.mjs --check`, run in the order base, after,
base, after, base, after. Base is origin/main's `scripts/bench-api.mjs` and `scripts/perf-budgets.mjs`.
After is this branch. Both used the same built packages and the same `docs/perf-budgets.json`.

| Run | Exit | Gate status | Breaches | Wall | CPU | Load at start |
| --- | --- | --- | --- | --- | --- | --- |
| base 1 | 0 | breach (report-only) | 93 | 521.5 s | 606.3 s | 15.8 |
| after 1 | 0 | breach (report-only) | 80 | 384.9 s | 473.8 s | 18.8 |
| base 2 | 0 | breach (report-only) | 52 | 349.9 s | 429.2 s | 7.6 |
| after 2 | 0 | breach (report-only) | 84 | 412.5 s | 495.2 s | 11.8 |
| base 3 | 0 | breach (report-only) | 76 | 386.8 s | 470.0 s | 11.5 |
| after 3 | 0 | breach (report-only) | 87 | 439.9 s | 509.2 s | 17.1 |

**Gate verdict: identical in all six runs** (exit 0, report-only, status `breach`, machine
matches calibration: false). Wall time moved by 172 s between base runs alone, so the 3.7 s cut
cannot be seen in end-to-end wall time on this host; it is shown by the phase times above.

**Per-budget verdicts are noise on this host, before and after alike.** Of the 102 budgeted
values, 45 already changed verdict among the three base runs (27 among the after runs). The
calibration machine is a different one and this host was saturated. Of the 57 values with a
stable verdict across the base runs, 51 kept it in all after runs. The other six differ in one
after run each, in both directions (for example 1M `/trades` p95 crossed its budget once, 1M
`/trades` p99 stayed under it twice): `1000 /health p99`, `100000 /health p50`,
`1000000 /trades p95`, `1000000 /trades p99`, `1000000 /launches p95`, `1000000 /wallets/:address p95`.
The breach counts after (80 to 87) lie inside the base range (52 to 93).

**Measured values.** Of the 306 after values, 224 lie inside the base min-to-max of their metric,
30 below it and 52 above it; 10 lie more than one base spread outside it. The median ratio of
after to base means over the 102 values is 1.008 (min 0.262, max 2.093; the extremes are p99 values
at 1k and 100k, which are single slow requests on a loaded host).

One pattern looked systematic and was checked further: 1k peak RSS was 129.3 to 130.2 MB in the
after runs against 127.8 to 129.1 MB before. Through the gate's own path (`runSizeChild(1000)`,
10 base and 10 after, interleaved) base was 128.37 to 130.38 MB (median 129.01 MB) and after
128.44 to 130.11 MB (median 129.69 MB): after sits inside the base range. Two more standalone
samples agreed (base median 127.70 and 127.64 MB; after 127.99 and 128.36 MB; ranges overlap).
At 100k, peak RSS after was 815.47 to 819.25 MB against 816.22 to 821.82 MB before. At 1M it was
3,915.10 to 3,919.35 MB against 3,914.29 to 3,916.79 MB before: at most 2.56 MB (0.07%) above the
base maximum, which is one base spread (2.50 MB). The journal is byte-identical, so the store's
data and indexes are the same.

## 5. Left out on purpose

- Running sizes in parallel, sharing one process across sizes, or fewer warm-ups or samples:
  each changes what is measured. The item forbids that, and the gate stays exclusive.
- Faster `FileEventStore` replay (34 s here): product code in `packages/runner`, outside this
  item's areas; it is also what real server start-up pays.
- A V8 compile cache for the size children: it would change the code state of the measured
  process before its warm-ups, so it was not tried.
- Generating the 1M journal once and cutting the smaller ones from it: after the faster writer,
  the 100k seed costs about 0.2 s, not worth a file handoff between processes.
- `docs/performance.md`: no documented step changed (same journals, same per-size processes,
  same reported setup durations), so it was left as is.

## 6. Next lever

`/wallets/:address` is 88% of the gate (13.6 s per request at 1M here, 1.4 s at 100k). An indexed
wallet read in the server would cut the gate by minutes and help real users. It changes measured
values, so it needs a fresh calibration of `docs/perf-budgets.json` in that item, with review at
the wallet-read tier.
