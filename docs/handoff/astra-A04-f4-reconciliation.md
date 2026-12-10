# A04 authoritative reconciliation

Date: 2026-12-04

**Disposition: STOP — native successor custody and protection evidence required for observeGraduation is unavailable.**

At `fabb67e`, the lifecycle table binds the migrating → graduated edge to `observeGraduation`. Sections 4.5–4.6 require attribution of finalized net deposits to the intended successor and proof that every principal redemption right stays restricted through migration, interruption and timer expiry. F6 must identify the executed route and attributable movements. F7 must establish the rights on each resulting position, including transfer, delegation, withdrawal and upgrade authority. The Raydium migration event fixture supplies a synthetic instruction and account list. Its fields cannot establish those rights. A lock label could otherwise promote a launch whose creator still controls a redeemable position. [F4 proof contract](../frontier/reconciliation.md#46-graduation-and-direct-pool-proof-contracts)

The explicit A04 stop rule was reached during proof review, before implementation. All twelve scaffold guards still deny. No frontier reconciliation package, export, journal, classifier, fence, conservation checker or test suite was added. Changes record the disposition in this handoff, the handoff index and the generated assumption register and its generator.

## Review evidence

| Invariant awaiting implementation | Required review evidence |
| --- | --- |
| A candidate signature, acknowledgement, confirmed observation or finalized slot alone cannot close an effect. | Independent occurrence identity, whole-effect receipt and per-leg, per-asset bigint oracle comparisons, including a one-unit discrepancy. |
| At most one unresolved effect may consume a shared resource. | Concurrent admission, duplicate and reordered observations, atomic reservation, crash at each boundary and restart from the journal. |
| Completion requires all prior obligations and continuing protected custody. | Graduation and direct-pool proof matrices with each leaf independently negated, followed by qualified F6/F7 evidence for the selected route. |

G4 independent guard, fence and recovery review is pending. G7 native route qualification is pending. The F4 §8 register R1–R21 remains open, including R9/R10 route and protection evidence, R11 independent qualification and R16 lifetime principal rights. The synthetic and native gates both remain outstanding. [Full OPEN register](../frontier/reconciliation.md#8-open-items-and-sources)

A04 design assumptions are ASSUME-Q08-ACID-STORE, ASSUME-Q01-CANDIDATE-PATHS and ASSUME-Q06-UNASSIGNED. None was invoked at runtime. Incidents under Q06 must block their scope with owner `unassigned`. Q01 and Q08 remain unanswered.

The specified property seeds are 104729, 104759, 104761, 104773, 104779, 104789, 104801, 104803, 104827 and 104831. No A04 properties, oracle comparisons, crash schedules or wave-2 harness cases were executed. No localnet or LiteSVM custody proof was obtained. Devnet transaction evidence is unavailable (runner reports 0 SOL). There are no transaction signatures or explorer links.

## Verification

The previous handoff reports 2,625 registered workspace tests, 2,539 passing, 86 TODO and zero failures. A04 adds zero tests. The item-specific test directory is absent.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,625 / 2,539 / 86 / 0 | 2,625 / 2,539 / 86 / 0 |

All 44 system tests and all 19 offline end-to-end steps passed. On Node v22.23.5, `node --test packages/frontier-reconcile/dist/test/*.test.js` exited 0 with zero tests discovered.

The runner verification sequence exited 0, including install, build, typecheck and the aggregate repository checks.
