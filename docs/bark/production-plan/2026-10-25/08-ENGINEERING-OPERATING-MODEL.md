# AI-only engineering organization

Bark WORKING is proposed as the single coordinator/integrator. PROMPTS owns approved product intent and major architecture proposals. Implementation agents own bounded tasks; independent reviewers examine the actual candidate revision; deterministic CI supplies repeatable evidence. No agent may declare its own security-sensitive change independently accepted. The owner retains commercial, risk, budget, major architecture and release authority.

## Initial topology

Start after explicit authorization with one coordinator, up to two independent implementers and one reviewer—four active roles at most, and fewer when dependencies do not allow useful parallel work. These are future roles, not agents launched by this planning assignment. Reviewer separation means a distinct review context with requirements and diff, not merely asking the implementing conversation to approve itself. A second model family may complement high-risk review after evaluation; it is not proof of independence or correctness.

Use one worktree/branch per task with named module/file ownership. Worktrees do not isolate databases, provider quotas, queues, secrets or processes; allocate unique test namespaces and read-only fixtures. Shared dependency/schema edits are coordinator-owned. Never auto-clean a failed worker's uncommitted changes; snapshot and quarantine, reconcile ownership, then reassess.

## Persistent task record

Each task contains task_id, requirement/decision IDs, approved specification commit/hash, phase, dependencies, owner, worktree/base SHA, write scope, forbidden scope, tool allowlist, model/effort/speed request and effective result, acceptance tests, risk class, budget/time-box, outputs, current state, attempt history and handoff summary.

States: proposed → approved_ready → leased → implementing → checks → independent_review → revision_needed|accepted → integrated → qualified → release_eligible. blocked records the specific dependency and next permitted action. Leases expire; workers publish heartbeats to the task store. Lease expiry permits investigation, not duplicate financial effects or blind reassignment. Integrator checks current branch/base/test SHA before merging.

Begin with private GitHub issues/PRs plus a versioned task register and a small supervised dispatch loop. Do not build a bespoke multi-agent platform before one full task → review → correction → integration → resume loop is proved. Add a durable orchestrator only if measured queue/recovery needs justify it. Engineering orchestration and customer trading automation are separate systems and credentials.

## Independence and evidence

Every meaningful change: requirement → reuse note → implementation → targeted tests → adversarial/negative checks where material → independent code review → visual review for UI → latest-revision CI → integrator acceptance. Block tests that merely mirror an implementation or fabricate fixtures to match its mistakes. Financial expected outcomes derive from independently calculated examples and invariants. Record “not run,” skipped test reasons and known limitations distinctly.

Completion report states changed behavior, requirement IDs, actual checks with revision, source/license changes, measured effects, remaining risks and next dependency. Do not equate word count, PR count, lines of code or agent activity with progress. Optimize accepted requirements/week, cycle time including review, regression/revert rate, flaky tests, cost per accepted unit and critical-path time.

## Safe automatic continuation

Within a granted checkpoint, WORKING may select the next ready task, assign approved tools/models, perform reversible local edits/tests and prepare reviewable PRs. Spending, subscription changes, new privileged integrations, provider contracts, production migrations, wallet activity, releases and cross-project access require the corresponding explicit authorization. A proposed bounded merge delegation can later allow low-risk PR integration after all required checks and independent review; it is not active now. Existing initial owner merge approval remains until explicitly replaced.

Stop only the affected workstream on a material decision, exhausted approved spend, repeated failed approach, security issue or conflicting source authority. Continue independent authorized work. Two materially identical failed attempts trigger diagnosis/replanning rather than infinite retries; the coordinator records what changed before retry. Owner questions present concrete options, evidence, cost/schedule impact and a recommendation.

## Session and infrastructure failure

After each accepted unit persist commit, task state, artifact locations, evidence hashes and next action. On restart, recover from repository/task state, inspect uncommitted work, verify the specification version and do not assume chat memory is complete. Simulate agent crash, coordinator restart, duplicate job, stale lease, expired credentials, review failure and unavailable provider before calling the system unattended.

A local Mac running continuously can reduce interruptions but is not a validated 24/7 service. For Mac-off operation, choose a separately authorized durable runner with supported authentication, resource limits, secrets isolation and restart tests; macOS/iOS builds still require suitable Mac capacity. No durable host or automation was provisioned here. App-server's experimental WebSocket transport should not become an exposed production control plane.

## Adaptive tools

Use direct read-only file/Git/browser tools first. Current discovery found GitHub installed; Supabase, PostHog and Vercel integrations available but not installed. Availability is not authorization or credential access. Native tool and plugin inventories can change; refresh at dispatch.

Tool registry fields: purpose, package/server/version, publisher, hash, permissions, external data destinations, secrets needed, approval scope, cost, verification case, task allowlist and retirement condition. Pin tools, review install hooks, use per-task environments and temporary scoped credentials. Never install all candidates or permit a third-party README to change agent authority.

Phase A minimal: Git/file access, test runner and browser; approved UI skills only when producing UI. Phase B: chart/device/visual tools. Phase C: read-only evidence/provider tools. Phase D: sandbox provider tools behind signer exclusions. Phase E: audit/performance/observability with explicitly scoped staging access. Phase F: contract-specific tooling in isolated test chains. Enable REA only for authorized artifacts/behavior when ordinary browser/docs are insufficient; no root interception, customer session export or private API scraping.

Measure added tool latency, context, success rate and cost. Keep installed artifacts cached but expose only needed tool schemas where supported. Unloading mid-chat is not universally available; use a fresh configured worker when the host cannot narrow tools dynamically. Global settings, account scopes and paid installations remain owner steps. Remove stale credentials and revoke service grants on task completion; avoid repeated reinstall churn.
