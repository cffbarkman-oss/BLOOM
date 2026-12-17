# ci-22-unit-tests-speed: profile of the unit tests gate, worker count stays at 4

Owner decision: T3, 17 Dec 2026 15:40 under Charlie's delegation (Charlie 14:51: CI speed without touching
`ci.yml`, verdicts unchanged, no gate skipped). This item changes no protected region, so the protected
changes table at the end of this file has no rows. It records why `npm test` keeps `--test-concurrency=4` after this item first tried 8.

## What changed

- Nothing in the root `package.json`: it is byte-identical to main. The first commit of this item
  (`88ce2ed1`) raised the `test` script to `--test-concurrency=8`; review fix round 1 set it back to 4.
- `reports/ci/ci-22-unit-tests-profile.md` holds the per-file profile, the shared-state trace and all of the
  measurements.
- No test, budget, threshold, sample count or timeout changed. No file under `.github/` changed.

## Why the value stays at 4

BLOOM CI runs every job on a standard GitHub-hosted `ubuntu-latest` runner (`docs/ci.md` lines 251 to 257).
GitHub documents that runner as 4 vCPUs per job for a public repository. `gates (22)` and `gates (24)` each
get their own machine, and the unit tests gate runs alone in its job's `scripts/check-all.mjs` pool. Four
workers already fill the machine. On CI the two jobs at 8 workers took 274.4 s and 286.4 s. Eighteen 4-worker
jobs from the same afternoon took 164.0 s to 303.6 s (median 216.7 s). The 8-CPU agent server was faster at
8 workers, but that server is not where the gate's time counts.

Every run at 4 and at 8 workers printed tests 6523, pass 6386, fail 0, skipped 0, todo 137, and the sorted
per-test verdict lines hash to one and the same SHA-256 in all nine local runs.

`docs/ci.md` lines 107 to 115 say that `npm test` passes `--test-concurrency=4`. That stays true, so no
docs follow-up is needed for the worker count.

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
