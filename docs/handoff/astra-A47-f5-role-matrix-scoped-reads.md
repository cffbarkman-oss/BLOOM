# A47 · Ledger roles, scoped reads and F10 settlement

Date: 2026-12-07
Gate: G5
Commit: self
Disposition: pass-with-limitations — The synthetic role and read boundaries are exercised. Funded delivery, downstream integration and independent qualification remain open.
Assumptions-invoked: ASSUME-Q03-SYNTHETIC-FEE-SHEET, DECISION-SETTLEMENT-OPTION-3, DECISION-Q03-EARNED-CLAIMS, DECISION-Q05-COUNSEL, ASSUME-Q06-UNASSIGNED

A47 has no previous STOP or skip. The regression build first failed on the missing actor-bound interface. The workspace composition test detected the new actor handle in the compiled session declaration. In packages/frontier-e2e/test/flow.synthetic.test.ts the exact ledger declaration SHA-256 assertion changes from `af780cd030a96efa98c89ca808773e5a35a5926b662a470480b50cfc70202a45` to `89634a790cc253c48c9126753c63a94a3218801976e313926ae72c6cd5fd9087`. Both assertions require exact equality. All other pins and assertions are preserved.

The test host binds a per-principal resolver to one project session and retains the raw diagnostics and recovery capability. All ten mutations require the designated role on each call. Every one of the ninety role/call combinations has its own test. Refusals preserve the diagnostic snapshot. Reconciliation has separate authority from granting or dispatching a new effect.

Holders read their own claims, creators read their authorized project, and operators see only aggregate count and reserved units. Status lookup returns unknown for both an unseen and an absent claim. Pages count visible rows before applying offsets. Responses contain detached projections and identify the synthetic test profile. The A14c scenario uses these same handles during observation, reservation, handoff and reconciliation.

blocked: R3-G5-003 requires approved role and identity sources, historical evidence qualification, counsel-approved eligibility and named payment ownership with independent approval.
blocked: R3-G5-005 downstream coverage requires independently exercised F5/API/F12 reads and claim-settlement and cross-fund evidence on both P13 configurations.
blocked: Real F10 delivery needs funded authorized devnet settlement, an approved fee sheet and independently attributed finalized authority, balances, expenses and liabilities. No devnet signing or spending occurred.
blocked: G5 pending external reviewer. Obtain Sol review and N7 independent review including a different model family and named qualified human review of authority, funds and recovery. Sol and Astra together count as at most one reviewer.

## Files and evidence

The actor contract and projections live in packages/frontier-ledger/src/session.ts. Its README lists the complete role matrix and the trusted-host boundary. The synthetic access tests are in packages/frontier-ledger/test/access.synthetic.test.ts. The loopback settlement scenario is packages/frontier-settlement/test/settlement.localnet.mjs. The machine-readable list of outstanding evidence is docs/frontier/F5-ROLE-DELIVERY-QUALIFICATION.json. The Astra resolutions, protected change register, assumptions generator and generated registers track the change.

The role and pagination cases are deterministic and use no random seed. The A23c harness uses ephemeral signers and a fresh localnet genesis. Evidence labels are synthetic, cluster localnet and profile test. The fixture funds its own payouts and proves mechanics only.

## Gates to register after rebase

The G5 role matrix, scoped reads and historical authority regressions run under npm test. The A23c/A14c opt-in localnet command exercises the role-bound settlement path.

## Verification

| Suite | Before | After |
| --- | ---: | ---: |
| Workspace registered / passed / TODO / failed | 4264 / 4125 / 139 / 0 | 4356 / 4217 / 139 / 0 |
| System | 82 | 82 |
| Offline E2E steps | 19 | 19 |

On Agave 2.3.13 the fixture deposited ten units and delivered six at finalized slot 14. F5 retained four available and zero reserved. The bank held four in the vault, six at the destination and 100 protected units. Replay preserved these balances. Non-test probes for localnet, devnet and production all raised OwnerDecisionPending. The runner owns post-commit verification.
