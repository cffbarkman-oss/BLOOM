# Pipeline queue

PROMPTS fills this file from [BACKLOG.md](BACKLOG.md). The runner (`/home/bark/bin/bark-queue`) launches independent `bark-pipeline` runs, at most **2** concurrent, each in a separate worktree, and will not launch when the Pro session is above 60%.

Status values: `queued` | `running` | `draft-pr` | `blocked` | `done` | `held`.

Independence: two items may run in parallel only if they do not write the same files (in particular, do not pair two `chart-study/app.js` tasks).

## Active

| ID | Status | Risk | Seats | Independent of | Task (one line) | Run / PR |
| --- | --- | --- | --- | --- | --- | --- |
| CH03-SUBSECOND | queued | STANDARD | sol, opus | DOCS-RESTORE | No invented subsecond history (remaining AC-CH03). Draft PR from current integration. New chained manifest if app.js changes. | |
| DOCS-RESTORE | queued | STANDARD | sol, opus | CH03-SUBSECOND | Document required `--destination` restore path for workspace-index tests; no chart pin changes. | |

## Waiting (serial after a chart PR, or later)

| ID | Status | Risk | Seats | Independent of | Task | Run / PR |
| --- | --- | --- | --- | --- | --- | --- |
| CH03-DST | queued | STANDARD | sol, opus | docs-only work | DST display vs event-order tests; change app.js only if a real gap exists. | |
| CH46-A11Y | queued | STANDARD | sol, opus | docs-only work | Log-scale live-region and snapshot wording nits from #46. | |
| CH03-PCT | queued | STANDARD | sol, opus | docs-only work | Percentage scale with honest missing/non-positive basis. | |

Held items from BACKLOG.md are not listed here on purpose.
