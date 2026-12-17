# ci-22-unit-tests-speed: eight test workers for the unit tests gate

Owner decision: T3, 17 Dec 2026 15:40 under Charlie's delegation (Charlie 14:51: CI speed without touching
`ci.yml`, verdicts unchanged, no gate skipped). This item changes no protected region, so the protected
changes table at the end of this file has no rows. It records why `npm test` now passes
`--test-concurrency=8`, and the text `docs/ci.md` should get in a later docs item.

## What changed

- The root `package.json` `test` script passes `--test-concurrency=8` instead of `--test-concurrency=4`.
  Its file list, reporter and `scripts/with-tmpdir.mjs` wrapper are unchanged.
- `test:system` and the multi-file selftest gates in `scripts/check-all.mjs` keep `--test-concurrency=4`.
- No test, budget, threshold, sample count or timeout changed. No file under `.github/` changed.

The measurements, the per-file profile and the shared-state trace are all in
`reports/ci/ci-22-unit-tests-profile.md`. In short, every run printed tests 6523, pass 6386, fail 0,
skipped 0, todo 137, and the sorted per-test verdict lines hash to one and the same SHA-256 in all nine runs.
On the saturated agent server the mean wall time fell from 366.8 s (3 runs) to 304.2 s (4 runs).

## Text for docs/ci.md (later docs item)

`docs/ci.md` lines 107 to 115 still say that the `npm test` script passes `--test-concurrency=4`.
That file is outside this item's areas. The paragraph should read:

> **Test worker cap (ci-06, 10 Dec CPU plan C; ci-22, 17 Dec).** Every `node --test` command that runs more
> than one file passes an explicit `--test-concurrency`. `npm test` passes 8 (ci-22): it is exclusive in the
> `scripts/check-all.mjs` pool, CI jobs run inside `bark-ci.slice` (10 CPUs) and agents are pinned to
> 8 CPUs, so 8 workers fit both. `npm run test:system` and the multi-file selftest gates in
> `scripts/check-all.mjs` keep passing 4. Without a value Node starts one worker per CPU minus one (15 on the
> 16-CPU netcup host) per run. Node refuses `--test-concurrency` in `NODE_OPTIONS` (exit 9), so the cap lives
> in the commands. The `api-docs selftests` gate keeps its old command form, since
> `scripts/api-docs-gate.synthetic.test.mjs` pins it. With three files it never starts more than three
> workers anyway.

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
