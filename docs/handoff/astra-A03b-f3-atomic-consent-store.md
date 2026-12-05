# A03b atomic consent and reservation store

Date: 2026-12-05

Disposition: stop — the runner recorded STOP at the pre-commit frontier-status gate (dbc3281). Technical assessment at handoff: the synthetic consent store passes its contract tests. G3 remains open pending fee-policy approval, database qualification and independent integration evidence.

| Round-1 STOP | A03b treatment |
| --- | --- |
| Recon read and append interfaces cannot atomically reserve a grant and shared funds | F3 owns the conditional commit and status replay contract. A single immutable journal-head comparison publishes the consumed grant, ordinal, operation/resource versions, gross holds and idempotent result. The driver-neutral SQL template requires serializable isolation, unique rows and rollback on any failed condition. |

## Implementation and evidence

The new frontier-fees package contains the waterfall, branch accounting, provisional sheet terms, immutable review hash, consent projection, journal, SQL and offline tests. The package README describes the test kit. Workspace references, dependency inventory, assumption source, protected-change row, privacy map and generated indexes accompany it.

All evidence is synthetic, profile test. Fixture balances fund their own reservations and prove mechanics only. No provider qualification, devnet transaction, explorer link, signature, signing, settlement or G7/G8 evidence. No driver or production fee policy selected.

Assumptions invoked are ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL and ASSUME-Q08-ACID-STORE. No curve execution or provider assumption is needed for base-unit arithmetic. Fees are parameterized by sheet. The operational entry point is decision-gated, and internal composition rejects non-test profiles.

Reviewers can reproduce §5a A/B allocations, ceilings and inverse predecessors, Table C branch debits, independent recipient minima and Table D retry/fault traces in the package tests. Property seeds are 0, 1, 42, 20261203 and 2147483647, 10,000 gross values each. The 53 wave-3 contract cases produce 36 observable passes and 17 vector-needed outcomes in the legacy port. The reusable store kit tests 100 contenders for a grant and 60 + 60 against 100 across distinct operations, including retry with refreshed resource versions. Loss before/after commit is checked against detached checkpoints and an independently retained latest anchor. A checkpoint in memory is simulated persistence.

assumptions-invoked: ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q08-ACID-STORE

## Files for review

| Evidence | Files |
| --- | --- |
| Arithmetic, denormalized disclosures and content binding | `packages/frontier-fees/src/{waterfall,outcome,terms,quote}.ts` |
| Decision boundary, atomic commit and read-only replay | `packages/frontier-fees/src/{guard,index,consent,store}.ts` |
| Isolation and uniqueness obligations | `packages/frontier-fees/sql/0001_f3_consent.sql` (portable transaction text plus PostgreSQL parity-DDL triggers) |
| Tables A–D, grant races and restart | `packages/frontier-fees/test/{waterfall.synthetic.test,store.synthetic.test,store-contract.synthetic,fixtures.synthetic,vectors.synthetic}.ts` and `fee-sheet.synthetic.json` |
| Wave-3 kit composition | `scripts/frontier-fees-kit.synthetic.mjs` |
| Operational limitations | `docs/packages/frontier-fees/README.md`, `docs/privacy-data-map.md`, `docs/frontier/ASSUMPTIONS.md` |

## Limitations and G3

decision-needed: Q08 Which operational database and isolation configuration should run the store contract, multi-process crash/restart and latest-tail recovery suite?

decision-needed: Q03 Which fee sheet, funding and recipient rules, minimums, rounding and retry policy does the owner approve?

blocked: G3 is open. An independent GPT-6.2-Sol static review confirmed the grouped ceiling, inverse and single-process CAS argument. It identified incomplete binding of economic terms, conflict handling and clock rollback. The subsequent revision binds the supported transfer schedule to its projection, preserves conflict evidence and tracks trusted time. Full independently authored state-model coverage, V2 native/branch schemas and F4/F6/F9 evidence, grant issuance, exposure fencing and selected-store qualification remain release prerequisites. The synthetic receipt port checks failed gas and assumes complete F4-qualified terminal facts. It cannot establish them.

Legacy vector-needed outcomes cover durable and V2 witnesses the recon contract cannot express. GPT-6.2-Sol re-reviewed the final code and ran the final nine-test suite. It verified the gas-only failure rule, duplicate-debit refusal, conflict freeze, typed checkpoint anchor and SQL template. It found no additional blocking defect within the trusted synthetic store contract. Wider G3 acceptance still needs independently observed state-model and integration evidence. F3-O1 through F3-O28 remain in the design register.

## Verification

The full offline runner command and package-specific suite are recorded below.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,747 / 3,612 / 135 / 0 | 3,756 / 3,621 / 135 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| F3 package | 0 / 0 / 0 / 0 | 9 / 9 / 0 / 0 |

Before runtime counts are inferred by subtracting the nine new tests. The generated repository source-declaration count is a separate measure (3,708 → 3,717). Install, workspace build, typecheck, workspace tests, system tests, 19/19 offline E2E steps and the package-specific command passed. An ignored stale frontier-curve dist-only directory with no source or manifest was moved out of packages to a temporary backup for workspace discovery.

The status generator marks the new handoff as pending until the runner commits it. Its result and gate stay unknown in the register until the metadata step reads the commit trailers. A committed handoff without matching history still fails verification.

The fix-attempt rerun exited 0 for the full runner command, including `npm run check`. All 19 status selftests and all nine F3 package tests passed. The separate synthetic wave-3 contract kit also exited 0. The privacy map records the regenerated digest for the status script.
