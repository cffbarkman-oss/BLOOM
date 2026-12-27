import { checkAlert, type AlertEvent, type AlertRule } from "./alerts.js";
import type { Delivery } from "./delivery.js";
import { BoundedSeenSet, type SeenStats } from "./seen-set.js";

/**
 * A price crossing a line, once per real crossing.
 *
 * A user who asks to hear when a token goes above (or below) a price wants one notification when it
 * gets there, not a burst while the price hovers at the line. A plain edge trigger fires on every
 * wiggle across the threshold. This rule is a small state machine with hysteresis instead:
 *
 * - Armed: the rule may fire. A valid reading at or past the threshold fires it and disarms it.
 * - Disarmed: the rule stays quiet until a valid reading lands strictly beyond the re-arm level, on the
 *   far side of the hysteresis band, which arms it again. Hovering inside the band, or at the line,
 *   never re-fires.
 * - Unseeded: no valid reading yet. The first valid reading seeds the phase: on the near side of the
 *   threshold the rule starts armed; already at or past it, the rule starts disarmed, because the user
 *   asked to hear about a crossing and none has been seen. A seed never fires.
 *
 * The arithmetic is exact over bigint price units (the caller's integer price, for example quote
 * atomic units per whole token scaled to an integer; the rule and reading name the same unit):
 * - "above" fires at price >= threshold and re-arms when price * 10000 < threshold * (10000 - bandBps).
 * - "below" fires at price <= threshold and re-arms when price * 10000 > threshold * (10000 + bandBps).
 * Both comparisons are in integers, so no band is rounded. A band of 0 is allowed and exact: an "above"
 * rule fires at the threshold and re-arms one unit under it.
 *
 * Missing evidence is never a price. A stale or unavailable reading never fires and never re-arms; it
 * is reported per rule with its state, and the phase stays where it was. Readings for one rule must
 * arrive in strictly increasing time order; an older or same-time reading is rejected and changes
 * nothing. A reading in another unit is rejected rather than compared.
 *
 * As in the other alert rules, checkAlert supplies the source match, the channel check, the throttle and
 * first-touch, per rule id. A crossing held back by the throttle or first-touch keeps the rule armed,
 * so it fires on a later valid reading that is still past the threshold once the throttle allows; a
 * price that falls back first stays quiet. Repeated reading keys are dropped before any rule sees them,
 * using the same bounded seen-set. Nothing is sent: the result is delivery records with their evidence.
 *
 * A price alert is an observation. It is not a trade signal, an order, or protection against loss.
 */

const BPS = 10_000n;

/** 9999-12-31T23:59:59Z in Unix seconds. A present-day time in milliseconds is already far past it. */
const MAX_READING_TIME = 253_402_300_799;

export type PriceCrossDirection = "above" | "below";

/** How the host labels a reading: a usable price, a price too old to use, or no price at all. */
export type PriceReadingKind = "valid" | "stale" | "unavailable";

export type PriceCrossPhase = "unseeded" | "armed" | "disarmed";

export interface PriceCrossRule extends AlertRule {
  /** The line, in integer price units. Positive bigint. */
  threshold: bigint;
  direction: PriceCrossDirection;
  /** Hysteresis band in basis points of the threshold, integer within 0..9999. */
  bandBps: number;
  /** The price unit the threshold is written in. Readings in another unit are rejected. Nonempty. */
  unit: string;
}

export interface PriceReading {
  mint: string;
  /** Unix seconds, matching the alerts package convention. Nonnegative safe integer, refused past the year 9999. */
  at: number;
  state: PriceReadingKind;
  /**
   * Integer price units. Required (nonnegative bigint) for a valid reading, null for an unavailable
   * one. A stale reading may carry the old price for the report, or null; it is never used.
   */
  price: bigint | null;
  /** The unit of price. Nonempty. */
  unit: string;
  /** Where the reading came from, carried into the evidence and reports. Nonempty. */
  source: string;
}

export interface PriceCrossEvidence {
  state: "observed";
  source: string;
  observedAt: number;
  unit: string;
  /** Exact integers as decimal strings, so the record survives JSON. */
  price: string;
  threshold: string;
  direction: PriceCrossDirection;
  bandBps: number;
  /**
   * The exact re-arm level, threshold * (10000 -/+ bandBps) / 10000, as a decimal string with at most
   * four fraction digits. The rule re-arms only strictly beyond it.
   */
  rearmLevel: string;
  /** The valid reading that seeded or re-armed the rule, so the crossing is measured from it. */
  armedBy: { price: string; observedAt: number };
  /** The last valid reading before this one; readings in between were stale or unavailable. */
  previous: { price: string; observedAt: number };
}

export interface PriceCrossDelivery extends Delivery {
  kind: "price-cross";
  evidence: PriceCrossEvidence;
}

/**
 * What a reading did to one rule.
 * - fired: a crossing was delivered; the rule is now disarmed.
 * - held: a crossing was seen while armed but the throttle or first-touch held it back; still armed.
 * - seeded: the first valid reading set the phase; never fires.
 * - rearmed: the price went strictly beyond the re-arm level; the rule is armed again.
 * - waiting: a valid reading that neither crossed (armed) nor left the band (disarmed).
 * - stale, unavailable: the reading was not used; the phase is unchanged.
 * - out-of-order: the reading is not newer than the last one this rule accepted; nothing changed.
 * - unit-mismatch: the reading is in another unit; nothing changed.
 * - not-applicable: the rule does not watch this reading (another token, or no channel).
 */
export type PriceCrossStatus =
  | "fired" | "held" | "seeded" | "rearmed" | "waiting"
  | "stale" | "unavailable" | "out-of-order" | "unit-mismatch" | "not-applicable";

export interface PriceCrossRuleResult {
  ruleId: string;
  status: PriceCrossStatus;
  /** The rule's phase after this reading. */
  phase: PriceCrossPhase;
  reason: string;
}

export interface PriceCrossOutcome {
  key: string;
  /** A repeated reading key: evaluated zero times. */
  duplicate: boolean;
  deliveries: PriceCrossDelivery[];
  /** One result per rule, in rule order. Empty for a duplicate. */
  results: PriceCrossRuleResult[];
  /** Every result that did not fire, as in the other alert rules. */
  suppressed: Array<{ ruleId: string; reason: string }>;
}

export interface PriceCrossAlerts {
  /** Evaluate one reading against every rule. Throws on malformed input before any rule changes. */
  observe(reading: PriceReading, key: string): PriceCrossOutcome;
  /** The current phase of a rule; throws for an unknown rule id. */
  phase(ruleId: string): PriceCrossPhase;
  /** Reading-key dedupe memory, as in the engine. */
  seen(): SeenStats;
}

export interface PriceCrossAlertOptions {
  rules: PriceCrossRule[];
}

interface HeldReading {
  price: bigint;
  observedAt: number;
}

interface RuleMemory {
  phase: PriceCrossPhase;
  /** Time of the latest reading this rule accepted, of any kind. */
  lastAt?: number;
  /** The valid reading that seeded or re-armed the rule. */
  armedBy?: HeldReading;
  /** The latest valid reading. */
  lastValid?: HeldReading;
  lastFiredAt?: number;
  touched: boolean;
}

const readingKinds: readonly PriceReadingKind[] = ["valid", "stale", "unavailable"];

function nonempty(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function checkRule(rule: PriceCrossRule): void {
  if (!nonempty(rule.id)) throw new Error("alert rule id must be nonempty");
  if (rule.source.kind !== "token" || !nonempty(rule.source.mint)) throw new Error("price-cross rules watch one token");
  if (rule.minQuote !== undefined) throw new Error("price-cross rules take no quote threshold");
  if (typeof rule.threshold !== "bigint" || rule.threshold < 1n) throw new RangeError("threshold must be a positive bigint price");
  if (rule.direction !== "above" && rule.direction !== "below") throw new TypeError("direction must be above or below");
  if (!Number.isSafeInteger(rule.bandBps) || rule.bandBps < 0 || rule.bandBps > 9_999) {
    // A band of 10000 bps or more under an "above" line would put the re-arm level at or under zero.
    throw new RangeError("bandBps must be an integer within 0..9999");
  }
  if (!nonempty(rule.unit)) throw new TypeError("price unit must be nonempty");
  if (rule.throttleSeconds !== undefined && (!Number.isFinite(rule.throttleSeconds) || rule.throttleSeconds < 0)) {
    throw new RangeError("throttleSeconds must be finite and nonnegative");
  }
}

function checkReading(reading: PriceReading, key: string): void {
  if (typeof key !== "string" || key.length === 0) throw new TypeError("reading key must be nonempty");
  if (!nonempty(reading.mint)) throw new TypeError("reading mint must be nonempty");
  if (!Number.isSafeInteger(reading.at) || reading.at < 0) throw new RangeError("reading time must be a nonnegative integer");
  if (reading.at > MAX_READING_TIME) throw new RangeError("reading time is past the year 9999; expected Unix seconds");
  if (!readingKinds.includes(reading.state)) throw new TypeError("reading state must be valid, stale or unavailable");
  if (!nonempty(reading.unit)) throw new TypeError("reading unit must be nonempty");
  if (!nonempty(reading.source)) throw new TypeError("reading source must be nonempty");
  const { price } = reading;
  if (price !== null && (typeof price !== "bigint" || price < 0n)) throw new RangeError("price must be a nonnegative bigint or null");
  if (reading.state === "valid" && price === null) throw new TypeError("a valid reading needs a price");
  if (reading.state === "unavailable" && price !== null) throw new TypeError("an unavailable reading carries no price");
}

/** At or past the line, in the rule's direction. */
function crossed(rule: PriceCrossRule, price: bigint): boolean {
  return rule.direction === "above" ? price >= rule.threshold : price <= rule.threshold;
}

/** Strictly beyond the far edge of the band, so the rule may arm again. Exact integer comparison. */
function beyondBand(rule: PriceCrossRule, price: bigint): boolean {
  const band = BigInt(rule.bandBps);
  return rule.direction === "above"
    ? price * BPS < rule.threshold * (BPS - band)
    : price * BPS > rule.threshold * (BPS + band);
}

/** threshold * (10000 -/+ bandBps) / 10000 as an exact decimal string. */
export function priceCrossRearmLevel(rule: Pick<PriceCrossRule, "threshold" | "direction" | "bandBps">): string {
  const band = BigInt(rule.bandBps);
  const scaled = rule.threshold * (rule.direction === "above" ? BPS - band : BPS + band);
  const whole = (scaled / BPS).toString();
  const fraction = (scaled % BPS).toString().padStart(4, "0").replace(/0+$/u, "");
  return fraction.length === 0 ? whole : whole + "." + fraction;
}

function message(mint: string, evidence: PriceCrossEvidence): string {
  const rearmSide = evidence.direction === "above" ? "under" : "over";
  return mint + " price " + evidence.price + " " + evidence.unit + " is now " + (evidence.direction === "above" ? "at or above" : "at or below")
    + " the " + evidence.threshold + " line (" + evidence.source + ", observed " + new Date(evidence.observedAt * 1000).toISOString()
    + "; previous valid reading " + evidence.previous.price + " at " + new Date(evidence.previous.observedAt * 1000).toISOString()
    + "). This alert re-arms after the price goes " + rearmSide + " " + evidence.rearmLevel + "."
    + " A price alert is an observation, not a trade signal or protection against loss.";
}

/**
 * Create a price-cross alerter.
 *
 * State is per rule id, as in the engine: one rule's phase, throttle or first-touch marker never
 * silences another's.
 */
export function createPriceCrossAlerts(
  options: PriceCrossAlertOptions,
  seenReadings: BoundedSeenSet = new BoundedSeenSet(),
): PriceCrossAlerts {
  const rules = options.rules.map(rule => ({ ...rule, source: { ...rule.source }, channels: [...rule.channels] }));
  const memory: Record<string, RuleMemory> = Object.create(null);
  for (const rule of rules) {
    checkRule(rule);
    if (memory[rule.id] !== undefined) throw new Error("duplicate alert rule id");
    memory[rule.id] = { phase: "unseeded", touched: false };
  }

  return {
    seen: () => seenReadings.stats(),
    phase(ruleId: string): PriceCrossPhase {
      const own = memory[ruleId];
      if (own === undefined) throw new Error("unknown alert rule id");
      return own.phase;
    },
    observe(reading: PriceReading, key: string): PriceCrossOutcome {
      checkReading(reading, key);
      if (seenReadings.has(key)) return { key, duplicate: true, deliveries: [], results: [], suppressed: [] };
      seenReadings.add(key);

      const deliveries: PriceCrossDelivery[] = [];
      const results: PriceCrossRuleResult[] = [];
      const event: AlertEvent = { mint: reading.mint, quoteSize: 0n, at: reading.at };

      for (const rule of rules) {
        const own = memory[rule.id]!; // Created for every validated rule above.
        const report = (status: PriceCrossStatus, reason: string): void => {
          results.push({ ruleId: rule.id, status, phase: own.phase, reason });
        };

        const match = checkAlert(rule, event, undefined, () => false);
        if (!match.fire) { report("not-applicable", match.reason); continue; }
        if (reading.unit !== rule.unit) {
          report("unit-mismatch", "price unit " + reading.unit + " does not match the rule's " + rule.unit + "; not compared");
          continue;
        }
        if (own.lastAt !== undefined && reading.at <= own.lastAt) {
          report("out-of-order", "reading at " + String(reading.at) + " is not newer than the last accepted one at " + String(own.lastAt));
          continue;
        }
        own.lastAt = reading.at;

        if (reading.state !== "valid") {
          const carried = reading.price === null ? "" : " (carried price " + reading.price.toString() + " ignored)";
          report(reading.state, "price " + reading.state + " from " + reading.source + carried + "; never triggers or re-arms");
          continue;
        }
        const price = reading.price!; // checkReading: a valid reading has a price.
        const current: HeldReading = { price, observedAt: reading.at };
        const previous = own.lastValid;
        own.lastValid = current;

        if (own.phase === "unseeded") {
          own.armedBy = current;
          if (crossed(rule, price)) {
            own.phase = "disarmed";
            report("seeded", "baseline seeded at or past the line; waits for the price to leave the band before it can fire");
          } else {
            own.phase = "armed";
            report("seeded", "baseline seeded on the near side of the line; armed");
          }
          continue;
        }

        if (own.phase === "disarmed") {
          if (beyondBand(rule, price)) {
            own.phase = "armed";
            own.armedBy = current;
            report("rearmed", "price left the band beyond " + priceCrossRearmLevel(rule) + "; armed");
          } else {
            report("waiting", "disarmed; price has not left the band beyond " + priceCrossRearmLevel(rule));
          }
          continue;
        }

        // Armed. Leaving the band again changes nothing; only a crossing matters.
        if (!crossed(rule, price)) { report("waiting", "armed; price has not reached the line"); continue; }
        const verdict = checkAlert(rule, event, own.lastFiredAt, () => own.touched);
        if (!verdict.fire) { report("held", verdict.reason + "; still armed"); continue; }
        own.phase = "disarmed";
        own.lastFiredAt = reading.at;
        if (rule.firstTouchOnly === true) own.touched = true;

        const armedBy = own.armedBy!; // Set by the seed or the re-arm that armed the rule.
        const before = previous!; // An armed rule has seen at least its seeding reading.
        const evidence: PriceCrossEvidence = {
          state: "observed",
          source: reading.source,
          observedAt: reading.at,
          unit: rule.unit,
          price: price.toString(),
          threshold: rule.threshold.toString(),
          direction: rule.direction,
          bandBps: rule.bandBps,
          rearmLevel: priceCrossRearmLevel(rule),
          armedBy: { price: armedBy.price.toString(), observedAt: armedBy.observedAt },
          previous: { price: before.price.toString(), observedAt: before.observedAt },
        };
        deliveries.push({
          kind: "price-cross",
          ruleId: rule.id,
          mint: reading.mint,
          channels: [...rule.channels],
          message: message(reading.mint, evidence),
          at: reading.at,
          evidence,
        });
        report("fired", "crossed " + rule.direction + " the line; disarmed until the price leaves the band");
      }
      const suppressed = results.filter(result => result.status !== "fired").map(result => ({ ruleId: result.ruleId, reason: result.reason }));
      return { key, duplicate: false, deliveries, results, suppressed };
    },
  };
}
