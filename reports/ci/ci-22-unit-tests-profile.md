# ci-22: profile of the "unit tests" gate (`npm test`)

Queue item `ci-22-unit-tests-speed`, T3 17 Dec 2026 15:40 under Charlie's delegation (CI speed without
touching the `ci.yml` file, verdicts unchanged, no gate skipped). Measured on 17 Dec 2026 in this item's worktree,
base `8547b177`, Node v22.23.5.

## Result

`npm test` keeps `--test-concurrency=4`. The root `package.json` is byte-identical to main. The first version
of this item (commit `88ce2ed1`) raised the value to 8. That was faster on the agent server, which gives an
agent 8 CPUs. On CI it was slower, so review fix round 1 set the value back to 4. This item now delivers the profile, the shared-state trace and the list of
test files that would make the whole gate faster. Those files lie outside this item's areas (see "Where the gain is" at the very end).

### Why 8 workers do not help on CI

Every BLOOM CI job runs on a standard GitHub-hosted runner, `runs-on: ubuntu-latest` (`docs/ci.md`
lines 251 to 257, since ci-20). For a public repository GitHub documents that runner as one virtual machine
with 4 vCPUs and 16 GB of memory per job. The job log does not print `nproc`, so the 4 is GitHub's published
figure, not a reading. `gates (22)` and `gates (24)` each get their own machine; they share no CPUs. Inside a
job the unit tests gate is exclusive in the `scripts/check-all.mjs` pool, so it runs alone. Four test
workers, their child processes and the runner itself already fill 4 vCPUs. A fifth to eighth worker would only add switching, cache and memory pressure.

Unit tests gate times on CI, 17 Dec 2026, read with `gh run view --job=<id> --log` from the last 40 CI runs.
Every green `gates (22)` and `gates (24)` job that ran the gate is included:

| Workers | Jobs | Fastest | Median | Mean | Slowest |
| --- | --- | --- | --- | --- | --- |
| 4 (main and other pull requests, 17:28 to 18:49 UTC) | 18 | 164.0 s | 216.7 s | 224.5 s | 303.6 s |
| 8 (this item, run 50127971332) | 2 | 274.4 s | 280.4 s | 280.4 s | 286.4 s |

The two 8-worker jobs (274.4 s on Node 24, 286.4 s on Node 22) are each slower than 15 of
the 18 jobs at 4 workers. The pull request `ci-23-perf-budgets-speed` ran its unit tests gate at 4 workers in the same
minutes (18:46:16 to 18:49:44 UTC, against 18:45:32 to 18:51:14 for this item) and took 164.0 s and 177.3 s.
Hosted machines are separate and vary, so two samples alone prove very little. Together with the 4-vCPU size they
leave no case for 8 on CI. No other value was tried on CI: each try costs a pushed commit, and with 4 vCPUs a
value above 4 has no idle CPU to use.

### First measurement: the agent server

These numbers stand. But they describe a machine that gives the agent 8 CPUs. That is not the CI runner.

| Concurrency | Runs | Mean wall | Mean CPU (user + sys) | Tests | Pass | Fail | Skipped | Todo |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4 | 3 | 366.8 s | 1250.8 s | 6523 | 6386 | 0 | 0 | 137 |
| 8 | 4 | 304.2 s | 1440.2 s | 6523 | 6386 | 0 | 0 | 137 |

On this CPU-saturated server 8 workers cut the mean wall time by about 17% (62 s).
The CPU seconds rose by about 15%. That rise is contention, not extra work: the median test duration went from 2.5 ms to
3.5 ms. The reviewer's own pair on the same server, run one after the other, went the other way (8 workers
354 s, 4 workers 321 s), so even here the gain is within the noise of other lanes' load.

## How it was measured

- Server: 16 CPUs (`nproc --all`). The agent unit is pinned to 8 CPUs (`nproc` prints 8) and has a 7 GiB
  `memory.high`. The server was CPU-saturated during every run: other lanes ran their own checks on it, the
  one-minute load average was between 5.7 and 22, and the CPU pressure (`/proc/pressure/cpu`, `some avg10`)
  reached 25%. The timings are therefore noisy, and runs at 4 and 8 workers were interleaved.
- Every run used `nice -n 10`. `/usr/bin/time` is not installed on this server, so a small Python wrapper
  measured wall time with `time.monotonic()` and CPU time and peak memory with
  `resource.getrusage(RUSAGE_CHILDREN)`. Those are the same counters `/usr/bin/time -v` prints, and they
  include every child process.
- The "before" runs used the exact `npm test` command with only the concurrency value given as an argument. The
  "after" runs `after1` and `after2` ran `npm test` itself from the 8-worker `package.json` of commit `88ce2ed1`.

| Run | Workers | Start load (1 min) | Wall | CPU user | CPU sys | Peak RSS of one process |
| --- | --- | --- | --- | --- | --- | --- |
| base1 (`npm test` on main) | 4 | 8.9 | 349.4 s | 1054.1 s | 136.9 s | 386 MiB |
| c4a | 4 | 7.7 | 338.0 s | 1021.4 s | 131.6 s | 385 MiB |
| c4b | 4 | 18.3 | 413.0 s | 1245.5 s | 162.9 s | 385 MiB |
| c6a (one run, for the curve) | 6 | 9.3 | 272.0 s | 1135.5 s | 146.0 s | 387 MiB |
| c8a | 8 | 12.0 | 272.2 s | 1188.8 s | 161.4 s | 387 MiB |
| c8b | 8 | 12.3 | 315.7 s | 1312.6 s | 162.4 s | 390 MiB |
| after1 (`npm test`) | 8 | 9.2 | 320.4 s | 1338.3 s | 169.6 s | 379 MiB |
| after2 (`npm test`) | 8 | 16.9 | 308.4 s | 1266.3 s | 161.2 s | 386 MiB |

A ninth run at 4 workers (567.9 s wall, 1676.9 s CPU) carried a second, per-file timing reporter and ran
while the load rose to 22. It is left out of the means because its command differs; its verdicts match.

The interleaved pair taken at the same load shows the effect most clearly: after2 (8 workers, load 16.9)
took 308.4 s, and c4b right after it (4 workers, load 18.3) took 413.0 s. The peak memory of the whole agent
unit over all runs, including the 8-worker runs, was 1.61 GiB (`memory.peak`), with no `memory.high` event
and no CPU throttling.

## Same tests, same verdicts

All nine runs printed the same TAP summary, word for word: tests 6523, suites 78, pass 6386, fail 0, cancelled 0,
skipped 0, todo 137. For a check per test, every TAP result line (top level and nested) was taken with its
`ok` or `not ok` verdict, its nesting and its directive, the test number was dropped, and the lines were sorted.
All nine runs give the same 6601 lines with SHA-256
`baf7ec9241f76e98409815289bc004ca872ee287bb741cd7364d37127989edeb`. The single `not ok` line is the
Configuration A harness test, marked `# TODO` on main, and counted under todo, not fail.

## Shared state traced (8 workers would have been safe)

The value is back at 4 for speed, not for safety. This trace stays because it shows that the test files share no mutable state.
A later change to the worker count can reuse it. Node starts each test file in its own
process, so a file can only clash with another file through the file system, a port, or the environment of a
shared child. Each was checked.

- Write and listen trace. One full run at 4 workers loaded a write tracer into every Node process through
  `NODE_OPTIONS=--import`. It logged each write-family `fs` call (in sync, callback and promise forms, and
  `open` with a write flag), each `listen`, and each child process start. Of 273,722 logged events, every
  path write landed inside the per-run folder that `scripts/with-tmpdir.mjs` creates, except that wrapper's
  own `mkdtemp`. Every one of the 115 `listen` calls bound port 0 on loopback `127.0.0.1`. The tracer itself tripped
  3 tests that run CLIs with writes denied, so that run is a trace only and is not one of the timing runs.
- Children the tracer cannot see. Child starts from 61 distinct pairs of test file and command pass their own `env` without `NODE_OPTIONS`.
  To cover them, the modification time and size of every path in the worktree (`dist/` and `node_modules/`
  included), of `$HOME/.npm` and `$HOME/.cache` to depth 2, and of the top level of `/tmp` were recorded
  before and after seven runs (c4a, c4b, c6a, c8a, c8b, after1, after2). A file that is created and removed again still changes its folder's modification time.
  The worktree showed no change at all in any run. The only change outside it is one npm debug log per
  run, written by the outer `npm test` and by the single `npm` child that
  `scripts/frontier/devnet-e2e-rehearsal.synthetic.test.mjs` starts. npm names each log by timestamp.
- Timeouts. Tests that give a child process a 5 s or 10 s `timeout` stay far inside it at 8 workers under
  load. The tightest, "the public planner fails closed pending Q01 and G7" (one child, 5 s), took 127 to 131 ms at
  4 workers and at most 306 ms at 8. No test asserts on the wall time of the suite.
- CI headroom (corrected in fix round 1). The first version read the netcup `bark-ci.slice` and said that 8 workers fit its
  10 CPUs. That was wrong twice. BLOOM's CI jobs no longer run on netcup at all: run
  50127971332 ran on GitHub-hosted Azure machines (its job log says "Hosted Compute Agent", image
  `ubuntu-26.04`). On netcup just two runner services for bark-recon are left in that slice. Each is
  capped at 5 CPUs (`cpu.max` 500000 per 100000). The review also noted that `gates (22)` and `gates (24)` both start together. On hosted
  runners each job has its own 4-vCPU machine, so the two jobs do not compete. But neither job has any CPU to
  spare for more than 4 workers. See "Why 8 workers do not help on CI" above.

## Per-file profile

Each of the 784 test files was also run alone (`node --test --test-reporter=tap <file>` under
`with-tmpdir`, four files at a time, load 7 to 20). Their times add up to 1445.5 s of wall time and 1595.1 s
of CPU time. The 15 slowest:

| # | File | Wall | CPU | What makes it slow |
| --- | --- | --- | --- | --- |
| 1 | `scripts/registers-fragments.synthetic.test.mjs` | 115.7 s | 194.2 s | Copies `packages`, `apps` and `docs/registers.d` into a temporary git repository, then starts `scripts/index.mjs`, `scripts/counts.mjs` or `scripts/registers-refresh.mjs` 56 times and `git` 78 times (traced). One `index.mjs --check` over the whole tree takes about 10 s here on this loaded server. Its test "main mode catches a stale fragment ..." alone takes 44 s. |
| 2 | `packages/cli/dist/test/read-cmd.synthetic.test.js` | 109.6 s | 123.9 s | Starts a fresh Node CLI process (`packages/cli/dist/src/entry.js`) for each single case; one start costs 0.8 to 1.0 s here. Four tests take 12 to 17 s each. |
| 3 | `packages/integration/dist/test/scope-rate-contract.synthetic.test.js` | 98.0 s | 103.1 s | "every route's declared window admits its budget ..." takes 78 s. It builds a new server per route and spends each route's whole budget. The clock is frozen (`h.setTime`), so there is no real sleep; the time is all CPU. |
| 4 | `packages/frontier-ledger/dist/test/oracle.synthetic.test.js` | 66.9 s | 67.2 s | Seeded property oracles with 2000 cases per seed, 6.7 to 7.7 s per seed. Pure CPU. |
| 5 | `packages/eval/dist/test/tree-hygiene.synthetic.test.js` | 41.3 s | 46.5 s | Copies a checkout and runs other packages' test files inside it to prove that they leave the tree clean; it is serial by design (`concurrency: false`). |
| 6 | `packages/cli/dist/test/fill-input.synthetic.test.js` | 40.1 s | 38.5 s | One CLI process per malformed input case. |
| 7 | `packages/cli/dist/test/alerts.test.js` | 30.6 s | 29.8 s | One CLI process per dry-run case. |
| 8 | `scripts/gate-mutations.synthetic.test.mjs` | 26.6 s | 27.8 s | Builds a mutation copy (with `node_modules` and `dist`) and runs real gates against its planted faults. |
| 9 | `packages/frontier-reconcile/dist/test/reference-model.synthetic.test.js` | 26.3 s | 26.8 s | Model check of scheduled two-worker admissions: 24 s go to one exhaustive test. Pure CPU. |
| 10 | `packages/cli/dist/test/moderation-verify.synthetic.test.js` | 22.1 s | 24.0 s | One CLI process per checkpoint-argument case. |
| 11 | `packages/harness/dist/test/seed.test.js` | 21.0 s | 24.5 s | Seeds synthetic datasets on disk in child processes, symlink refusal cases. |
| 12 | `packages/frontier-gates/dist/test/guards.test.js` | 19.2 s | 19.0 s | One clean child Node process per profile and adapter case. |
| 13 | `packages/frontier-reconcile/dist/test/kits.synthetic.test.js` | 16.4 s | 18.2 s | Fourteen mutation traces, each applied and restored in a child run. |
| 14 | `packages/integration/dist/test/openapi-contract.synthetic.test.js` | 15.7 s | 18.1 s | Seeded request variations against every registered route (one test, 11.7 s). |
| 15 | `packages/cli/dist/test/launch-config.synthetic.test.js` | 14.8 s | 14.7 s | One CLI process per malformed launch configuration. |

None of the 15 waits on a real sleep or a real timer. The time is all CPU work: whole-tree generator runs, a new
Node process per CLI case, and seeded property or model checks. None of them rebuilds a package or runs
`npm install`.

## The tail: Node starts files in sorted order

Node's test runner sorts the files it finds (`createTestFileList` ends with `ArrayPrototypeSort(results)`
in Node 22), so the order in `package.json` does not matter. The slowest file,
`scripts/registers-fragments.synthetic.test.mjs`, sorts near the end, so it starts late and finishes last at
every worker count. A simulation from the per-file times above:

| Workers | Sorted order (today) | Slowest file first | Longest first | Total / workers |
| --- | --- | --- | --- | --- |
| 4 | 439 s | 378 s | 361 s | 361 s |
| 8 | 273 s | 210 s | 181 s | 181 s |

At 8 workers about 90 s of the run is that one file running alone at the very end. The `package.json` script
cannot change the start order: an argument such as `./scripts/...` would sort first, but
`scripts/test-todos.mjs` and `scripts/affected.mjs` match test files against these patterns literally, so it
would silently change what those tools count. That is out of this item's scope.

## Where the gain is

On a 4-vCPU runner the gate is bound by CPU work and by its tail, so only cheaper test files make it faster.
All of them lie outside this item's areas, so none of them changed here. The candidates, with the CPU seconds each
cost when run alone on the agent server (the table above), are:

- `scripts/registers-fragments.synthetic.test.mjs`: 194.2 s of CPU and 115.7 s of wall time. It sorts last,
  so it also forms the tail. At 4 workers the schedule simulation gives 439 s in today's order and 378 s if
  this file started first, so its position alone costs about 60 s. Its source is the test in `scripts/`.
- The one-process-per-case CLI test files in `packages/cli/test/` (built to `packages/cli/dist/test/`):
  `read-cmd.synthetic.test.ts` (123.9 s of CPU time), `fill-input.synthetic.test.ts` (38.5 s),
  `alerts.test.ts` (29.8 s), `moderation-verify.synthetic.test.ts` (24.0 s) and
  `launch-config.synthetic.test.ts` (14.7 s). Each process start costs 0.8 to 1.0 s here.
- `packages/integration/test/scope-rate-contract.synthetic.test.ts`: 103.1 s of CPU, of which 78 s go to one test that builds a new server for each route.

These are costs, not measured savings. A saving can only be measured once a file is changed. The change must keep every case, assertion and
verdict.

## Not changed

- `docs/ci.md` (lines 107 to 115) says that `npm test` passes `--test-concurrency=4`, and that is still true.
- No test, budget, threshold, sample count or timeout changed, and no file under `.github/` changed either.
