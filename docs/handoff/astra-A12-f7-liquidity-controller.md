# A12 — F7 liquidity controller

Date: 2026-12-04

**Disposition: STOP — Candidate A would entrust lifetime principal restriction to the devnet controller upgrade key.**

The native timer covers the assumed 11% until the cliff measured from actual migration. The controller must constrain 89% from creation and the timed units after maturity. Under step 2 the test key retains authority to replace the PDA's program. Even a perfectly implemented fee-only instruction would leave one administrator able to change principal policy. The F7 seal-before-value rule rejects this configuration at admission. Expiry grants neither migration authority nor permission to issue an F4 protection witness.

Step 1 covered the pinned DBC and DAMM v2 SDKs, their native lock and fee interfaces, and the published devnet IDLs. Steps 2–4 stopped before controller or client creation, executable tests and deployment. Step 5 records the authority analysis, threat model, invariants, required negative controls and OPEN F7-01–29 in the audit packet. The assumption generator and its register record this disposition. The handoff inventory includes A12. [F7 audit packet](../frontier/F7-AUDIT-PACKET.md)

**Assumptions and gates.** A test-profile bigint calculation under ASSUME-Q01-CANDIDATE-A-PROTECTION reproduced the SDK model’s 1,099, 1,099, 1,099, 0 and 0 timed basis points at the five expiry boundaries in the packet. The existing read-only probe exercised ASSUME-Q01-CANDIDATE-PATHS on devnet. Q01 remains unanswered. G7 awaits independent localnet review and G8 external awaits audit before funded use. No F7 runtime export or planner was added. F7 property seeds 7, 42, 20261203, 314159 and 2147483647 were not run.

**Devnet evidence.** The command `BARK_FRONTIER_PROFILE=devnet BARK_FRONTIER_F06=devnet node scripts/frontier/devnet-meteora.mjs` returned exit 1. Both finalized IDLs differ from the SDK pins. The runner reports 0 devnet SOL. The probe was read-only. There are no transaction signatures, explorer links or localnet/LiteSVM controller receipts.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,657 / 2,571 / 86 / 0 | 2,657 / 2,571 / 86 / 0 |

All 44 system tests and all 19 offline end-to-end steps passed. The repository checks cover the existing workspace. F7 lifetime custody remains unqualified.

The full repository verification sequence from `npm ci` through `npm run check` exited 0 with all 46 aggregate gates passing. The separate devnet qualification command above exited 1.
