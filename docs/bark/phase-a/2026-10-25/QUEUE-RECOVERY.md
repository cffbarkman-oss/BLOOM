# Explicit Phase-A queue and recovery guards

25 October 2026. This is a bounded local coordinator control, using the existing task-register schema and Python standard library. It adds no scheduler, service, agent/provider binding, dependency or installation. [Reuse decision](../../../../phase-a/evaluation/orchestration/REUSE-DECISION.json) and [minimum-tools capsule](../../../../phase-a/evaluation/orchestration/TOOLS-CAPSULE.json) were recorded before implementation, following the coordinator's actual orchestration reuse record.

The original five-engineering-day/$0 and Phase-A-only limits remain. New launchpad-first/marketplace-second priority is owned by the coordinator's history/authority reconciliation; this guard does not set product sequencing, authorize a later phase or read protected AstraSol/CONTROL resources. The preserved input register is a dated source snapshot, not an attempt to override newer owner direction.

## What the mechanism actually enforces

[queue_guard.py](../../../../phase-a/evaluation/orchestration/queue_guard.py) validates acyclic, existing dependencies; registered task owners; repository-relative file scopes; overlapping different-owner active leases; and the declared coordinator/evaluator/reviewer ceilings. Readiness follows stable register order and blocks only dependent tasks. A hypothetical blocked palette cannot halt an unrelated ready task. Actual host context counts still require the existing native routing observation; declared lease owners are not proof of running agents.

Every mutation requires an expected register SHA and caller-supplied operation ID. The same ID/payload returns `already_applied` without another transition; another payload with that ID is rejected. Claim pins an exact declared source commit and source-capsule digest. Explicit checkpoint steps retain evidence hashes. Interruption/failure releases active lease ownership while preserving completed steps; explicit resume reacquires the scope, increments the lease epoch and invalidates prior candidate/review acknowledgements. It does not redo completed work or start any external job.

Candidate submission, independent-review receipt and acceptance must match current source, run, epoch and candidate. A registered read-only reviewer must differ from the implementer. Changed candidates clear old review receipts; acceptance rechecks dependencies. The module checks typed receipt consistency, **not** Git ancestry, source semantics, reviewer identity authentication or actual review quality. The coordinator must supply observed host evidence and pin the real Git candidate. Simulated demo reviews are not real independent-review acceptance.

Phase B–F payloads, new spending and changed original caps are rejected. Engineering effort, tokens and inference charges default to unknown, not zero. Explicit observed engineering-day usage reaching five stops new claims/resumes/readiness while preserving checkpoint/report actions. No elapsed-time-to-engineering-day conversion, lease TTL, retry schedule or guessed model/Fast setting is introduced. ULTRAFAST remains owner intent; this context/model/configuration is unchanged and effective speed is unobservable.

## Atomic persistence and recovery

A mutation takes a nonblocking POSIX lock, checks the compare-and-swap SHA, saves an exact-byte checkpoint and durable pending transaction, then writes the register through same-directory atomic replace and `fsync`. After commit it updates the checkpoint and clears/fsyncs the pending marker. A pending marker stops normal readiness/mutations until explicit recovery:

- `rollback` restores the last checkpoint when main state is corrupt or the transaction never committed. It never promotes pending progress, and refuses to overwrite a different valid external edit or a verified already-committed transition.
- `preserve-committed` requires a valid current register matching the pending transaction's after-hash. It records that already-applied state durably and clears the marker. Replaying the original operation still cannot apply it twice.

Sidecars are `<register>.guard-checkpoint.json`, `<register>.guard-pending.json` and `<register>.guard.lock`. Preserve the register and checkpoint/pending sidecars together if interrupted before task shutdown; the empty lock file is not a durable lease authority. The tests exercise real subprocess exit before/after atomic commit and a deliberate partial main-file write. They do not establish power-loss, distributed-filesystem or production reliability qualification.

## Use after independent review

Readiness is side-effect-free and launches nothing:

```sh
python3 phase-a/evaluation/orchestration/queue_guard.py ready --register docs/bark/phase-a/2026-10-25/TASK-REGISTER.json
```

The coordinator first registers the bounded task/owner/file scope, then explicitly invokes an action using its current SHA and a JSON payload file:

```sh
python3 phase-a/evaluation/orchestration/queue_guard.py apply --register /path/to/register.json --action claim --payload-file /path/to/claim.json --operation-id unique-stable-id --expected-sha CURRENT_REGISTER_SHA256
python3 phase-a/evaluation/orchestration/queue_guard.py recover --register /path/to/register.json --strategy rollback
```

Claim fields: `task`, registered `owner`, exact `source_sha`, `source_capsule_sha256` and optional narrower `files`. Subsequent run actions include `task`, `owner`, `run_id`, `epoch` and `source_sha`; `review` substitutes registered `reviewer` for `owner`. Checkpoint adds `step`/`evidence_sha256`; submit/accept add `candidate_sha`; review adds candidate, outcome and evidence digest. Interruption/failure/block adds an explicit reason. Resume returns to `in_progress` with prior steps retained and fresh submission/review required. Clearing a product-decision block remains a coordinator/source-authority amendment, not an automatic guard decision.

This is an opt-in local protocol: cooperating writers must use it or explicitly reconcile a fresh source SHA. It cannot prevent arbitrary direct tool calls, unmanaged writers, false manually supplied telemetry or unregistered host activity. It never launches collaboration tools, changes models, performs Git/GitHub operations, installs anything, dispatches a paid provider, merges or deploys.

## Evidence and validation

[Source capsule](../../../../phase-a/evaluation/orchestration/SOURCE-CAPSULE.json) pins the actual register, DAG/routing interfaces and dispatch records. Its match flags distinguish committed bytes from working-tree amendments; the initially uncommitted orchestration reuse record is preserved as exact source bytes. The live register was not mutated by this implementation.

The [disposable demonstration](../../../../phase-a/evaluation/orchestration/DEMONSTRATION.json) uses the real format plus clearly named DEMO nodes; the copied actual palette decision stays unchanged. It shows independent readiness, checkpoint/interruption/resume, stale result rejection, matching simulated review and one acceptance/replay. [Final demo register](../../../../phase-a/evaluation/orchestration/DEMO-FINAL-REGISTER.json) is explicitly labelled simulation, not actual task approval.

Reproduce with no dependencies or network:

```sh
python3 phase-a/evaluation/orchestration/test_guard.py
python3 phase-a/evaluation/orchestration/demo.py
```

The adversarial suite covers cyclic/missing dependencies, overlapping owners, wrong scope, stale source/epoch/candidate/review, unfinished-dependency acceptance, failed review, Phase B–F/spend/cap expansion, unknown usage, lock contention, actual interruption, partial-write recovery, committed-operation replay and preservation of unrelated valid edits. `demo.py --write` deliberately refreshes its evidence after reviewed source changes; default mode verifies recorded bytes. Independent reviewer acceptance remains required before the coordinator uses mutations on the live register.

## Published checkpoint-state compatibility correction

25 October 2026. Independent review reproduced a real integration failure: the published register used `checkpointed_pending_review`, which the first guard rejected. The [current-register capsule](../../../../phase-a/evaluation/orchestration/CURRENT-REGISTER-CAPSULE.json) preserves exact read-only bytes at observed Git head `7cab13ffd82d78e244d043c51b74838301d3c2ae`, including its original candidate and lease. The captured register matched that head's Git blob; this is a dated observation, not a claim that root HEAD stays fixed. The original source capsule and older demonstration input remain historical and unchanged.

The guard now recognizes **only this explicit additional state**. It means a preserved checkpoint awaiting review, with these semantics:

- It is incomplete, not ready for execution and never satisfies a downstream dependency. Readiness reports it separately under `preserved_pending_review`.
- Its registered file lease remains reserved against different-owner overlaps. It is not counted as an executing context; actual host activity still requires separate observation. Existing active owners elsewhere retain their ordinary limits.
- Its candidate, evidence and guarded progress are preserved. The label does not import an external candidate/review into the guarded run, grant acceptance, resume work or authorize replacement. Guarded review/accept/submit/resume against the frozen label are rejected. The coordinator must explicitly reconcile the source and task state before a normal guarded submission; no new owner approval is invented for already authorized bounded work.

All other states observed in the capture (`accepted`, `complete`, `in_progress`, `waiting`) were already supported. Unknown near-match state strings remain rejected. The 24-test suite now includes the exact current register on a disposable copy, an independent ready node while another waits on the checkpoint, reserved-lease collision, unchanged candidate/evidence, frozen transition rejection and acceptance rejected when a dependency returns to pending review. Demonstration evidence was deliberately refreshed for the new readiness report field; no live register or root sidecar was written.
