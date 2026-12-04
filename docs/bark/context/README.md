# Bark context pack

Living pack for every pipeline seat (PROMPTS, Implementer, Sol, Opus, CONTROL) and for the queue runner.

**Read this pack first** on every assignment. Binding rules are in [DECISIONS.md](DECISIONS.md). Do not rely on chat memory.

| File | What it is |
| --- | --- |
| [VISION.md](VISION.md) | Bark vision and product map (condensed from the 2026-12-03 vision and Bark Research) |
| [DECISIONS.md](DECISIONS.md) | Standing owner decisions and engineering rules |
| [ROLES.md](ROLES.md) | Role rules summary |
| [BACKLOG.md](BACKLOG.md) | Ranked next work in this repo |
| [STATE.md](STATE.md) | Snapshot of integration head and open PRs/issues (refresh after merges) |
| [QUEUE.md](QUEUE.md) | Executable queue the PROMPTS seat fills from BACKLOG.md |
| [imports/README.md](imports/README.md) | How a later ChatGPT export is ingested into DECISIONS and vision |

## Where to read it

- **Live working copy (always, even before this PR merges):** `/home/bark/bark-context/` on netcup.
- **Reviewed source of truth (after Charlie merges this PR):** `docs/bark/context/` on `workstreams/ps04-integration-2026-10-26`.
- Pipeline briefs load the live copy first, then the in-repo copy if present on the task branch.

STATE.md and QUEUE.md in git are snapshots. The queue runner updates the live copies. After a meaningful change, a later docs PR should refresh the git copies.

This pack does not replace `docs/bark/workflow-v2/` or the historical planning tree. It is the short, current operating set.

Sources (not copied wholesale): `/workspace/bark-research/inputs/BARK-VISION-2026-12-03.md`, `reports/`, `prompts/`, and the BLOOM workflow-v2 / acceptance-matrix records.
