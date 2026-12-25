# ci-30-gate-shards: CI runs the gates on parallel machines

Owner decision: Charlie, 25 Dec 2026 ("at least 4x faster ... break things up and parallelize"). It replaces the pause on
parallel `ci.yml` work of 17 Dec 2026 13:04.
This item changes no protected region, so the protected changes table at the end of this file has no rows.
How it works is in `docs/ci.md`, section "Gate shards".

## What stays the same

- Every gate of `GATES` runs with the same command, arguments and inputs, on the same Node versions and the same events.
  No gate, test, budget, threshold or sample count changed.
- `npm run check` on one machine is unchanged.
- The check names `gates (22)`, `gates (24)` and `CI result`, the step name `Run npm run check`, the printed gate lines and
  the `failed:` line are unchanged. The bark-queue runner and the merge pattern read them.
- An exclusive gate still never overlaps another gate on its machine.

## How a result could be lost, and what stops it

| Risk | Guard |
| --- | --- |
| a new gate is in no shard | an unplaced gate goes to `pool`; `verify-index` requires each gate once per run mode |
| the matrix and the plan differ | the workflow schema builds the expected matrix from the plan; `merge` fails gates without a result |
| a shard crashes, times out or is cancelled | no result file, so its gates fail; `CI result` also needs the `shards` job |
| a test file is in no unit part | `partition` places each file once; the parts must report the same list digest and add up to its length |
| a result from another Node version, run mode or shard | each result names all three, and `merge` compares them |
| a test starts `npm test` itself and gets a part | `with-tmpdir` removes `BARK_TEST_SHARD` from its child |

The result file of a failed gate holds the excerpt that the job log already shows. The jobs have no secret to leak: the
workflow has read-only contents permission and passes none.

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
