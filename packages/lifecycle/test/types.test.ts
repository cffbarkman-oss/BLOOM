import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryEventLog } from "../src/index.js";
import type {
  AmountReceipt, LifecycleEvent, LifecycleEventOf, LifecycleStepRecord, TransferReceipts,
} from "../src/index.js";
import { SYNTHETIC_EVIDENCE, SYNTHETIC_TIME, syntheticEvent } from "./fixtures/event.synthetic.js";

// Compile-only negative assertions, as in the project and quote packages.
// Never invoke: the build must fail if any expected type error disappears.
function observationContracts(event: LifecycleEvent, receipt: AmountReceipt): void {
  const { finality: _finality, ...partialStep } = event.step;
  // @ts-expect-error an absent finality field cannot substitute for explicit unknown
  const missingFinality: LifecycleStepRecord = partialStep;
  // @ts-expect-error confirmation is not evidence of finality
  const conflatedFinality: LifecycleStepRecord["finality"] = event.step.confirmation;
  const { destinationSpendability: _destination, ...partialReceipts } = event.step.receipts;
  // @ts-expect-error source debit and in-transit do not establish destination spendability
  const missingReceipt: TransferReceipts = partialReceipts;
  // @ts-expect-error observed amounts require an evidence reference
  const noEvidence: LifecycleStepRecord["amountsSpent"] = { status: "observed", value: [] };
  // @ts-expect-error unavailable observations must carry a reason
  const noReason: LifecycleStepRecord["unusedReserves"] = { status: "unavailable" };
  // @ts-expect-error amount receipts retain bigint base units
  const numericReceipt: AmountReceipt = { ...receipt, amount: { ...receipt.amount, units: 0 } };
  // @ts-expect-error incomplete is lifecycle status, not actual launch stage
  const wrongStage: LifecycleStepRecord["actualStage"] = { status: "observed", value: "incomplete", evidence: SYNTHETIC_EVIDENCE };
  const { idempotencyKey: _key, ...partialEvent } = event;
  // @ts-expect-error each event requires a launch-scoped idempotency key
  const missingKey: LifecycleEvent = partialEvent;
  // @ts-expect-error event-specific types retain their distinct discriminants
  const wrongType: LifecycleEventOf<"funding-started"> = { ...event, type: "publication-observed" };
  void [missingFinality, conflatedFinality, missingReceipt, noEvidence, noReason, numericReceipt,
    wrongStage, missingKey, wrongType];
}

test("typed snapshots preserve observed empty collections, unresolved receipts and independent confirmation and finality", () => {
  assert.equal(typeof observationContracts, "function");
  const base = syntheticEvent("incomplete-recorded");
  const step: LifecycleStepRecord = {
    ...base.step,
    confirmation: { status: "unknown" },
    finality: { status: "observed", value: "finalized", evidence: SYNTHETIC_EVIDENCE },
    ownership: { status: "observed", value: [], evidence: SYNTHETIC_EVIDENCE },
    amountsSpent: { status: "unknown" },
    unusedReserves: { status: "observed", value: [], evidence: SYNTHETIC_EVIDENCE },
    receipts: {
      sourceDebit: { status: "unknown" },
      inTransit: { status: "unknown" },
      destinationSpendability: { status: "unavailable", reason: "synthetic observation absent" },
    },
    permittedNextActions: { status: "observed", value: [], evidence: SYNTHETIC_EVIDENCE },
  };
  const event: LifecycleEventOf<"incomplete-recorded"> = { ...base, type: "incomplete-recorded", step };
  const log = new InMemoryEventLog(() => SYNTHETIC_TIME);
  assert.deepEqual(log.append(event).event.step, step);
  assert.deepEqual(log.replay()[0].event, event);
});
