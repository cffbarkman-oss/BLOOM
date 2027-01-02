# Bark context pack

Living pack for every pipeline seat (PROMPTS, Implementer, Sol, Opus, CONTROL) and for the queue runner.

**Read this pack first** on every assignment. Binding rules are in [DECISIONS.md](DECISIONS.md). Do not rely on chat memory.

| File | What it is |
| --- | --- |
| [VISION.md](VISION.md) | Bark vision and product map (condensed from the 2026-12-03 vision and Bark Research) |
| [DECISIONS.md](DECISIONS.md) | Standing owner decisions and engineering rules, incl. the 5–7 Dec 2026 owner decisions |
| [CHATGPT-HISTORY-DECISIONS.md](CHATGPT-HISTORY-DECISIONS.md) | Owner decisions, specs and preferences from the ChatGPT export (Sep–Dec 2026), each marked consistent, new, superseded or conflict |
| [ROLES.md](ROLES.md) | Role rules summary |
| [BACKLOG.md](BACKLOG.md) | Ranked next work in this repo |
| [STATE.md](STATE.md) | Snapshot of integration head and open PRs/issues (refresh after merges) |
| [ARCHIVE-SHAS.md](ARCHIVE-SHAS.md) | Archive refs for the PRs closed on 7 Dec 2026, old `main`, and the #34 mapping into bark-recon |
| [QUEUE.md](QUEUE.md) | Executable queue the PROMPTS seat fills from BACKLOG.md |
| [imports/README.md](imports/README.md) | How the ChatGPT export was ingested (raw files are never stored here) |

## Where to read it

- **Live working copy (always, even before this PR merges):** `/home/bark/bark-context/` on netcup.
- **Reviewed source of truth (after Charlie merges this PR):** `docs/bark/context/` on `workstreams/ps04-integration-2026-10-26`.
- Pipeline briefs load the live copy first, then the in-repo copy if present on the task branch.

STATE.md and QUEUE.md in git are snapshots. The queue runner updates the live copies. After a meaningful change, a later docs PR should refresh the git copies.

This pack does not replace `docs/bark/workflow-v2/` or the historical planning tree. It is the short, current operating set.

On conflict, the latest dated owner decision wins (Charlie, 7 Dec 2026).

Claude Code loads this pack automatically: BLOOM `CLAUDE.md` imports README and VISION, and it carries the active decisions index. It links [DECISIONS.md](DECISIONS.md), the full dated log, which you read on demand; it no longer imports it. Netcup's user-level `~/.claude/CLAUDE.md` imports the live copy in `/home/bark/bark-context/`.

Sources (not copied wholesale): `/workspace/bark-research/inputs/BARK-VISION-2026-12-03.md`, `reports/`, `prompts/`, and the BLOOM workflow-v2 / acceptance-matrix records.

## Bark queue (add prompts for unattended runs)

Only T3 and Bark — Research & Engineering Intelligence write bark-queue prompts. Claude Code, Codex and OpenCode never write them, from BACKLOG.md or anywhere else (Charlie, 19 Dec 2026 19:15 CET).

If Charlie or T3 hands over finished prompts and says "add these prompts to the Bark queue", or asks for the queue status or to stop it, read `/home/bark/code/bark-queue/HOWTO.md` and follow it (reviewed copy: `docs/bark/context/` mirrors only the rules; the runner lives on netcup). Before starting any work item, every session checks and writes claims in [QUEUE.md](QUEUE.md) (claim rule: DECISIONS.md, 7 Dec 2026 20:18).
