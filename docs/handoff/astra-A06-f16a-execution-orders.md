# A06 execution and orders

Date: 2026-12-04

**Disposition: STOP — AUD-006 requires an owner decision on the evidence that makes a submitted order safe to rebuild.**

The existing contract assigns financial meaning to terminal expiry. The documentation tells callers that an expired order is safe to rebuild. The regression named “not found is pending before expiry and expired after it” requires that state after a submitted order receives two null status lookups across its height deadline. A null result has no coverage or finality metadata. The caller cannot distinguish an unavailable observation from authoritative absence. Marking the order expired removes it from polling and can lead a user to authorize a second spend. The offline evidence establishes the state change only. [Execution contract](../execution-gates.md) · [Existing regression](../../packages/execution/test/order-state.test.ts)

At base `f9dd04d`, the audit sequence registered, signed and submitted a synthetic model order with last valid height 20, observed processed at height 20, swept at 21 and supplied finalized success at 21. An offline assertion expecting landed failed with actual expired. A second sequence with null lookups at heights 19 and 21 returned pending then expired, with zero orders in flight. Preserving only the earlier processed observation would leave the unobserved-submission case unsafe. The owner decision is which authoritative absence receipt releases the request for replacement and how the user sees the order while that receipt is unavailable. Reconciliation before retry is already required.

The failed assertion can be rerun from the repository root after building.

```sh
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { OrderReconciler } from "./packages/execution/dist/src/order-state.js";
const fixture = { synthetic: true, requestId: "sample", lastValidBlockHeight: 20n, now: 1 };
const r = new OrderReconciler();
r.register(fixture);
r.markSigned("sample", "synthetic-signature", 2);
r.markSubmitted("sample", 3);
r.applyChainStatus("sample", { slot: 100, err: null, confirmationStatus: "processed" }, 20n, 4);
r.expireStale(21n, 5);
const final = r.applyChainStatus("sample", { slot: 100, err: null, confirmationStatus: "finalized" }, 21n, 6);
assert.equal(final.state, "landed");
JS
```

## Review and outstanding work

The F17 replay verdict is **keep**. The review documents the old and new price selection, both delivery permutations, the unknown-position tie-break and a one-day-old price reaching an order trigger. G8 requires independent frontier security review and Charlie. F17 also requires G1b and a reviewer distinct from the audit author. This report grants no approval. [F17 review](../audit/F17-REVIEW.md)

| Outstanding invariants | Audit IDs | Regression evidence required on resumption |
| --- | --- | --- |
| Submitted orders remain reconcilable until authoritative resolution. Persistence and restore preserve request identity and history. | 006, 007, 009, 151, 152, 157, 158 | Processed then finalized past expiry, provisional error then success, write failure, restart, caller mutation, repeated polls and invalid store roots |
| Invalid observations hold execution. Excess spending and short receipts remain visible independently. | 160, 040 | Unavailable clock or height, over-debit with and without a shortfall |
| Q14 blocks copy and sniper entry. DCA preserves positive tranches and total allocation. | 041, 042, 100 | Pending-decision refusal and insufficient base units |
| Preview belongs to the active request and bounds displayed slippage. | 008, 101 | Delayed canceled completion and sub-basis-point loss |
| Keeper decisions respect expiry, valid domains, attributable events and fresh price evidence. | 045, 046, 047, 052, 106, 159 | Expired trailing order, invalid reading and recovery, stale/future price, negative fee, distinct migration evidence and mintless graduation |

Work stopped before implementation. All twenty A06 findings retain their previous audit statuses. The remaining audit reproductions and failing-first remediation tests are pending. Protected source, region hashes and exports received no edits. The documentation changes comprise this handoff, the F17 review, the generated handoff index, and the assumption register and its generator. The audit-status generator was rerun.

ASSUME-Q14-OFF applies to copy trading and the sniper. No assumption was invoked at runtime. Implementing the Q14 refusal remains open. No property tests or seeds were used. Devnet transaction evidence is unavailable (runner balance 0 SOL). The observations used offline models without keys, transactions or explorer links.

## Verification

The A04 handoff records the before count. A06 adds zero suite tests. The targeted runner market and execution order-state suites passed all 17 existing tests. The separate AUD-006 assertion above failed as expected.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,625 / 2,539 / 86 / 0 | 2,625 / 2,539 / 86 / 0 |

The first workspace run reported four failures while enumerating an orphaned, untracked `packages/frontier-ledger/dist` directory without a manifest. Its generated files were preserved under `/tmp/astra-a06-orphan.jIzIb85s/frontier-ledger`. The workspace counts above are from the clean rerun.

The rerun of the full runner verification sequence exited 0, including 44 system tests, 19 offline end-to-end steps and the aggregate repository check.
