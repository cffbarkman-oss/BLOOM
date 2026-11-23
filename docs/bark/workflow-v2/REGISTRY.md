# Shared task registry

One BLOOM Issue per objective or bug. Its URL and GitHub number identify it across all T3 threads. The existing allocator's sequential number is a lookup alias. For example, historical Task 003 resolves to Issue #31. Use the existing Project 1 board and its detailed Status options. The names below summarize those options for roadmap and handoff messages. Labels are optional filters and confer no ownership.

| Registry state | Existing Status | Evidence required to enter |
|---|---|---|
| BACKLOG | Proposed / Awaiting Owner Decision | Objective or reproducible bug, impact, decision source |
| READY | Ready | Priority, owner decision where applicable, dependencies, 40-character base SHA, spec hash, write scope, worktree plan, tests and acceptance criteria |
| ASSIGNED | Reserved | Exclusive reservation read back from the Issue |
| IN_PROGRESS | Implementing | Receipt for manual owner dispatch of the current assignment |
| IN_REVIEW | Ready for CONTROL / CONTROL Review | Verified snapshot hash, inbox reference and tests |
| IN_REVIEW (correction required) | Needs Correction | CONTROL records the finding against the submitted digest. Implementation is paused. |
| INTEGRATION_READY | PR / CI | CONTROL acceptance on exact handoff, integration commit and PR as published |
| DONE | Merged & Verified | Verified merge actor, commit, parents, tree and merged-head checks |
| BLOCKED | Blocked | Reason, last confirmed operation and retained reservation |
| CANCELLED | Cancelled or Superseded | Authorized decision, preserved evidence and writer quiescence |

Use the transitions and correction/recovery paths in [TASK-PROTOCOL.md](TASK-PROTOCOL.md). On a blocked or interrupted task, retain its scope until the operator explicitly reconciles and releases it.

## Authority and serialized assignment

| Actor | Responsibility |
|---|---|
| PROMPTS | Maintains the roadmap, prioritizes work, resolves dependencies, selects an available worker from the current owner-authorized, qualified roster and proposes reservations |
| CONTROL | Sole operator recording new reservations during this manual bootstrap. Verifies readiness, scope, handoffs, review, publication and integration |
| Assigned worker | Reads the Issue and implements only the current assignment in the named worktree. Returns an uncommitted snapshot |
| SOL REVIEW / OPUS REVIEW | Independently inspect sealed inputs with read-only access. Return verdicts bound to the reviewed digest |
| Owner | Resolves reserved decisions and exceptions, manually dispatches, approves gated actions |

The owner’s current plan is five implementation workers. Determine eligibility from the current roster and the qualification for the particular host, worker and task. A planned slot grants no execution authority.

### Before recording a reservation

One designated CONTROL writer handles reservations across all hosts until cross-host fencing and interruption recovery are qualified. This manual procedure depends on exclusive operator custody. If another session may still write, stop.

1. Read every page of Project 1 and the canonical task Issues, their reservation and release records, and unresolved operation receipts. Include retained claims on blocked, interrupted, closed or superseded tasks until there is evidence of release. Account for every worker slot (including idle slots) and every shared-resource claim, including ports, databases, journals and caches.
2. Compare the proposed worker, files, directory descendants, case aliases and shared resources against that inventory. Verify dependencies, base, specification, worktree and integration capacity. Run `scripts/bark_handoff.py validate-tasks` on the proposed v3 export as an additional check. Its active-state comparisons cannot establish that blocked claims or external resources are free.
3. Immediately before recording, recheck the inventory against its source revisions and latest receipts. Missing pages, stale records, conflicting claims, unexplained occupancy or a changed source require a fresh reconciliation. Until the inventory is complete, current and conflict-free, retain all claims and record no reservation.

### Recording and recovering one operation

Before submitting a comment, retain the exact intended payload and a stable operation ID in CONTROL’s durable operation record. Use the canonical Issue URL, action, ownership epoch and assignment revision as the ID tuple. Include that ID, predecessor reference, worker and slot, qualified route, base SHA, specification digest, worktree, exact write scope, shared resources and dependencies in the payload. A changed assignment requires a new revision and a distinct operation.

Submit once. Read the comment back by its GitHub ID on the canonical Issue and compare the author, full payload and current predecessor with the intended record. Bind the verified comment ID to the operation, reconcile the board and recheck exclusivity before handing the assignment to the owner. Only the owner's manual delivery of that current assignment can start implementation.

After interruption, timeout or a missing search result, mark the effect uncertain. Keep the same writer and retain the affected slot, paths and resources. Inspect the original receipt and complete Issue history, including superseding operations, before deciding the outcome. One exact current match can be recorded as observed success without submitting again. Delayed, duplicate, conflicting or stale comments never authorize dispatch. Preserve discrepancies and hold for adjudication. Retry the same ID and identical payload only with positive evidence the first write could not have taken effect and cannot arrive later. Otherwise keep the hold.

### Returning a correction to implementation

Keep the Issue in Needs Correction while PROMPTS prepares a bounded correction against the finding and predecessor handoff. Preserve the original operation and snapshot. Keep the same owner unless explicitly reassigned. Pin the current base, spec, scope, worktree, implementor, route, ownership epoch and new assignment revision, then reconcile the new, distinct operation under the reservation procedure above. Move to Implementing only after explicit manual owner dispatch of those exact pins and a dispatch receipt.

## Copyable handoffs

PROMPTS → CONTROL: Issue URL | priority | decision and spec digest | dependencies | exact base | proposed worker/worktree | paths/resources | acceptance criteria | tests | requested transition.

Worker → CONTROL: Issue URL | actual provider/model | epoch/revision | base/spec | worktree | complete snapshot location and manifest SHA-256 | file inventory | test commands/results | self-review | limitations.

Reviewer → CONTROL: Issue URL | base and handoff digest | reviewer, role and access | evidence and tests | finding IDs, frequency, severity and disposition | verdict and receipt reference.

CONTROL → PROMPTS: Issue URL | verified state | handoff digest | findings/decision needed | PR and head | CI | merge and post-merge evidence when available.

Each thread starts by reading the canonical Issue, latest reservation, Project status and verified inbox reference. Workers and reviewers without GitHub write access return their record through the owner. CONTROL appends it to the same Issue and reads it back. An interrupted session checks actual worktree, snapshot and operation receipts before acting. Preserve ambiguous effects, block competing assignments and reconcile through TASK-PROTOCOL.md. A conversation message never releases a reservation.
