# A17 · F15 boundary items

Date: 2026-12-04

**Disposition: STOP at step 1. The pinned MIT SDK lacks a qualified DAMM v2 action-pause layout. Paper calibration also lacks a qualified devnet fill corpus.**

At base `6c671bd`, the published MIT `@meteora-ag/cp-amm-sdk` version was 1.5.1. In its npm tarball, the source map in `dist/index.js.map` contains `../src/idl/cp_amm.json` (IDL 0.2.5, raw SHA-256 `7f5e5f5e9cab57cd208575dc53359676550e41ee0c19fc822560fe1062fd3ac5`). It describes `pool_status` and supplies no documented action mask, bit assignments or association with a breaker account. A08 recorded a finalized devnet IDL at version 0.2.1 with a different instruction set. The existing bags pool fixture declares mainnet provenance and is ineligible for devnet qualification. No paired devnet pool and breaker records with known action states were supplied. The research brief BR-2026-12-01-016 was referenced in the recon research index but its full text was unavailable. [A08 deployment evidence](astra-A08-f6-meteora-plans.md) · [F15 requirements](../frontier/README.md#f15-small-boundary-items)

| Slice and threat | Existing behavior and regression evidence | Evidence required to resume |
| --- | --- | --- |
| Pause · false enablement could admit a paused F6 or F8 action | Preserve `pause-state-unknown`. The bags account-prefix test distinguishes pool status from breaker state. The IDL-offsets decoder test is TODO. | G7 needs a licensed versioned layout tied to the executable and action, paired devnet pause/unpause records and negative tests for truncation, wrong account, version drift and stale evidence. |
| Support · one principal could use multiple role labels to authorize payment | Step 2 was not reached. The support payments tests exercise the throwing Q06 approval and execution stubs. Effective independence and a frontier decision wrapper are unimplemented. | Charlie must assign Q06 owners before authorization. G8 review must cover distinct verified assessment, preparation and approval principals, independent execution, replay, restart, races and invalidation on a funding, recipient or amount change. |
| Paper · a reference fill could be presented as an empirical fill | The paper simulator tests cover reference behavior, rejected quotes and the throwing calibrated port. No eligible training or held-out cohort was identified. Error bounds are unknown. | Q09 needs a permitted recorded devnet quote-to-outcome corpus including partial, adverse and missing outcomes, separate time windows and preset coverage and validation criteria before publishing bounds or the calibrated-devnet label. [A10 corpus assessment](astra-A10-f2-final-fill-parity.md) |

ASSUME-Q01-CANDIDATE-PATHS identifies the route under examination. ASSUME-Q06-UNASSIGNED and ASSUME-Q09-NO-CALIBRATION-SOURCE describe the support and paper restrictions. A17 invoked none at runtime. There were no new exports, fixtures or property tests and no A17 property seeds. Devnet transaction evidence, signatures and explorer links are unavailable. The runner reports 0 devnet SOL. No A17 transaction was attempted.

G11 requires an independent reviewer per slice, with G7 for the decoder, G8 and Charlie for payments. All remain open. The patch consists of this handoff, the generated handoff index, and the assumption register and its generator.

## Verification

A16 recorded 2,667 registered workspace tests, 2,581 passes, 86 TODOs and zero failures. A17 adds zero tests.

The focused offline run below registered 23 tests, with 18 passes, five TODOs and zero failures. The TODOs cover the breaker decode, calibrated simulation and payment role enforcement.

```sh
node --test packages/bags/dist/test/{account-prefix.synthetic,idl-offsets}.test.js packages/support/dist/test/payments.test.js packages/paper/dist/test/simulator.test.js
```

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,667 / 2,581 / 86 / 0 | 2,667 / 2,581 / 86 / 0 |

Repository verification from `npm ci` through `npm run check` exited 0. All 44 system tests, 19 offline end-to-end steps and 46 repository checks passed. Independent F15 review is pending.
