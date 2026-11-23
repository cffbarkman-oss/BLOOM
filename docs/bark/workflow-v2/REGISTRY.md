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

Verify the selected worker’s qualification for the particular host and task. A planned slot grants no execution authority.

### Before recording a reservation

One designated CONTROL writer handles reservations across all hosts until cross-host fencing and interruption recovery are qualified. This manual procedure depends on exclusive operator custody. The owner retains final decision authority and coordinates edits to canonical Issues, Project 1 fields and reservations through this writer. If the owner edits directly, the writer pauses reservations and dispatch until the edit, its intent and its effects on all claims are reconciled. If another session may still write, stop.

1. Read every page of Project 1 and the canonical task Issues, their reservation and release records, and unresolved operation receipts. Include retained claims on blocked, interrupted, closed or superseded tasks until there is evidence of release. Account for every worker slot (including idle slots) and every shared-resource claim, including ports, databases, journals and caches.
2. Compare the proposed worker, files, directory descendants, case aliases and shared resources against that inventory. Verify dependencies, base, specification, worktree and integration capacity. Run `scripts/bark_handoff.py validate-tasks` on the proposed v3 export as an additional check. Its active-state comparisons cannot establish that blocked claims or external resources are free.
3. Immediately before recording, recheck the inventory against its source revisions and latest receipts. Missing pages, stale records, conflicting claims, unexplained occupancy or a changed source require a fresh reconciliation. Until the inventory is complete, current and conflict-free, retain all claims and record no reservation.

### Recording and recovering one operation

Before submitting a comment, retain the exact intended payload and a stable operation ID in CONTROL’s durable operation record. Use the canonical Issue URL, action, ownership epoch and assignment revision as the ID tuple. Include that ID, predecessor reference, worker and slot, qualified route, base SHA, specification digest, worktree, exact write scope, shared resources and dependencies in the payload. A changed assignment requires a new revision and a distinct operation.

For both acknowledged and recovered writes, check for edits from creation through the exact version being receipted before accepting a first receipt or recording success. Bind the creation evidence and edit-history readback to the same GitHub comment ID and version. Matching current body bytes, digest or timestamps alone cannot establish that the comment was never edited.

If any pre-receipt edit is observed (including an edit later reverted), or the relevant history is missing, incomplete or cannot be tied to that version, retain the hold. Resume only after adjudication recorded on the canonical Issue establishes the original write, the provenance of the edits and the current authorized reservation, or after a distinct authorized operation explicitly supersedes the disputed one. Preserve the disputed record and apply the full reservation and dispatch checks to any successor.

Submit once. Read the comment back by GitHub ID and verify the canonical Issue, author, exact body and predecessor. Record the ID, GitHub `updated_at` and SHA-256 of the exact UTF-8 body in the operation receipt. Recheck them before dispatch. A changed timestamp or digest requires reconciliation. The comment records the write. Verify the protected allocator’s Issue binding, the authorized allocation and the exclusive claims separately before reconciling the board and handing the assignment to the owner. Only the owner’s manual delivery of that current assignment can start implementation.

After an interruption, timeout or missing search result, retain the writer, slot, paths and resources. Read the original intent and the complete canonical Issue history, including edits and superseding operations. Record the uncertain write as successful only after the first-receipt edit check above passes or its documented adjudication clears this operation, and only when exactly one current comment matches the operation ID, author, intended body bytes and predecessor, the reservation inventory still matches the pre-write inventory apart from the intended change, and no duplicate or conflicting operation exists. Apply the same receipt and exclusivity checks as for an acknowledged write. A delayed comment alone never authorizes dispatch.

If these conditions cannot be established, preserve the hold and escalate for an explicit owner decision recorded on the canonical Issue. A retry requires that decision, positive evidence the first write could not have taken effect or arrive later, and the same ID and identical payload. Reconcile the decision and recheck the inventory before proceeding.

### Returning a correction to implementation

Both CONTROL Review and PR / CI can lead to Needs Correction. For a PR, CI or integration failure, record the failed commit, logs and review history on the same Issue. Keep the Issue in Needs Correction while PROMPTS prepares a bounded correction against the finding and predecessor handoff. Preserve the original operation and snapshot. Keep the same implementation owner unless explicitly reassigned. Pin the current base, spec, scope, worktree, implementor, route, ownership epoch and new assignment revision, then reconcile the new, distinct operation under the reservation procedure above. Move to Implementing only after explicit manual owner dispatch of those exact pins and a dispatch receipt.

## Copyable handoffs

PROMPTS → CONTROL: Issue URL | priority | decision and spec digest | dependencies | exact base | proposed worker/worktree | paths/resources | acceptance criteria | tests | requested transition.

Worker → CONTROL: Issue URL | actual provider/model | epoch/revision | base/spec | worktree | complete snapshot location and manifest SHA-256 | file inventory | test commands/results | self-review | limitations.

Reviewer → CONTROL: Issue URL | base and handoff digest | reviewer, role and access | evidence and tests | finding IDs, frequency, severity and disposition | verdict and receipt reference.

CONTROL → PROMPTS: Issue URL | verified state | handoff digest | findings/decision needed | PR and head | CI | merge and post-merge evidence when available.

Each thread starts by reading the canonical Issue, latest reservation, Project status and verified inbox reference. Workers and reviewers without GitHub write access return their record through the owner. CONTROL appends it to the same Issue and reads it back. An interrupted session checks actual worktree, snapshot and operation receipts before acting. Preserve ambiguous effects, block competing assignments and reconcile through TASK-PROTOCOL.md. A conversation message never releases a reservation.
