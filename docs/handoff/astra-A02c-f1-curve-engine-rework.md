# A02c · F1 reserve policies and synthetic curve engine

Date: 2026-12-05

Gate: G2

Disposition: pass-with-limitations — both candidates run in the test profile. The v1 property domain and two v1 exact-policy contract cases cannot represent the design.

blocked: The unchanged recon runCurveProperties requires success at deduction S−1, which leaves one sale unit and violates S′>B for every positive integer B. A reviewed admissible-domain parameter in the recon harness would remove this conflict. The frontier tests exercise the refusal and run all seven invariants over feasible deductions.

blocked: The v1 contract kit supplies conservative integer seeds for calibration_a and fee_ceiling_boundary. Its CurveState cannot carry the exact candidate’s preferred fractional seeds. A rational-state kit with policy-specific preferred vectors would allow both cases to pass directly. The frontier regression checks those seeds and the fee-free finish. The integer candidate passes 17 of 32 kit rows and the exact candidate passes 15.

blocked: Both contract runs retain 15 v1 vector-needed rows. Closing them requires the kit's documented complete reference vectors, typed refusal contract and execution witnesses.

| Previous result | Handling |
| --- | --- |
| A02 stopped at Q01/O3 | Frontier states carry reduced rational effective reserves and separate bigint actual backing. Both seed policies are explicit. |
| A02b skipped after verification and a fail-closed stop | Extended A10b’s package, preserved its parity tests and type-only root, used S83 register generation and measured separate default and long runs. The historical cause remains unverified. |

## Implementation and evidence

The new rational.ts, policy.ts and engine.ts implement signed rational arithmetic, the two opening calibrations, bidirectional exact-input and exact-output quotes, aggregate quote-side fees, actual backing, spot price, graduation progress and projected endpoint deviations. Bounded exact-in, exact-out finishing requests and partial fill are exercised independently. The EngineAdapter type is available at the package root. The enabled F01 flag requires Q01. No non-test profile can import the internal engine. Existing test expectations are unchanged.

The preferred zero-fee regression reproduced 3200000000000000/3 and 25000000000/3, a three-unit integer principal overshoot and parity residual 29334. The comparison records signed per-trade results for a shared five-request history. The tests, fixture and v1 adapter live in packages/frontier-curve/test. scripts/frontier-curve-contract.synthetic.mjs composes the recon development subpaths outside the frontier package boundary. At the original principal target the conservative curve leaves 16,001 sale units unsold. Workspace metadata, assumption generator and affected registers accompany the implementation.

Assumptions-invoked: ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q03-SYNTHETIC-FEE-SHEET

All engine, fee and comparison evidence is synthetic, profile=test. No chain observations or fixture-funded payout evidence were used. Devnet transaction evidence is unavailable. The comparison selects no candidate. Sol’s independent G2 derivation, a human or third reviewer and Charlie’s Q01/O3 decision remain outstanding. The runner owns post-commit verification.

## Verification

The five root seeds were 0, 1, 42, 20261203 and 2147483647. Each frontier policy ran 1,000 admissible property cases by default and 10,000 with BARK_LONG_PROPERTIES=1. The unchanged v1 harness uses deterministic 100-case batches for its trade and price groups and detects the infeasible recalibration example in each batch.

| Suite | Before | After |
| --- | --- | --- |
| Frontier curve | 6 passed | 18 passed |
| Workspace | 3,871 registered, 3,736 passed, 135 TODO | 3,883 registered, 3,748 passed, 135 TODO, 0 failed |
| System | 76 passed | 76 passed |
| Offline E2E | 19 steps | 19 steps |

The focused package suite took 1.558 seconds by default and 4.968 seconds in long mode on Node 22.23.5. Both runs passed 18 tests. The long run used BARK_LONG_PROPERTIES=1 node --test packages/frontier-curve/dist/test/*.test.js.

The full pre-commit command exited 0, including clean install, workspace build and typecheck, workspace and system tests, offline E2E and all 64 aggregate gates.
