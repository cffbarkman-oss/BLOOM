# Shared task registry

One BLOOM Issue per objective or bug. Its URL and GitHub number identify it across all T3 threads. The existing allocator's sequential number is a lookup alias. For example, historical Task 003 resolves to Issue #31. Use the existing Project 1 board and its detailed Status options. The names below summarize those options for roadmap and handoff messages. Labels are optional filters and confer no ownership.

| Registry state | Existing Status | Evidence required to enter |
|---|---|---|
| BACKLOG | Proposed / Awaiting Owner Decision | Objective or reproducible bug, impact, decision source |
| READY | Ready | Priority, owner decision where applicable, dependencies, 40-character base SHA, spec hash, write scope, worktree plan, tests and acceptance criteria |
| ASSIGNED | Reserved | Exclusive reservation read back from the Issue |
| IN_PROGRESS | Implementing / Needs Correction | Owner dispatch receipt or recorded correction against a prior submission |
| IN_REVIEW | Ready for CONTROL / CONTROL Review | Verified snapshot hash, inbox reference and tests |
| INTEGRATION_READY | PR / CI | CONTROL acceptance on exact handoff, integration commit and PR as published |
| DONE | Merged & Verified | Verified merge actor, commit, parents, tree and merged-head checks |
| BLOCKED | Blocked | Reason, last confirmed operation and retained reservation |
| CANCELLED | Cancelled or Superseded | Authorized decision, preserved evidence and writer quiescence |

Use the transitions and correction/recovery paths in [TASK-PROTOCOL.md](TASK-PROTOCOL.md). On a blocked or interrupted task, retain its scope until the operator explicitly reconciles and releases it.

## Authority and serialized assignment

| Actor | Responsibility |
|---|---|
| PROMPTS | Maintains the roadmap, prioritizes work, resolves dependencies, selects one of the six workers and proposes reservations |
| CONTROL | Sole operator recording new reservations during this manual bootstrap. Verifies readiness, scope, handoffs, review, publication and integration |
| Assigned worker | Reads the Issue and implements only the current assignment in the named worktree. Returns an uncommitted snapshot |
| SOL REVIEW / OPUS REVIEW | Independently inspect sealed inputs with read-only access. Return verdicts bound to the reviewed digest |
| Owner | Resolves reserved decisions and exceptions, manually dispatches, approves gated actions |

Use a single CONTROL operator session for the entire reservation operation. Concurrent operators must wait. If exclusive operator ownership is uncertain, block assignment. PROMPTS sends the proposal through the owner or records it on the Issue. CONTROL reads the complete current Issue/board inventory, including held scopes of blocked tasks. Check folder/file overlap, case aliases, worker occupancy and shared resources. Run the existing v3 task-export validator (scripts/bark_handoff.py validate-tasks) against the proposed inventory. Record Issue, implementor, base, spec, epoch, revision, exclusive paths/resources and worktree in one reservation comment. Read it back from GitHub, reconcile the board and verify no intervening conflicting reservation before dispatch. On timeout, search by Issue, epoch and revision before retrying. GitHub comments alone provide no cross-Issue transaction. Workers cannot self-assign.

## Copyable handoffs

PROMPTS → CONTROL: Issue URL | priority | decision and spec digest | dependencies | exact base | proposed worker/worktree | paths/resources | acceptance criteria | tests | requested transition.

Worker → CONTROL: Issue URL | actual provider/model | epoch/revision | base/spec | worktree | complete snapshot location and manifest SHA-256 | file inventory | test commands/results | self-review | limitations.

Reviewer → CONTROL: Issue URL | base and handoff digest | reviewer, role and access | evidence and tests | finding IDs, frequency, severity and disposition | verdict and receipt reference.

CONTROL → PROMPTS: Issue URL | verified state | handoff digest | findings/decision needed | PR and head | CI | merge and post-merge evidence when available.

Each thread starts by reading the canonical Issue, latest reservation, Project status and verified inbox reference. Workers and reviewers without GitHub write access return their record through the owner. CONTROL appends it to the same Issue and reads it back. An interrupted session checks actual worktree, snapshot and operation receipts before acting. Preserve ambiguous effects, block competing assignments and reconcile through TASK-PROTOCOL.md. A conversation message never releases a reservation.
