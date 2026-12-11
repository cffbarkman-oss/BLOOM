# A24 · Ledger clock recovery and detached evidence

Date: 2026-12-06

Gate: G5

Disposition: pass — F13-ASTRA-001 and F13-ASTRA-007 have passing synthetic regressions and await independent review.

The two new reproductions first failed against the unchanged session and history implementation. A direct session accepted 9 after 10, and an empty detached checkpoint lacked its synthetic discriminator. This is the first A24 implementation.

Each ledger operation samples one shared bigint clock before entering accounting code. Equal samples are valid. A lower sample raises `ClockRollback` and records the observed value and retained high-water mark. History journals clock advances from reads, refusals and writes, and records rollback incidents without applying the operation. Recovery reconstructs the fence and verifies frame bytes against the independent head before exposing live operations.

Detached accounting snapshots and checkpoints carry the synthetic lane, test profile, artifact contract version 1 and source journal head. A standalone session identifies its policy and movement journal by digest. A history snapshot identifies the acknowledged frame chain. Snapshot import verifies the accounting projection against replay, including metadata, incidents and the high-water mark. Localnet, recorded and missing lanes are refused. Unversioned history requires its original reader and is refused by the new contract.

Assumptions-invoked: ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-SETTLEMENT-OPTION-3

Evidence is in-memory simulation, synthetic, profile test. The fixtures supply their own funding and prove accounting mechanics only. Devnet transaction evidence is unavailable. G5 awaits the Sol reproduction and property rerun and human accounting review. Public activation remains decision-gated.

## Verification

The ledger changes are in `src/clock.ts`, `src/session.ts`, `src/replay.ts` and `test/history.synthetic.test.ts`. The latter runs 1,000 deterministic schedules with LCG seeds 1 through 1,000 inclusive, 16 steps per seed. The expiry regression checks reservation retention across restart. The import regression exercises mismatched lanes, altered accounting, altered checkpoint metadata, an incorrect external head and altered serialized provenance.

The existing E2E contract test previously required session declaration SHA-256 `34b190538bda3ab8fbf7d489efbc803db3f376b09f0fa26f77c0a0e01121a3d2`. It now requires `af780cd030a96efa98c89ca808773e5a35a5926b662a470480b50cfc70202a45` for the extended snapshot and clock-injection signature and additionally pins the clock declaration to `061e3be0bbb00e9ca154b3ab089eef968d006d4520963e414ae9ebb5b1fd9d4d`. The exact digest and package-version comparisons still apply. The F13 register, protected-change rows, privacy storage evidence, assumption generator and generated inventories record the changes.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Frontier ledger | 40 / 40 / 0 / 0 | 45 / 45 / 0 / 0 |
| Workspace runtime | 3,946 / 3,812 / 134 / 0 | 3,951 / 3,817 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Both original Markdown reproductions also passed in the test profile. The full clean-install check exited 0 on Node 22, including build, typecheck, workspace and system tests, 19/19 offline E2E steps and all repository gates. A direct localnet-profile import also raised OwnerDecisionPending before inspecting malformed metadata. The runner owns post-commit verification.
