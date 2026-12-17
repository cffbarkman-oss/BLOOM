# ci-21-pool-longest-first: a pooled check starts the longest gates first

Owner decision: T3, 17 Dec 2026 15:40, under Charlie's delegation (Charlie 14:51: CI speed without touching ci.yml).
This item changes no protected region, so the protected changes table at the end of this file has no rows.
It records the order in which a pooled `npm run check` starts its gates, and why exclusive gates go last.
It follows ci-13b (`ci-13b-check-all-pool-no-workflow.md`), which added the pool but kept the manifest order.

## Start order

A run is pooled if `BARK_GATE_JOBS` is above 1. It is also pooled if that variable is unset and `CI` is `true`.

- With 1 job nothing changes. Such a run never reads the previous summary, and it prints no new line.
- A pooled run first reads the previous summary, before `summaryWriter` can discard it. That file is
  `dist/gate-summary.json`, or `dist/gate-summary.synthetic.json` in a synthetic test run.
- Then it prints one stderr line starting with `start order:` and starts the gates in that order.
- With usable times, the selected pool-safe gates that have a recorded time start longest first, and
  equal times keep the manifest order. The selected pool-safe gates without a time follow in manifest
  order. The exclusive gates come last, also in manifest order. The line then reads
  `start order: pool-safe longest first by dist/gate-summary.json (N of M timed), exclusive last`.
- Without usable times the gates start in manifest order, exactly as before ci-21, and the line gives the reason.

| Previous summary | Line on stderr |
| --- | --- |
| missing | `start order: manifest order (no previous dist/gate-summary.json)` |
| a link, directory or FIFO, or a file over 1 MiB | `start order: manifest order (previous dist/gate-summary.json is oversized or not a regular file)` |
| the lookup or the read fails | `start order: manifest order (previous dist/gate-summary.json is unreadable (EACCES))`, with the error code |
| not JSON | `start order: manifest order (previous dist/gate-summary.json is not JSON)` |
| any other shape than check-all writes | `start order: manifest order (previous dist/gate-summary.json does not match the gate summary schema)` |
| no time for any selected pool-safe gate | `start order: manifest order (no selected pool-safe gate has a time in dist/gate-summary.json)` |

The schema check accepts only the shape that check-all itself writes. The top level holds exactly
`schemaVersion` 1, `synthetic` with the same value as this run, a known `mode` and `status`,
`qualification` set to `not-evaluated`, and `gates`. Each row holds exactly a unique `name`, a `status`
and `elapsedMs`: a whole number of milliseconds for a `pass` or `fail` row, null for a `not-run` row.
Anything else is a schema mismatch, and the run uses nothing from that file. A FIFO is never
opened, since opening one would block the whole run.

## What stays the same

- Every selected gate runs once, with the same command, arguments, environment and working directory.
  Only its start time can change.
- The exclusive rule is unchanged. A gate outside `POOL_SAFE_GATES` waits until nothing else runs,
  and no later gate starts until it ends.
- Results still print in `GATES` order, because each gate's lines wait until every earlier gate has printed.
  So stdout, stderr after the start-order line, the final `failed: a, b` line and the exit code are those
  of a 1-job run. `dist/gate-summary.json` keeps its schema, rows and row order. Only the timings differ.
- `--from` and `--tier light` select the same gates. The start order only reorders the selected gates.
- A failing, timed-out or crashed gate still fails the run. An invalid request still exits 2 before a
  gate runs, with no start-order line.

## Why the exclusive gates start last

The numbers come from BLOOM run 49993663967 (PR 318, 17 Dec 2026), the run the item cites. That run
started its gates one at a time. In its `gates (22)` job the 79 gates took 866.8 s in total (the item's 867 s).

- The 15 exclusive gates took 679.9 s. They never overlap any other gate, so in any order they hold the
  run for 679.9 s. The largest are unit tests (281.4 s), perf-budgets (167.9 s) and selftest (100.9 s).
- The 64 pool-safe gates took 186.8 s. The longest is documentation selftests at 108.6 s, and the other 63
  took about 78 s together.
- So no start order can finish a 2-job run faster than 679.9 s + max(108.6 s, 186.8 s / 2) = 788.5 s.

The schedule of check-all was replayed with these times. Gates start strictly in list order. An
exclusive gate waits for an empty pool, and no later gate starts until it ends.

| Start order | 1 job | 2 jobs | 3 jobs | 4 jobs |
| --- | --- | --- | --- | --- |
| manifest order (before ci-21) | 866.8 s | 837.8 s | 833.8 s | 832.9 s |
| exclusive gates in place, pool-safe longest first between them | 866.8 s | 836.6 s | 832.5 s | 831.8 s |
| all 79 gates longest first, exclusive gates included | 866.8 s | 833.3 s | 827.9 s | 824.1 s |
| exclusive gates first, then pool-safe longest first | 866.8 s | 788.5 s | 788.5 s | 788.5 s |
| pool-safe longest first, then exclusive gates (ci-21) | 866.8 s | 788.5 s | 788.5 s | 788.5 s |
| lower bound | 866.8 s | 788.5 s | 788.5 s | 788.5 s |

The expected critical path at pool 2 is therefore 788.5 s. Documentation selftests runs in one slot,
while the other 63 pool-safe gates all finish in the second. Then the 15 exclusive gates run one after another.
That is 49.3 s (5.9%) less than manifest order at pool 2, and 78.3 s (9.0%) less than the serial 866.8 s.
The `gates (24)` job of the same run took 514.4 s in total. At pool 2 that gives 497.1 s in manifest
order and 467.0 s with ci-21, again the lower bound.

An exclusive gate placed between pool-safe gates makes the pool drain first, and a drain leaves a slot
idle. Manifest order has its 15 exclusive gates in 11 separate places, so the pool drains 11 times. The
two mixed orders above drain it several times as well. With the exclusive gates in one block, the pool
drains once. The longest pool-safe gate then covers all the other pool-safe work. Putting the block first
or last gives the same time. Last was chosen for what each gate sees:

- No pool-safe gate reads another gate's output, and none writes outside fresh `mkdtemp` folders (the
  ci-13b trace). With the exclusive gates last, every pool-safe gate runs before them, so it sees none
  of the files this run's exclusive gates write (`dist/sbom.cdx.json`, `.bark-data`, the files `selftest`
  edits and restores).
- Each exclusive gate still runs after every exclusive gate that came before it in manifest order. So an
  exclusive gate that reads an earlier one's output still finds it.
- The order of the pool-safe gates among themselves changes nothing they see, since none of them writes
  a shared file.

## CI keeps the manifest order for now

The new order needs a previous summary on disk, and a CI job never has one. The job's checkout
(`actions/checkout`, which by default also removes ignored files) leaves no `dist/`. And `ci.yml`
neither caches nor restores `dist/`. The summary leaves a job only as an uploaded artifact. So every
CI run of check-all prints `start order: manifest order (no previous dist/gate-summary.json)` and runs
as before ci-21. Locally, a pooled run uses the new order whenever an earlier run left a summary behind.
Bringing it to CI needs one of two follow-ups, both outside this item. The workflow could restore the last
green summary, but that is a `ci.yml` change, which needs Charlie. Or check-all could fall back to a
committed file that lists gate times.

`docs/env.md` (the `BARK_GATE_JOBS` row) still says the output of a pooled run matches a 1-job run. It
does not mention the new start-order line. That file is outside this item's areas, so a later docs item
should add the line there.

## Tests

The tests are in `scripts/ci-gate-summary.synthetic.test.mjs`, which the `documentation selftests` gate
runs, and in `scripts/check-all.synthetic.test.mjs`. They use synthetic manifests, summaries and
spawners, so no gate command runs in them. On the base commit `8c2434f2` they fail, because the start-order
line, `previousSummary`, `recordedGateTimes` and `startOrder` do not exist there.

| Criterion | Test |
| --- | --- |
| longest first from a fixture summary | `pooled runs start longest first from the previous summary and still print and exit like 1 job` (2 and 3 jobs), `startOrder orders only the selected gates and keeps manifest order wherever no time decides` |
| a missing or corrupt summary keeps manifest order | `without usable times a pooled run keeps manifest order and names the reason` (32 cases, a control and the exact 1 MiB edge), `previousSummary reads only a regular file and names the code of a failed lookup` |
| printed order stays manifest order when gates end out of order | the first test, where the newest or the oldest running gate ends first; `a longest-first pooled run prints the failing-test section exactly as the 1-job run does` |
| exclusive gates never overlap | the first test: no overlap is recorded, every pool-safe gate ends before `X` starts, and `X` ends before `Y` starts |
| 1 job keeps manifest order | the first test, where 1 job keeps manifest order and prints no start-order line; `a 1-job run never reads the previous summary, and a pooled run reads it once, before it is replaced` |
| a failing gate is still reported and fails the run | the first test. A failing gate and a spawn error print in place. The run exits 1, and stderr ends with `failed: c, e`. |
| the summary check-all writes is accepted | `the next pooled run orders its gates by the summary this runner wrote, whatever shape it has` |
| an invalid request is unchanged | `an invalid pooled request writes no start-order line and still discards the previous summary` |

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
