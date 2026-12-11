# A10c · F1 engine predictions in F2 synthetic parity

Date: 2026-12-05

Gate: G7 (qualification stays open)

Disposition: pass — both engine policies and both candidate paths are compared per synthetic trade, and the F13-ASTRA-003 identity regression passes.

| Previous result | A10c handling |
| --- | --- |
| A10 stopped with zero admissible executions. | Recorded counts remain zero. A33 has not supplied admitted cases. |
| A10b passed with limitations because A02b was absent. | A02c landed with the engine adapter. The report now runs both policies against the same fixture intent and actual backing. |

Assumptions-invoked: ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q03-ZERO-FEE-PLANNING

## Implementation and evidence

The parity runner compares 445 DBC and 440 LaunchLab trade instructions, including negative requests. It retains the earlier continuous reference for each of the 165 and 160 successful venue trades respectively. Each projection records its own unit-denominated debit and receipt, direction of rounding, and policy-specific endpoint deviation where applicable. A separate calculation using each policy’s disclosed seeds checks exact-input flooring, exact-output ceiling and the finishing cap. The SDK scale-42 example has adapter-minus-engine receipt deltas of −71 base units for both policies.

The case-ID registry checks each ID before semantic deduplication. Repeated inputs count once, and reusing a collapsed alias for a different intent, state, calibration or source fails. A conflicting observation still fails replay validation. The non-executed F13 specification’s static assertion and the executable alias regression both passed.

All comparisons and fixture-funded effects are synthetic, profile=test. Fixture-funded payments demonstrate mechanics only. The recorded lane has zero candidates and zero admitted executions. G7 requires independent Sol review of lane separation and signs, a qualified recorded corpus, and an owner decision on Q01. No devnet transaction evidence was available. No provider or reserve policy was selected.

The existing fixture seeds were 20261203, 1, 42, 314159 and 2147483647. Fixtures were not regenerated. The existing SDK JSON SHA-256 is f893652be9076d4aaec0e9df74bb64ba1f6c9be04a2e79be3c821033f89764f2.

## Files and verification

The curve package changes cover src/corpus.ts, src/parity.synthetic.ts and test/parity.synthetic.test.ts. The F2 report script, package guide, F1 comparison, curve design, F13 catalog, protected change record and assumption generator document the integration. Their associated registers and test counts are regenerated. The privacy inventory records the per-invocation synthetic case-ID map. Existing test expectations are unchanged.

| Suite | Before | After |
| --- | --- | --- |
| Frontier curve | 18 passed | 21 passed |
| Workspace | 3,929 registered, 3,795 passed, 134 TODO | 3,932 registered, 3,798 passed, 134 TODO |
| System | 76 passed | 76 passed |
| Offline E2E | 19 steps | 19 steps |

An additional synthetic exact-output buy for ten base units at SDK scale 42 costs three quote units under both F1 policies. The ceiling residuals are +51/101 for engine-R and +1/2 for engine-I.

Reproduce the comparison with `node scripts/frontier/f2-parity.synthetic.mjs` after building. Post-commit verification belongs to the runner.
