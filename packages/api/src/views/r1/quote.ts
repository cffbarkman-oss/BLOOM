import type { LaunchpadMode } from "../../launchpad.js";
import { obj } from "../../wire-schema.js";
import { pending, pendingSchema, r1Envelope, r1EnvelopeSchema } from "./common.js";

const p = () => pending("F3");
const f = pendingSchema("F3");
/** TODO(frontier: F3): qualified immutable quote and consent review, including aggregate exposure/retry bounds.
 * Never fetch the reduced stored quote here. Its presence cannot establish complete authoritative review.
 */
export function buildQuote(mode: LaunchpadMode, synthetic?: true) {
  return r1Envelope("R1-04", mode, "frontier-pending", {
    quoteId: p(), action: p(), project: p(), route: p(), asset: p(), payer: p(), physicalSources: p(), recipient: p(), fundClasses: p(),
    requestedAmount: p(), minimumReceipt: p(), expectedReceipt: p(), totalPotentialDebit: p(),
    waterfall: { service: p(), creator: p(), restrictedSupport: p(), venueOrLp: p(), provider: p(),
      gas: p(), bridge: p(), spreadOrImpact: p(), financing: p() },
    costs: { actualCost: p(), potentialCost: p(), conditionalCost: p(), predictedCost: p(), cappedCost: p(), recoverableReserve: p(), feeBearer: p() },
    aggregateRetryBound: p(), remainingRetryBound: p(), maxAttempts: p(), creationTerms: p(),
    expiry: p(), freshness: p(), quoteHash: p(), disclosureRevision: p(), feeSheet: p(),
    policyRevision: p(), intentBinding: p(), cancellation: p(), recovery: p(), consent: p(),
  }, synthetic);
}
export const quoteSchema = r1EnvelopeSchema("R1-04", obj({
  quoteId: f, action: f, project: f, route: f, asset: f, payer: f, physicalSources: f, recipient: f, fundClasses: f,
  requestedAmount: f, minimumReceipt: f, expectedReceipt: f, totalPotentialDebit: f,
  waterfall: obj({ service: f, creator: f, restrictedSupport: f, venueOrLp: f, provider: f, gas: f, bridge: f, spreadOrImpact: f, financing: f }),
  costs: obj({ actualCost: f, potentialCost: f, conditionalCost: f, predictedCost: f, cappedCost: f, recoverableReserve: f, feeBearer: f }),
  aggregateRetryBound: f, remainingRetryBound: f, maxAttempts: f, creationTerms: f,
  expiry: f, freshness: f, quoteHash: f, disclosureRevision: f, feeSheet: f, policyRevision: f, intentBinding: f,
  cancellation: f, recovery: f, consent: f,
}));
export type R1Quote = ReturnType<typeof buildQuote>;
