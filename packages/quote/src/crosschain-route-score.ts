import type { AssetAmount, AssetIdentity, FeeAmount, FeeWaterfall, Unknown } from "./types.js";

/**
 * Rank cross-chain routes by what the user is guaranteed to receive, net of fees.
 *
 * Pure and deterministic: no network, clock, signing or execution. The order of the candidates
 * never changes the result. Every candidate comes back exactly once, ranked or refused, and the
 * whole result is a frozen copy that shares nothing with the input.
 *
 * Order of `ranked`, best first:
 *
 *   1. every cost known, before any cost unknown
 *   2. the higher `minimumReceipt`
 *   3. the lower `routeId`, by UTF-16 code unit, which no locale can change
 *
 * `minimumReceipt` is already net of every fee the route deducts. The fee amounts in `waterfall`
 * explain it. Subtracting them from it would charge the user twice, so nothing here does.
 *
 * `additionalDebits` come on top of the input, often in another asset. This module has no
 * prices, so these debits do not affect the order. Show them next to the receipt: with
 * them valued, the first route may not be the cheapest.
 *
 * Bark takes no fee from a route (owner decisions F1 and F2 of 8 Dec 2026). A candidate is
 * refused unless every Bark-controlled fee is known to be zero.
 *
 * Not checked here: whether a provider's numbers are true, still fresh or executable. A rank is
 * not a consent. A ranked route still needs a full disclosure.
 */

export interface CrossChainRouteCandidate {
  /** Names one route within a call. It breaks ties, so derive it from the route, not from a counter. */
  readonly routeId: string;
  /**
   * What the user asked for. The caller fills this in, never the route provider, and it is the
   * same on every candidate. It is the reference each provider's own figures are checked against.
   */
  readonly request: { readonly input: AssetAmount; readonly outputAsset: AssetIdentity };
  /** What the provider quotes as the amount it takes from the user, before `additionalDebits`. */
  readonly input: AssetAmount;
  /** The least the recipient is credited, after every fee that the route deducts. */
  readonly minimumReceipt: AssetAmount;
  /** Every fee category, for disclosure. A fee the provider does not report is "unknown", not 0. */
  readonly waterfall: FeeWaterfall;
  /** The fee that Bark asks the provider to collect for it, in basis points. */
  readonly integratorFeeBps: number | Unknown;
  /** Paid on top of `input`, such as source-chain gas. An empty list states that there are none. */
  readonly additionalDebits: readonly AssetAmount[] | Unknown;
}

type RouteField = keyof CrossChainRouteCandidate | keyof FeeWaterfall;

/**
 * Why a candidate is not ranked. The first reason that applies is given, in this order:
 *
 *   malformed               `routeId` is not usable text; the refusal then has a null `routeId`
 *   duplicate-route         another candidate has this `routeId`; every holder of it is refused,
 *                           because keeping one would depend on the input order
 *   bark-fee-nonzero        a Bark-controlled fee is charged, even one that rounds down to 0 units
 *   bark-fee-unknown        a Bark-controlled fee is not proven to be zero
 *   malformed               another field does not fit the contract
 *   input-asset-mismatch    the route takes another asset than the user asked to pay
 *   input-amount-mismatch   the route takes another amount, so its receipt is not comparable
 *   output-asset-mismatch   the route delivers another asset than the user asked for
 *   no-minimum-receipt      the route guarantees nothing
 *   request-mismatch        the remaining candidates do not all answer the same request; none of
 *                           them can be the reference, so all of them are refused
 */
export interface RouteRefusal {
  /** null when the candidate has no usable `routeId`. */
  readonly routeId: string | null;
  readonly reason:
    | "malformed" | "duplicate-route" | "bark-fee-nonzero" | "bark-fee-unknown"
    | "input-asset-mismatch" | "input-amount-mismatch" | "output-asset-mismatch"
    | "no-minimum-receipt" | "request-mismatch";
  /** The candidate fields and fee categories at fault, always in the same order. */
  readonly fields: readonly RouteField[];
}

export interface ScoredRoute {
  readonly routeId: string;
  /** As quoted. Nothing is subtracted from it. */
  readonly minimumReceipt: AssetAmount;
  /** True only when `unknownFees` is empty. */
  readonly costComplete: boolean;
  /** Costs without a known amount, by name. They are unknown to the reader too, never 0. */
  readonly unknownFees: readonly (keyof FeeWaterfall | "additionalDebits")[];
  /** As quoted: each in its own asset, not added up and not converted. */
  readonly additionalDebits: readonly AssetAmount[] | Unknown;
}

export interface RouteScoreResult {
  /** Best first. */
  readonly ranked: readonly ScoredRoute[];
  /** By `routeId` in code-unit order. Candidates without a usable one come last. */
  readonly refused: readonly RouteRefusal[];
}

const WATERFALL_BARK_FEES = Object.freeze(["service", "restrictedSupport"] as const);
type OtherFee = Exclude<keyof FeeWaterfall, typeof WATERFALL_BARK_FEES[number]>;
// Built from a record: a category added to FeeWaterfall fails to compile until it is placed here.
const OTHER_FEES = Object.freeze(Object.keys({
  creator: true, venueOrLp: true, provider: true, gas: true, bridge: true, spreadOrImpact: true, financing: true,
} satisfies Record<OtherFee, true>)) as readonly OtherFee[];
const FEE_NAMES: readonly PropertyKey[] = Object.freeze([...WATERFALL_BARK_FEES, ...OTHER_FEES]);

// The readers below turn provider data into frozen copies. They read each field only once, so a
// getter cannot answer differently between check and use. They return undefined for data that does
// not fit the contract. An error thrown by a getter or another part of the caller propagates.

function field(container: unknown, key: string): unknown {
  return typeof container === "object" && container !== null ? Reflect.get(container, key) : undefined;
}

function readText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function readUnits(value: unknown): bigint | undefined {
  return typeof value === "bigint" && value >= 0n ? value : undefined;
}

/** Extra fields such as a ticker are dropped, so they can never take part in a match. */
function readAsset(value: unknown): AssetIdentity | undefined {
  const chain = readText(field(value, "chain"));
  const assetId = readText(field(value, "assetId"));
  const decimals = field(value, "decimals");
  if (chain === undefined || assetId === undefined) return undefined;
  if (typeof decimals !== "number" || !Number.isSafeInteger(decimals) || decimals < 0) return undefined;
  return Object.freeze({ chain, assetId, decimals });
}

function readAmount(value: unknown): AssetAmount | undefined {
  const asset = readAsset(field(value, "asset"));
  const units = readUnits(field(value, "units"));
  return asset === undefined || units === undefined ? undefined : Object.freeze({ asset, units });
}

function readFee(value: unknown): FeeAmount | undefined {
  if (value === "unknown") return value;
  const amount = readAmount(field(value, "amount"));
  const exact = field(value, "exactUnits");
  if (amount === undefined) return undefined;
  if (exact === "unknown") return { amount, exactUnits: exact };
  const numerator = readUnits(field(exact, "numerator"));
  const denominator = readUnits(field(exact, "denominator"));
  if (numerator === undefined || denominator === undefined || denominator === 0n) return undefined;
  return { amount, exactUnits: { numerator, denominator } };
}

function readDebits(value: unknown): readonly AssetAmount[] | Unknown | undefined {
  if (value === "unknown") return value;
  if (!Array.isArray(value)) return undefined;
  const debits: AssetAmount[] = [];
  // Unlike forEach, this loop also visits the holes of a sparse array, and they are refused.
  for (const entry of value) {
    const debit = readAmount(entry);
    if (debit === undefined) return undefined;
    debits.push(debit);
  }
  return Object.freeze(debits);
}

function readRequest(value: unknown): CrossChainRouteCandidate["request"] | undefined {
  const input = readAmount(field(value, "input"));
  const outputAsset = readAsset(field(value, "outputAsset"));
  return input === undefined || outputAsset === undefined ? undefined : { input, outputAsset };
}

type BarkFeeVerdict = "zero" | "bark-fee-nonzero" | "bark-fee-unknown";

/**
 * Zero must hold before rounding. A charge of 0 units with a positive exact fraction is a fee that
 * rounds down at this size, and one with an unknown fraction may be, so neither is a known zero.
 */
function judgeBarkFee(fee: FeeAmount | undefined): BarkFeeVerdict {
  if (fee === undefined || fee === "unknown") return "bark-fee-unknown";
  if (fee.amount.units > 0n) return "bark-fee-nonzero";
  if (fee.exactUnits === "unknown") return "bark-fee-unknown";
  return fee.exactUnits.numerator > 0n ? "bark-fee-nonzero" : "zero";
}

function judgeBarkBps(bps: unknown): BarkFeeVerdict {
  if (!Number.isFinite(bps)) return "bark-fee-unknown"; // Also false for anything but a number.
  return bps === 0 ? "zero" : "bark-fee-nonzero";
}

/** Chain, id and decimals, compared exactly. Canonical address form is the caller's duty. */
function sameAsset(a: AssetIdentity, b: AssetIdentity): boolean {
  return a.chain === b.chain && a.assetId === b.assetId && a.decimals === b.decimals;
}

function sameRequest(a: CrossChainRouteCandidate["request"], b: CrossChainRouteCandidate["request"]): boolean {
  return sameAsset(a.input.asset, b.input.asset) && a.input.units === b.input.units &&
    sameAsset(a.outputAsset, b.outputAsset);
}

/** The `<` operator compares strings by UTF-16 code unit. `localeCompare` depends on the host. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareScored(a: ScoredRoute, b: ScoredRoute): number {
  if (a.costComplete !== b.costComplete) return a.costComplete ? -1 : 1;
  if (a.minimumReceipt.units !== b.minimumReceipt.units) return a.minimumReceipt.units > b.minimumReceipt.units ? -1 : 1;
  return compareText(a.routeId, b.routeId);
}

/** Refusals that tie here are equal in content: duplicates of one id, or candidates without one. */
function compareRefused(a: RouteRefusal, b: RouteRefusal): number {
  if (a.routeId === null || b.routeId === null) return Number(a.routeId === null) - Number(b.routeId === null);
  return compareText(a.routeId, b.routeId);
}

function refusal(routeId: string | null, reason: RouteRefusal["reason"], ...fields: RouteField[]): RouteRefusal {
  return Object.freeze({ routeId, reason, fields: Object.freeze(fields) });
}

interface Scorable {
  readonly request: CrossChainRouteCandidate["request"];
  readonly route: ScoredRoute;
}

/** Judge one candidate on its own. Its `routeId` is already known to be unique. */
function assess(routeId: string, candidate: unknown): Scorable | RouteRefusal {
  const waterfall = field(candidate, "waterfall");
  const barkFees = [
    ...WATERFALL_BARK_FEES.map(name => ({ name, verdict: judgeBarkFee(readFee(field(waterfall, name))) })),
    { name: "integratorFeeBps" as const, verdict: judgeBarkBps(field(candidate, "integratorFeeBps")) },
  ];
  for (const reason of ["bark-fee-nonzero", "bark-fee-unknown"] as const) {
    const atFault = barkFees.filter(({ verdict }) => verdict === reason).map(({ name }) => name);
    if (atFault.length > 0) return refusal(routeId, reason, ...atFault);
  }

  const malformed: RouteField[] = [];
  function need<T>(name: RouteField, value: T | undefined): T {
    if (value === undefined) malformed.push(name);
    return value as T; // Not used while anything is malformed: that returns below.
  }
  const request = need("request", readRequest(field(candidate, "request")));
  const input = need("input", readAmount(field(candidate, "input")));
  const minimumReceipt = need("minimumReceipt", readAmount(field(candidate, "minimumReceipt")));
  const fees = OTHER_FEES.map(name => ({ name, fee: need(name, readFee(field(waterfall, name))) }));
  const additionalDebits = need("additionalDebits", readDebits(field(candidate, "additionalDebits")));
  // A category this scorer does not know is a cost that would vanish from the result, so it refuses.
  // The waterfall is an object here: its Bark fees were read as known zeros above.
  if (Reflect.ownKeys(waterfall as object).some(key => !FEE_NAMES.includes(key))) malformed.push("waterfall");
  if (malformed.length > 0) return refusal(routeId, "malformed", ...malformed);

  if (!sameAsset(input.asset, request.input.asset)) return refusal(routeId, "input-asset-mismatch", "input");
  if (input.units !== request.input.units) return refusal(routeId, "input-amount-mismatch", "input");
  if (!sameAsset(minimumReceipt.asset, request.outputAsset)) {
    return refusal(routeId, "output-asset-mismatch", "minimumReceipt");
  }
  if (minimumReceipt.units === 0n) return refusal(routeId, "no-minimum-receipt", "minimumReceipt");

  // A fee with a known charge and an unknown exact fraction counts as known: the charge is what is paid.
  const unknownFees: ScoredRoute["unknownFees"][number][] =
    fees.filter(({ fee }) => fee === "unknown").map(({ name }) => name);
  if (additionalDebits === "unknown") unknownFees.push("additionalDebits");
  return {
    request,
    route: Object.freeze({
      routeId, minimumReceipt, costComplete: unknownFees.length === 0,
      unknownFees: Object.freeze(unknownFees), additionalDebits,
    }),
  };
}

/** Rank the routes that can be compared and refuse the rest. See the top of this file for the rules. */
export function scoreCrossChainRoutes(candidates: readonly CrossChainRouteCandidate[]): RouteScoreResult {
  if (!Array.isArray(candidates)) throw new TypeError("expected an array of route candidates");
  const refused: RouteRefusal[] = [];
  const named: { readonly routeId: string; readonly candidate: unknown }[] = [];
  for (const candidate of candidates as readonly unknown[]) {
    const routeId = readText(field(candidate, "routeId"));
    if (routeId === undefined) refused.push(refusal(null, "malformed", "routeId"));
    else named.push({ routeId, candidate });
  }

  // Sorted by id, the holders of one id are neighbours.
  named.sort((a, b) => compareText(a.routeId, b.routeId));
  const scorable: Scorable[] = [];
  named.forEach(({ routeId, candidate }, at) => {
    if (named[at - 1]?.routeId === routeId || named[at + 1]?.routeId === routeId) {
      refused.push(refusal(routeId, "duplicate-route", "routeId"));
      return;
    }
    const outcome = assess(routeId, candidate);
    if ("reason" in outcome) refused.push(outcome);
    else scorable.push(outcome);
  });

  // Equality is transitive, so any candidate can stand for the others in this comparison.
  const comparable = scorable.every(({ request }) => sameRequest(request, scorable[0].request));
  const ranked = comparable ? scorable.map(({ route }) => route).sort(compareScored) : [];
  if (!comparable) {
    for (const { route } of scorable) refused.push(refusal(route.routeId, "request-mismatch", "request"));
  }
  refused.sort(compareRefused);
  return Object.freeze({ ranked: Object.freeze(ranked), refused: Object.freeze(refused) });
}
