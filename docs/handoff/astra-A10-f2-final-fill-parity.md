# A10 · Native final-fill parity

Date: 2026-12-04

**Disposition: STOP at corpus admission. Neither candidate has recorded executions meeting §5a.**

At `8a4c12b`, the following counts describe admissible records in the supplied inputs. Whether a prediction would match an execution is unknown.

| Candidate path | Successful final fills | Successful migrations | Negative/refusal/partial failures | Qualification evidence |
| --- | ---: | ---: | ---: | --- |
| Meteora DBC → DAMM v2 | 0 | 0 | 0 | A08 found that both canonical devnet IDLs disagreed with the pinned SDKs. Its finalized program reads establish deployment metadata only. [A08 handoff](astra-A08-f6-meteora-plans.md) |
| Raydium LaunchLab → CPMM | 0 | 0 | 0 | A09 could establish only part of the LaunchLab trade layout. Its synthetic instruction arguments carry no executed balance deltas. [A09 handoff](astra-A09-f6-raydium-plans.md) |
| Required per selected, pinned family | ≥100 | ≥20 | ≥30 | Include ≥10 successful fills per supported finishing mode, both trade directions, all applicable boundary partitions and ≥3 independent reset/replays of representative threshold and migration boundaries. [Acceptance criteria §5a](../frontier/curve-engine-and-final-fill.md#5a-test-specification) |

There is no wave-3 prompt 58 corpus in this checkout. The wave-2 pool snapshots and synthetic migration fixtures lack a matched instruction, transaction-boundary pre/post state and finalized per-asset effects for a qualified family. Devnet transaction signatures and explorer links are unavailable. The runner reports 0 devnet SOL. The qualification and corpus gaps apply on localnet as well.

## Implementation and review

Step 1 has no qualified venue. Step 2 triggered the mandatory STOP. Steps 3–6 therefore have no native parity result, per-trade F3 bound, graduation or migration quote, or independent implementation comparison. A02 also left the preferred ideal curve's integer representation unresolved. A10 introduces no frontier-curve package or callable F2 export. Its changes comprise this handoff, the generated handoff index, and the assumption register and its generator. [A02 derivation](astra-A02-f1-curve-engine.md)

ASSUME-Q01-CANDIDATE-PATHS identifies the two candidates, ASSUME-Q01-CONFIG-A describes the preferred targets and ASSUME-Q01-GRAD-CROSSING scopes the proposed crossing policy. None was invoked at runtime. Q01 remains unanswered. G7 requires a different reviewer and remains open.

| Threat | Invariant and evidence required by G7 | A10 test status |
| --- | --- | --- |
| Wrong fee order, rounding stage or unused cap authorizes excess debit or short delivery | Compare independent integer predictions field by field with executed fees, amounts consumed, unused cap and spendable credits. Exercise one-unit boundaries for each supported mode. Native tolerance is zero. | No qualifying executions |
| A stale snapshot or repeated event masks a mismatch | Bind deployment, config, intent and execution-time accounts to one finalized transaction. Reject conflicting evidence and deduplicate replays. | No matched pre/post cases |
| A threshold event or gross vault balance overstates graduation backing | Reconcile eligible principal, deductions, both successor credits and native opening spot. Exercise interrupted migrations and threshold disagreements in both directions. | No migration corpus |

The specified property seeds are 20261203, 1, 42, 314159 and 2147483647. No F2 property run or minimized numeric counterexample exists. Independent prediction requires a permitted pinned SDK plus independent arithmetic for Meteora, or two clean independent predictions for Raydium.

Production blockers include owner selection and calibration, crossing and deduction policy (O1–O6), pinned deployments, licensed interfaces, integer and migration semantics (O8–O12), coherent evidence and solvency across trade histories (O14, O16–O19), authority and protection through migration, and successor price continuity (O20–O23). The complete register also covers persistence, evidence provenance, valuation, conduct, signing and resource limits. G2 and G7 remain pending. [OPEN register](../frontier/curve-engine-and-final-fill.md#decision-and-verification-register)

## Verification

A09 recorded 2,642 registered workspace tests, 2,556 passing, 86 TODO and zero failures. A10 adds zero tests. Item-specific F2 runtime verification is unavailable because neither route passed corpus admission.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,642 / 2,556 / 86 / 0 | 2,642 / 2,556 / 86 / 0 |

All 44 system tests and all 19 offline end-to-end steps passed.
The runner verification sequence from `npm ci` through `npm run check` exited 0.
