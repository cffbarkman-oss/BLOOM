# ci-13b-check-all-pool-no-workflow: a bounded gate pool for npm run check

Owner decision: T3, 16 Dec 2026 13:50 (Charlie 13:25 and 13:34: CI speed first, no gate weakened).
This item changes no protected region, so the protected changes table at the end of this file has no rows.
It records how `scripts/check-all.mjs` runs gates at the same time, and why some gates never do.
`docs/ci.md` and `docs/gates.md` get the same text in a later docs item, after BLOOM PR 234.

## BARK_GATE_JOBS

`BARK_GATE_JOBS` sets how many gates `npm run check` (or `node scripts/check-all.mjs`) may run at the same time.

- Unset: 2 when `CI` is exactly `true`, else 1. GitHub Actions sets `CI=true` on every job, so CI runs
  two gates at a time, while an agent on the shared server keeps one, as before.
- An explicit value wins over that default. It must be written in decimal digits, with a value from 1 to 16.
- Any other value, the empty string included, is refused: the run prints
  `invalid BARK_GATE_JOBS: expected a whole number from 1 to 16 (unset: 2 when CI=true, else 1)`,
  discards the old `dist/gate-summary.json`, records an invalid request and exits 2 before any gate runs.
  There is no silent fallback to a default.
- `CI` is read only while `BARK_GATE_JOBS` is unset. No workflow file changed for this item.

## What stays the same

- Every selected gate runs once, with the same command, arguments, environment and working directory.
  In a pooled run each gate's process is started by the same `spawnSync` call on a worker thread, with
  the same output capture and 8 MiB buffer limit, so only its start time changes.
- Gates start strictly in `GATES` order. A gate outside `POOL_SAFE_GATES` is exclusive: it waits until
  nothing else runs, and no later gate starts until it ends. So a gate never overlaps an exclusive one.
- Each gate's `ok`/`FAIL` line, failing-test lines and 25-line tail print in `GATES` order. A gate that
  ends early waits for every earlier gate to print first.
- `dist/gate-summary.json` keeps its schema and rows. Only the `elapsedMs` timings differ between runs.
- The final `failed: a, b` line, which the queue runner parses, stays the same, and so do the exit codes.
  A failing or timed-out gate fails the run, and `--from` and `--tier light` select the same gates.
- A crash of the pool itself fails the run and never passes it. If a worker cannot start or dies, its gate
  fails and the reason is printed on stderr. An error inside the runner itself leaves the summary at
  `running` and exits 1. The exit code stays 1 until the run has settled.

## How the exclusive set was chosen

Each gate's command and scripts were read. Then every gate ran once on base `7f3f0174` with a write and
listen tracer loaded into each Node process, and a list of the files each gate wrote was kept.
All 79 gates passed under the tracer. A gate is pool-safe only if it writes nothing outside fresh
`mkdtemp` directories, starts no server, binds no port and reads no output of another gate. It must also
edit no tracked file and have no timeout or timing assertion that a busier machine could trip.
When in doubt a gate stays exclusive. A gate added later is exclusive until someone reviews it, because
`POOL_SAFE_GATES` lists the safe gates, not the exclusive ones.

These 15 gates run alone:

| Gate | Why it runs alone |
| --- | --- |
| `SBOM` | Writes `dist/sbom.cdx.json`, a shared output kept as a CI artifact. |
| `supply chain selftests` | A secret-scan test asserts that large scans finish within 2,000 ms. |
| `perf-budgets selftests` | Bench tests time their runs and use a 300 ms timeout. |
| `perf-budgets` | A benchmark (timing); it also writes `dist/perf-budgets-report.synthetic.json`. |
| `test hygiene selftests` | A flaky-runner test spawns its tool under a 30 s timeout. |
| `audit-status` | Calls GitHub through `gh` with a 60 s timeout; a timeout after an online probe fails the gate. |
| `audit-regressions` | Starts servers (the trace saw it listen on `127.0.0.1`) and creates more than 600 temporary folders. |
| `audit regression selftests` | Spawns the audit regression gate under a 20 s timeout. |
| `selftest` | Edits 21 tracked files in place (among them `docs/claims.md`, `scripts/cli-check.mjs` and the CI workflow) and restores them. |
| `system tests` | Starts servers (listens on `127.0.0.1`); npm writes its debug log under the shared npm cache. |
| `unit tests` | Starts servers, npm writes its debug log, and the suite runs four test files at once. |
| `serve self test` | Starts the development server and creates `.bark-data` in the repository root. |
| `cli` | Every CLI case runs under a 60 s spawn timeout. |
| `validator` | Appends to the CI step summary file. |
| `unverified` | Appends to the CI step summary file. |

The four gates that bind ports each bind only an ephemeral port on the loopback address. A later reviewed item could
release them, but the item rule (starts servers or binds ports means exclusive) keeps them alone here.

## Proof on one tree

Both runs used commit `b22eb625` (base `7f3f0174`) in this item's worktree, under `nice -n 10`, with
`BARK_BASE_REF` and `BARK_COMMIT_SCOPE_BASE` set to the base and the runner's areas file set as in CI.
`/usr/bin/time` is not installed on this server, so bash `time` measured the wall and CPU seconds.
The CPU seconds include every child process. The server has 8 CPUs and other lanes ran their own checks
on it during both runs, so the timings are noisy. Run 1 overlapped three other check runs. Run 2 started
at a one-minute load of 6.5, which rose to 22 by its end.

| Run (17 Dec 2026) | Gates | Result | Wall | CPU user | CPU sys |
| --- | --- | --- | --- | --- | --- |
| `BARK_GATE_JOBS=1 npm run check` | 79 | all 79 ok, exit 0 | 1272.2 s | 2185.8 s | 330.6 s |
| `BARK_GATE_JOBS=2 npm run check` | 79 | all 79 ok, exit 0 | 1181.0 s | 2126.2 s | 316.8 s |

Both `dist/gate-summary.json` files hold mode `full`, status `passed` and the same 79 rows. With the
`elapsedMs` values removed, the two files are identical. The JSON list of `[name, status]` pairs has one and the
same SHA-256 in both runs, `6699b84f66ed5a797ca4060d213a2c884f276ce4890f2a198a504e730294508f`. The `ok` and `FAIL`
lines print in the same order in both logs. The worktree was clean after both runs.

A schedule simulation from the traced gate times predicts 1,145 s with one job and 1,090 s with two, about
5% less, on an idle machine. The gain is small because the four heaviest gates (unit tests, documentation
selftests, selftest and system tests) are exclusive or are soon followed by an exclusive gate, and gates
start strictly in `GATES` order.

Injected failure (a test fixture only, never committed): eight real gates and a fixture gate that prints a
TAP `not ok` line and exits 1, placed fifth, run through `runChecks` with 2 jobs and the real worker-thread
spawner. It is reported in its place and fails the run.

```text
ok   lockfile integrity (240ms)
ok   recon-decisions (150ms)
ok   runtime dependencies (339ms)
ok   package READMEs (174ms)
FAIL injected failure (fixture) (172ms)
failing tests in injected failure (fixture):
not ok 1 - injected fixture failure

last 25 lines of injected failure (fixture):
not ok 1 - injected fixture failure

ok   SQL migrations (4749ms)
ok   plan (136ms)
ok   blockers (135ms)
ok   ranks (143ms)
exit code 1 after 5247 ms with 2 jobs
--- stderr
failed: injected failure (fixture)
```

The status of each gate in both runs, with its time in milliseconds:

| # | Gate | 1 job | 2 jobs | 1 job ms | 2 jobs ms |
| --- | --- | --- | --- | --- | --- |
| 1 | `test-reporter-pinned` | pass | pass | 1311 | 1613 |
| 2 | `test-reporter-pinned selftests` | pass | pass | 797 | 1075 |
| 3 | `lockfile integrity` | pass | pass | 75 | 175 |
| 4 | `frontier-boundary` | pass | pass | 5982 | 8388 |
| 5 | `frontier gates` | pass | pass | 1342 | 1954 |
| 6 | `recon-decisions` | pass | pass | 47 | 129 |
| 7 | `recon-fence-sites` | pass | pass | 18257 | 25708 |
| 8 | `recon-fence-sites selftests` | pass | pass | 1021 | 1207 |
| 9 | `compliance-sites` | pass | pass | 4280 | 6030 |
| 10 | `compliance-sites selftests` | pass | pass | 992 | 1280 |
| 11 | `commit scope` | pass | pass | 1048 | 1386 |
| 12 | `frontier boundary selftests` | pass | pass | 3552 | 6675 |
| 13 | `runtime dependencies` | pass | pass | 140 | 374 |
| 14 | `licences and notices` | pass | pass | 2885 | 3970 |
| 15 | `SBOM` | pass | pass | 3014 | 3719 |
| 16 | `secret scan` | pass | pass | 42347 | 49036 |
| 17 | `forbidden sources` | pass | pass | 7810 | 12276 |
| 18 | `supply chain selftests` | pass | pass | 5156 | 6899 |
| 19 | `recorded fixtures` | pass | pass | 79 | 196 |
| 20 | `recorded fixture selftests` | pass | pass | 2147 | 4276 |
| 21 | `observability SLO selftests` | pass | pass | 758 | 1999 |
| 22 | `program drift selftests` | pass | pass | 681 | 1451 |
| 23 | `perf-budgets selftests` | pass | pass | 8289 | 10095 |
| 24 | `perf-budgets` | pass | pass | 598 | 878 |
| 25 | `claims` | pass | pass | 126 | 271 |
| 26 | `index` | pass | pass | 2889 | 5734 |
| 27 | `package READMEs` | pass | pass | 80 | 168 |
| 28 | `i18n catalogues` | pass | pass | 3934 | 7670 |
| 29 | `i18n catalogue selftests` | pass | pass | 4103 | 6784 |
| 30 | `counts` | pass | pass | 313 | 1019 |
| 31 | `frontier TODO registry` | pass | pass | 2320 | 3107 |
| 32 | `test TODO registry` | pass | pass | 4141 | 4015 |
| 33 | `test hygiene selftests` | pass | pass | 5611 | 5916 |
| 34 | `history pins` | pass | pass | 104 | 351 |
| 35 | `history pins self test` | pass | pass | 372 | 554 |
| 36 | `skip record selftests` | pass | pass | 605 | 712 |
| 37 | `workspace graph` | pass | pass | 100 | 183 |
| 38 | `protected-regions` | pass | pass | 7850 | 7130 |
| 39 | `audit-status` | pass | pass | 20041 | 20516 |
| 40 | `R3 audit status` | pass | pass | 55 | 164 |
| 41 | `audit-regressions` | pass | pass | 40424 | 56567 |
| 42 | `audit regression selftests` | pass | pass | 942 | 1600 |
| 43 | `project docs` | pass | pass | 101 | 285 |
| 44 | `documentation selftests` | pass | pass | 233315 | 231880 |
| 45 | `SQL migrations` | pass | pass | 4162 | 6854 |
| 46 | `sql-lint selftests` | pass | pass | 352 | 446 |
| 47 | `privacy data map` | pass | pass | 5976 | 5370 |
| 48 | `privacy map selftests` | pass | pass | 1283 | 1023 |
| 49 | `selftest` | pass | pass | 257364 | 179400 |
| 50 | `map` | pass | pass | 265 | 287 |
| 51 | `calibration` | pass | pass | 99 | 163 |
| 52 | `held-out evaluation` | pass | pass | 140 | 156 |
| 53 | `AstraSol model cards` | pass | pass | 114 | 126 |
| 54 | `system tests` | pass | pass | 100544 | 85931 |
| 55 | `e2e dry run` | pass | pass | 1809 | 1891 |
| 56 | `unit tests` | pass | pass | 396294 | 396512 |
| 57 | `serve doc` | pass | pass | 68 | 155 |
| 58 | `serve self test` | pass | pass | 724 | 843 |
| 59 | `cli` | pass | pass | 46805 | 56245 |
| 60 | `commands doc` | pass | pass | 71 | 227 |
| 61 | `review attack surface` | pass | pass | 9593 | 12585 |
| 62 | `routes doc` | pass | pass | 81 | 230 |
| 63 | `OpenAPI contract` | pass | pass | 1264 | 2013 |
| 64 | `api-client-drift` | pass | pass | 157 | 302 |
| 65 | `api-client-drift selftests` | pass | pass | 2065 | 2971 |
| 66 | `api-docs` | pass | pass | 514 | 862 |
| 67 | `api-changelog` | pass | pass | 362 | 623 |
| 68 | `api-docs selftests` | pass | pass | 260 | 639 |
| 69 | `plan` | pass | pass | 63 | 178 |
| 70 | `blockers` | pass | pass | 62 | 242 |
| 71 | `sources` | pass | pass | 96 | 245 |
| 72 | `urls` | pass | pass | 436 | 753 |
| 73 | `findings refs` | pass | pass | 408 | 702 |
| 74 | `ranks` | pass | pass | 70 | 137 |
| 75 | `ledger refs` | pass | pass | 83 | 151 |
| 76 | `matrix` | pass | pass | 72 | 167 |
| 77 | `verification index` | pass | pass | 77 | 151 |
| 78 | `validator` | pass | pass | 88 | 183 |
| 79 | `unverified` | pass | pass | 67 | 180 |

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
