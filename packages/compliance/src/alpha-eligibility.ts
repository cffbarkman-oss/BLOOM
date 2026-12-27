import { evaluate } from "./evaluate.js";
import { exactRecord } from "./policy.js";
import type { DenialReason, Ref, UnixSeconds } from "./types.js";

/*
 * Private-alpha eligibility is gate G3 of the invite spec, rule W16 and test T-W10.
 * Owner decision 10 Dec Q18 A: adults only. The legal team checks each region
 * before the first invitation.
 *
 * Region checks come only from the counsel-approved matrix. This module holds
 * no country list, and a country missing from the matrix is never eligible.
 * Every refusal is "not-eligible-yet", the state shown by the access flow.
 * A non-synthetic context is refused by `evaluate` itself.
 *
 * PROPOSAL until legal answers: invite spec QW-4, the recommended option (a).
 * In the notice flow, the person confirms being an adult. That confirmation is
 * the verification level sent to the matrix. Counsel then decides for each
 * region whether that is enough. A permit row says yes. No row or another
 * disposition says not yet. Adults only is also enforced here, before any matrix lookup.
 * A matrix row for another age tier therefore never admits anyone.
 */

/** Fictitious scope references. Real services, ages and checks are not inputs yet. */
export const ALPHA_SERVICE = "synthetic-service-private-alpha";
export const ALPHA_ADULT_AGE_TIER = "synthetic-age-tier-adult";
/** QW-4 option a (a proposal): an adult self-confirmation given in the notice flow. */
export const ALPHA_ADULT_SELF_CONFIRMED = "synthetic-verification-adult-self-confirmed";

/** What the access flow passes in; the two synthetic markers go to `evaluate` unchanged. */
export interface AlphaEligibilityInput {
  readonly synthetic: true;
  readonly deployment: "synthetic";
  readonly country: Ref;
  readonly ageTier: Ref;
  readonly adultConfirmed: boolean;
}

export type AlphaNotEligibleReason =
  | DenialReason
  | "input-invalid"
  | "adult-not-confirmed"
  | "age-tier-not-adult";

export type AlphaEligibilityDecision =
  | { readonly state: "not-eligible-yet"; readonly reason: AlphaNotEligibleReason }
  | { readonly state: "permit"; readonly reason: "synthetic-match";
      readonly synthetic: true; readonly matrixId: Ref; readonly generation: bigint;
      readonly validUntil: UnixSeconds };

function notYet(reason: AlphaNotEligibleReason): AlphaEligibilityDecision {
  return Object.freeze({ state: "not-eligible-yet", reason });
}

/**
 * Returns `permit` only when the person confirmed adulthood and gave the adult
 * tier. The loaded matrix must also hold a `permit` row at `now` for the
 * alpha service, their country, that tier and the self-confirmation level. A
 * permit is no invitation, session, trading authority or proof of legal clearance.
 */
export function alphaEligibility(matrix: unknown, input: unknown, now: unknown): AlphaEligibilityDecision {
  if (!exactRecord(input, ["synthetic", "deployment", "country", "ageTier", "adultConfirmed"])) {
    return notYet("input-invalid");
  }
  const { synthetic, deployment, country, ageTier, adultConfirmed } = input;
  if (typeof adultConfirmed !== "boolean" || typeof country !== "string" || typeof ageTier !== "string") {
    return notYet("input-invalid");
  }
  if (adultConfirmed !== true) return notYet("adult-not-confirmed");
  if (ageTier !== ALPHA_ADULT_AGE_TIER) return notYet("age-tier-not-adult");
  const decision = evaluate(matrix, {
    synthetic, deployment, service: ALPHA_SERVICE, country, ageTier,
    verificationLevel: ALPHA_ADULT_SELF_CONFIRMED,
  }, now);
  if (decision.state !== "allow") return notYet(decision.reason);
  return Object.freeze({
    state: "permit", reason: decision.reason, synthetic: decision.synthetic, matrixId: decision.matrixId,
    generation: decision.generation, validUntil: decision.validUntil,
  });
}
