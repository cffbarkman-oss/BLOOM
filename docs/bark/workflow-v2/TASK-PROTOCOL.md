# Task, ownership and uncommitted handoff protocol

The single target board is **BARK — Development & Integration**, using GitHub Issues/Projects. The private board has been created at https://github.com/users/cffbarkman-oss/projects/1 with the 14 contract states, Core as default repository, and migration Issue #14 classified blocked. All six initially enabled default project automations have been disabled and individually read back, preventing automatic admission, closure or verification from replacing CONTROL decisions. Workflow V2 execution is not yet active. Each new task has one authoritative Issue. Its versioned machine-readable contract is attached to that Issue and pinned in the CONTROL integration record. Do not independently edit a second competing backlog. Before activation, retain the existing PS10 register as historical authority/evidence and classify each old entry individually; never import its ready queue as new assignments.

Required contract fields: unique namespaced ID, approved objective, priority, human owner, implementor, status, exact 40-character base commit, specification path and SHA-256, owner approval source, dependencies, file/module scope, positive ownership epoch and immutable assignment revision, risk, verification, integration status, acceptance evidence and canonical Issue URL. Reserve shared migrations, authentication, configuration and common components as explicit shared scopes; isolate databases, ports, test fixtures, browser profiles and caches too.

States: proposed → approved → reserved → implementing → submitted → control-review → accepted → pr-open → merged → verified. Rejected, blocked, needs-correction and superseded have explicit reasons. Submitted is not accepted. Accepted is not merged. Merged is not released. Reservation requires dependency verification, one implementor, and no overlapping scope. Historical P01 labels require namespaces (qualification, PS04 task, protection policy).

The native GitHub board is the coordination interface; task validation and snapshot utilities do not schedule agents or authorize changes. CONTROL serializes reservation revisions and verifies current Issue/contract provenance before reviewing. If the Issue changes, the recorded contract revision/manifest pin must be reconciled rather than silently accepted.

Worker procedure:

1. Retrieve the exact approved task/specification and current ownership record. Confirm base, worker identity, epoch and permitted scope. Do not start merely because a window is idle.
2. Implement only assigned changes in the dedicated local worktree. Run relevant checks and one complete self-review. Preserve failing evidence and known limitations honestly.
3. Stop editing. Supply test commands/results/evidence paths, self-review completion, known issues and designated ignored evidence paths. Do not commit, push or create a PR.
4. CONTROL captures the complete submission outside disposable worktrees with `scripts/bark_handoff.py`. The snapshot includes all tracked files, untracked files, ignored files within assigned scope, designated ignored evidence, binaries, executable modes, internal symlinks and tracked deletions. It checks base/spec/scope and applies bounded credential filename/pattern detection and rejects external symlinks, submodules requiring explicit preservation, and files changing during capture.
5. Record the manifest SHA-256 in the authoritative integration receipt. Verify every archive member and reconstruct into a fresh directory. CONTROL validates task ID, model/worker, epoch, base, specification, scope and approval source against current authoritative records.
6. CONTROL independently reviews actual requirements, code, compatibility and relevant security/visual behavior. A changed main requires explicit requalification; valid evidence may be reused only if its source assumptions remain valid. The helper intentionally rejects stale bases rather than automatically accepting them.
7. CONTROL creates the integration commit/PR, verifies required checks and independent approval, merges only when authorized, performs post-merge checks and updates the task/rollback record. No production release follows automatically.

CLI examples (CONTROL supplies real paths/contracts; placeholders below are documentation):

```sh
python3 scripts/bark_handoff.py validate-tasks TASK-CONTRACTS.json
python3 scripts/bark_handoff.py capture WORKTREE TASK-CONTRACTS.json TASK-ID EVIDENCE.json SNAPSHOT
python3 scripts/bark_handoff.py verify SNAPSHOT
python3 scripts/bark_handoff.py restore SNAPSHOT FRESH-DIRECTORY
python3 scripts/bark_handoff.py validate-submission SNAPSHOT TASK-CONTRACTS.json TASK-ID MANIFEST-SHA256 CURRENT-MAIN-SHA
```

The manifest digest must come from a trusted external task/integration record. Recomputing a digest inside a modified package does not authenticate its author. The helper is an integrity and binding check, not an operating-system security boundary, GitHub permission system, independent review, or merge authorization.

Retain snapshots, task revisions and worker files until CONTROL confirms capture and reconstruction. Never archive/delete a worktree on an author's completion claim alone. Incomplete temporary snapshots are not valid submissions. Interrupted, stale, conflicting or missing-file submissions remain blocked with their evidence preserved.
