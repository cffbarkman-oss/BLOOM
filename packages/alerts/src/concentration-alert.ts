import { checkAlert, type AlertEvent, type AlertRule } from "./alerts.js";
import type { Delivery } from "./delivery.js";
import { BoundedSeenSet, type SeenStats } from "./seen-set.js";

/**
 * Holder concentration crossing a threshold.
 *
 * The share of supply held by the largest N holders is a fact computed elsewhere (market-intel's
 * concentration report, a token page reader); this module only decides when a change in that fact is
 * worth a notification. It fires when the share crosses a threshold in either direction, so a holder
 * group that quietly accumulates past the line, or sells back under it, is reported once per crossing.
 *
 * The same throttle and first-touch predicate as the event engine applies (checkAlert), and nothing is
 * sent: the result is delivery records carrying their evidence, for the host to hand to channels.
 *
 * Three rules keep it honest:
 * - Missing or unavailable data is never "below the threshold". It leaves the baseline untouched and is
 *   reported as a suppression with its reason, so a reader outage cannot produce a reassuring alert.
 * - A crossing is measured against the side the user was last told about (or the first known side), not
 *   the last observation. A throttled crossing therefore fires once the throttle allows, if it still
 *   holds; a flap that returns to the told side before then stays quiet.
 * - Falling below the threshold is an observation, not a sign of safety, and the message says so.
 *
 * Shares are exact: basis points are floor(top * 10000 / supply) over bigint base units, and the
 * threshold is inclusive, so a share exactly at the threshold counts as above it.
 */

const BPS = 10_000n;

/** 9999-12-31T23:59:59Z in Unix seconds. A present-day time in milliseconds is already far past it. */
const MAX_OBSERVATION_TIME = 253_402_300_799;

export type ConcentrationIdentity = "owner" | "token-account" | "mixed" | "unknown";

export interface ConcentrationRule extends AlertRule {
  /** How many of the largest holders are summed. Positive integer. */
  topN: number;
  /** Inclusive threshold in basis points of the observation's supply, 1..10000. */
  thresholdBps: number;
}

export interface ConcentrationObservation {
  mint: string;
  /** Unix seconds, matching the alerts package convention. Refused past the year 9999. */
  at: number;
  /** How many holders topAmount sums. Must equal a rule's topN to be evaluated by it. */
  topN: number;
  /** Exact base units held by the top N holders; null when not observed. */
  topAmount: bigint | null;
  /** Exact base units used as the denominator (the caller's circulating supply); null when not observed. */
  supply: bigint | null;
  /** Where the numbers came from, carried into the evidence. Nonempty. */
  source: string;
  /** Whether holders are wallets or token accounts. Default "unknown". */
  identity?: ConcentrationIdentity;
  /** How to describe null amounts: not known yet, or the source could not answer. Default "unknown". */
  missing?: "unknown" | "unavailable";
}

export interface ConcentrationEvidence {
  state: "observed";
  source: string;
  observedAt: number;
  topN: number;
  /** Exact base units as decimal strings, so the record survives JSON. */
  topAmount: string;
  supply: string;
  /** floor(topAmount * 10000 / supply). */
  shareBps: number;
  thresholdBps: number;
  direction: "above" | "below";
  /** The observation behind the side last delivered, or the baseline when nothing was delivered yet. */
  previous: { shareBps: number; observedAt: number };
  identity: ConcentrationIdentity;
}

export interface ConcentrationDelivery extends Delivery {
  kind: "holder-concentration";
  evidence: ConcentrationEvidence;
}

export interface ConcentrationOutcome {
  key: string;
  /** A repeated observation key: evaluated zero times. */
  duplicate: boolean;
  deliveries: ConcentrationDelivery[];
  suppressed: Array<{ ruleId: string; reason: string }>;
}

export interface ConcentrationAlerts {
  /** Evaluate one observation against every rule. Throws on malformed input before any rule changes. */
  observe(observation: ConcentrationObservation, key: string): ConcentrationOutcome;
  /** Observation-key dedupe memory, as in the engine. */
  seen(): SeenStats;
}

export interface ConcentrationAlertOptions {
  rules: ConcentrationRule[];
}

interface RuleMemory {
  /** The side last delivered, or the first known side, and the observation behind it. */
  told?: { side: "above" | "below"; shareBps: number; observedAt: number };
  /** Time of the latest accepted (known) observation. */
  lastObservedAt?: number;
  lastFiredAt?: number;
  touched: boolean;
}

const identities: readonly ConcentrationIdentity[] = ["owner", "token-account", "mixed", "unknown"];

function checkRule(rule: ConcentrationRule): void {
  if (typeof rule.id !== "string" || rule.id.trim().length === 0) throw new Error("alert rule id must be nonempty");
  if (!Number.isSafeInteger(rule.topN) || rule.topN < 1) throw new RangeError("topN must be a positive integer");
  if (!Number.isSafeInteger(rule.thresholdBps) || rule.thresholdBps < 1 || rule.thresholdBps > 10_000) {
    throw new RangeError("thresholdBps must be an integer within 1..10000");
  }
  if (rule.minQuote !== undefined) throw new Error("concentration rules take no quote threshold");
  if (rule.throttleSeconds !== undefined && (!Number.isFinite(rule.throttleSeconds) || rule.throttleSeconds < 0)) {
    throw new RangeError("throttleSeconds must be finite and nonnegative");
  }
}

function checkObservation(observation: ConcentrationObservation): void {
  if (typeof observation.mint !== "string" || observation.mint.trim().length === 0) throw new TypeError("observation mint must be nonempty");
  if (!Number.isFinite(observation.at) || observation.at < 0) throw new RangeError("observation time must be finite and nonnegative");
  if (observation.at > MAX_OBSERVATION_TIME) throw new RangeError("observation time is past the year 9999; expected Unix seconds");
  if (!Number.isSafeInteger(observation.topN) || observation.topN < 1) throw new RangeError("observation topN must be a positive integer");
  if (typeof observation.source !== "string" || observation.source.trim().length === 0) throw new TypeError("observation source must be nonempty");
  if (observation.identity !== undefined && !identities.includes(observation.identity)) throw new TypeError("invalid holder identity");
  if (observation.missing !== undefined && observation.missing !== "unknown" && observation.missing !== "unavailable") {
    throw new TypeError("missing must be unknown or unavailable");
  }
  for (const amount of [observation.topAmount, observation.supply]) {
    if (amount !== null && (typeof amount !== "bigint" || amount < 0n)) throw new RangeError("amounts must be nonnegative bigint base units or null");
  }
  if (observation.topAmount !== null && observation.supply !== null && observation.topAmount > observation.supply) {
    throw new RangeError("top holder amount exceeds supply");
  }
}

function percent(bps: number): string {
  return String(Math.floor(bps / 100)) + "." + String(bps % 100).padStart(2, "0") + "%";
}

function message(mint: string, evidence: ConcentrationEvidence): string {
  const head = mint + " top " + String(evidence.topN) + " holders hold " + percent(evidence.shareBps) + " of supply, now "
    + evidence.direction + " the " + percent(evidence.thresholdBps) + " threshold (was " + percent(evidence.previous.shareBps)
    + "; " + evidence.source + ", observed " + new Date(evidence.observedAt * 1000).toISOString() + ")";
  const scope = evidence.identity === "owner" ? "" : " Holders measured as " + evidence.identity + ", not wallets.";
  const caveat = evidence.direction === "below" ? " Lower concentration is an observation, not a sign of safety." : "";
  return head + "." + scope + caveat;
}

/**
 * Create a concentration alerter.
 *
 * State is per rule id, as in the engine: one rule's crossing or throttle never silences another's.
 * Repeated observation keys are dropped before any rule sees them, using the same bounded seen-set.
 */
export function createConcentrationAlerts(
  options: ConcentrationAlertOptions,
  seenObservations: BoundedSeenSet = new BoundedSeenSet(),
): ConcentrationAlerts {
  const rules = options.rules.map(rule => ({ ...rule, source: { ...rule.source }, channels: [...rule.channels] }));
  const memory: Record<string, RuleMemory> = Object.create(null);
  for (const rule of rules) {
    checkRule(rule);
    if (memory[rule.id] !== undefined) throw new Error("duplicate alert rule id");
    memory[rule.id] = { touched: false };
  }

  return {
    seen: () => seenObservations.stats(),
    observe(observation: ConcentrationObservation, key: string): ConcentrationOutcome {
      if (typeof key !== "string" || key.length === 0) throw new TypeError("observation key must be nonempty");
      checkObservation(observation);
      if (seenObservations.has(key)) return { key, duplicate: true, deliveries: [], suppressed: [] };
      seenObservations.add(key);

      const deliveries: ConcentrationDelivery[] = [];
      const suppressed: Array<{ ruleId: string; reason: string }> = [];
      const event: AlertEvent = { mint: observation.mint, quoteSize: 0n, at: observation.at };
      const identity = observation.identity ?? "unknown";

      for (const rule of rules) {
        const own = memory[rule.id]!; // Created for every validated rule above.
        const quiet = (reason: string): void => { suppressed.push({ ruleId: rule.id, reason }); };

        const match = checkAlert(rule, event, undefined, () => false);
        if (!match.fire) { quiet(match.reason); continue; }
        if (observation.topN !== rule.topN) {
          quiet("observation measures top " + String(observation.topN) + ", rule watches top " + String(rule.topN));
          continue;
        }
        const { topAmount, supply } = observation;
        if (topAmount === null || supply === null) {
          quiet("concentration " + (observation.missing ?? "unknown") + ": " + (topAmount === null ? "top holder amount" : "supply") + " not observed");
          continue;
        }
        if (supply === 0n) { quiet("concentration unavailable: supply is zero"); continue; }
        if (own.lastObservedAt !== undefined && observation.at < own.lastObservedAt) {
          quiet("stale observation: older than the last accepted one");
          continue;
        }

        const shareBps = Number(topAmount * BPS / supply);
        const side = shareBps >= rule.thresholdBps ? "above" : "below";
        own.lastObservedAt = observation.at;
        const told = own.told;
        if (told === undefined) {
          own.told = { side, shareBps, observedAt: observation.at };
          quiet("baseline seeded " + side + " the threshold");
          continue;
        }
        if (side === told.side) { quiet("no crossing"); continue; }

        const verdict = checkAlert(rule, event, own.lastFiredAt, () => own.touched);
        if (!verdict.fire) { quiet(verdict.reason); continue; }
        own.told = { side, shareBps, observedAt: observation.at };
        own.lastFiredAt = observation.at;
        if (rule.firstTouchOnly === true) own.touched = true;

        const evidence: ConcentrationEvidence = {
          state: "observed",
          source: observation.source,
          observedAt: observation.at,
          topN: rule.topN,
          topAmount: topAmount.toString(),
          supply: supply.toString(),
          shareBps,
          thresholdBps: rule.thresholdBps,
          direction: side,
          previous: { shareBps: told.shareBps, observedAt: told.observedAt },
          identity,
        };
        deliveries.push({
          kind: "holder-concentration",
          ruleId: rule.id,
          mint: observation.mint,
          channels: [...rule.channels],
          message: message(observation.mint, evidence),
          at: observation.at,
          evidence,
        });
      }
      return { key, duplicate: false, deliveries, suppressed };
    },
  };
}
