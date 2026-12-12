# Pipeline queue

PROMPTS fills this file from [BACKLOG.md](BACKLOG.md). The old BLOOM chart pipeline runner (`/home/bark/bin/bark-queue`) is retired; backend work now runs through `bqueue` (`/home/bark/code/bark-queue/`, see its HOWTO.md). Pacing (owner decision 7 Dec 2026 22:29): no manual 75% stop; Claude items pause at Claude's limit and resume at reset; slots: Claude 3, OpenCode Go Plus 4.

> **PAUSED 7 Dec 2026 17:26 (Charlie): the chart UI work queue is paused after its running items finish.** UI comes later, after most backend work. No new chart/UI items are launched. Paused items are `held`; resume them only on Charlie's word.

Status values: `queued` | `running` | `draft-pr` | `blocked` | `done` | `held`.

Independence: two items may run in parallel only if they do not write the same files (in particular, do not pair two `chart-study/app.js` tasks).

## Claim rule (owner decision 7 Dec 2026 20:18)

This file is the shared to-do list for **every** session: T3, Charlie's T3 Code sessions and the `bqueue` runner.

1. Before starting any item, read this file and the open PRs (`gh pr list -R cffbarkman-oss/<repo>`). Skip anything already claimed, or whose files an open PR touches.
2. Claim it: add a row to the Claims table below, `| <id> | claimed | <who> <YYYY-MM-DD HH:MM> | <areas> | - |`, with areas as path prefixes. No two items may touch the same files at once.
3. When finished, set the status to `done` and put the PR link in the last column. If you abandon it, set `released`.
4. The `bqueue` runner does all of this by itself for the items it runs (see the generated block at the end).

Brakes (same decision): no new queue starts while 10 or more queue-opened PRs are unmerged; no new starts while `~/code/bark-queue/STOP` exists. Since 7 Dec 2026 22:29 the STOP file is a manual off switch only; Claude-model items pause by themselves at Claude's limit and resume at the reset, and OpenCode items keep running.

## Claims (manual)

| Item | Status | Claimed by | Areas | PR / note |
|---|---|---|---|---|

## Active

| ID | Status | Risk | Seats | Independent of | Task (one line) | Run / PR |
| --- | --- | --- | --- | --- | --- | --- |
| CH03-SUBSECOND | done | STANDARD | sol, opus | DOCS-RESTORE | No invented subsecond history (remaining AC-CH03). Draft PR from current integration. New chained manifest if app.js changes. | a1e5058c4e7560d3fd181c6b32e7ece3 #49 https://github.com/cffbarkman-oss/BLOOM/pull/49 |
| DOCS-RESTORE | done | STANDARD | sol, opus | CH03-SUBSECOND | Document required `--destination` restore path for workspace-index tests; no chart pin changes. | a0b204b94b87d8a9f181c40180e7ff21 #48 https://github.com/cffbarkman-oss/BLOOM/pull/48 |

## Waiting (serial after a chart PR, or later)

| ID | Status | Risk | Seats | Independent of | Task | Run / PR |
| --- | --- | --- | --- | --- | --- | --- |
| CH03-DST | draft-pr | STANDARD | sol, opus | docs-only work | DST display vs event-order tests; change app.js only if a real gap exists. | 7be7e7f657dff7d9df257b0833358f7d (bark-2026-12-04-ch03-dst) #50 draft PR; no process running on 7 Dec |
| CH46-A11Y | held | STANDARD | sol, opus | docs-only work | Log-scale live-region and snapshot wording nits from #46. | paused 7 Dec 2026 17:26 (UI queue paused after current items) |
| CH03-PCT | held | STANDARD | sol, opus | docs-only work | Percentage scale with honest missing/non-positive basis. | paused 7 Dec 2026 17:26 (UI queue paused after current items) |

Held items from BACKLOG.md are not listed here on purpose.

## Bark queue (bark-recon / BLOOM backend, run by `bqueue`)

<!-- bqueue:begin -->
_Generated at runtime by `bqueue` on netcup (live copy: /home/bark/bark-context/QUEUE.md). Not stored in git._
<!-- bqueue:end -->
