# Bark context pack (read first)

This is the single source of truth for every seat, batch runner and reviewer. On conflict, the latest dated owner decision wins (Charlie, 7 Dec 2026).

@docs/bark/context/README.md
@docs/bark/context/DECISIONS.md
@docs/bark/context/VISION.md

Owner history with quotes: [docs/bark/context/CHATGPT-HISTORY-DECISIONS.md](docs/bark/context/CHATGPT-HISTORY-DECISIONS.md). On netcup the live copy `/home/bark/bark-context/` has the freshest `STATE.md` and `QUEUE.md`.

# Current operating context (December 2026)

Netcup is the primary Bark engineering environment. The HP stays as backup only. The pipeline is: PROMPTS writes a spec → the implementer opens a PR with a summary → Sol review and/or Opus review → at most two fix rounds → CONTROL final-checks → the PR waits for Charlie to merge.

Role packages live in [docs/bark/workflow-v2/roles/](docs/bark/workflow-v2/roles/). Also read [AUTHORITY.md](docs/bark/workflow-v2/AUTHORITY.md), [TASK-PROTOCOL.md](docs/bark/workflow-v2/TASK-PROTOCOL.md), [WORKER-CONTRACT.md](docs/bark/workflow-v2/WORKER-CONTRACT.md) and [REVIEW-PROTOCOL.md](docs/bark/workflow-v2/REVIEW-PROTOCOL.md). Models: PROMPTS and CONTROL and Opus review use `claude-opus-5-5`; implementers and the Sol review seat use `claude-sonnet-5-5`. Do not use stale `origin/main` as the implementation base.

The historical body below is retained for provenance. Where it conflicts with this section on location, models, git (implementer PRs), merge authority or review seats, this section governs.

# Bark Workflow V2 — current migration context

Read [CURRENT-STATE.json](docs/bark/workflow-v2/CURRENT-STATE.json), then [AUTHORITY.md](docs/bark/workflow-v2/AUTHORITY.md), [KNOWLEDGE.md](docs/bark/workflow-v2/KNOWLEDGE.md), [TASK-PROTOCOL.md](docs/bark/workflow-v2/TASK-PROTOCOL.md), [WORKER-CONTRACT.md](docs/bark/workflow-v2/WORKER-CONTRACT.md) and [REVIEW-PROTOCOL.md](docs/bark/workflow-v2/REVIEW-PROTOCOL.md). Retrieve only relevant specifications and source evidence. The [owner master acceptance checklist](docs/bark/workflow-v2/sources/OWNER-MASTER-ACCEPTANCE-CHECKLIST.txt) and later owner instructions govern final acceptance; nonconflicting earlier mandates remain binding.

V2 remains inactive until the recorded CUTOVER.md gates and effective event pass. This entrypoint does not transfer authority, resume historical feature tasks, dispatch workers, authorize a merge or release, or replace a current explicit owner reservation. During migration, perform only owner-authorized preservation/construction/review and expressly admitted finite pilots. Stop on uncertain ownership or operation effects; preserve files and reconcile receipts instead of replaying.

PROMPTS is the approved single planning hub; the owner retains final product, architecture, permissions, financial and release decisions. CONTROL alone verifies and integrates under the approved contract. Implementors receive current PROMPTS assignments by manual owner dispatch, use one canonical Issue and exclusive base/specification/scope-bound reservation, leave changes uncommitted, and submit a full durable handoff. No ordinary worker commit, push, PR, merge or deployment. Reviewers and Opus repairs return to CONTROL; Grok research remains proposal evidence. No direct agent-chat contact without specific owner authorization.

AstraSol, FootballOS and unrelated projects remain excluded. Worktrees do not isolate credentials; use only the qualified least-privilege profile. No new external financial commitment, sensitive permission expansion, production change, signing or trading without its required owner approval. No arbitrary model-usage or execution-time ceiling is introduced; source freshness and one-shot recovery checks remain.

## Preserved historical instruction body

The exact earlier body follows for provenance. Its old queues, automatic-continuation instructions, time ceilings, palette/priorities and coordinator appointments are historical where superseded; they do not authorize replay or override current owner instructions. Unchanged preservation and project-isolation protections remain.

## Latest owner direction — launchpad first, 2026-10-25

Read [the canonical launchpad-first amendment](docs/bark/amendments/2026-10-25-launchpad-first/README.md) and [current task register](docs/bark/phase-a/2026-10-25/TASK-REGISTER.json). Initial Solana launchpad ships first; token discovery/buying/selling marketplace follows. The far-future research/tools store remains planning only; its catalogue/seller/split history does not govern current token marketplace. Integrated recovery/support Option2 stays within existing user-control/external-execution permissions; no15%/85% token fee/haircut or new permission is inferred. Home of DeFi and Intelligence+Social architecture remain. Night Orchard/Obsidian & Champagne are selected; no palette-choice blocker remains. The bounded provider-neutral LOCAL MOCK launchpad slice is authorized inside the original five-engineering-day/$0 Phase-A cap; no live operation or unlimited PhaseB-F activation. Historical PhaseF shipping deferral and intelligence-first order are superseded only as stated. WORKING owns bounded engineering coordination/integration, PROMPTS planning/major proposals, owner material product/spend/architecture/permission/release decisions. No CONTROL daily micromanagement or protected-resource access. Reuse/tool evidence and independent acceptance remain required. Ultrafast intent is retained but effective speed/inheritance is unobservable; no silent model/tier change or direct API fallback. Earlier dated notes below are historical where explicitly superseded.

## Current bounded Phase-A continuation — 2026-10-25

For the isolated Phase-A review branch, read [the current operating policy](docs/bark/phase-a/2026-10-25/OPERATING-POLICY.md), [owner style/routing overlay](docs/bark/phase-a/2026-10-25/OWNER-STYLE-AND-ROUTING.md), [Paper Moon correction](docs/bark/phase-a/2026-10-25/OWNER-STYLE-CORRECTION.md) and [task register](docs/bark/phase-a/2026-10-25/TASK-REGISTER.json). Later explicit owner direction permits bounded parallel evaluation (one coordinator, at most two evaluators and one read-only reviewer), superseding the original sequential-only limit. The original five-engineering-day/$0 cap and all exclusions remain. Supported per-task model/effort requests do not prove effective settings or Fast. Night Orchard is selected; final palette is open, and the current style task changes colour only. No Phase B–F, protected AstraSol/CONTROL access, merge or deployment is authorized. Historical instructions and original settings below remain preserved; dated explicit supersessions govern only their stated scope.

## Current owner authorization — complete-history gate and bounded Phase A, 2026-10-25

Read `docs/bark/CURRENT-PLAN.json` and `docs/bark/amendments/2026-10-25-complete-history/PHASE-A-AUTHORIZATION.md` first. The owner conditionally authorizes bounded Phase A in Bark - WORKING AFTER full-history handoff fixes and its verification receipt. **149 is not the full decision history**: read `docs/bark/amendments/2026-10-25-complete-history/HISTORY-COVERAGE.md` and exact pre-149 source approvals before implementing affected policy. The two new archives preserve earlier decisions, experiments and paused Mac source. No blanket activation until the gate is satisfied. This dated scope supersedes earlier preflight-only wording solely for the authorized checkpoint; all excluded activities and protected ownership remain. Historical bodies below are retained, not deleted.

## Owner-approved Bark direction and preflight-only authority — 2026-10-25

Read `docs/bark/CURRENT-PLAN.json` and `docs/bark/APPROVAL-2026-10-25.md` first. The owner approved the Bark production strategy and private documentation synchronization plus existing WORKING read-only preflight. Bark is now primary; the older AstraSol-waiting/CONTROL-priority gate is superseded for Bark. AstraSol/CONTROL access and duplicate shared intelligence remain prohibited. Bark/Ruff naming and launchpad/marketplace Phase F govern current planning.

This is not permission to implement, install, spend, provision, trade, merge or deploy. Preserve all paused/uncommitted product work. Historical operating instructions below are retained as evidence; on the specific name/priority/approval/stage conflicts, the dated owner approval governs. Perform only the bounded preflight, then report the concrete next authorization required.

# CLAUDE.md — Bloom Operating Rules

> **Current owner authorization and direction — 2026-10-23:** Read [the current baseline and supersession map](docs/OWNER_DIRECTION_2026-10-23.md) before applying older product or access statements below. The owner approved the first-build planning package and now authorizes documentation sync plus isolated checkout preparation only (Stage A). Implementation, installations, service startup, spending, merges, deployments and resuming other chats remain unauthorized. This bounded owner-requested preservation work does not assert AstraSol readiness or authorize access to AstraSol/CONTROL. Preserve their priority, isolation and non-duplication boundaries. Older research-only Assistant, unresolved free/paid access, narrow Solana-only milestone and delayed-community/launchpad statements are historical where explicitly superseded by the current map; their present no-live-execution boundary remains in force.


These rules are durable. They govern every session working in this repository. If a request conflicts with a rule below, stop and surface the conflict rather than resolving it silently.

**Dated owner clarification — 2026-10-19:** [OWNER_DIRECTION_2026-10-19.md](docs/OWNER_DIRECTION_2026-10-19.md) supersedes only the product/access statements it identifies. The destination is Home of DeFi, beginning with Solana memecoins; Option B considers account/trader-identity/social foundations early without requiring a full social network for the first useful launch. Bloom's own community is distinct from AstraSol-owned social intelligence. AI access/packaging is unresolved; older premium/free descriptions and images are historical. The Assistant remains research-only. The AstraSol maturity statement in §4 is dated context, not current readiness. All priority, isolation, non-duplication, evidence and no-execution rules remain. This documentation task grants no feature authority or fresh CONTROL waiting state.

## 1. Priority and attention

AstraSol is the user's #1 priority, always. Bloom work is permitted only during genuine AstraSol waiting or data-collection periods when there is no useful AstraSol work available. If the user reports actionable AstraSol work, stop Bloom work immediately and leave a brief checkpoint describing exactly where things were left. Never assume standing permission for unattended, ongoing Bloom work — each extended session should be initiated deliberately.

## 2. Repository isolation from AstraSol

Do not inspect, read, modify, import from, or refactor the AstraSol repository or any of its files. Do not interact with AstraSol's running processes, terminal tabs, or sessions. All Bloom files live exclusively in this folder (`~/Documents/Codex/BLOOM`). Treat the AstraSol codebase as opaque and off-limits, even for "just checking" or reference purposes.

## 3. No duplication of AstraSol-owned intelligence

The following domains are AstraSol-owned and must not be independently re-implemented inside Bloom:

- Discovery
- Market data
- Smart wallet intelligence
- Social intelligence
- Risk / safety intelligence
- Historical / outcome data
- AI / reasoning intelligence
- Temporal intelligence
- Market-regime intelligence

Bloom may consume these later via a shared **Astra Intelligence** layer, but only once they are stable within AstraSol, actually needed by both consumers, and explicitly authorized by the user. Never copy-paste parallel implementations of these domains "just for Bloom" — if Bloom needs the capability now, mock it and label the mock, rather than building a shadow version.

## 4. Respect AstraSol's validation gate

AstraSol is currently in V3.0 prospective measurement / correctness validation. V3.1 is gated on AstraSol's own data-quality results. This status is context for Bloom's planning (e.g., don't assume AstraSol capabilities are further along than they are) — it is not permission to work on AstraSol, and it does not change any rule above. Do not treat substantial AstraSol infrastructure as if it were already prospectively validated intelligence just because the infrastructure exists.

## 5. What Bloom is

Bloom is the human-facing "Home of Memecoins." Its eventual vision spans: discovery, market data, wallet intelligence, developer reputation, bundle/insider analysis, social context, AI research, risk, execution, portfolio, marketplace, and launchpad. AstraSol remains the autonomous trading consumer of whatever intelligence eventually becomes shared. Bloom and AstraSol are sibling products, not a shared codebase.

## 6. Build order and honesty about data state

Start with a focused Solana token intelligence experience. Launchpad functionality comes much later. Where real intelligence is unavailable, use clearly labeled mocks and interfaces — never silently substitute a mock for a live result. Two specific failure modes are forbidden:

- Missing evidence must never render as a clean/safe result. Absence of data is a distinct UI state from "checked and safe."
- Mock data must never appear indistinguishable from live data. Every mock must be visibly labeled as such in any UI or output.

## 7. Decision authority

ChatGPT Work controls product direction, architecture, and review for Bloom. Claude Code's role is to implement approved, bounded tasks. Stop and ask when a material product decision is required, and state the exact decision needed in plain terms. Routine documentation work and locally-scoped implementation choices within an already-approved task do not require repeated confirmation.

## 8. Hard constraints — no exceptions

- No paid services, subscriptions, or provisioning of paid infrastructure.
- No deployment.
- No custody of funds.
- No live trading.
- No wallet signing.
- No access to seed phrases or private keys, under any circumstance.
- Do not change global Claude settings or broaden permissions beyond what the current task requires.
- Do not install dependencies or scaffold the application during foundation/documentation work. Dependency installation and scaffolding require an explicit, separate approved task.
