# Bark Workflow V2

Current operating rules (December 2026): netcup is primary, the HP is backup. Pipeline and role packages are in [AUTHORITY.md](AUTHORITY.md) and [roles/](roles/). Implementers open PRs; Sol and Opus review; CONTROL final-checks; only the owner merges. Max two fix rounds.

The historical V2 migration text below is retained. Where it conflicts with the current rules, the current rules govern.


Owner-approved target; migration in progress. Use the [current readiness](CURRENT-READINESS-2026-10-29.txt), [qualified current Grok access](evidence/GROK-ACCESS-QUALIFICATION-CLOSURE.json) and [verified cloud restoration](evidence/CLOUD-PRESERVATION-RESTORATION-ASSESSMENT.json). Earlier [resumption facts](RESUMPTION-UPDATE.json) remain dated history. **V2 is inactive.** This branch records construction and evidence. It does not retire the cloud coordinator, admit historical tasks, authorize production, or certify missing integrations.

Read in order:

Start with the [current ten-stage readiness comparison](CURRENT-READINESS-2026-10-29.txt). It separates completed infrastructure, partial setup and mandatory remaining gates; completing real Grok access does not complete the migration.

The [verified construction checkpoint](COMPLETION-CHECKPOINT.txt) provides the requested A–J report, exact evidence, remaining owner actions and resumption instructions. Its verdict is NOT READY; V2 remains inactive.

1. [Authority contract](AUTHORITY.md), [decision provenance](DECISION-REGISTER.json), and [supersessions](SUPERSESSIONS.md).
2. [Knowledge and roadmap index](KNOWLEDGE.md), [historical coverage and gaps](HISTORY-VERIFICATION.md).
3. [Migration ledger](MIGRATION-LEDGER.json), [cutover and recovery](CUTOVER.md).
4. [Task and handoff protocol](TASK-PROTOCOL.md), [permissions](PERMISSIONS.md), [environment inventory](ENVIRONMENTS.json).
5. [Verification matrix](VERIFICATION.md) and [performance baseline](SCORECARD.json).

The full current owner mandate is [preserved verbatim](sources/OWNER-MIGRATION-MANDATE.txt). The two Stage 0 reports remain dated evidence with their original limitations. The current mandate authorizes migration and conditional administrative activation, superseding their migration/non-activation hold only when its stated prerequisites pass. It does not restart product work.

Core remains `cffbarkman-oss/BLOOM`. Research is the separate private `cffbarkman-oss/bark-research` repository. Do not rename Core or introduce another permanent orchestrator.

The migration operator is temporary. PROMPTS prepares owner-dispatched assignments; CONTROL reviews and integrates under protected-branch and human-approval rules. Implementors leave code uncommitted. Existing cloud WORKING history remains preserved and is not silently converted into active V2 authority.

## Current final amendments

Use the V2.1 authority contract, WORKER-ROSTER.json, REVIEW-PROTOCOL.md, TASK-PROTOCOL.md and FINAL-ACCEPTANCE-REGISTER.json. Thirteen-worker capacity and specialist review are approved targets, not operational claims. Actual SDK generation4 preservation is now verified in evidence/SDK-DESTINATION-PRESERVATION-VERIFIED.json; current cutover/worker/pilot gates remain separate.

The owner approved a [dedicated Core-only CONTROL App](CONTROL-APP.md). Its initial encrypted credential and authentication/read helper passed synthetic qualification; registration, real authentication, typed publication and actual human-review eligibility remain pending. The [original PROMPTS pilot-planning reply](sources/PROMPTS-PILOT-PREPARATION-REPLY.json) contains two proposed specifications and design classification. No task or worker was activated by that planning request.
