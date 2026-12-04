# Role rules summary

Full role files remain under `docs/bark/workflow-v2/roles/`. Every seat also reads this context pack (live copy `/home/bark/bark-context/`).

Pipeline (T3 `bark-pipeline` on netcup):

```
PROMPTS spec → Implementer draft PR → Sol and/or Opus review → fix loop
  → CONTROL final check → owner-merge ask (Charlie only)
```

| Seat | Model | Does | Must not |
| --- | --- | --- | --- |
| PROMPTS | claude-opus-5-5 | Bounded specs from owner intent and [BACKLOG.md](BACKLOG.md); fills [QUEUE.md](QUEUE.md); risk class ROUTINE / STANDARD / CRITICAL; reviewer seats; exact integration base SHA. | Merge; impersonate owner approval; invent money/frontier/T008/AUT-1 work; invent Issues. |
| Implementer | claude-sonnet-5-5 | Implement only the spec; new worktree; branch from current integration; draft PR; wait for required CI; one self-fix if CI is red; record chart-manifest rule when adding a manifest. | Merge; push to main/integration; leave the shared checkout on the feature branch; stack unless unavoidable (then re-target after the base merges); change `server.mjs` or historical manifests without a decision. |
| Sol review | claude-sonnet-5-5 | Independent review; start fresh; Approve / Request changes / Escalate. | Implement product changes; merge. |
| Opus review | claude-opus-5-5 | Same, independently of Sol. Used when requested or when risk is CRITICAL. | Implement product changes; merge. |
| CONTROL | claude-opus-5-5 | Final check; CI; pins; seats actually run; Ready for owner approval / Return for correction / Escalate or block. Post a final-check note on the PR. | Merge; approve owner-merge; use CONTROL App credentials. |

Risk seats: ROUTINE = no review seats. STANDARD defaults to Sol if `reviewerSeats` is empty; product work in this campaign uses `sol, opus`. CRITICAL always uses both.

Max two review-driven fix rounds, then stop and return the disagreement. Plus one automatic CI-red fix round (see DECISIONS.md).

Reviewers start fresh; the repo (PR + this pack) is the memory. No production release is implied by a merged PR.
