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
spawners, so no gate command runs in them. On the base commit `8c2434f2`, 12 of their 32 tests fail.
Those are 7 of the 8 new tests, and the 5 older pooled tests that now expect the start-order line. The
eighth new test guards the invalid-request path, which ci-21 does not change, so it also passes on the base.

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

## Proof on one tree

The four runs used commit `38e108c3` (base `8c2434f2`) in this item's worktree, one after the other. Each
ran `BARK_GATE_JOBS=2 npm run check` under `nice -n 10`, with `BARK_BASE_REF` and `BARK_COMMIT_SCOPE_BASE`
at the base. `/usr/bin/time` is not installed on this server, so bash `time` measured the wall and CPU
seconds. The CPU seconds include every child process. The box was CPU-saturated during all four runs. It
has 8 CPUs, other lanes ran their own checks and agents on it, and the five-minute load at the run edges
was 7.2 to 13.2. Runs 1 and 3 started after the previous summary was removed. Runs 2 and 4 each read the
summary that the previous run wrote.

| Run (17 and 18 Dec 2026) | Start order line | Result | Wall | CPU user | CPU sys | Five-minute load at start and end |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `manifest order (no previous dist/gate-summary.json)` | all 79 ok, exit 0 | 909.1 s | 2096.8 s | 320.7 s | 8.0, 9.7 |
| 2 | `pool-safe longest first by dist/gate-summary.json (64 of 64 timed), exclusive last` | all 79 ok, exit 0 | 769.3 s | 1876.5 s | 278.4 s | 9.5, 7.2 |
| 3 | `manifest order (no previous dist/gate-summary.json)` | all 79 ok, exit 0 | 1031.4 s | 2265.7 s | 335.0 s | 7.2, 13.2 |
| 4 | `pool-safe longest first by dist/gate-summary.json (64 of 64 timed), exclusive last` | all 79 ok, exit 0 | 912.1 s | 2130.1 s | 318.8 s | 13.0, 11.0 |
| mean of runs 1 and 3 | manifest order | | 970.2 s | 2181.2 s | 327.9 s | |
| mean of runs 2 and 4 | longest first | | 840.7 s | 2003.3 s | 298.6 s | |

The raw means differ by 129.5 s (13.3%), which is more than the schedule can explain. The load changed
from run to run. Even the CPU seconds, for the same work in each run, ranged from 1876.5 s to 2265.7 s user.

A replay of each run's own gate times through the schedule of check-all takes the load out of the
comparison. The replay matched each measured wall time within 0.4 s.

| Run | Measured wall | Replay in manifest order | Replay longest first | Gain at the same load |
| --- | --- | --- | --- | --- |
| 1 | 909.1 s | 908.8 s | 862.2 s | 46.6 s (5.1%) |
| 2 | 769.3 s | 810.9 s | 769.1 s | 41.8 s (5.2%) |
| 3 | 1031.4 s | 1031.0 s | 991.3 s | 39.7 s (3.9%) |
| 4 | 912.1 s | 958.9 s | 911.9 s | 47.0 s (4.9%) |

So at pool 2 the new order saves 40 to 47 s per run on this box. That is 3.9% to 5.2% of the run.
In all four replays the longest-first time is within 0.1 s of the lower bound, which here is the exclusive
time plus half of the pool-safe time. Documentation selftests took only 40.8 to 56.2 s in these runs.
The CI run, which predates ci-10b, needed 108.6 s for it. So no single pool-safe gate sets the bound here,
unlike in the CI numbers.

The four summaries hold mode `full`, status `passed` and the same 79 rows in the same order. With the
`elapsedMs` values removed, the four files are identical. The JSON list of `[name, status]` pairs has the
same SHA-256 in all four runs, `6699b84f66ed5a797ca4060d213a2c884f276ce4890f2a198a504e730294508f`.
It is the value that ci-13b recorded. The `ok` lines print in manifest order in all four logs. The worktree
was clean after each run.

Injected failure (a test fixture only, never committed): eight real gates, plus one fixture gate placed fifth
that prints a TAP `not ok` line and then exits 1. They ran through `runChecks` with 1 job, which wrote the
synthetic summary, and then with 2 jobs and the real worker-thread spawner. The 2-job run read that summary
and started `SQL migrations` (3226 ms in the 1-job run) first. Its start order was `SQL migrations`,
`runtime dependencies`, `lockfile integrity`, `package READMEs`, `recon-decisions`, the fixture,
`blockers`, `plan` and `ranks`. The failing gate is reported in its own place, and it fails the run.
Apart from timings and the start-order line, the output is exactly that of the 1-job run.

```text
ok   lockfile integrity (185ms)
ok   recon-decisions (118ms)
ok   runtime dependencies (208ms)
ok   package READMEs (132ms)
FAIL injected failure (fixture) (120ms)
failing tests in injected failure (fixture):
not ok 1 - injected fixture failure

last 25 lines of injected failure (fixture):
not ok 1 - injected fixture failure

ok   SQL migrations (3687ms)
ok   plan (139ms)
ok   blockers (109ms)
ok   ranks (115ms)
exit code 1 after 3690 ms with 2 jobs
--- stderr
start order: pool-safe longest first by dist/gate-summary.synthetic.json (9 of 9 timed), exclusive last
failed: injected failure (fixture)
```

The status of each gate in the four runs, with its time in milliseconds:

| # | Gate | Run 1 | Run 2 | Run 3 | Run 4 | Run 1 ms | Run 2 ms | Run 3 ms | Run 4 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `test-reporter-pinned` | pass | pass | pass | pass | 1440 | 1159 | 1369 | 1386 |
| 2 | `test-reporter-pinned selftests` | pass | pass | pass | pass | 861 | 851 | 913 | 807 |
| 3 | `lockfile integrity` | pass | pass | pass | pass | 172 | 138 | 147 | 145 |
| 4 | `frontier-boundary` | pass | pass | pass | pass | 7560 | 5601 | 6618 | 6340 |
| 5 | `frontier gates` | pass | pass | pass | pass | 1931 | 1736 | 1740 | 1712 |
| 6 | `recon-decisions` | pass | pass | pass | pass | 180 | 99 | 98 | 120 |
| 7 | `recon-fence-sites` | pass | pass | pass | pass | 21340 | 18083 | 19804 | 21435 |
| 8 | `recon-fence-sites selftests` | pass | pass | pass | pass | 959 | 954 | 910 | 988 |
| 9 | `compliance-sites` | pass | pass | pass | pass | 5189 | 4361 | 4598 | 5052 |
| 10 | `compliance-sites selftests` | pass | pass | pass | pass | 1043 | 844 | 862 | 966 |
| 11 | `commit scope` | pass | pass | pass | pass | 1306 | 912 | 1237 | 1137 |
| 12 | `frontier boundary selftests` | pass | pass | pass | pass | 4627 | 3484 | 4476 | 4314 |
| 13 | `runtime dependencies` | pass | pass | pass | pass | 207 | 205 | 200 | 253 |
| 14 | `licences and notices` | pass | pass | pass | pass | 3523 | 3105 | 3396 | 3183 |
| 15 | `SBOM` | pass | pass | pass | pass | 3268 | 2881 | 2744 | 3745 |
| 16 | `secret scan` | pass | pass | pass | pass | 40927 | 42979 | 37054 | 46594 |
| 17 | `forbidden sources` | pass | pass | pass | pass | 8268 | 7049 | 7653 | 7695 |
| 18 | `supply chain selftests` | pass | pass | pass | pass | 5093 | 4237 | 4908 | 5744 |
| 19 | `recorded fixtures` | pass | pass | pass | pass | 140 | 104 | 150 | 140 |
| 20 | `recorded fixture selftests` | pass | pass | pass | pass | 2095 | 2052 | 2375 | 2198 |
| 21 | `observability SLO selftests` | pass | pass | pass | pass | 911 | 696 | 1041 | 770 |
| 22 | `program drift selftests` | pass | pass | pass | pass | 661 | 572 | 746 | 697 |
| 23 | `perf-budgets selftests` | pass | pass | pass | pass | 8709 | 8752 | 9057 | 9430 |
| 24 | `perf-budgets` | pass | pass | pass | pass | 162 | 105 | 151 | 176 |
| 25 | `claims` | pass | pass | pass | pass | 222 | 178 | 220 | 173 |
| 26 | `index` | pass | pass | pass | pass | 3700 | 2776 | 3701 | 3038 |
| 27 | `package READMEs` | pass | pass | pass | pass | 152 | 135 | 147 | 132 |
| 28 | `i18n catalogues` | pass | pass | pass | pass | 4459 | 3512 | 4407 | 3733 |
| 29 | `i18n catalogue selftests` | pass | pass | pass | pass | 4539 | 3528 | 5674 | 3909 |
| 30 | `counts` | pass | pass | pass | pass | 644 | 326 | 559 | 368 |
| 31 | `frontier TODO registry` | pass | pass | pass | pass | 2274 | 2003 | 3138 | 2048 |
| 32 | `test TODO registry` | pass | pass | pass | pass | 4223 | 3580 | 4471 | 4023 |
| 33 | `test hygiene selftests` | pass | pass | pass | pass | 4732 | 3843 | 5245 | 5576 |
| 34 | `history pins` | pass | pass | pass | pass | 194 | 137 | 281 | 154 |
| 35 | `history pins self test` | pass | pass | pass | pass | 365 | 315 | 685 | 345 |
| 36 | `skip record selftests` | pass | pass | pass | pass | 547 | 447 | 860 | 557 |
| 37 | `workspace graph` | pass | pass | pass | pass | 136 | 131 | 324 | 162 |
| 38 | `protected-regions` | pass | pass | pass | pass | 6808 | 6405 | 9278 | 7804 |
| 39 | `audit-status` | pass | pass | pass | pass | 21343 | 17134 | 22759 | 19431 |
| 40 | `R3 audit status` | pass | pass | pass | pass | 113 | 99 | 102 | 107 |
| 41 | `audit-regressions` | pass | pass | pass | pass | 43995 | 31752 | 55985 | 33861 |
| 42 | `audit regression selftests` | pass | pass | pass | pass | 1419 | 1036 | 1225 | 1288 |
| 43 | `project docs` | pass | pass | pass | pass | 169 | 153 | 209 | 147 |
| 44 | `documentation selftests` | pass | pass | pass | pass | 56181 | 40838 | 41490 | 45347 |
| 45 | `SQL migrations` | pass | pass | pass | pass | 4555 | 2991 | 5176 | 3454 |
| 46 | `sql-lint selftests` | pass | pass | pass | pass | 292 | 260 | 265 | 223 |
| 47 | `privacy data map` | pass | pass | pass | pass | 4598 | 3842 | 4358 | 4136 |
| 48 | `privacy map selftests` | pass | pass | pass | pass | 1313 | 831 | 1025 | 847 |
| 49 | `selftest` | pass | pass | pass | pass | 194838 | 158468 | 178070 | 182249 |
| 50 | `map` | pass | pass | pass | pass | 280 | 280 | 452 | 273 |
| 51 | `calibration` | pass | pass | pass | pass | 146 | 145 | 201 | 157 |
| 52 | `held-out evaluation` | pass | pass | pass | pass | 145 | 169 | 208 | 158 |
| 53 | `AstraSol model cards` | pass | pass | pass | pass | 108 | 124 | 140 | 148 |
| 54 | `system tests` | pass | pass | pass | pass | 84176 | 74543 | 88641 | 85349 |
| 55 | `e2e dry run` | pass | pass | pass | pass | 1847 | 1631 | 3262 | 1842 |
| 56 | `unit tests` | pass | pass | pass | pass | 345066 | 331948 | 475997 | 416269 |
| 57 | `serve doc` | pass | pass | pass | pass | 91 | 107 | 126 | 112 |
| 58 | `serve self test` | pass | pass | pass | pass | 770 | 669 | 786 | 827 |
| 59 | `cli` | pass | pass | pass | pass | 41166 | 41185 | 44193 | 44372 |
| 60 | `commands doc` | pass | pass | pass | pass | 98 | 142 | 118 | 136 |
| 61 | `review attack surface` | pass | pass | pass | pass | 7520 | 8339 | 9498 | 10315 |
| 62 | `routes doc` | pass | pass | pass | pass | 108 | 113 | 132 | 122 |
| 63 | `OpenAPI contract` | pass | pass | pass | pass | 953 | 1045 | 1178 | 1125 |
| 64 | `api-client-drift` | pass | pass | pass | pass | 201 | 178 | 225 | 223 |
| 65 | `api-client-drift selftests` | pass | pass | pass | pass | 1669 | 1818 | 1934 | 2220 |
| 66 | `api-docs` | pass | pass | pass | pass | 459 | 543 | 565 | 590 |
| 67 | `api-changelog` | pass | pass | pass | pass | 315 | 380 | 500 | 335 |
| 68 | `api-docs selftests` | pass | pass | pass | pass | 254 | 277 | 338 | 320 |
| 69 | `plan` | pass | pass | pass | pass | 110 | 118 | 124 | 147 |
| 70 | `blockers` | pass | pass | pass | pass | 86 | 100 | 126 | 122 |
| 71 | `sources` | pass | pass | pass | pass | 92 | 115 | 146 | 171 |
| 72 | `urls` | pass | pass | pass | pass | 389 | 443 | 513 | 477 |
| 73 | `findings refs` | pass | pass | pass | pass | 400 | 498 | 439 | 446 |
| 74 | `ranks` | pass | pass | pass | pass | 102 | 122 | 99 | 139 |
| 75 | `ledger refs` | pass | pass | pass | pass | 113 | 107 | 124 | 109 |
| 76 | `matrix` | pass | pass | pass | pass | 114 | 107 | 135 | 146 |
| 77 | `verification index` | pass | pass | pass | pass | 116 | 118 | 125 | 156 |
| 78 | `validator` | pass | pass | pass | pass | 104 | 119 | 110 | 119 |
| 79 | `unverified` | pass | pass | pass | pass | 86 | 93 | 110 | 110 |

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
