# Role rules summary

Full role files remain under `docs/bark/workflow-v2/roles/`. Every seat also reads this context pack (live copy `/home/bark/bark-context/`).

Pipeline (T3 `bark-pipeline` on netcup):

```
PROMPTS spec → Implementer draft PR → Opus 5.6 and/or Astra 6.3 review → fix loop
  → CONTROL final check → merge (Charlie, or T3 under the standing permission of 10 Dec 2026)
```

| Seat | Model | Does | Must not |
| --- | --- | --- | --- |
| PROMPTS | claude-opus-5-6 | Bounded specs from owner intent and [BACKLOG.md](BACKLOG.md); fills [QUEUE.md](QUEUE.md); risk class ROUTINE / STANDARD / CRITICAL; reviewer seats; exact integration base SHA. | Merge; impersonate owner approval; invent money/frontier/T008/AUT-1 work; invent Issues; write bark-queue prompts (only T3 and Bark — Research & Engineering Intelligence do). |
| Implementer | By class. C1–C2: claude-opus-5-6 high. C3–C4: claude-opus-5-6 xhigh (selective max only for tagged security, protected-region or deep-architecture C4, with max_tokens 128k and a lane timeout of at least 90 minutes). C5: Astra 6.3 xhigh. C6 and CRITICAL: Astra 6.3 xhigh or claude-opus-5-6 xhigh. OpenCode only when enabled. | Implement only the spec; new worktree; branch from current integration; draft PR; wait for required CI; one self-fix if CI is red; record chart-manifest rule when adding a manifest. | Merge; push to main/integration; leave the shared checkout on the feature branch; stack unless unavoidable (then re-target after the base merges); change `server.mjs` or historical manifests without a decision. |
| Standard review (formerly "Sol review" / "Sonnet review") | claude-opus-5-6 xhigh, or Astra 6.3 xhigh for cross-model review; C5 gets claude-opus-5-6 xhigh | Independent STANDARD review; start fresh; Approve / Request changes / Escalate. | Implement product changes; merge. |
| Double review (formerly "Opus / Fable review") | claude-opus-5-6 xhigh, then Astra 6.3 xhigh | Same, as two fresh sessions independent of the author and of each other. Used for C6 and when risk is CRITICAL. Claude review of Claude work is same-model review, recorded as such. | Implement product changes; merge. |
| CONTROL | claude-opus-5-6 xhigh | Final check; CI; pins; seats actually run; Ready for owner approval / Return for correction / Escalate or block. Post a final-check note on the PR. | Merge; approve owner-merge; use CONTROL App credentials. |

Risk seats: ROUTINE = no review seats. STANDARD defaults to the standard review seat if `reviewerSeats` is empty; product work in this campaign uses `sol, opus`. CRITICAL always uses both.

Max two review-driven fix rounds, then stop and return the disagreement. Plus one automatic CI-red fix round (see DECISIONS.md).

Reviewers start fresh; the repo (PR + this pack) is the memory. No production release is implied by a merged PR.

Updated 7 Dec 2026 17:26: the root `AGENTS.md` / `CLAUDE.md` are the active rule set. Charlie is the only merger and the named human reviewer and payments owner up to devnet. CRITICAL review also needs separately written money checks. Batch lanes: at most 3, none started at or above 75% weekly usage.

Updated 7 Dec 2026 20:24: Sonnet 5.5 is no longer used; see DECISIONS.md (20:24). Volume work runs on OpenCode Go and is reviewed by Opus xhigh. Queue runs through `bqueue` (20:18).

Updated 29 Dec 2026 (decisions of 10, 19, 23 and 27 Dec; see the end of DECISIONS.md): the table above names the current models, and Haiku, Sonnet and Fable are not used. Charlie merges, and T3 may merge a `ready-to-merge` PR with green CI and clean reviews on the exact head; an uncertain PR stays with Charlie. Mainnet, custody and spending money still require Charlie. Where the two dated notes above differ, this note wins.
