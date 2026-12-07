# Pipeline queue

PROMPTS fills this file from [BACKLOG.md](BACKLOG.md). The runner (`/home/bark/bin/bark-queue`) launches independent `bark-pipeline` runs, at most **2** concurrent, each in a separate worktree. Pacing (7 Dec 2026): do not start a lane at or above 75% of weekly Claude usage; at most 3 lanes. (The runner script still has the old 60% Pro-session cap until T3 switches it.)

> **PAUSED 7 Dec 2026 17:26 (Charlie): the chart UI work queue is paused after its running items finish.** UI comes later, after most backend work. No new chart/UI items are launched. Paused items are `held`; resume them only on Charlie's word.

Status values: `queued` | `running` | `draft-pr` | `blocked` | `done` | `held`.

Independence: two items may run in parallel only if they do not write the same files (in particular, do not pair two `chart-study/app.js` tasks).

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
