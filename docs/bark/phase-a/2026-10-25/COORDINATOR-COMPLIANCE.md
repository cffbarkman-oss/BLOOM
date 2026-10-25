# Coordinator authority and compliance receipt

25 October 2026. This report separates tested mechanisms from policy, unavailable capability and later authority. It does not expand the original checkpoint.

## Exact authority reconciliation

| Source | Exact controlling wording / implication |
|---|---|
| Historical AGENTS.md coordination body | “CONTROL integrates; Charles reviews material product/architecture choices.” Original body remains byte-identical beneath dated notices. This is not silently deleted. |
| Original approved owner request, §12 lines 371–384 | PROMPTS “Owns product planning, specification quality, major architectural proposals, strategic decisions, and instructions to WORKING.” WORKING “Owns internal engineering orchestration, task scheduling, implementation management, testing coordination, and integration within approved authority.” Owner retains major product/expenditure/architecture/release/permission decisions. “Existing CONTROL-related approval arrangements must be reconciled explicitly before changing their authority.” “CONTROL should not micromanage Bloom's daily implementation tasks, but cross-project priorities and resource restrictions must remain respected.” |
| [Dated strategy approval](../../APPROVAL-2026-10-25.md) | Explicitly supersedes the old AstraSol-waiting/CONTROL-priority gate **for Bark**, retaining protected resources and shared-engine ownership. It does not authorize merges or broaden access. |
| [Bounded Phase-A authorization](../../amendments/2026-10-25-complete-history/PHASE-A-AUTHORIZATION.md), Accountability | “WORKING is the implementation coordinator. PROMPTS handles this handoff and decisions.” Separate review branch/PR; no merge/deployment/public-release authority. |
| Latest direct owner clarification in WORKING | Reaffirms these responsibility boundaries and authorizes persistent internal scheduling/implementation/testing/integration inside existing Phase A. Current [owner overlay](OWNER-WORKSPACE-AND-ORCHESTRATION.md) records it. |

Result: WORKING selects ready bounded tasks, delegates, tests, reviews and integrates local commits/draft PR updates. PROMPTS remains planning/major-architecture proposal owner; human authority remains for material decisions, spend, significant architecture, release and permission changes. No CONTROL daily approval loop is inserted. No CONTROL resource/policy/process is accessed or modified. GitHub PR merges remain prohibited, including PRs #5–#9. Cross-project restrictions and AstraSol ownership remain intact.

The exact 1,053-line source is in the verified supplement as `OWNER-REQUEST.txt`, SHA `d7ff7979ac95d32d30f741fd8bab177e43549140edb786b041b1e84f2e26ea43`. These lines are owner source, not an unapproved assistant recommendation. The earlier handoff's “proposed policy” alone is not treated as authority; dated approval, bounded activation and current direct instruction supply the chain.

## Evidence-linked status matrix

| Requirement | Status | Evidence / practical limit |
|---|---|---|
| Durable full context, pre-149/149/C/P, isolated originals | Implemented/tested | WORKING-HUB.json, HUB-VERIFICATION.json, handoff/source scripts; three manifests and original attachment verified. Mac receipts reported only. |
| Roles, DAG, worktrees, leases and staged integration | Implemented/tested for current slice | TASK-REGISTER.json, check_dag.py, source/review SHA records; disjoint actual worktrees. Ownership is policy+Git isolation, not a hard filesystem sandbox. |
| Reuse-first dispatch and acceptance | Implemented/tested and binding fix independently reviewed | Real Git-pinned records, validate_reuse.py, routing/acceptance negative controls. Semantic suitability still needs independent review; direct tools cannot universally be blocked. |
| UI/financial synthetic correctness | Terminal UI independently accepted; launchpad core review pending | Published workspace-previews/CHECKS.json and UI-STUDY-ACCEPTANCE.md; no real financial authority or automation activation. |
| A02 qualification | Selected finite slice independently reviewed | CONTINUATION-REVIEW.json; actual libraries, full-journal parity/recovery and finite feed transitions. Full framework/native/production qualification remains unrun. |
| Deterministic local CI, integrity, visual/security/performance checks | Implemented/tested proportionately | A03/A05 runner, source/negative controls, reproduced screenshots and descriptive synthetic timings. No hosted CI or production certification. |
| Failure/resume and blocked-task progression | Runtime exercise tested; queue24-test guard correction independently reviewed | Existing independently reviewed separate-process interruption/resume; QUEUE-RECOVERY.md and new deterministic guard evidence when frozen. Planner invariants alone are not unattended recovery. |
| Native per-task model/effort requests | Supported/accepted; limited empirical trial | Actual schema/dispatch records and matched eight-case trial. No general best config, model/effort optimum or economic winner. |
| Ultrafast preservation and speed selection | Intent preserved; effective capability unavailable | No speed field/telemetry. Existing contexts continue unchanged; fresh model-selection request cannot express preservation and is blocked. No active-turn switch inferred. |
| Minimal-tool lifecycle | Actual bounded-process lifecycle tested; broader lifecycle policy-only | TOOL-CAPSULES.json, native test cleanup/cache reuse; inherited MCP visibility/unload unavailable. No plugin/permission/global changes. |
| Autonomous next-ready progression | Coordinator-driven within approved turn; persistent local guard24tests and real crash/partial-write demo independently reviewed | Actual progression from blocked art → independent A02/tests → colour/UI checkpoints. No recurring worker or automatic Phase-B transition. |
| Added models/Claude/tools | Later evidence/authority where needed | No Claude/provider installation. Add only for an actual ready task with isolated ownership, matched acceptance and measurable benefit; no context-count target. |
| Spend/release/protected resources | Unchanged owner-controlled exclusions | $0 new spend, five engineering days, unmerged drafts; no deployment, protected access, supplier outreach or duplicate shared intelligence. |

## Introduction and measurement criteria

Start with one coordinator, up to two implementers when tasks are independent, and one read-only reviewer. Add a context only for a concrete ready task, exclusive lease, source capsule, acceptance and capacity. Prefer fewer for dependent work. Model-family diversity and Claude Code are candidates only with available authorized access and matched accepted-output benefit; not presumed installed or free. Keep effort and speed separate axes, preserve requested speed intent, and log unknown effective telemetry.

For any additional tool, compare the same acceptance before/after including setup, context/latency where observable, review/rework, defects, quality and ongoing exit cost. Current evidence measures actual accepted groups and commands/rework; it does not establish parallel speedup, zero inference cost, best model or unlimited unattended reliability. Missing token/provider/effective-speed telemetry stays unknown. Stop at the original cap, exhausted approved ready queue or genuine dependent blockers; retain exact unfinished work rather than lowering acceptance.

Current exact candidates: corrected terminal study `abf0883b8189975d4be8c05cd4744b9a700b989d` accepted with23 groups/15 inspected images; A02 finite selected slice `a21a577eecc56590c7941b934bd4a583eee236a3` accepted; routing/tool-binding and queue compatibility P2s closed at `d5d0aa618e4afcd4278f29b98627244f8a763879`. At that same candidate the launchpad API/CLI passes23 tests and19historical/14active source hashes, but independent domain adjudication is still separate. See [review receipts](CONTINUATION-REVIEW.json), [current result](CONTINUATION-RESULT.md) and [local vertical scope](launchpad/LOCAL-VERTICAL-SLICE.md). New desktop/mobile launchpad study preparation does not reopen terminal/palette choices or grant live authority.
