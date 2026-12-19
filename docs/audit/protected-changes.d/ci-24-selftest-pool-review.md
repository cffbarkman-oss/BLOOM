# ci-24-selftest-pool-review: pool review of selftest and unit tests

Owner decision: none.
This is queue item `ci-24-selftest-pool-review`, 18 Dec 2026.
It is CI-speed work, as recorded by ci-13b.
Charlie set it on 16 Dec 2026, 13:25 and 13:34.
He asked for CI speed first, with no gate weakened.
His rule of 17 Dec 2026, 13:04, also holds.
It allows no `ci.yml` change.
No file under `.github/` changed.
This item changes no protected region.
So the protected changes table at the end has no rows.

## Result

`POOL_SAFE_GATES` in `scripts/check-all.mjs` is unchanged.
Both reviewed gates stay exclusive.

| Gate | Pool-safe? | Why it still runs alone |
| --- | --- | --- |
| `selftest` | no | It edits 21 tracked files in place, then restores them. Its CLI cases run under a 60 s timeout. |
| `unit tests` | no | Its test files start servers. 907 child processes run under timeouts. Another 806 drop the tracer. |

The only speed change of this item is inside `selftest`.
It is described below.
Profile and timings: `reports/ci/ci-24-selftest-profile.md`.

## How the two gates were traced

ci-13b's method was reused.
Each gate ran once on base `3807cad9`.
It ran in a `git clone --shared` copy of the worktree.
`node_modules` and `dist` were copied in.
A tracer was loaded into every Node process.
It came in through `NODE_OPTIONS=--import=<tracer>`.
It wrote one JSON line per event:

- every fs call that writes, creates or removes;
- sync, callback and promise forms all count;
- for a copy, link or rename, both paths;
- every `listen` call, with its address;
- reads of the repository's `dist/` and `.bark-data`;
- reads of `GITHUB_STEP_SUMMARY`;
- every child process whose environment drops the tracer;
- every spawn timeout.

These hold output of other gates.
A write is safe only inside a fresh `mkdtemp` directory.
That directory must come from the same run.
The tracer cannot see inside programs other than Node.
`git` is one such program.
A spawn that drops the tracer is listed.

## selftest

Traced run: 218.5 s wall, exit 0.
It printed `selftest ok: 135 mutations caught, real tree clean`.

| Check | Found |
| --- | --- |
| Writes outside fresh `mkdtemp` directories | 162, all by `scripts/selftest.mjs` itself. They go to 21 tracked files, listed below. Each is a mutation or its restore. |
| Servers and ports | None. |
| Reads of another gate's output | None. |
| Tracked-file edits | Yes, the 21 files below. Each is edited in place, then restored. |
| Timeouts and timing asserts | 264 spawns under a 60 s timeout, all from `scripts/cli-check.mjs`. It runs 3 times. Each run has 87 CLI cases and one seed run. |
| Spawns that escape the tracer | None. |

The 21 files:

- `.github/workflows/ci.yml`
- `README.md`
- `docs/blockers.json`
- `docs/claims.json`
- `docs/claims.md`
- `docs/cli-schemas/project-list.schema.json`
- `docs/commands.json`
- `docs/package-index.md`
- `docs/research/bark-map.md`
- `docs/routes.md`
- `docs/serve.md`
- `docs/state-of-the-project.md`
- `docs/surfaces.json`
- `docs/url-allowlist.json`
- `docs/verification.json`
- `packages/cli/src/basis.ts`
- `packages/cli/src/read-cmd.ts`
- `scripts/check-all.mjs`
- `scripts/cli-check.mjs`
- `scripts/gate-timings.mjs`
- `scripts/serve.mjs`

Decision: exclusive.
Another gate beside it would read a mutated file.
Three gates read working-tree changes through `git`.
These are `index`, `counts` and `map`.
So they would see a mutation as a change.

## unit tests

Traced run: `npm test`, 395.2 s wall.
CPU: 1267.2 s user and 167.7 s sys.
It ran 6676 tests.
6536 passed, and 137 are TODO tests.
Three tests failed, only because of the tracer.
They run CLI commands with file writes denied.
Node's permission model denies the writes.
So the tracer could not open its own log file.
The error was `ERR_ACCESS_DENIED`.
The three tests:

- `packages/cli/test/moderation-verify.synthetic.test.ts:55`
- `packages/cli/test/read-cmd.synthetic.test.ts:221`
- `packages/cli/test/read-cmd.synthetic.test.ts:391`

| Check | Found |
| --- | --- |
| Writes outside fresh `mkdtemp` directories | 5 of 314,404 write events. All are npm's own debug log, created and then removed. Its path is `~/.npm/_logs/<time>-debug-0.log`. |
| Fresh `mkdtemp` directories | 2,403. |
| Servers and ports | 115 `listen` calls in 19 test files. All use port 0 on `127.0.0.1`. No fixed port, no UDP. |
| Reads of another gate's output | None. |
| Tracked-file edits | None seen. |
| Timeouts and timing asserts | 907 spawns under a timeout. They form 50 pairs of test file and timeout. The shortest timeout is 2,000 ms, in `scripts/synthetic-check.synthetic.test.mjs`. The longest is 3,600,000 ms. The biggest group: 168 spawns at 5,000 ms. They are in the frontier-gates guards test. |
| Spawns that escape the tracer | 806 child processes from 52 test files. They use 256 distinct command lines. 662 are `node`, mostly `node -e` and `node --import data:`. 143 are `git`, such as `git clean -q -fd`. One is `npm`. |

Decision: exclusive.
Short spawn timeouts can trip on a busier machine.
And 806 child processes were not traced.
Every npm run shares the npm debug log directory.
A later item could release the gate.
First it must review all 50 timeout pairs.
It must also review every untraced command.

## Inside selftest: the clean CLI check runs beside the rest

This is not a pool change.
`selftest` still runs alone in `npm run check`.
Inside the gate, the clean `cli-check.mjs` run takes longest.
It takes 46 to 47 s.
It now starts on a worker thread.
That happens right after the last mutation is restored.
It then runs beside the frontier fixture and the SQL cases.
It also runs beside the other ten clean checks.
Selftest waits for its exit code before it prints results.
The spawn is the same `spawnSync` call as before.
`spawnInWorker` from `scripts/check-all.mjs` makes it on a worker thread.
Why this cannot change a verdict:

1. After the last mutation, nothing writes to the tree.
   The frontier fixture lives in its own `mkdtemp` directory.
   The SQL cases run in memory.
2. The ten other clean checks are scripts of pool-safe gates.
   These gates are `index`, `claims`, `map` and `verification index`.
   So are `counts`, `routes doc`, `sources` and `urls`.
   So are `frontier TODO registry` and `SQL migrations`.
   ci-13b traced each of them as safe beside other gates.
3. The CLI check writes only inside its own `mkdtemp` directories.
   In the trace, `scripts/cli-check.mjs` made 87 writes, all there.
   Its CLI processes made 147 path writes, all there too.
   `scripts/seed.mjs` made 9, all there as well.
   21 more writes went to open file descriptors.
   No spawn escaped the tracer.
   The CLI starts one other program: `git rev-parse`.
   It only reads, with `GIT_OPTIONAL_LOCKS=0`.
   It runs in a synthetic repository inside that directory.
4. Beside the CLI check, one other checker runs at a time.
   A 2-job pool puts that load on any gate.
   Each CLI case runs under a 60 s time limit.
   One run per side recorded every case, on 4 CPUs.
   In the clean run, the longest case took 2.44 s before.
   With the overlap it took 2.51 s.
   That is 24 times below the limit.
   All 87 clean cases took 47.15 s before.
   After the change they took 50.10 s.
5. If anything throws in that stretch, a `finally` block waits.
   It waits until the CLI check has ended.
   So no checker outlives the script.
   The error still ends selftest with exit 1, as before.

Tests: `scripts/check-all.synthetic.test.mjs`.
They run the real `scripts/selftest.mjs` in synthetic trees.
The checkers there are fakes.
So no real gate command runs.

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
