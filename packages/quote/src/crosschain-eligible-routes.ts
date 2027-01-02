import { boundQuoteAge } from "./crosschain-clock-offset.js";
import type { ClockSampleLimits, QuoteAgeEvidence, QuoteAgeUnknownReason } from "./crosschain-clock-offset.js";
import { scoreCrossChainRoutes } from "./crosschain-route-score.js";
import type { CrossChainRouteCandidate, RouteRefusal, ScoredRoute } from "./crosschain-route-score.js";
import { checkSolverCommitment } from "./crosschain-solver-commitment.js";
import type {
  SolverCommitment, SolverCommitmentField, SolverCommitmentResult, SolverCommitmentTerms, SolverSignatureVerifier,
} from "./crosschain-solver-commitment.js";
import { evaluateQuoteValidity } from "./crosschain-validity.js";
import type {
  QuoteValidityEvidence, QuoteValidityHeadroom, QuoteValidityLimit, QuoteValidityResult,
} from "./crosschain-validity.js";
import type { AssetIdentity, Unknown } from "./types.js";

/**
 * Rank only cross-chain routes that are valid, fresh and signed for by a solver.
 *
 * Four modules each answer one question about a route. This one asks all four about the same offer
 * at the same moment. An offer is ranked only if every answer is good. An unknown answer is not.
 *
 * The first check that fails decides, in this order:
 *
 *   route        `scoreCrossChainRoutes` refuses the candidate, or another offer has its `routeId`
 *   clock        a clock reading in the evidence is not the policy's `nowMs`
 *   validity     `evaluateQuoteValidity` is not "valid", or the limit itself is malformed
 *   age          `boundQuoteAge` is not "bounded", or the quote may be too old for the policy
 *   commitment   `checkSolverCommitment` is not "verified"
 *   binding      the solver signed for another route, asset or input, or for a smaller output
 *   route        the remaining offers do not all answer the same request
 *
 * Duplicate ids are found among all offers, before any other check. An expired copy of a route
 * thus refuses its fresh twin. Keeping one of them would mean guessing which is meant.
 *
 * The scorer sets the order. It ranks by the candidate's `minimumReceipt`, which the user is shown.
 * A solver may have signed for more. That does not lift its route.
 *
 * Pure: no network, clock, key, signing or stored state. The input is copied before the first check.
 * Each own field is read once. Inherited fields do not count.
 *
 * The order of the offers never matters. The verifier is asked in the order of the route ids. It
 * hears only about offers that passed every check before it.
 *
 * Bad data in one offer refuses that offer. A bad policy is a caller error. It throws, even without
 * offers. An error from the caller's own getter propagates unchanged.
 *
 * Not checked here: that the validity limit and the `quoteHash` belong to this candidate, and that
 * block evidence is recent. The caller builds an offer from one quote. The result holds for `nowMs`
 * only and is not a consent.
 */

export interface CrossChainRouteOffer {
  readonly candidate: CrossChainRouteCandidate;
  readonly validityLimit: QuoteValidityLimit;
  /** A "unix-ms" reading must be the policy's `nowMs`. */
  readonly validityEvidence: QuoteValidityEvidence | Unknown | null | undefined;
  /** Its `nowMs` must be the policy's. */
  readonly ageEvidence: QuoteAgeEvidence;
  /** The solver's message. Untrusted. */
  readonly commitment: SolverCommitment;
  /** The same terms as Bark's own quote states them. Never copy them from the solver's message. */
  readonly quoteTerms: SolverCommitmentTerms;
}

/** There is no default for any of these. */
export interface CrossChainRoutePolicy {
  /** The one clock of the whole selection, in Unix milliseconds. */
  readonly nowMs: number;
  readonly clockSampleLimits: ClockSampleLimits;
  /** Inclusive. A positive whole number, compared with the greatest age a quote can have. */
  readonly maxQuoteAgeMs: number;
  readonly verifySignature: SolverSignatureVerifier;
}

export type VerifiedSolverCommitment = Extract<SolverCommitmentResult, { readonly status: "verified" }>;

/** A scored route with the evidence that let it in. All of it holds at the policy's `nowMs` only. */
export interface EligibleRoute extends ScoredRoute {
  /** What was left of the validity limit. */
  readonly validityHeadroom: QuoteValidityHeadroom;
  /** The quote is at most this old. */
  readonly worstCaseAgeMs: number;
  /** A signed promise, at most "optimistic_prefunded". Its `terms` are the checked copy to use. */
  readonly commitment: VerifiedSolverCommitment;
}

/**
 * The check that refused an offer, and its reason.
 *
 * Reasons of the four modules are passed on unchanged. They are documented there. An unknown answer
 * thus stays apart from a bad one. `fields` names the parts at fault and is empty where none stands out.
 */
export type RouteIneligibility =
  | { readonly check: "route"; readonly reason: RouteRefusal["reason"]; readonly fields: RouteRefusal["fields"] }
  | {
    /** A missing reading is no mismatch. The validity or age check reports it as unknown. */
    readonly check: "clock"; readonly reason: "clock-mismatch";
    readonly fields: readonly ("validityEvidence" | "ageEvidence")[];
  }
  | {
    readonly check: "validity";
    readonly reason: "limit-malformed" | Exclude<QuoteValidityResult["reason"], "within-limit">;
    readonly fields: readonly [];
  }
  | { readonly check: "age"; readonly reason: "too-old" | QuoteAgeUnknownReason; readonly fields: readonly [] }
  | {
    readonly check: "commitment"; readonly reason: Exclude<SolverCommitmentResult["reason"], "signature-valid">;
    readonly fields: readonly SolverCommitmentField[];
  }
  | {
    /** The terms are signed and match Bark's quote. They do not cover this candidate. */
    readonly check: "binding"; readonly reason: "terms-mismatch";
    readonly fields: readonly ("routeId" | "input" | "output")[];
  };

/** `routeId` is null when the candidate has no usable one. */
export type IneligibleRoute = RouteIneligibility & { readonly routeId: string | null };

/** Frozen on every level. Each offer is in exactly one of the two lists. */
export interface EligibleRouteSelection {
  /** Best first. */
  readonly ranked: readonly EligibleRoute[];
  /** By `routeId` in code-unit order. Offers without a usable one come last. */
  readonly refused: readonly IneligibleRoute[];
}

/** offer > candidate > waterfall > fee > amount > asset. Nothing in an offer nests deeper. */
const OFFER_LEVELS = 6;
/** policy > clockSampleLimits. */
const POLICY_LEVELS = 2;

/**
 * A plain copy of caller data. It reads each own field once. All checks then see the same values,
 * whatever a getter or the verifier does. Objects below `levels` become undefined, so hostile depth
 * cannot exhaust the call stack.
 *
 * Hidden and symbol fields are kept, because some checks refuse a field that they do not know.
 * `fromEntries` defines fields and never assigns them. A field named `__proto__` is kept as well.
 */
function snapshot(value: unknown, levels: number): unknown {
  if (typeof value !== "object" || value === null) return value;
  if (levels === 0) return undefined;
  if (Array.isArray(value)) return Array.from(value, (item: unknown) => snapshot(item, levels - 1));
  return Object.fromEntries(Reflect.ownKeys(value).map(key => [key, snapshot(Reflect.get(value, key), levels - 1)]));
}

/** Anything that is no object becomes an offer without parts. The checks refuse a missing part. */
function copyOffer(offer: unknown): CrossChainRouteOffer {
  return { ...(snapshot(offer, OFFER_LEVELS) as CrossChainRouteOffer) };
}

function readPolicy(policy: unknown): CrossChainRoutePolicy {
  const { nowMs, clockSampleLimits, maxQuoteAgeMs, verifySignature } =
    { ...(snapshot(policy, POLICY_LEVELS) as CrossChainRoutePolicy) };
  // The age module owns both rules. It throws for a bad limit and names an unusable quote time first.
  const probe = boundQuoteAge({ samples: [], quoteSourceAtMs: nowMs, nowMs }, clockSampleLimits);
  if (probe.status === "unknown" && probe.reason === "quote-time-unknown") {
    throw new RangeError("cross-chain route policy nowMs must be whole Unix milliseconds, never seconds");
  }
  if (!Number.isSafeInteger(maxQuoteAgeMs) || maxQuoteAgeMs <= 0) {
    throw new RangeError("cross-chain route policy maxQuoteAgeMs must be a positive integer");
  }
  if (typeof verifySignature !== "function") {
    throw new TypeError("cross-chain route policy verifySignature must be a function");
  }
  return { nowMs, clockSampleLimits, maxQuoteAgeMs, verifySignature };
}

/** The evidence that was read at another time than `nowMs`. */
function otherClocks({ validityEvidence, ageEvidence }: CrossChainRouteOffer, nowMs: number) {
  const readings = {
    validityEvidence: typeof validityEvidence === "object" && validityEvidence?.kind === "unix-ms"
      ? validityEvidence.nowMs : undefined,
    ageEvidence: ageEvidence?.nowMs,
  };
  return (["validityEvidence", "ageEvidence"] as const)
    .filter(name => typeof readings[name] === "number" && readings[name] !== nowMs);
}

/** undefined for a malformed limit. Both arguments are plain copies, so nothing else can throw. */
function readValidity(offer: CrossChainRouteOffer): QuoteValidityResult | undefined {
  try {
    return evaluateQuoteValidity(offer.validityLimit, offer.validityEvidence);
  } catch {
    return undefined;
  }
}

function sameAsset(a: AssetIdentity, b: AssetIdentity): boolean {
  return a.chain === b.chain && a.assetId === b.assetId && a.decimals === b.decimals;
}

/** The signed terms that do not cover the candidate. The scorer has already accepted its shape. */
function uncoveredTerms(terms: SolverCommitmentTerms, candidate: CrossChainRouteCandidate) {
  const { routeId, input, minimumReceipt } = candidate;
  const covered = {
    routeId: terms.routeId === routeId,
    input: sameAsset(terms.input.asset, input.asset) && terms.input.units === input.units,
    output: sameAsset(terms.output.asset, minimumReceipt.asset) && terms.output.units >= minimumReceipt.units,
  };
  return (["routeId", "input", "output"] as const).filter(name => !covered[name]);
}

type Evidence = Omit<EligibleRoute, keyof ScoredRoute>;

/** Judge one offer whose candidate the scorer accepts and whose `routeId` is unique. */
function judge(offer: CrossChainRouteOffer, policy: CrossChainRoutePolicy): Evidence | RouteIneligibility {
  const { nowMs, clockSampleLimits, maxQuoteAgeMs, verifySignature } = policy;
  const mismatched = otherClocks(offer, nowMs);
  if (mismatched.length > 0) return { check: "clock", reason: "clock-mismatch", fields: mismatched };

  const validity = readValidity(offer);
  if (validity === undefined) return { check: "validity", reason: "limit-malformed", fields: [] };
  if (validity.status !== "valid") return { check: "validity", reason: validity.reason, fields: [] };

  const age = boundQuoteAge(offer.ageEvidence, clockSampleLimits);
  if (age.status !== "bounded") return { check: "age", reason: age.reason, fields: [] };
  if (age.worstCaseAgeMs > maxQuoteAgeMs) return { check: "age", reason: "too-old", fields: [] };

  const { candidate, quoteTerms } = offer;
  const commitment = checkSolverCommitment({ commitment: offer.commitment, quoteTerms, nowMs, verifySignature });
  if (commitment.status !== "verified") {
    return { check: "commitment", reason: commitment.reason, fields: commitment.fields };
  }
  const uncovered = uncoveredTerms(commitment.terms, candidate);
  if (uncovered.length > 0) return { check: "binding", reason: "terms-mismatch", fields: uncovered };
  return { validityHeadroom: validity.headroom, worstCaseAgeMs: age.worstCaseAgeMs, commitment };
}

/** By UTF-16 code unit, which no locale can change. null comes last. */
function compareIds(a: { readonly routeId: string | null }, b: { readonly routeId: string | null }): number {
  if (a.routeId === null || b.routeId === null) return Number(a.routeId === null) - Number(b.routeId === null);
  return a.routeId < b.routeId ? -1 : a.routeId > b.routeId ? 1 : 0;
}

/** Rank the offers that pass every check and refuse the rest. See the top of this file for the rules. */
export function selectEligibleCrossChainRoutes(
  offers: readonly CrossChainRouteOffer[], policy: CrossChainRoutePolicy,
): EligibleRouteSelection {
  const rules = readPolicy(policy);
  if (!Array.isArray(offers)) throw new TypeError("expected an array of cross-chain route offers");
  // Array.from also visits the holes of a sparse array. No offer can go missing. The scorer sees
  // each candidate alone here. It owns the rule for a usable id and every rule for one candidate.
  const known = Array.from(offers, copyOffer).map(offer => {
    const alone = scoreCrossChainRoutes([offer.candidate]);
    const [outcome] = [...alone.ranked, ...alone.refused];
    return { offer, outcome, routeId: outcome.routeId };
  }).sort(compareIds);

  const refused: IneligibleRoute[] = [];
  function refuse(routeId: string | null, why: RouteIneligibility): void {
    Object.freeze(why.fields);
    refused.push(Object.freeze({ routeId, ...why }));
  }
  const eligible: { readonly candidate: CrossChainRouteCandidate; readonly evidence: Evidence }[] = [];
  known.forEach(({ offer, outcome, routeId }, at) => {
    // Sorted by id, the holders of one id are neighbours.
    if (routeId !== null && (known[at - 1]?.routeId === routeId || known[at + 1]?.routeId === routeId)) {
      return refuse(routeId, { check: "route", reason: "duplicate-route", fields: ["routeId"] });
    }
    if ("reason" in outcome) return refuse(routeId, { check: "route", reason: outcome.reason, fields: outcome.fields });
    const verdict = judge(offer, rules);
    if ("check" in verdict) return refuse(routeId, verdict);
    eligible.push({ candidate: offer.candidate, evidence: verdict });
  });

  // Each candidate passed alone. Only a difference between their requests can refuse one now.
  const best = scoreCrossChainRoutes(eligible.map(({ candidate }) => candidate));
  for (const { routeId, reason, fields } of best.refused) refuse(routeId, { check: "route", reason, fields });
  refused.sort(compareIds);
  // Every ranked id is that of one eligible candidate. The signature checks cost more than this search.
  const ranked = best.ranked.map(route => {
    const { evidence } = eligible.find(({ candidate }) => candidate.routeId === route.routeId)!;
    return Object.freeze({ ...route, ...evidence });
  });
  return Object.freeze({ ranked: Object.freeze(ranked), refused: Object.freeze(refused) });
}
