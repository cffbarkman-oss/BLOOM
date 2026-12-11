# A13 — F8 migration

Date: 2026-12-04

**Disposition: STOP — the A14 fee destination and rights contract is missing.**

At base commit `179b534`, A14's first deliverable, `docs/frontier/F10-DESTINATION-CONTRACT.md`, is absent. F8 needs the agreed accounts, fee-only authority, beneficiary rights and receipt attribution before it can bind even a test destination to a migration. A destination address alone cannot establish who may collect fees, preserve accrued rights, or demonstrate that collection cannot move LP principal. The F10 design describes candidate arrangements. A14 owns publication of the contract and its independent review comment. [F8 dependency](../frontier/migration.md#1-goal-and-scope) · [F10 design](../frontier/onchain-settlement.md)

Steps 1–6 stopped at this prerequisite. No coordinator, planner, runtime export or test fixture was added. This handoff, the handoff index, the assumption register and its generator record the disposition. The three applicable assumptions are ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A and ASSUME-Q01-CANDIDATE-A-PROTECTION. None was invoked. They cover candidate routes, economics and the DBC protection split. Beneficiary rights still need the A14 interface.

## G7 review evidence

| Risk | Required invariant and outstanding test |
| --- | --- |
| Crash, duplicate intent or an external keeper racing a local attempt | Hold the shared effect fence through an unknown outcome. Reconcile native execution by observation, resume only an eligible residual step and commit graduation once. M06–M07, M11–M12, M15–M16 and crash cuts C1–C8. |
| Wrong successor, diverted fees or a later deposit masking a shortfall | Bind the original project and asset to the actual successor. F4 must verify the final fill, reserve provenance, initial net credits, price witnesses, restricted custody through every prefix and attributed fee legs. M01–M05, M09–M10, M13, M15 and M18–M19. |
| Treating a pause as custody protection | Show action availability separately from LP restriction. A paused or unknown action blocks dispatch. M14. |

All F8 cases above are unexecuted. The specified property seeds are 20261203, 1, 42, 314159 and 2147483647. No F8 model or native DBC → DAMM v2 end-to-end run took place. Devnet transaction evidence is unavailable (runner-reported balance 0 SOL). There are no signatures, explorer links or localnet/LiteSVM migration receipts. [F8 acceptance matrix](../frontier/migration.md#5a-test-specification)

G7 remains open for independent review of interrupted, repeated and native migrations. Production blockers include Q01, the F10 interface, F2 final-fill parity, F4 completion evidence, F6 deployment qualification, F7 lifetime custody and F15 action-pause evidence. The full OPEN F8-01–29 register also covers authorization, durable fencing, reconciliation and release. [F4 graduation proof](../frontier/reconciliation.md#46-graduation-and-direct-pool-proof-contracts) · [F7 custody finding](astra-A12-f7-liquidity-controller.md) · [F8 OPEN register](../frontier/migration.md#8-open-items-and-sources)

## Verification

| Suite | Before registered / pass / TODO / fail (A12) | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,657 / 2,571 / 86 / 0 | 2,657 / 2,571 / 86 / 0 |

The runner verification sequence from `npm ci` through `npm run check` exited 0. All 44 system tests and 19 offline end-to-end steps passed. F8 qualification remains blocked at the contract prerequisite.
