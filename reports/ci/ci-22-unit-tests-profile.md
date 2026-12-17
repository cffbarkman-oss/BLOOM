# ci-22: profile of the "unit tests" gate (`npm test`)

Queue item `ci-22-unit-tests-speed`, T3 17 Dec 2026 15:40 under Charlie's delegation (CI speed without
touching the `ci.yml` file, verdicts unchanged, no gate skipped). Measured on 17 Dec 2026 in this item's worktree,
base `8547b177`, Node v22.23.5.

## Result

The only change is `--test-concurrency=4` to `--test-concurrency=8` in the root `package.json` `test`
script. The file list, the reporter, `with-tmpdir` and every test stay as they were. `test:system` and the
multi-file selftest gates in `scripts/check-all.mjs` keep 4.

| Concurrency | Runs | Mean wall | Mean CPU (user + sys) | Tests | Pass | Fail | Skipped | Todo |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4 (before) | 3 | 366.8 s | 1250.8 s | 6523 | 6386 | 0 | 0 | 137 |
| 8 (after) | 4 | 304.2 s | 1440.2 s | 6523 | 6386 | 0 | 0 | 137 |

On this CPU-saturated server the wall time drops by about 17% (62 s). On a runner with free CPUs the gain is
larger: a schedule simulation from the per-file times below predicts 439 s with 4 workers and only 273 s with 8
(minus 38%). The CPU seconds rise by about 15% here. That is contention, not extra work. Eight Node
processes compete with other lanes' checks for the same cores, so each test runs a little slower. The
median test duration went from 2.5 ms to 3.5 ms. No test does more work.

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
  "after" runs `after1` and `after2` ran `npm test` itself from the changed `package.json`.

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

## Why 8 is safe: shared state traced

Node starts each test file in its own process, so a file can only clash with another file through the file
system, a port, or the environment of a shared child. Each was checked.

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
- CI headroom. CI jobs run in `bark-ci.slice`, capped at 10 CPUs (`cpu.max` 1000000 per 100000). Over 7.4 days
  of uptime that slice used 2,420,896 CPU seconds, an average of about 3.8 CPUs, and it was throttled in
  137,538 of 4,789,597 periods (2.9%). The unit tests gate is exclusive in the `scripts/check-all.mjs` pool,
  so no other gate of the same CI job runs beside it. With 8 workers it stays inside the 10-CPU slice.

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

## Not changed, and why

- No test file changed. All 15 slow files are outside this item's areas, and the concurrency change met the
  item's goal without them. Candidates for a later item, with their measured cost from the table above:
  `scripts/registers-fragments.synthetic.test.mjs` (115.7 s, and it forms the tail),
  `packages/cli/dist/test/read-cmd.synthetic.test.js` and the other CLI test files (one process per case),
  and `packages/integration/dist/test/scope-rate-contract.synthetic.test.js` (98.0 s).
- `docs/ci.md` (lines 107 to 115) still says that `npm test` passes `--test-concurrency=4`. It is outside this
  item's areas; the text for a later docs item is in
  `docs/audit/protected-changes.d/ci-22-unit-tests-speed.md`.
- No budget, threshold, sample count or timeout changed, and no file under `.github/` changed either.
