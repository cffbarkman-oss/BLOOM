# One task system and deterministic handoffs

Current operating rules (December 2026): netcup is primary, the HP is backup. Implementers commit, push and open a PR with a summary. Sol review and/or Opus review follow [REVIEW-PROTOCOL.md](REVIEW-PROTOCOL.md). CONTROL final-checks. Only the owner merges. Max two fix rounds. See [AUTHORITY.md](AUTHORITY.md) and the [role packages](roles/). Where the older lifecycle table below still says uncommitted handoffs or that CONTROL opens the PR, the current rules above govern.


The existing private [Bark Project1](https://github.com/users/cffbarkman-oss/projects/1) and Core Issues remain authoritative. Update this board; do not create a second board or import historical ready queues. All twelve required labels were saved and read back on the existing board; earlier accepted/merged/rejected options remain for history and are not used for new assignments. See evidence/BOARD-FINAL-LIFECYCLE-READBACK.json.

New task IDs are 001,002,003 and onward plus a plain-English title. The canonical technical identity is the Core GitHub Issue URL. CONTROL maintains one protected number-to-Issue index using scripts/bark_task_records.py; PROMPTS requests a number through that same allocator. No worker invents numbers. Allocate only after the Issue exists, with a stable operation ID; interrupted retries return the same binding and changed replay inputs fail. Numbers are never recycled; retries/corrections keep the same task. No legacy task is automatically scheduled. Preserve CP-C03/PS10 identifiers and exact sources in legacy_references metadata.

Lifecycle: Proposed; Awaiting Owner Decision; Ready; Reserved; Implementing; Ready for CONTROL; CONTROL Review; Needs Correction; PR / CI; Merged & Verified; Blocked; Cancelled or Superseded. Production release is separate. Every task has exactly one implementation owner and one Issue, human owner, approved objective/title/priority/specification/version/source, exact base SHA, permitted files/modules, dependencies, reservation epoch/revision, risk/review path, acceptance criteria, tests, handoff, CONTROL state, PR/CI and final evidence. Version3 contracts enforce the current IDs/states; version2 remains readable solely for preserved history and earlier fixtures.

PROMPTS refreshes GitHub, verifies ownership/dependencies and integration capacity, and prepares a concise exact task prompt for manual owner dispatch. It never independently contacts workers. Worker identity/date/revision belong in metadata, not task IDs. Explicit scopes cover shared database/auth/API/config/UI resources, with separate ports/journals/caches and test fixtures.

Workers verify task/reservation/worktree/base/spec/dependencies/scope, implement, run relevant tests, investigate failures, complete one final self-review and check every acceptance criterion or record exceptions. They then commit, push and open a pull request on the specified base, with a short summary of what changed, how it was tested, any acceptance exceptions, and the Issue URL. Workers never merge.

Reuse scripts/bark_handoff.py: validate-tasks, capture, verify, restore, validate-submission. Snapshots live outside disposable worktrees, include full files/modes/hashes/deletions and reject unsafe symlinks, credentials, racing files, stale base/spec/scope/assignment. Digest authority comes from the current Issue/CONTROL receipt, not a digest supplied only inside its own package.

CONTROL validates and records the durable snapshot in its verified inbox through bark_task_records.py submit. This utility has no GitHub credential, source-write integration tool, AI call, daemon or dispatch authority. Automatic GitHub status write is deliberately not configured: the approved fallback is owner/CONTROL updating the same Issue and board to Ready for CONTROL, recording the manifest digest and intake receipt. The local inbox is an artifact index, not another allocator of implementation state. Workers cannot write CONTROL's protected index; OS enforcement must be verified before operational use.

CONTROL independently reviews the full PR, applies REVIEW-PROTOCOL.md, verifies integration, and records a final check: Ready for owner approval, Return for correction, or Escalate. CI and required review seats must pass on the exact head. Only the owner merges. After merge, post-merge source/tests/task evidence still follow. A task gets at most two fix rounds. PROMPTS reads current outcomes from GitHub; standing routine communication with CONTROL is allowed.

Never delete or close a worktree before capture/reconstruction acceptance. Changed integration bases require explicit requalification. Unknown effects require readback, not retry. GitHub merge acceptance does not authorize production release.

## Authorized lifecycle transitions

These rules describe the same authoritative Issue and board, not another queue. An actor name in a document is not an authenticated permission grant. Until a restricted status integration is qualified, the owner/CONTROL manual fallback records the evidence on the same Issue. Worker credentials never gain task-index or source-integration authority. The current migration permits only explicitly admitted finite pilots; operational CONTROL transfer still requires CUTOVER.md.

| From | To | Authorized record and required evidence |
|---|---|---|
| Proposed | Awaiting Owner Decision | PROMPTS classifies an actual owner-reserved decision and records the question and source; it cannot supply the owner's answer. |
| Proposed or Awaiting Owner Decision | Ready | PROMPTS prepares the approved specification, scope, exact base, dependencies and acceptance criteria. Any owner-reserved decision must have an actual owner approval before Ready. |
| Ready | Reserved | The owner or authorized task-record operator records PROMPTS' worker allocation through the single allocator and verifies exclusive ownership, dependency completion, exact base/specification and available CONTROL capacity. A reservation is not dispatch. |
| Reserved | Implementing | Actual owner manual delivery of the current assignment and a durable launch receipt. Record the observed start; never infer a running process from a prepared prompt. |
| Implementing | Ready for CONTROL | Implementer has opened a PR with a summary and test/self-review evidence on the specified base. The Issue records the PR URL. A worker's completion claim alone is insufficient. |
| Ready for CONTROL | CONTROL Review | CONTROL takes the verified inbox item, checks current task/owner/base/specification and captures the complete source independently. |
| CONTROL Review | Needs Correction | CONTROL records a reproduced, scored and adjudicated finding against a mandatory requirement or justified risk. Preserve the rejected snapshot and stable finding identity. |
| Needs Correction | Implementing | PROMPTS' bounded correction assignment, same task/owner unless explicitly reassigned, current revision/epoch, distinct one-shot operation, preserved predecessor and actual manual owner dispatch. Never clear or rerun the original operation. |
| CONTROL Review | PR / CI | Required review seats have reported, CONTROL has accepted the exact PR head, requalified the current integration base, and recorded a passing final check. The PR remains open for the owner. |
| PR / CI | Needs Correction | CONTROL records the actual CI/review/integration failure. Preserve the failed commit, logs and review history; correct through the same task. |
| PR / CI | Merged & Verified | Required exact-head CI and genuinely independent approval pass, the owner merges, and post-merge source/tests/task evidence pass. A PR, a review, or a CONTROL check alone is not a merge. |
| Any nonterminal state | Blocked | The responsible actor records the concrete blocker, durable checkpoint, current reservation and uncertain effects. Blocking does not revoke ownership or kill a process. |
| Blocked | Ready, Reserved, Needs Correction or CONTROL Review | Reconcile the recorded blocker and interrupted/uncertain operation first; choose the last supported lifecycle point with current dependencies, source and authorization. Never replay completed work. |
| Any nonterminal state | Cancelled or Superseded | Explicit owner or owner-authorized planning decision, source preservation, writer quiescence/fencing where needed and retained task/lease/decision history. Numbers are not recycled. |

Terminal Merged & Verified and Cancelled or Superseded records are retained. New corrective work requires a justified new assignment or explicitly linked correction record; never silently reopen settled findings or reset history. Production release has its own approval and receipt and is never implied by a lifecycle transition.
