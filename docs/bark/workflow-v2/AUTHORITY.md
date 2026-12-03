# Authority contract — current operating rules (December 2026)

Netcup is the primary engineering environment. The HP stays as backup only. Implementation, review and CONTROL run as visible T3 Code conversations on netcup.

The owner (Charlie) keeps final product, major architecture, sensitive permissions, finance, release and **merge** decisions. Agents cannot impersonate an owner approval.

Current pipeline:

```
PROMPTS spec → implementer PR + summary → Sol review and/or Opus review → max 2 fix rounds → CONTROL final check → PR waits for owner approval
```

Role packages: [roles/PROMPTS.md](roles/PROMPTS.md), [roles/IMPLEMENTER.md](roles/IMPLEMENTER.md), [roles/REVIEW-SOL.md](roles/REVIEW-SOL.md), [roles/REVIEW-OPUS.md](roles/REVIEW-OPUS.md), [roles/CONTROL.md](roles/CONTROL.md).

All seats use Claude Code. Model ids are the ones the `claude` CLI on netcup accepts:

| Actor | Authority | Model | Boundary |
|---|---|---|---|
| Owner | Final product, major architecture, sensitive permissions, finance, release and merge | — | Required independent approvals remain gates. Only the owner merges. |
| PROMPTS | Sole central roadmap, priorities, decomposition, dependencies, specification, allocation, design consistency, progress, recovery and decision hub | `claude-opus-5-5` | Prepares bounded specs and coordinates; no merge, no impersonation of owner approval |
| Implementers | Scoped implementation | `claude-sonnet-5-5` | One task, one Issue, one PR with a summary. Commit and push the work. No merge or deploy. |
| Sol review | Independent review seat (name kept from r5/r7) | `claude-sonnet-5-5` | Read-only review of others' work. Not the author. Findings go to CONTROL. |
| Opus review | Independent review seat | `claude-opus-5-5` | Read-only review of others' work. Distinct from Code/Creative Architect. |
| CONTROL | Final technical check: spec, PR, tests, required reviews | `claude-opus-5-5` | Adjudicates and records Ready for owner approval, Return for correction, or Escalate. Does not merge. |
| Code Architect | On-demand bounded difficult repair/refactor | `claude-opus-5-5` | Separate assignment; result returns for independent CONTROL review |
| Creative Architect | Design/art/UX/motion/accessibility | `claude-opus-5-5` | Separate from Code Architect; proposals need proper approval |
| GitHub | Authoritative tasks, decisions, source, evidence and lifecycle | — | One canonical Issue per task; merge is separate from production release |

Review routing follows [REVIEW-PROTOCOL.md](REVIEW-PROTOCOL.md) (r5/r7): ROUTINE, STANDARD and CRITICAL, with Sol review and Opus review seats. Task 004 and T008 keep both reviewers. Max two fix rounds.

Older V2.1 text below is preserved as provenance. Where it conflicts with this section on models, location, git (implementer PRs vs uncommitted handoffs), merge authority, or review seats, this section governs.

## Authority contract V2.1 — approved target, not yet activated (historical)

Apply the owner sources in order: [CONTROL amendment](sources/OWNER-FINAL-CONTROL-AMENDMENT.txt), [thirteen-worker amendment](sources/OWNER-FINAL-ARCHITECTURAL-AMENDMENT.txt), [completion mandate](sources/OWNER-FINAL-COMPLETION-MANDATE.txt). [Original owner message](sources/OWNER-FINAL-AMENDMENTS-MESSAGE.json) supplies provenance. Earlier decisions remain evidence; explicit supersessions govern conflicts.

| Actor | Authority | Boundary |
|---|---|---|
| Owner | Final product, major architecture, sensitive permissions, finance and release decisions | Required independent approvals remain gates |
| PROMPTS | Sole central roadmap/priorities/decomposition/dependencies/specification/allocation/design consistency/progress/recovery/decision hub | Reads current GitHub; prepares concise owner-dispatched assignments; no autonomous interchat messages, worker launches or integration |
| CONTROL | Sole final handoff acceptance, verification, integration, commits, PR/CI, gated merge, post-merge evidence and rollback | Native Codex Sol High; no competing product planner, production release or approval bypass |
| WORKING 1 | Native Codex Sol Medium | Scoped uncommitted implementation only |
| WORKING 2–6 | DeepSeek V4.1 Flash-1017 through selected verified harness | Completed comparison prefers Codex for subsequent qualification; isolated state; no provider substitution |
| CLAUDE 1–6 | Native Claude Code Sonnet5.5 | Separate scoped worktrees/state; no commit/push/PR/merge |
| ASTRA SPECIALIST | Codex GPT-6 Astra Medium, on demand | Difficult approved implementation; no orchestration/integration or AstraSol access |
| Specialist reviewers | CODE; SECURITY & FINANCIAL; FRONTEND & UX | Reusable read-only capabilities, no permanent competing controllers; findings adjudicated by CONTROL |
| Code Architect | Native Opus5.5, on demand | Approved bounded difficult repair/refactor; separate worktree; uncommitted return to CONTROL; no default rewrite or direct integration |
| Creative Architect | Native Opus5.5 | Design/art/UX/motion/accessibility and authorized editable design artifacts; separate from Code Architect; proposals need proper approval |
| Grok division | Eight existing sourced-research specialists | Qualified Core read, Research write; shared cloud computer one boundary; no product approval or implementation authority |
| GitHub | Authoritative tasks, decisions, source, evidence and lifecycle | One canonical Issue per task; merge is separate from production release |

The [roster](WORKER-ROSTER.json) defines thirteen potential implementors, excluding both Opus roles, PROMPTS, CONTROL, reviewers and Grok. Capacity is prepared progressively; idle workers do not justify invented work. Every task has one implementation owner, exact base/spec/scope, verified dependencies and durable uncommitted handoff. Workers test, fix within scope, complete a full final self-review, record acceptance exceptions and stop without commits, pushes, PRs or merges.

Manual owner dispatch remains mandatory. No actor independently contacts another conversation without the owner's specific request. The SDK preservation message was separately authorized for preservation only. Shared GitHub records and the verified CONTROL inbox supply coordination without chat messaging.

No operational transfer has occurred. Old WORKING admission/integration authority must be explicitly fenced, leases reconciled, preservation verified, current permissions and pilots passed, and an effective cutover event recorded. Directory names, model probes and passing local tests do not appoint a controller.

Preserve independent GitHub review, finances, authentication, sensitive permission, irreversible-change and production gates. No time/usage ceiling is imposed. No historical feature replay. AstraSol, FootballOS and unrelated projects remain excluded. The prior authority contract is preserved under history-recovery/.

Current old-authority disposition: old WORKING is frozen by the owner directive from29October2026 at17:09:20.494295Stockholm time; CONTROL remains dormant. The original freeze export e6aa8577 and independent assessment are preserved in evidence/OLD-WORKING-FREEZE-ASSESSMENT.json. Original author leases are retained, not transferred. Effective retirement of any actual old automatic/live paths and current external observations remain required before cutover; no global kill-switch architecture is prescribed.
