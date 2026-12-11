# A27 · Independent review of Sol recon and process gates

Date: 2026-12-06

Gate: G6 + G11 (recon part)

Disposition: pass-with-limitations — both F13 recon fixes confirmed. Six new Sol findings remain open. Human review and owner decisions remain pending.

GPT-6.2-Astra reviewed Sol at e0a9aee. First A27 attempt, with no previous STOP or skip to rework. G6 recon verdict is fail. G11 recon for the two decision fences is pass-with-conditions (model review), decisions pending. The S98 frontier verdict remains fail.

| Step | Result |
| --- | --- |
| Process gates | Reviewed S83–87 and the S81 register. Ran temporary-repository, component, workspace-boundary and child-process regressions. The report identifies the evidence type for each of the seven requested cases. |
| Capture and drift | Traced reachable RPC methods, URL admission, file inputs and output provenance. Reviewed stubbed transport results. Cluster authorization, direct URL paths and detached record filenames need correction. |
| S88 | Both original F13 specifications passed on synthetic inputs. Confirmed both fixes in the findings register. |
| Verdicts and files | [Review and evidence](../audit/R3-REVIEW-RECON.md), [R3 findings](../audit/R3-FINDINGS.json), [F13 dispositions](../audit/F13-FINDINGS.json) and six non-executed Markdown specifications in docs/audit/r3-repros. Generated INDEX, STATUS and ASSUMPTIONS with the repository scripts. |

blocked: R3-RECON-001 requires runner-authorized scope evidence independent of the candidate revision.
blocked: R3-RECON-002 requires transitive local-module boundary coverage and an independent negative regression.
blocked: R3-RECON-003 requires capture permission and devnet cluster binding with pre-transport refusal evidence.
blocked: R3-RECON-004 requires a shared public-root URL rule with a zero-call direct capture regression.
blocked: R3-RECON-005 requires the canonical runner flag at drift admission and an offline dual-cluster regression.
blocked: R3-RECON-006 requires recorded basename enforcement and compatible corpus intake evidence.
blocked: Human G6 review, Charlie's assumption confirmation and Charlie's G11 release decision require signed review records.
decision-needed: N1 What evidence permits replacement of an order with unresolved chain status?
decision-needed: Q03 Which recipient fee basis and rounding rules does Charlie authorize?

Assumptions-invoked: none

No new random seeds chosen. All A27 behavioral evidence used existing deterministic synthetic fixtures and offline test contexts. No live RPC, funded transaction or devnet execution evidence. No changes to test expectations or runtime code.

## Verification

Baseline from S98. Counts are registered / pass / TODO / fail. System tests are included in the workspace total.

| Suite | Before | After |
| --- | --- | --- |
| Workspace | 3958 / 3824 / 134 / 0 | 3958 / 3824 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Focused script suites | Existing cases | 186 / 181 / 5 / 0 |
| Focused decision, execution, fee and discovery suites | Existing cases | 45 / 45 / 0 / 0 |
| Additional synthetic rejection checks | Review-only | 3 / 3 / 0 / 0 |
| Node 24 focused reporter and reconciliation | Existing cases | 31 / 31 / 0 / 0 |
| Original F13 specifications | Two historical findings | 2 / 2 / 0 / 0 |

The Node 24.22.1 run uses the cached runtime in a temporary workspace copy. The Node 22.23.5 run uses the shared worktree. Both workspace runs passed with the counts above.

The first full run stopped on the existing projection RPC retry wall-clock lower bound. No assertion changed. The runner owns post-commit verification.

The complete check exited 0 on Node 22.23.5 and Node 24.22.1. Each passed 76/76 system tests, 19/19 offline E2E steps and all 64 aggregate checks.

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```
