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

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
