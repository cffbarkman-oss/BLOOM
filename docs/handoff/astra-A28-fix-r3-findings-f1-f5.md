# A28 — G2–G5 review fixes

Date: 2026-12-06

Gate: G2-G5

Assumptions-invoked: ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q01-CANDIDATE-A-PROTECTION, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q06-UNASSIGNED, ASSUME-Q08-ACID-STORE, ASSUME-SETTLEMENT-OPTION-3

Disposition: pass-with-limitations — synthetic curve and fee corrections await independent review. Store, reference-model, contract and integration evidence remains outstanding.

## Triage before code changes

All 17 findings are medium severity, money-moving, and assigned to Astra. S89–S92 supplied all four reports. A28 is a first implementation pass for these findings, with no prior A28 STOP or skip.

| Finding | Triage | Work or evidence required |
| --- | --- | --- |
| R3-G2-001 | fix | Expose reserve-stage output, floor and incremental buy principal excess for the accepted request. |
| R3-G2-002 | blocked in part | Enforce per-seed positive partitions. The independently frozen full reference and mutation results require separate authorship. |
| R3-G2-003 | fix | Pin Sol's finite history, boundary, fee and post-state vectors and F01 refusal. |
| R3-G3-001 | blocked | Independent per-leaf canonical binding, approved V2 schemas and refusal evidence. |
| R3-G3-002 | decision-needed Q08 | Independent workers, serial-order traces and recovery across every durable boundary of a selected store. |
| R3-G3-003 | decision-needed Q08 | Selected-store lifecycle, transaction isolation, roles and restart parity for SQL. |
| R3-G3-004 | blocked | Independent exact per-stage and per-policy Table A–D reference and exhaustive qualification report. |
| R3-G3-005 | fix | Account separately for withheld receipt expense in each Table C branch. |
| R3-G4-001 | blocked | Independently reviewed V2 guard, restoration and contract witnesses for the deferred vectors. |
| R3-G4-002 | blocked | Independently authored full-state model, explored-domain and scheduled prefix comparisons. |
| R3-G4-003 | blocked in part | Verify exchanged synthetic boundary labels. Completing P13 requires the recon harness outside A28 scope. |
| R3-G4-004 | decision-needed Q08 | Both routes need process-loss recovery at every selected-store boundary. |
| R3-G5-001 | blocked | Richer recon ledger contract for twelve deferred witnesses and independent results. |
| R3-G5-002 | blocked in part | Exercise the funded zero-holder edge locally. Full independent conservation and prefix-model qualification requires separate authorship. |
| R3-G5-003 | decision-needed Q06 | Approved role and qualified evidence matrix across all operations, including historical recognition. |
| R3-G5-004 | decision-needed Q08 | Trusted durable checkpoint plus tail, historical authority evidence and independent latest head. |
| R3-G5-005 | blocked | Qualified F10 finalized delivery, scoped read review and P13 claim/fund integration. |

## Implementation and regressions

- R3-G2-001. Sol's vector B first failed on absent reserve-stage evidence. The preview now retains the original request, exact reserve stage, raw floor, dust indicator and incremental buy principal excess. The integer case gives 25/2, 12, 10 delivered and 2/3 excess with cumulative overshoot 1. The rational case delivers 10 with zero excess.
- R3-G2-003. The boundary regression initially failed on missing dust-request evidence. Sol's five signed history rows, both 80-bps preferred finishes, fee components, toy trades, recalibration and wide D are now pinned. Additional controls cover tie order, high rates, fee at maximum u64 on a separate admissible mathematical curve, invalid sheets and F01 refusal. Provider-width encoding requires independent provider evidence.
- R3-G3-005. The fee regression first failed on the omitted output expense. All five Table C branches now check separate debit and proceeds expenses, reserve authority, net, gross and the empty incurred projection. Gross branch maxima remain payer X 1,000 and sponsor G 40.
- Partial work. F1 now asserts nonempty buy, sell and graduation partitions per seed/policy and checks buy and sell outputs against closed forms. F3 walks each scalar of the V1 fixture’s detached review inputs, checks the planning inverse over 20,001 gross values, and checks exact integer allocations for 51,456 small-rate cases. Reversing two zero-rate stages changes the review digest even with identical disclosures and debits. An expired exposure advances the trusted sample in the synthetic checkpoint. Recovery rejects a stale snapshot and a regressed exposure clock while preserving the original hold. F4 composition binds detached balance frames to project, route and column and checks both routes for discrepancy, candidate-only refusal and every in-process cut. F5 tests funded zero-holder closure, refusal to claim, repeat closure and checkpoint replay at both policy periods. The catalog retains open status for each wider finding.
- Only the exact F1 declaration pin changed, from fb1642066909e5964ffe11c10f6959c32d3c8005ce8eaf36cdf8eae2542955ef to cf959fe1bb9ae47574042f5f9af508e4d3d23946f0cac88dc3c8ac81c6d4b8bd, binding the extended quote contract. Every prior equality or refusal expectation remains enforced.

## Remaining reproduction requirements

blocked: R3-G2-002 requires an independently frozen full F1 reference, full per-family history matrix and fault-specific mutation results.
blocked: R3-G3-001 requires independently derived canonical bytes, approved V2 schemas and complete per-leaf binding and refusal evidence.
decision-needed: Q08 Which durable store and trusted clock contract should R3-G3-002 exercise across isolated workers and all six crash boundaries?
decision-needed: Q08 Which database, driver and role/isolation contract should R3-G3-003 qualify for full SQL lifecycle parity?
blocked: R3-G3-004 needs independent per-policy Table A–D stage witnesses, full traces and the remaining seventeen kit vectors.
blocked: R3-G4-001 needs a reviewed V2 guard and restoration matrix, all deferred contract witnesses and native evidence for qualified rows.
blocked: R3-G4-002 needs the independently authored full-state model, exact per-prefix synchronous/scheduled histories and finite-domain coverage.
blocked: R3-G4-003 needs a scoped detached evidence review across every API seam and both recon P13 scenario configurations. The recon harness is outside A28 scope.
decision-needed: Q08 Which multi-store recovery contract should R3-G4-004 qualify at every process-loss boundary on both routes?
blocked: R3-G5-001 needs the recon ledger kit's richer typed contract and independently verified results for all twelve deferred cases.
blocked: R3-G5-002 needs independent full-history per-source conservation, authority, notice and magnitude coverage under P and P2.
decision-needed: Q06 Which scoped roles may authorize observations, effects and historical recognition for R3-G5-003? Q02, Q03 and Q05 and qualified F3/F4/F9/F10 evidence also apply.
decision-needed: Q08 Which trusted checkpoint, latest head, tail and historical authority store should R3-G5-004 qualify with fresh-process recovery?
blocked: R3-G5-005 needs independently attributed F10 delivery with complete deltas, scoped API/F12 reads and executed P13 claim/fund-class cases.

The fourteen IDs above retain outstanding acceptance requirements. Their worksheets request detached independent reports or owner decisions. Assertions with unspecified evidence objects cannot execute verbatim. Sol wave4-100 owns closure verdicts. Human and owner sign-offs remain outstanding.

## Evidence and files

All positive evidence is synthetic, profile test. The composition fixture funds its own payouts and exercises mechanics only. No provider qualification, G7/G8 evidence or devnet transaction evidence. The unavailable BR-2026-12-01-016 report supplies no evidence.

F1 uses seeds 0, 1, 42, 314159, 20261203 and 2147483647. F3 retains its original five seeds. F4 retains 104729, 104759, 104761, 104773, 104779, 104789, 104801, 104803, 104827 and 104831. F5 retains the five oracle seeds 13, 29, 20261203, 104729 and 2147483647 and the A24 schedules 1–1000. Finite review vectors use literal inputs.

Implementation and tests are in frontier-curve (engine, engine tests and review vectors), frontier-fees (outcome, store and waterfall tests), frontier-e2e (flow and balance history tests) and frontier-ledger (history tests). Documentation includes the companion package READMEs for all four changed workspaces, F1 policy comparison, E2E synthetic report, R3 findings, protected-change rows, assumption generator and generated registers.

## Verification

Counts are registered / passed / TODO / failed. The workspace baseline is S99. The five-package baseline was measured on the unmodified A28 checkout.

| Suite | Before | After |
| --- | --- | --- |
| Workspace runtime | 3958 / 3824 / 134 / 0 | 3968 / 3834 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Five scoped packages | 111 / 111 / 0 / 0 | 121 / 121 / 0 / 0 |
| Long F1 suite | 21 / 21 / 0 / 0 | 28 / 28 / 0 / 0 |

Sol's three executable G2 worksheets (001, 003 and the boundary vectors) passed verbatim under the test profile. The G3-005 assertions ran against the actual projection with its typed field names. The three remediated reproductions passed. Both P13 configurations reported 14 scenarios, four passes, 22 checked assertions and ten not covered. The F3, F4 and F5 kit commands exited 0 with 17, 20 and 12 vector-needed cases respectively.

Node 22.23.5. Workspace and system tests had zero skips and cancellations. The offline E2E command passed all 19 steps. The runner owns the post-commit check.

The separate F4 mutation run detected all fourteen fixture faults and passed each restored control. The first aggregate run encountered an intermediate fees digest while its review-binding test was being completed. Regenerating the exact protected row for the final source restored the protected gate (89 regions and 24 whole-path protections).

Final full command exited 0 on the final source tree. Install, build, typecheck, workspace tests, system tests, offline E2E and all 64 aggregate checks passed.
