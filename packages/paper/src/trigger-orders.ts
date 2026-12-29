/** Paper-only limit and stop triggers over supplied price observations.
 *
 * Pure evaluation: no clock, price feed, network, storage, signing, wallet or
 * execution path. A trigger that fires produces a simulated receipt carrying a
 * `PaperFill`; nothing here can place, sign or send a real order, and a paper
 * trigger is not a stop-loss or any other protection.
 *
 * Rules (each one is pinned by a test):
 * - Direction. A buy limit fires at or below its price, a sell limit at or
 *   above; a buy stop fires at or above its price, a sell stop at or below.
 * - Price ties. An observation exactly at the trigger price fires
 *   (`crossing: "at-trigger"`). Prices are compared exactly as fractions
 *   (cross-multiplied bigint), never as floats.
 * - Time ties. An observation timestamped exactly at the order's creation time
 *   counts; earlier ones are skipped. Two observations may not share a
 *   timestamp: the series must be strictly ascending or it is refused.
 * - Gaps. Nothing is assumed between two observations: no interpolated price
 *   and no fill at the trigger price. The first observation at or past the
 *   trigger decides, and the receipt uses that observation's price. When the
 *   price jumped past the trigger (`crossing: "beyond-trigger"`), a stop's
 *   receipt is worse than its trigger and `adverseQuoteUnits` says by how much;
 *   a limit's receipt is at or better than its trigger, as the observation
 *   showed. A long time hole before the deciding observation is reported as
 *   `previousObservedAtMs`, not hidden.
 * - Stale data. A trigger that crossed fires at the crossing observation,
 *   however old (replay of a fixed series; the first crossing is taken, never
 *   the best). "Not crossed" is only claimed when the latest usable
 *   observation is at most `maxObservationAgeMs` old at `atMs`; otherwise the
 *   result is `undecided: stale-price`. Missing evidence is never "not crossed".
 * - Unknown and unavailable entries carry no time: they never fire and never
 *   refresh freshness. An entry placed before an observation from before
 *   creation provably predates the order and is ignored; every other one
 *   counts. When no price was observed since creation, the counted entries stay
 *   distinct reasons: unavailable first, then unknown, else `no-price`.
 *   When a price was observed, a "not crossed" or stale answer still carries
 *   them as `unknownEntries` and `unavailableEntries`, and
 *   `missingSinceLastObservation` counts those after the latest usable
 *   observation, so a feed whose latest reading was missing is never hidden.
 * - Coverage. `longestGapMs` spans creation to `atMs`: the time before the first
 *   usable observation, between two of them, and after the latest one.
 * - Rounding is against the user: a buy rounds paid cents up, a sell rounds
 *   received cents down. A sell that rounds to 0 cents is rejected.
 * - Fees. Bark's fee is 0 bps. Venue, network and other costs are not
 *   modelled (`otherCosts: "not-modelled"`), which is not a claim that they are 0.
 */
import {
  type PaperAccountId, type PaperFill, type PaperObservation, type PaperOrder,
  type PaperOrderId, type PaperResult, type SimulatedResultsDisclosure,
} from "./types.js";
import { checkContext, checkOrder, identifier, nonempty, validTime } from "./validation.js";

/** Bark's fee on a simulated trigger receipt (zero-fee policy). */
export const PAPER_TRIGGER_BARK_FEE_BPS = 0 as const;

export interface PaperTrigger {
  readonly kind: "limit" | "stop";
  /** Exact fictional cents for the whole order quantity at the trigger price. */
  readonly quoteUnits: bigint;
}

/** A paper order that waits for a price condition. Not assignable to any live order type. */
export interface PaperTriggerOrder extends PaperOrder {
  readonly trigger: PaperTrigger;
}

/** One supplied price: `quoteUnits` fictional cents for `baseUnits` of the asset. */
export interface PaperPricePoint {
  readonly baseAssetId: string;
  readonly baseUnits: bigint;
  readonly quoteUnits: bigint;
  /** Unix milliseconds the price was observed at. */
  readonly observedAtMs: number;
  readonly source: string;
}

export type PaperPriceObservation = PaperObservation<PaperPricePoint>;

export interface PaperTriggerPolicy {
  /** Unix milliseconds of this evaluation; observations after it are refused. */
  readonly atMs: number;
  /** Largest age at `atMs` of the latest observation for a "not crossed" answer. */
  readonly maxObservationAgeMs: number;
}

export interface PaperTriggerReceipt extends PaperResult {
  readonly fill: PaperFill;
  readonly trigger: PaperTrigger;
  /** The first observation at or past the trigger. Its price is the fill price. */
  readonly observation: PaperPricePoint;
  /** Time of the usable observation before it, or null if it was the first. */
  readonly previousObservedAtMs: number | null;
  readonly crossing: "at-trigger" | "beyond-trigger";
  /** Cents worse for the user than the trigger price; negative means better. */
  readonly adverseQuoteUnits: bigint;
  readonly barkFeeBps: typeof PAPER_TRIGGER_BARK_FEE_BPS;
  readonly otherCosts: "not-modelled";
}

export interface PaperTriggerCoverage {
  readonly lastObservedAtMs: number;
  /** Longest time with no observation from creation to `atMs`; prices inside it are unknown. */
  readonly longestGapMs: number;
  /** Unknown entries not proven to predate the order (see the header). */
  readonly unknownEntries: number;
  /** Unavailable entries not proven to predate the order (see the header). */
  readonly unavailableEntries: number;
  /** Unknown or unavailable entries after the latest usable observation. */
  readonly missingSinceLastObservation: number;
}

export type PaperTriggerRefusal = "asset-mismatch" | "invalid-observation" | "not-ascending" | "future-observation";

export type PaperTriggerEvaluation = PaperResult & {
  readonly accountId: PaperAccountId;
  readonly orderId: PaperOrderId;
  readonly atMs: number;
} & (
  | { readonly status: "triggered"; readonly receipt: PaperTriggerReceipt }
  | ({ readonly status: "waiting"; readonly reason: "not-crossed" } & PaperTriggerCoverage)
  | ({ readonly status: "undecided"; readonly reason: "stale-price" } & PaperTriggerCoverage)
  | { readonly status: "undecided"; readonly reason: "unavailable-price" | "unknown-price" | "no-price" }
  | { readonly status: "rejected"; readonly reason: "rounds-to-zero"; readonly observation: PaperPricePoint }
  | { readonly status: "refused"; readonly reason: PaperTriggerRefusal; readonly position: number }
);

function checkTriggerOrder(order: PaperTriggerOrder): SimulatedResultsDisclosure {
  const disclosure = checkContext(order);
  checkOrder(order, disclosure.seed);
  const trigger = order.trigger;
  if (trigger == null || (trigger.kind !== "limit" && trigger.kind !== "stop") ||
      typeof trigger.quoteUnits !== "bigint" || trigger.quoteUnits <= 0n) {
    throw new TypeError("Invalid paper trigger order");
  }
  return disclosure;
}

function usablePoint(point: PaperPricePoint | null | undefined): point is PaperPricePoint {
  return point != null && identifier(point.baseAssetId) && nonempty(point.source) &&
    typeof point.baseUnits === "bigint" && point.baseUnits > 0n &&
    typeof point.quoteUnits === "bigint" && point.quoteUnits > 0n && validTime(point.observedAtMs);
}

/** -1, 0 or 1: the observed price against the trigger price, compared exactly. */
function comparePrice(order: PaperTriggerOrder, point: PaperPricePoint): -1 | 0 | 1 {
  const observed = point.quoteUnits * order.baseUnits;
  const trigger = order.trigger.quoteUnits * point.baseUnits;
  return observed < trigger ? -1 : observed > trigger ? 1 : 0;
}

/** Buy stops and sell limits fire at or above the trigger price; the other two at or below. */
function crosses(order: PaperTriggerOrder, cmp: -1 | 0 | 1): boolean {
  const upward = (order.side === "buy") === (order.trigger.kind === "stop");
  return upward ? cmp >= 0 : cmp <= 0;
}

/** Cents for the order's whole quantity at the observed price, rounded against the user. */
function quoteUnitsAt(order: PaperTriggerOrder, point: PaperPricePoint): bigint {
  const numerator = point.quoteUnits * order.baseUnits;
  return order.side === "buy"
    ? (numerator + point.baseUnits - 1n) / point.baseUnits
    : numerator / point.baseUnits;
}

/** Evaluate one paper trigger order against an ascending series of observations. */
export function evaluatePaperTrigger(
  order: PaperTriggerOrder,
  observations: readonly PaperPriceObservation[],
  policy: PaperTriggerPolicy,
): PaperTriggerEvaluation {
  const disclosure = checkTriggerOrder(order);
  if (policy == null || !validTime(policy.atMs) || policy.atMs < order.createdAtMs ||
      !Number.isSafeInteger(policy.maxObservationAgeMs) || policy.maxObservationAgeMs <= 0) {
    throw new TypeError("Invalid paper trigger policy");
  }
  if (!Array.isArray(observations)) throw new TypeError("Expected a list of paper price observations");
  const base = {
    mode: "paper" as const, disclosure,
    accountId: order.accountId, orderId: order.id, atMs: policy.atMs,
  };
  const refuse = (reason: PaperTriggerRefusal, position: number): PaperTriggerEvaluation =>
    ({ ...base, status: "refused", reason, position });

  // Read the whole series before deciding anything: a bad entry after the
  // crossing still refuses, so the answer never depends on where the bad entry sits.
  let lastTime = -1;
  for (let position = 0; position < observations.length; position += 1) {
    const entry = observations[position];
    if (entry?.status === "unknown") continue;
    if (entry?.status === "unavailable" && nonempty(entry.reason)) continue;
    if (entry?.status !== "observed" || !usablePoint(entry.value)) return refuse("invalid-observation", position);
    const point = entry.value;
    if (point.baseAssetId !== order.baseAssetId) return refuse("asset-mismatch", position);
    if (point.observedAtMs <= lastTime) return refuse("not-ascending", position);
    if (point.observedAtMs > policy.atMs) return refuse("future-observation", position);
    lastTime = point.observedAtMs;
  }

  let previous: number | null = null;
  let longestGapMs = 0;
  let unknownEntries = 0;
  let unavailableEntries = 0;
  let missingSinceLastObservation = 0;
  for (let position = 0; position < observations.length; position += 1) {
    const entry = observations[position]!;
    if (entry.status === "unknown") { unknownEntries += 1; missingSinceLastObservation += 1; continue; }
    if (entry.status === "unavailable") { unavailableEntries += 1; missingSinceLastObservation += 1; continue; }
    missingSinceLastObservation = 0;
    if (entry.value.observedAtMs < order.createdAtMs) {
      // Everything before an observation from before creation predates the order.
      unknownEntries = 0;
      unavailableEntries = 0;
      continue;
    }
    const point = entry.value;
    longestGapMs = Math.max(longestGapMs, point.observedAtMs - (previous ?? order.createdAtMs));
    const cmp = comparePrice(order, point);
    if (!crosses(order, cmp)) { previous = point.observedAtMs; continue; }
    const quoteUnits = quoteUnitsAt(order, point);
    if (quoteUnits <= 0n) return { ...base, status: "rejected", reason: "rounds-to-zero", observation: point };
    const filledAtMs = point.observedAtMs + disclosure.latencyModel.delayMs;
    if (!validTime(filledAtMs)) return refuse("invalid-observation", position);
    const fill: PaperFill = {
      mode: "paper", disclosure,
      id: `paper:fill:${order.id.slice("paper:order:".length)}`,
      orderId: order.id, accountId: order.accountId, quoteRequestId: order.quoteRequestId,
      baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits,
      quoteUnits, filledAtMs,
    };
    const adverseQuoteUnits = order.side === "buy"
      ? quoteUnits - order.trigger.quoteUnits
      : order.trigger.quoteUnits - quoteUnits;
    return {
      ...base, status: "triggered",
      receipt: {
        mode: "paper", disclosure, fill,
        trigger: { kind: order.trigger.kind, quoteUnits: order.trigger.quoteUnits },
        observation: { ...point },
        previousObservedAtMs: previous,
        crossing: cmp === 0 ? "at-trigger" : "beyond-trigger",
        adverseQuoteUnits,
        barkFeeBps: PAPER_TRIGGER_BARK_FEE_BPS,
        otherCosts: "not-modelled",
      },
    };
  }

  if (previous !== null) {
    const ageMs = policy.atMs - previous;
    const coverage: PaperTriggerCoverage = {
      lastObservedAtMs: previous, longestGapMs: Math.max(longestGapMs, ageMs),
      unknownEntries, unavailableEntries, missingSinceLastObservation,
    };
    return ageMs <= policy.maxObservationAgeMs
      ? { ...base, status: "waiting", reason: "not-crossed", ...coverage }
      : { ...base, status: "undecided", reason: "stale-price", ...coverage };
  }
  const reason = unavailableEntries > 0 ? "unavailable-price" : unknownEntries > 0 ? "unknown-price" : "no-price";
  return { ...base, status: "undecided", reason };
}
