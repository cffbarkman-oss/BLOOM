# A05b · F5 ledger rerun

Date: 2026-12-05

Disposition: pass-with-limitations — the test-profile ledger passes its executable contract checks. Real delivery, owner-approved rates and full G5 qualification remain open.

| Round-1 STOP | Result on a0b606f |
| --- | --- |
| Missing wave-3 contract kit | The published ledger test kit ran against the frontier session. Four scaffold checks passed. The kit explicitly returns vector-needed for the other twelve. |
| Missing qualified F10 delivery | The F10DeliveryEvidence port admits synthetic-fixture observations in the test profile. The session checks finality, canonical occurrence, project, asset, source, destination, amount and residual deltas before discharging a reserved claim. |

assumptions-invoked: ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-SETTLEMENT-OPTION-3

decision-needed: Q03 Which fee sources, rates, recipient instructions, payer bounds and settlement terms does the owner approve? A versioned owner-approved sheet and policy would resolve the decision.

blocked: Real F10 delivery needs independently reconciled finalized test-chain source and destination deltas for the same execution, leg and asset, including all charges. The runner reports 0 devnet SOL. No chain transaction was sent or observed.

blocked: G5 independent review remains open for shared physical vaults, complete policy and authorization coverage, durable multi-writer recovery and execution integration. Closing it requires an independently checked full-state model, qualified F3/F4/F10 admission and recovery evidence against the selected store. The existing kit needs richer evidence-bearing interfaces before its twelve deferred cases can pass through that seam.

## Evidence and files

All new evidence is synthetic and uses the test execution profile. P and P2 are fixture policies. The kit, property harness and oracle supply their own rights, backing and delivery observations. This proves accounting mechanics only and contributes no G7/G8 evidence. Public activation still calls requireDecision. Opening the internal session, or reading the delivery fixture, under localnet or devnet also throws OwnerDecisionPending.

| Step | Evidence |
| --- | --- |
| Kit | scripts/frontier-ledger-kit.synthetic.mjs exercises unknown source, zero creator share, invalid directions and native receipt identity. Only the whole-unit portion of a split fits the scaffold. The synthetic one-unit backing and credit are supplied separately from the request. |
| Accrual and holders | packages/frontier-ledger/src/session.ts preserves exact per-version lots, applies the P/P2 period and notice boundary at occurrence, and retains vested charity allocations. Claim planning selects the oldest independently sufficient compatible group. |
| Claims and batches | The same session supports all-or-none preparation of independent legs, one-use synthetic handoff, a separately approved operating expense budget and quarantine. Replayed expense events consume the bound once. An unresolved principal leg remains reserved. |
| Discharge and reopen | packages/frontier-ledger/src/delivery.synthetic.ts is the only evidence-port implementation. packages/frontier-ledger/src/replay.ts replays the same reservation, handoff, expense and settlement checks. The external expected head detects missing acknowledged frames. |
| Tests | packages/frontier-ledger/test/accounting.test.ts, contract.synthetic.test.ts and oracle.synthetic.test.ts. Run the package command below to execute the wave-2 and wave-3 harnesses and the independent oracle. |
| Registers | scripts/frontier-gates.mjs generates the assumption mapping. Package and test inventories, the privacy evidence register, protected-change row, review attack-surface inventory, handoff index and frontier status record the changed surface. |

## Independent G5 review

GPT-6.2-Sol independently rederived the §5a worked amounts, reviewed class segregation, and authored the oracle. Creator 7 plus referral 3, operating 10 and restricted 2 accounts for the 22 controlled units. The creator allocations are 14/5, 7/2 and 7/10. The holder integrals 151200 and 194400 imply rights 91/16 and 117/16. Paying 5 and 7 leaves exactly one unit across both holders. Thirty funded thirds give 10 per owner before payment. Paying Alice once leaves 9, 10 and 10. After reserving 3, 5 and 7, matching 3 and releasing 7 leaves 12 outstanding, 7 free and 5 reserved. Matching 5 then leaves 7 outstanding and 7 free. Spending 2 of the separately reserved 3 operating B leaves 1 free and 1 reserved from the original 4 B.

The reviewer found two reservation issues. An older fractional group could prevent selection of a later payable group. A price clone could fail after the first mutation. The implementation and regression test now exercise both cases. The reviewer rebuilt and reran five targeted regressions. All five passed. The review also found that aggregate gross earnings cannot be calculated by summing a consumed holder-pool source lot and its allocated child lots. Remaining rights use the unallocated pool balance plus the child balances. Review verdict for G5 is blocked. No public payment authority was added.

Fixed seeds are 13, 29, 20261203, 104729 and 2147483647. The independent oracle executes 2,000 generated histories per seed under each policy (20,000 total), comparing exact split cross-products, direct interval sums, charge and boost bounds, rights, receipts and per-class custody after the modeled prefixes. The original split property adds 10,000 cases. The wave-2 runner executes 100 scenarios per seed at two scales. Direct tests include all six partial-batch orders, all six read/reserve and twenty read/reserve/handoff worker interleavings, canonical fractions, torn replay prefixes and 100-period P/P2 sale histories. The twelve vector-needed rows and the design's full §5a.5 acceptance matrix remain distinct from these results.

The cost fixture binds one intent to one isolated fee-payer session. Cross-vault atomicity, production identity, approved deductions, native top-up, boost spending, adverse corrections and external handoff authorization still need qualified policy, evidence and review. Historical matching can record a synthetic finalized effect independently of a simulated handoff. The in-memory replay fixture has no production store.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,779 / 3,644 / 135 / 0 | 3,802 / 3,667 / 135 / 0 |
| Frontier ledger | 14 / 14 / 0 / 0 | 37 / 37 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

The baseline counts are from the preceding A04b verification. Item command: `node --test packages/frontier-ledger/dist/test/*.test.js`. Full command: `npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check`.

The first aggregate check flagged a descriptive test title in the secret scanner. Shortening the title preserved the assertion and passed the scanner. The next check identified the new kit script in the generated review attack-surface inventory. Its generator added one script entry. Neither fix changed a gate or an exception list.

Final clean verification and the package command both exited 0 on Node v22.23.5. All 58 repository gates and all 19 offline end-to-end steps passed.
