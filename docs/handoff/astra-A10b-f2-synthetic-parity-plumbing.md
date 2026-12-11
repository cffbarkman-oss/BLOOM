# A10b · F2 synthetic final-fill parity

Date: 2026-12-05

Disposition: pass-with-limitations — both synthetic paths exercise the runner. A02b integration and recorded G7 qualification remain open.

| Round-1 STOP | A10b handling |
| --- | --- |
| A10 had zero admissible executions on either path. | Replayed labelled test-model vectors in a separate synthetic lane. Recorded admission still requires §5a transaction and account evidence. |

blocked: A02b is absent from the runner base. The report evaluates the continuous ideal from §4 and the A02 derivation in exact rationals for each fixture's sale, net-base and net-quote targets. Supply a reviewed A02b implementation and compare its per-trade output before claiming A02b integration.

blocked: Neither path has a selected pinned configuration family and matched executed §5a corpus. Supply at least 100 distinct successful final fills, 20 migrations, 30 negatives, both directions, 10 fills per supported finishing mode, all applicable fee, time, width, permission and interruption boundaries, and three independent threshold and migration resets. Bind the finalized instruction, pre/post accounts, fees, wallet effects, both successor credits and independent predictions to the same execution. S80 v1 deliberately omits instruction bodies, historical account hashes and provider integers. Its existing schema alone cannot satisfy admission.

blocked: Independent G7 review remains outstanding. A different reviewer must verify the model, deployment bindings, recorded evidence and lane separation before any provider qualification. G2 and the owner decisions remain open.

assumptions-invoked: ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q03-ZERO-FEE-PLANNING

## Implementation and evidence

1. The private frontier-curve package implements pure test-profile adapters for a single DBC liquidity interval with a compounding successor and a clean virtual constant-product LaunchLab/CPMM model. Plain synthetic mints, zero trade fees and explicit fixture migration deductions scope the comparisons. The disabled test-profile root exposes only types. Enabling F02 or using a non-test profile throws OwnerDecisionPending.
2. Corpus entries bind the path, pre-state, intent, model observation, post-state and ideal calibration. The runner compares every effect and post-state integer exactly, deduplicates equivalent cases and reports the first mismatching field per case. Sufficiency is separate from exact equality. Its type permits only synthetic verdicts.
3. Deterministic scales use seeds 20261203, 1, 42, 314159 and 2147483647. Cases exercise both sides, three candidate finishing modes, cap and native-width boundaries, denied migration permission and discrepancies on either side of the graduation predicate. ScriptedMockProvider supplies scripted debits. Fixture-funded payments and successor credits prove mechanics only.
4. The SDK generator verifies the pinned A08 MIT archives and the MIT bn.js arithmetic dependency. It executes selected unmodified DBC 2.0.1 quote-to-base exact-input and DAMM v2 1.5.1 compounding-quote functions outside the runtime dependency tree. Five stored synthetic-sdk-model rows cover rounding independently of the TypeScript predictor. No venue program was executed.
5. The offline report gives per-trade native receipt, ideal receipt numerator and denominator, actual consumed debit and signed native-minus-ideal numerator. For example, the synthetic SDK buy at scale 42 spends 45 quote units. Its native receipt is 38 base units and its ideal receipt is 875/8, a signed difference of −571/8 base units. The DBC prediction exactly matches the SDK receipt.
6. The same command checks all four S80 candidate directories when present using the closed wrapper and manifest validator. Recorded candidates remain in the recorded/devnet lane with the missing evidence identified. This checkout has no S80 corpus. No devnet transaction, key access, localnet observation or G7/G8 evidence was produced.

| Path | Synthetic final fills | Synthetic migrations | Synthetic negatives | Recorded deficit (fill / migration / negative) |
| --- | ---: | ---: | ---: | --- |
| DBC → DAMM v2 | 120 | 40 | 400 | 100 / 20 / 30 |
| LaunchLab → CPMM | 120 | 40 | 400 | 100 / 20 / 30 |

There are 40 successful final fills per candidate finishing mode per path and 40 additional reverse trades per path. Results carry synthetic=true, lane=synthetic and profile=test. Reruns, localnet evidence and synthetic evidence contribute zero recorded cases.

## Files

The package includes the model, corpus runner, test fixture generator, SDK vector file and regression suite. The two scripts under scripts/frontier generate SDK vectors and print the parity report. Workspace manifests, dependency and privacy inventories, package README, generated documentation, assumption register, handoff index, status and the protected-change record accompany them.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,811 / 3,676 / 135 / 0 | 3,815 / 3,680 / 135 / 0 |
| Frontier curve | 0 / 0 / 0 / 0 | 4 / 4 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Reproduce after building with `node --test packages/frontier-curve/dist/test/*.test.js` and `node scripts/frontier/f2-parity.synthetic.mjs`. SDK vector regeneration uses the archive procedure in the [package README](../packages/frontier-curve/README.md).

Clean install, build, typecheck, workspace and system tests, all 19 offline end-to-end steps, the aggregate check and the focused curve command exited 0. Both generated reports returned synthetic-pass. Re-running the SDK generator reproduced the committed fixture byte-for-byte.
