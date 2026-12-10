# A22 synthetic end-to-end composition

Date: 2026-12-05

Disposition: pass-with-limitations — both synthetic candidate paths reach a synthetic claim. A02b and independent G4 review are outstanding.

| Round-one STOP | Treatment |
| --- | --- |
| None. A22 is new. | Integrated the available A10b, A03b, A04b, A05b and A13b seams on runner base 3a5cdcc. |

blocked: The base lacks A02b’s F1 implementation. Supply the reviewed A02b engine and compare its final-fill prediction with the composed trace. The available A10b integer curve adapters exercise both candidate paths.

blocked: Independent G4 synthetic-lane review requires a different model or person to inspect lane propagation, fail-closed paths and the final claim projection and record a disposition. The author ran the tests. The disabled test root exposes no runtime values and non-test imports throw.

## Steps and files

1. Added the private workspace in `packages/frontier-e2e/`, its build references, lock entries and test command. The private import map connects the offline adapters. Parameterized the existing F3 grant fixture’s input asset and recipient to carry the same denomination and curve custody identity through accounting.
2. Exercised graduation and claim, consent double-use, unknown and mismatched outcomes, interrupted stages and split notice inside a period. Replayed in memory against authoritative stores. All effects, including fixture signing and send phases, are simulated.
3. Checked per-asset conservation, stable project and mint, and candidate-only denial. A separate earning and collection leg supplies the three-unit creator liability. Only the test projection can emit the final synthetic claim.
4. Pinned package versions and contract declaration hashes for drift detection.
5. Added the seam and native-evidence inventory and the package README. Updated dependency and assumption records, package and licence inventories, architecture and test-count documents, the protected-change record and handoff index. Updated the index generator to recognize an unsuffixed new round-two item after A21. Ran the status generator on the pre-commit tree.

[Seams and evidence limits](../frontier/E2E-SYNTHETIC.md) · [Package README](../packages/frontier-e2e/README.md)

assumptions-invoked: ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-CANDIDATE-A-PROTECTION, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q06-UNASSIGNED, ASSUME-Q08-ACID-STORE, ASSUME-SETTLEMENT-OPTION-3

Evidence label is synthetic, profile test. The fixture supplies the money and observation for its own payout and proves mechanics only. No chain access or signing keys. No G7/G8 or provider qualification. Seeds are inapplicable to the deterministic A22 worksheet and enumerated cut points.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3852 / 3717 / 135 / 0 | 3860 / 3725 / 135 / 0 |
| A22 focused | 0 / 0 / 0 / 0 | 8 / 8 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Focused command: `node --test packages/frontier-e2e/dist/test/*.test.js`. Full runner verification includes clean dependency installation, build, typecheck, workspace and system tests, the offline E2E and repository checks.

Full verification exited 0. All 19 offline E2E steps passed. The repository check reran the workspace and system suites and passed all 58 gates. The first workspace run caught a package-root compatibility issue. The corrected test-profile root exposes an empty namespace when disabled and retains the decision guard on activation.
