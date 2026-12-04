# Pipeline volume changes (bark-pipeline@2)

The runnable workflow lives at `/home/bark/.t3/workflows/bark-pipeline.js` on netcup. A copy is in [pipeline/bark-pipeline.js](pipeline/bark-pipeline.js) so the change can be reviewed with this pack. The queue runner is `/home/bark/bin/bark-queue`.

## What changed in v2

- Every seat brief starts by loading the context pack (live `/home/bark/bark-context/`, then `docs/bark/context/` on the branch).
- Implementer: new worktree; branch from current integration; avoid stacking; re-target to integration if a stacked base merges; wait for required CI; one self-fix when CI is red; record the 4 Dec 13:32 chart-manifest rule when adding a manifest.
- CONTROL: if required checks are red, notes must start with `CI_RED:`. The pipeline then runs one automatic `implement-ci-fix`, re-review, and re-CONTROL. Review-driven fixes stay at max two rounds.
- PROMPTS may update the live `QUEUE.md` from `BACKLOG.md`, and must not enqueue money-path, frontier, T008, or AUT-1 work.
- The workflow still ends on the owner-merge ask. Agents must not answer it with approval.

## Queue runner

```
bark-queue status          # usage, running workflows, queue table
bark-queue launch          # start queued independent items up to 2 concurrent if session <= 60%
bark-queue retarget        # re-target open stacked draft PRs whose base has been merged
```

Do not launch when `claude -p "/usage"` reports session use above 60%. Resume after the session reset. In-flight runs may finish.

## Role primers

Updated short primers: `/home/bark/bark-context/primers/`. Pipeline seats are still fresh agents (not the standing threads) so the brief load is the reliable path. Re-send a primer to a standing thread after this pack lands if that thread is used interactively.
