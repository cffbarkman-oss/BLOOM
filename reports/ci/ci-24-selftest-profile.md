# ci-24: profile of `selftest` and `documentation selftests`

Queue item `ci-24-selftest-pool-review`.
It was measured on 18 Dec 2026.
Base `3807cad9`, Node v22.23.5.
This is CI-speed work, as ci-13b records it.
No file under `.github/` changed.

## Result

- `selftest` is faster.
  Its clean CLI check now runs on a worker thread.
  It runs beside the frontier fixture and the SQL cases.
  It also runs beside the ten other clean checks.
  The cases, assertions, output lines and exit code are unchanged.
  Every measured run printed byte-identical output.
- On 8 CPUs the mean wall time fell from 221.0 s to 189.3 s.
  That is 31.7 s, or 14.4%.
  On 4 CPUs it fell from 196.6 s to 168.1 s.
  That is 28.5 s, or 14.5%.
  The CPU time did not rise.
- `documentation selftests` keeps `--test-concurrency=4`.
  Twelve workers were not faster on 8 CPUs.
  On 4 CPUs they were slower.
- `selftest` and `unit tests` stay exclusive in the `check-all` pool.
  `POOL_SAFE_GATES` is unchanged.
  `scripts/check-all.mjs` is unchanged too.
  The traces are in `docs/audit/protected-changes.d/ci-24-selftest-pool-review.md`.
- A full check passed all 79 gates at pool 1 and at pool 2.
  The verdicts were identical.

## How it was measured

- The server has 16 CPUs.
  This agent may use 8 of them, the CPUs 0-5, 14 and 15.
- Other lanes ran their own checks at the same time.
  The one-minute load average ranged from 1.5 to 19.9.
  It stayed above 7 in every 8-CPU comparison.
  The 4-CPU doc gate runs saw 9.2 to 14.0.
  The 4-CPU selftest runs met a quieter server.
  Their load was 1.5 to 3.9.
  Single runs are therefore noisy.
  Runs before and after the change were interleaved.
- Every run used `nice -n 10`.
- `/usr/bin/time` is not installed here.
  A small Python wrapper measured instead.
  Wall time came from `time.monotonic()`.
  CPU time came from `resource.getrusage(RUSAGE_CHILDREN)`.
  These are the counters that `/usr/bin/time -v` prints.
- CI runs every job on the standard GitHub-hosted runner.
  See `docs/ci.md` lines 251 to 253.
  GitHub documents that runner as 4 vCPUs for a public repository.
  The ci-22 report says the same.
  So each comparison also ran on 4 CPUs.
  `taskset -c 0-3` pinned those runs.
- Two `git clone --shared` copies of the worktree held the base and the change.
  Their `node_modules` and `dist` folders were copied in.
  Both copies were on a named branch.
  So the register checks ran in pull request mode.
  That is the mode CI uses for a pull request.

## selftest: before and after

8 CPUs, in run order:

| Run | Wall | CPU (user + sys) | Load before | Load after |
| --- | --- | --- | --- | --- |
| base 1 | 204.95 s | 238.57 s | 9.96 | 7.25 |
| new 1 | 186.50 s | 250.21 s | 7.25 | 9.58 |
| base 2 | 236.99 s | 268.58 s | 9.58 | 17.49 |
| new 2 | 192.00 s | 255.60 s | 17.49 | 7.38 |

| 8 CPUs | Mean wall | Mean CPU |
| --- | --- | --- |
| base | 220.97 s | 253.58 s |
| new | 189.25 s | 252.91 s |
| change | -31.72 s (-14.4%) | -0.67 s (-0.3%) |

4 CPUs (`taskset -c 0-3`), in run order:

| Run | Wall | CPU (user + sys) | Load before | Load after |
| --- | --- | --- | --- | --- |
| base 1 | 204.88 s | 238.43 s | 1.53 | 3.09 |
| new 1 | 171.36 s | 224.77 s | 3.09 | 3.54 |
| base 2 | 188.29 s | 217.62 s | 3.54 | 3.27 |
| new 2 | 164.80 s | 216.84 s | 3.27 | 3.86 |

| 4 CPUs | Mean wall | Mean CPU |
| --- | --- | --- |
| base | 196.59 s | 228.03 s |
| new | 168.08 s | 220.81 s |
| change | -28.51 s (-14.5%) | -7.22 s (-3.2%) |

The CPU drop on 4 CPUs is noise.
The two base runs alone differ by 20.8 s of CPU.

Every run printed the same 137 lines, with exit code 0.
The SHA-256 of that output starts with `3d768a26`.
It ends with `selftest ok: 135 mutations caught, real tree clean`.

### Timeouts of the CLI cases

ci-13b keeps the `cli` gate exclusive for one reason.
Every CLI case runs under a 60 s timeout.
See `scripts/cli-check.mjs` line 270.
The overlap adds one light checker beside those cases.
So one more run per side timed each case.
Those runs used 4 CPUs.
A preload outside the repository did the timing.
Both runs printed the reference output.
They are not in the tables above.

| Clean CLI run, 87 cases | Before | After |
| --- | --- | --- |
| All cases | 47.15 s | 50.10 s |
| Mean case | 542 ms | 576 ms |
| Median case | 458 ms | 501 ms |
| Longest case | 2.44 s | 2.51 s |

The overlap slows the clean cases by about 6%.
The longest case stays about 24 times below its limit.
Each run made 264 timed spawns.
None of them ended on a signal.

### How large the gain can be

One instrumented base run gives the bound.
In it the clean CLI check took 46.2 s.
After the fixture started, all other work took 24.0 s.
That is the fixture (12.4 s) and the SQL cases (under 0.1 s).
It also includes the ten other clean checks (11.5 s).
The change runs the CLI check beside all of that.
So it saves at most 24.0 s, 12.8% of that run.
It saves that much only if the overlap slows neither side.
The 8-CPU pairs saved 18.45 s and 44.99 s.
The 4-CPU pairs saved 33.52 s and 23.49 s.
Two savings are above the bound.
That is noise in the base runs.
One 8-CPU base run met a load rise to 17.5.
The 4-CPU base runs differ by 16.6 s.
On a quiet machine, expect about 24 s.
The 8-CPU mean is inflated by load.

### Earlier runs compared two modes

Four earlier runs on 8 CPUs are not used.
The base copy was on a branch, so it ran in pull request mode.
The new copy had a detached HEAD on the trunk.
So that copy ran in main mode.
In main mode, a clean `3807cad9` fails three checks too.
They are `index`, `map` and `counts`.
Four documents there count 4640 tests.
The package sources hold 4672.
And `docs/package-index.md` is stale.
`scripts/registers-refresh.mjs` renders these on main after merges.
So the two new runs exited 1.
Only the real-tree line and the summary line differed.
Their wall times were 184.45 s and 201.20 s.
The base runs took 218.09 s and 241.48 s.

## Where selftest spends its time

The profile comes from one instrumented base run.
It lasted 187.5 s on 8 CPUs.
It started 110 checker runs, one at a time.
They used 218.4 s of CPU.
`selftest` itself used 1.6 s of CPU.

| Phase | Checker runs | Wall |
| --- | --- | --- |
| Mutations | 82 | 117.3 s |
| Frontier fixture, in its own temporary directory | 17 | 12.4 s |
| SQL cases, in memory | 0 | under 0.1 s |
| Clean checks on the real tree | 11 | 57.7 s |

| Checker | Runs | Wall | CPU | Mean per run |
| --- | --- | --- | --- | --- |
| `cli-check.mjs` | 3 | 140.4 s | 149.9 s | 46.8 s |
| `index.mjs` | 5 | 15.7 s | 27.7 s | 3.1 s |
| `frontier-todos.mjs` | 18 | 15.2 s | 20.7 s | 0.84 s |
| `migrations-check.mjs` | 1 | 4.2 s | 7.8 s | 4.2 s |
| `verify-index.mjs` | 35 | 2.9 s | 2.9 s | 0.08 s |
| `map-check.mjs` | 11 | 2.7 s | 3.2 s | 0.25 s |
| `urls-check.mjs` | 3 | 1.2 s | 1.5 s | 0.41 s |
| `counts.mjs` | 4 | 1.1 s | 1.4 s | 0.28 s |
| `claims.mjs` | 6 | 0.8 s | 0.9 s | 0.14 s |
| `findings-refs-check.mjs` | 2 | 0.8 s | 1.0 s | 0.41 s |
| nine other checkers | 22 | 1.5 s | 1.5 s | 0.07 s |
| total | 110 | 186.5 s | 218.4 s | |

The slowest single runs:

| Case | Checker | Wall |
| --- | --- | --- |
| cli check catches a wrong expectation | `cli-check.mjs` | 48.4 s |
| clean real-tree check | `cli-check.mjs` | 46.2 s |
| cli json key renamed | `cli-check.mjs` | 45.8 s |
| clean real-tree check | `migrations-check.mjs` | 4.2 s |
| package index rejects an invented package | `index.mjs` | 3.3 s |
| clean real-tree check | `index.mjs` | 3.2 s |
| state findings count drift | `index.mjs` | 3.1 s |
| readme test count drift | `index.mjs` | 3.1 s |
| readme package table drift | `index.mjs` | 3.0 s |
| clean real-tree check | `frontier-todos.mjs` | 2.8 s |

Why the CLI check is slow:

- One run starts 88 Node processes, one after another.
  87 of them are CLI cases.
  One is the seed run.
- Each takes about 0.53 s.
- `selftest` runs the CLI check three times.
  Two runs check mutations of `scripts/cli-check.mjs` itself.
  The third is the clean run.
- So the CLI check is 75% of the whole gate.

The other 80 mutation runs took 22.2 s together.
That is 0.28 s per run.

## What changed in `scripts/selftest.mjs`

- `checkerArgs()` builds the checker's path and arguments.
  `run()` built them the same way before.
- `runInBackground()` hands the same command to `spawnInWorker`.
  The arguments and options are the same too.
  That function comes from `scripts/check-all.mjs`.
  It makes the same `spawnSync` call, on a worker thread.
- A numeric status is the exit code, as in `run()`.
  A signal or a failed start throws, as in `run()`.
- The clean CLI check now starts right after the last mutation is restored.
  Its exit code is awaited at its old place among the clean results.
- A `finally` block waits for it on every path.
  So no checker outlives `selftest`.

The fragment explains why no verdict can change.
See its section on the inside of `selftest`.

## Options that were rejected

| Option | Why not |
| --- | --- |
| Run mutations at the same time | Each edits a tracked file in place. `index`, `counts` and `map` read changes through Git. One mutation would leak into another check. |
| Overlap the two CLI mutation runs (94.2 s) | Both edit `scripts/cli-check.mjs`. |
| Start the clean CLI check earlier | Mutations edit files the CLI cases read. One is `docs/cli-schemas/project-list.schema.json`. |
| Reuse the step 3b claims result | It ran before the later mutations. The clean run proves they were restored. It would save 0.14 s. |
| Cache file reads in `selftest` | All of its own CPU comes to 1.6 s. |
| A copied tree per mutation | Mutations could then run in parallel. That redesigns `selftest`, so it is a follow-up. |

## documentation selftests

Each file alone, 8 CPUs:

| File | Tests | Wall | CPU (user + sys) |
| --- | --- | --- | --- |
| `check-protected.synthetic.test.mjs` | 40 | 54.66 s | 271.25 s |
| `audit-status.test.mjs` | 17 | 3.88 s | 4.03 s |
| `ci-tier.synthetic.test.mjs` | 10 | 3.48 s | 3.12 s |
| `ci-gate-summary.synthetic.test.mjs` | 25 | 1.68 s | 1.81 s |
| `review-surface.synthetic.test.mjs` | 4 | 1.04 s | 1.28 s |
| `package-sections.test.mjs` | 5 | 0.95 s | 1.21 s |
| `ci-workflow-schema.synthetic.test.mjs` | 38 | 0.72 s | 1.05 s |
| `package-readmes.synthetic.test.mjs` | 3 | 0.26 s | 0.29 s |
| `arch-graph.test.mjs` | 5 | 0.23 s | 0.27 s |
| `ci-optional.synthetic.test.mjs` | 4 | 0.22 s | 0.25 s |
| `project-docs.test.mjs` | 4 | 0.20 s | 0.23 s |
| `urls-check.synthetic.test.mjs` | 1 | 0.20 s | 0.22 s |
| total | 156 | 67.52 s | 285.01 s |

One file is 81% of the total.
Its 40 tests all start at once.
They sit in one `describe` with `concurrency: true`.
See `scripts/check-protected.synthetic.test.mjs` line 135.
Each test builds Git repositories in a temporary directory.
Then it runs `check-protected.mjs` in its own Node process.
That takes 271 s of CPU, 73 s of it in the kernel.
Alone it keeps about five CPUs busy.
Its five slowest tests took 43.7 to 48.8 s each, side by side.

The whole gate at 4 and 12 workers:

| CPUs | Workers | Run 1 | Run 2 | Mean wall | Mean CPU |
| --- | --- | --- | --- | --- | --- |
| 8 | 4 | 59.13 s | 52.02 s | 55.58 s | 289.30 s |
| 8 | 12 | 54.24 s | 54.37 s | 54.31 s | 279.88 s |
| 4 | 4 | 89.64 s | 82.72 s | 86.18 s | 268.45 s |
| 4 | 12 | 90.95 s | 91.77 s | 91.36 s | 268.58 s |

All eight runs passed 156 of 156 tests.

Decision: keep 4 workers.

1. The gate cannot end before its longest file.
   That file takes 54.7 s alone.
   At 4 workers on 8 CPUs, the gate took 52.0 to 59.1 s.
2. On 4 CPUs the gate is bound by CPU.
   More workers only add contention.
   Twelve workers were 5.2 s slower there.
3. CI has 4 vCPUs.
   ci-06 set the cap of 4 workers.
   See `docs/ci.md` lines 108 to 116.
4. A new gate command also needs `docs/verification.json` and `docs/verification.md`.
   Both are outside this item's areas.

Twelve workers were not traced for safety.
They were not faster, so the trace would change nothing.

## Pool review

The traces follow ci-13b's method.
Results and counts are in the fragment.
In short:

- `selftest` edits 21 tracked files in place and restores them.
  Its CLI cases run under a 60 s timeout.
- `unit tests` starts servers and runs 907 child processes under timeouts.
  Another 806 child processes escape the tracer.

Both stay exclusive.
`POOL_SAFE_GATES` did not change.
So the tests for a pool change were not needed.

## Tests

Four new tests are in `scripts/check-all.synthetic.test.mjs`.
They run the real `scripts/selftest.mjs` in a synthetic tree.
Every checker there is a fake.
Each fake logs its start and end.
The tests then check the order of those lines.

1. The clean CLI check overlaps the fixture and the clean runs.
   Its output equals a run where the fake CLI check ends at once.
2. A failing clean CLI check changes only two lines.
   These are the real-tree line and the failure count.
3. A clean CLI check killed by a signal stops `selftest`.
   The error names the checker and the signal.
4. After an error in the fixture, `selftest` still waits.
   The background CLI check ends before `selftest` does.

On this branch the file passed 11 of 11 tests.
It took 24.8 s.
On `origin/main` tests 1 and 4 fail.
The other two pass there, because they pin behaviour that stays the same.
The A/B runs above compare against the old code.
Command: `node --test --test-reporter=tap scripts/check-all.synthetic.test.mjs`.

No gate runs this file yet.
Adding it to a gate changes a gate command.
That also needs `docs/verification.json` and `docs/verification.md`.
Both are outside this item's areas.

## Verdicts at pool 1 and pool 2

Both full checks ran on `a5719908`.
That commit holds all of this item's code, tests and documents.
The next commit changes only this report.
Each ran `node scripts/check-all.mjs` in a clone on a named branch.
The commit scope gate read the runner's areas file.
`BARK_GATE_JOBS` was 1, then 2.
Both runs used `nice -n 10` on 8 CPUs.

| Run | Status | Mode | Gates | Pass | Fail | Not run | Wall |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pool 1 | passed | full | 79 | 79 | 0 | 0 | 1128.2 s |
| pool 2 | passed | full | 79 | 79 | 0 | 0 | 875.8 s |

| Run | SHA-256 of the name and status pairs |
| --- | --- |
| pool 1 | `6699b84f66ed5a797ca4060d213a2c884f276ce4890f2a198a504e730294508f` |
| pool 2 | `6699b84f66ed5a797ca4060d213a2c884f276ce4890f2a198a504e730294508f` |

The digest covers the `[name, status]` pairs as compact JSON.

| # | Gate | Pool 1 | Pool 2 |
| --- | --- | --- | --- |
| 1 | `test-reporter-pinned` | pass | pass |
| 2 | `test-reporter-pinned selftests` | pass | pass |
| 3 | `lockfile integrity` | pass | pass |
| 4 | `frontier-boundary` | pass | pass |
| 5 | `frontier gates` | pass | pass |
| 6 | `recon-decisions` | pass | pass |
| 7 | `recon-fence-sites` | pass | pass |
| 8 | `recon-fence-sites selftests` | pass | pass |
| 9 | `compliance-sites` | pass | pass |
| 10 | `compliance-sites selftests` | pass | pass |
| 11 | `commit scope` | pass | pass |
| 12 | `frontier boundary selftests` | pass | pass |
| 13 | `runtime dependencies` | pass | pass |
| 14 | `licences and notices` | pass | pass |
| 15 | `SBOM` | pass | pass |
| 16 | `secret scan` | pass | pass |
| 17 | `forbidden sources` | pass | pass |
| 18 | `supply chain selftests` | pass | pass |
| 19 | `recorded fixtures` | pass | pass |
| 20 | `recorded fixture selftests` | pass | pass |
| 21 | `observability SLO selftests` | pass | pass |
| 22 | `program drift selftests` | pass | pass |
| 23 | `perf-budgets selftests` | pass | pass |
| 24 | `perf-budgets` | pass | pass |
| 25 | `claims` | pass | pass |
| 26 | `index` | pass | pass |
| 27 | `package READMEs` | pass | pass |
| 28 | `i18n catalogues` | pass | pass |
| 29 | `i18n catalogue selftests` | pass | pass |
| 30 | `counts` | pass | pass |
| 31 | `frontier TODO registry` | pass | pass |
| 32 | `test TODO registry` | pass | pass |
| 33 | `test hygiene selftests` | pass | pass |
| 34 | `history pins` | pass | pass |
| 35 | `history pins self test` | pass | pass |
| 36 | `skip record selftests` | pass | pass |
| 37 | `workspace graph` | pass | pass |
| 38 | `protected-regions` | pass | pass |
| 39 | `audit-status` | pass | pass |
| 40 | `R3 audit status` | pass | pass |
| 41 | `audit-regressions` | pass | pass |
| 42 | `audit regression selftests` | pass | pass |
| 43 | `project docs` | pass | pass |
| 44 | `documentation selftests` | pass | pass |
| 45 | `SQL migrations` | pass | pass |
| 46 | `sql-lint selftests` | pass | pass |
| 47 | `privacy data map` | pass | pass |
| 48 | `privacy map selftests` | pass | pass |
| 49 | `selftest` | pass | pass |
| 50 | `map` | pass | pass |
| 51 | `calibration` | pass | pass |
| 52 | `held-out evaluation` | pass | pass |
| 53 | `AstraSol model cards` | pass | pass |
| 54 | `system tests` | pass | pass |
| 55 | `e2e dry run` | pass | pass |
| 56 | `unit tests` | pass | pass |
| 57 | `serve doc` | pass | pass |
| 58 | `serve self test` | pass | pass |
| 59 | `cli` | pass | pass |
| 60 | `commands doc` | pass | pass |
| 61 | `review attack surface` | pass | pass |
| 62 | `routes doc` | pass | pass |
| 63 | `OpenAPI contract` | pass | pass |
| 64 | `api-client-drift` | pass | pass |
| 65 | `api-client-drift selftests` | pass | pass |
| 66 | `api-docs` | pass | pass |
| 67 | `api-changelog` | pass | pass |
| 68 | `api-docs selftests` | pass | pass |
| 69 | `plan` | pass | pass |
| 70 | `blockers` | pass | pass |
| 71 | `sources` | pass | pass |
| 72 | `urls` | pass | pass |
| 73 | `findings refs` | pass | pass |
| 74 | `ranks` | pass | pass |
| 75 | `ledger refs` | pass | pass |
| 76 | `matrix` | pass | pass |
| 77 | `verification index` | pass | pass |
| 78 | `validator` | pass | pass |
| 79 | `unverified` | pass | pass |

The two lists are identical, gate by gate.
The `ok` and `FAIL` lines match too, once timings are removed.
The pool 2 run also printed its start order (ci-21).
The clone stayed clean after both runs.
The two wall times say nothing about this item.
The load changed between the runs.

## Next levers

- The two CLI mutation runs take 94 s.
  A copied tree per mutation would let them overlap the rest.
- `scripts/cli-check.mjs` could run its CLI cases a few at a time.
  The `cli` gate is exclusive because of its timeouts.
  So that needs its own review.
- `check-protected.synthetic.test.mjs` sets the floor of `documentation selftests`.
  It uses 271 s of CPU.
  Only less CPU work there can make that gate faster.
- Wire `scripts/check-all.synthetic.test.mjs` into a gate.
