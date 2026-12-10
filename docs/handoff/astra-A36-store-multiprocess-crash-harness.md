# A36 · Multi-process consent and ledger recovery

Date: 2026-12-06

Disposition: pass-with-limitations — both synthetic crash workloads passed. Independent G3 and G5 review and operational database qualification remain open.
Gate: G3 + G5 (synthetic durability only)
Assumptions-invoked: ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q08-ACID-STORE, ASSUME-SETTLEMENT-OPTION-3

| Previous limitation | A36 result |
| --- | --- |
| A03b required multi-process F3 restart and latest-tail evidence under Q08. | Concurrent writers now reopen F3 checkpoints in fresh processes, contest the same funds and recover the winning grant through both crash windows. |
| A05b left durable multi-writer F5 recovery open. | Synthetic writers now publish native ledger frames and recover rights, custody movements and receipts from their latest journal head. |

The default test ran four concurrent child writers and 200 logical operations with seed 20261205. The long test ran sixteen and 20,000 with seed 20261206. Each killed and restarted two writers. Every round checked exact batch membership before and after restart, bounded holds, one-use consent, liability conservation and repeatable recovery hashes. Both runs refused a missing acknowledged tail and all six torn-frame samples. The test makes no network calls. Evidence label: **synthetic file-journal, not a qualified database**, profile test. Self-funded payouts demonstrate mechanics only. [Results and reproduction](../frontier/STORE-DURABILITY.md)

decision-needed: Q08 Which operational database and isolation configuration should run this contract? An owner selection and a passing run against that driver are required for database qualification.
blocked: Independent G3 and G5 review requires Sol to check the crash windows, replay assertions and non-vacuous accounting witnesses in the round-4 review.

## Files and verification

The three files under `scripts/frontier/store-*.synthetic*.mjs` implement the test adapter, worker and parent test. Root `package.json` includes the parent in the default suite. The environment register documents the long mode. The first aggregate check identified two missing privacy inventory entries. The privacy data map now registers both the worker and its temporary file adapter under the execution and ledger groups. The assumption generator and generated assumption, handoff, status and review-surface registers record the change. Production packages and existing test expectations were unchanged.

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| Workspace | 3981 / 3847 / 134 / 0 | 3982 / 3848 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Baseline counts come from A35. The opt-in command was `BARK_LONG_DURABILITY=1 node --test scripts/frontier/store-durability.synthetic.test.mjs`. The runner owns post-commit verification.

Both non-test profile import probes raised OwnerDecisionPending. The clean install, build, typecheck, workspace suite, 76 system tests and 19 offline end-to-end steps passed on Node 22.23.5.

The full pre-commit rerun exited 0, including all 65 aggregate gates.
