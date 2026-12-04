import type { LaunchpadMode } from "../../launchpad.js";
import { array, obj } from "../../wire-schema.js";
import { mapSource, pending, pendingSchema, r1Envelope, r1EnvelopeSchema, r1SourceSchema } from "./common.js";
import { claimFactSchema, claimFactSelection, receiptPageSchema, receiptPageSelection, type ClaimStatusSource, type ReceiptSource } from "./receipts.js";

const p = () => pending("F5");
const f = pendingSchema("F5");
/** TODO(frontier: F5): entitlement, carry, splits, funding, claim authorization and delivery remain pending.
 * Record existence is the only observed claim fact carried through here.
 */
export function buildClaims(mode: LaunchpadMode, statusSource?: ClaimStatusSource | null, receiptSource?: ReceiptSource | null, synthetic?: true) {
  const claimStatus = mapSource(statusSource, value => ({ facts: value.facts.map(claimFactSelection) }));
  const receipts = mapSource(receiptSource, receiptPageSelection);
  return r1Envelope("R1-07", mode, "frontier-pending", {
    claimStatus, receipts, asset: p(), eligibility: p(), accrued: p(), owed: p(), backing: p(),
    claimable: p(), reserved: p(), requested: p(), deliveredNet: p(), reconciledDischarge: p(), disputedResidual: p(),
    fundClasses: { userFunds: p(), restrictedProgrammeFunds: p(), beneficiaryLiabilities: p(), operatingMoney: p() },
    splitTerms: p(), effectivePeriod: p(), beneficiary: p(), destination: p(), exactCarry: p(), batchThreshold: p(), claimCharge: p(),
    payout: p(), claimRequest: p(),
  }, synthetic === true || claimStatus.synthetic === true && receipts.synthetic === true ? true : undefined);
}
export const claimsSchema = r1EnvelopeSchema("R1-07", obj({
  claimStatus: r1SourceSchema(obj({ facts: array(claimFactSchema) })), receipts: r1SourceSchema(receiptPageSchema),
  asset: f, eligibility: f, accrued: f, owed: f, backing: f, claimable: f, reserved: f, requested: f,
  deliveredNet: f, reconciledDischarge: f, disputedResidual: f,
  fundClasses: obj({ userFunds: f, restrictedProgrammeFunds: f, beneficiaryLiabilities: f, operatingMoney: f }),
  splitTerms: f, effectivePeriod: f, beneficiary: f, destination: f, exactCarry: f, batchThreshold: f, claimCharge: f,
  payout: f, claimRequest: f,
}));
export type R1Claims = ReturnType<typeof buildClaims>;
