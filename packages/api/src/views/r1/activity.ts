import type { LaunchpadMode } from "../../launchpad.js";
import { obj } from "../../wire-schema.js";
import { mapSource, pending, pendingSchema, r1Envelope, r1EnvelopeSchema, r1SourceSchema, sourceState, unavailable, unavailableSchema } from "./common.js";
import { lifecycleSelection, lifecycleSelectionSchema, type LifecycleSource } from "./lifecycle.js";
import { receiptPageSchema, receiptPageSelection, type ReceiptSource } from "./receipts.js";

export function buildActivity(mode: LaunchpadMode, receiptSource: ReceiptSource | null | undefined, lifecycleSource?: LifecycleSource | null) {
  const receipts = mapSource(receiptSource, receiptPageSelection);
  const lifecycle = mapSource(lifecycleSource, lifecycleSelection);
  const state = sourceState(receipts, p => p.items.length === 0) === "empty" ? "empty" : "partial";
  return r1Envelope("R1-05", mode, state, {
    receipts, lifecycle,
    attemptReference: unavailable("no scoped effect-attempt detail reader"),
    request: pending("F4"), authorization: pending("F3"), submission: pending("F4"),
    // Do not promote stored lifecycle confirmation or finality to an attempt receipt.
    confirmation: pending("F4"), finality: pending("F4"), reconciliation: pending("F4"),
    quotedTerms: pending("F3"), sourceDebit: pending("F4"), inTransit: pending("F4"), destinationSpendability: pending("F4"),
    ownership: pending("F4"), feesIncurred: pending("F4"), outstandingObligations: pending("F4"),
    amountsSpent: pending("F4"), unusedReserves: pending("F4"),
    history: unavailable("claim receipt page and current step are not an attempt history"),
  }, receipts.synthetic === true && lifecycle.synthetic === true ? true : undefined);
}
export const activitySchema = r1EnvelopeSchema("R1-05", obj({
  receipts: r1SourceSchema(receiptPageSchema), lifecycle: r1SourceSchema(lifecycleSelectionSchema), attemptReference: unavailableSchema,
  request: pendingSchema("F4"), authorization: pendingSchema("F3"), submission: pendingSchema("F4"),
  confirmation: pendingSchema("F4"), finality: pendingSchema("F4"), reconciliation: pendingSchema("F4"),
  quotedTerms: pendingSchema("F3"), sourceDebit: pendingSchema("F4"), inTransit: pendingSchema("F4"), destinationSpendability: pendingSchema("F4"),
  ownership: pendingSchema("F4"), feesIncurred: pendingSchema("F4"), outstandingObligations: pendingSchema("F4"),
  amountsSpent: pendingSchema("F4"), unusedReserves: pendingSchema("F4"), history: unavailableSchema,
}));
export type R1Activity = ReturnType<typeof buildActivity>;
