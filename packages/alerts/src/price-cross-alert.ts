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
 * Readings from a chain. Several trades can share one second, and a trade price is a ratio. So a reading may
 * also carry a price denominator and its chain position. The position then decides the order, not
 * the time. Inside one slot the order of two transactions is often unknown. A reading changes the phase
 * only if it provably comes after the reading that set it. So once a rule is seeded, transactions of one
 * trade each and of unknown position give the same phase and the same number of alerts in any order.
 *
 * Rounding. The sizes of a trade are whole units. In a trade of a few units the rounding can move the price
 * further than the market ever does. So a reading may carry the range of exact prices that its rounding allows.
 * If that range reaches from beyond the re-arm level to the line, the reading proves neither side. Each rule
 * then reports it as waiting and keeps its phase, last valid price and throttle. The tolerance is the band that
 * the user chose. A band of 0 asks for no tolerance, so such a rule takes every price as exact.
 *
 * `memory()` returns what the rules must remember across a restart, and the `memory` option puts it back.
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

/** Where in the chain a reading was observed. The fields are those of the event envelope of @bark/stream. */
export interface PriceReadingPosition {
  slot: number;
  /** Position of the transaction in its block. Absent means unknown. */
  transactionIndex?: number;
  signature: string;
  /** The program whose events `index` counts inside the transaction. */
  source: string;
  index: number;
}

/** An exact price, `price / denominator`. */
export interface PriceRatio {
  price: bigint;
  denominator: bigint;
}

/** The lowest and the highest exact price that a reading can stand for. Both ends belong to the range. */
export interface PriceReadingRange {
  lowest: PriceRatio;
  /** Null when there is no upper end. */
  highest: PriceRatio | null;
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
  /** The price is `price / priceDenominator`, compared exactly. Positive; absent means 1. */
  priceDenominator?: bigint;
  /** What the rounding behind the price allows. It must contain the price. Absent means that the price is exact. */
  range?: PriceReadingRange;
  /** Orders readings of one token more finely than `at`. Give it on every reading of a token or on none. */
  position?: PriceReadingPosition;
  /** The unit of price. Nonempty. */
  unit: string;
  /** Where the reading came from, carried into the evidence and reports. Nonempty. */
  source: string;
}

/** One earlier price in the evidence. */
export interface PriceCrossObserved {
  price: string;
  /** Present when the price is not a whole number of units: the exact price is `price / priceDenominator`. */
  priceDenominator?: string;
  observedAt: number;
}

export interface PriceCrossEvidence {
  state: "observed";
  source: string;
  observedAt: number;
  unit: string;
  /** Exact integers as decimal strings, so the record survives JSON. */
  price: string;
  /** As in PriceCrossObserved. */
  priceDenominator?: string;
  threshold: string;
  direction: PriceCrossDirection;
  bandBps: number;
  /**
   * The exact re-arm level, threshold * (10000 -/+ bandBps) / 10000, as a decimal string with at most
   * four fraction digits. The rule re-arms only strictly beyond it.
   */
  rearmLevel: string;
  /** The valid reading that seeded or re-armed the rule, so the crossing is measured from it. */
  armedBy: PriceCrossObserved;
  /**
   * The last valid reading before this one; readings in between were stale, unavailable or too small.
   * If its order in the chain is unproven, this repeats `armedBy`.
   */
  previous: PriceCrossObserved;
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
 * - waiting: a valid reading that neither crossed (armed) nor left the band (disarmed), that is not proven
 *   to come after the reading that set the phase, or whose range covers the whole band (in any phase).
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
  /** A repeated reading key: evaluated zero times. Never set for a reading with a position. */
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
  /** What every rule must remember across a restart, in rule order. It survives JSON. */
  memory(): PriceCrossMemory[];
}

/** An exact price that a rule remembers, with the place it came from. */
export interface PriceCrossRemembered {
  price: string;
  priceDenominator: string;
  observedAt: number;
  position: PriceReadingPosition | null;
}

/** What one rule remembers. Null means that there is none yet. */
export interface PriceCrossMemory {
  ruleId: string;
  /** The line this belongs to. A rule whose line has changed since then starts again, unseeded. */
  line: string;
  phase: PriceCrossPhase;
  lastAt: number | null;
  lastPosition: PriceReadingPosition | null;
  /** The position of the reading that set the phase. */
  turnedAt: PriceReadingPosition | null;
  armedBy: PriceCrossRemembered | null;
  lastValid: PriceCrossRemembered | null;
  lastFiredAt: number | null;
  touched: boolean;
}

export interface PriceCrossAlertOptions {
  rules: PriceCrossRule[];
  /** From `memory()` of an earlier run. Malformed memory throws. What belongs to no rule here is left out. */
  memory?: readonly PriceCrossMemory[];
}

interface HeldReading extends PriceRatio {
  observedAt: number;
  position: PriceReadingPosition | null;
}

interface RuleMemory {
  phase: PriceCrossPhase;
  /** Time of the latest reading this rule accepted, of any kind. */
  lastAt?: number;
  /** Its position, if it had one. */
  lastPosition?: PriceReadingPosition | null;
  /** The position of the reading that set the phase, if it had one. */
  turnedAt?: PriceReadingPosition | null;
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

function ratioOf(value: unknown): PriceRatio | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { price, denominator } = value as Record<keyof PriceRatio, unknown>;
  return typeof price === "bigint" && price >= 0n && typeof denominator === "bigint" && denominator >= 1n ? { price, denominator } : undefined;
}

/** The caller's range as an own copy. A missing upper end is malformed; only null says that there is none. */
function checkedRange(value: unknown, price: bigint | null, denominator: bigint): PriceReadingRange {
  if (price === null || typeof value !== "object" || value === null) throw new TypeError("a price range must be an object beside a price");
  const { lowest, highest } = value as Record<keyof PriceReadingRange, unknown>;
  const low = ratioOf(lowest), high = highest === null ? null : ratioOf(highest);
  if (low === undefined || high === undefined) throw new RangeError("a price range needs a nonnegative bigint over a positive bigint at each end");
  if (low.price * denominator > price * low.denominator || (high !== null && high.price * denominator < price * high.denominator)) {
    throw new RangeError("a price range must contain its price");
  }
  return { lowest: low, highest: high };
}

/** Returns an own copy of the reading. Each field is read once, so the rules use exactly what was checked. */
function checkReading(given: PriceReading, key: string): PriceReading {
  const { mint, at, state, price, priceDenominator, range, position, unit, source } = given;
  const reading: PriceReading = { mint, at, state, price, priceDenominator, position, unit, source };
  if (typeof key !== "string" || key.length === 0) throw new TypeError("reading key must be nonempty");
  if (!nonempty(reading.mint)) throw new TypeError("reading mint must be nonempty");
  if (!Number.isSafeInteger(reading.at) || reading.at < 0) throw new RangeError("reading time must be a nonnegative integer");
  if (reading.at > MAX_READING_TIME) throw new RangeError("reading time is past the year 9999; expected Unix seconds");
  if (!readingKinds.includes(reading.state)) throw new TypeError("reading state must be valid, stale or unavailable");
  if (!nonempty(reading.unit)) throw new TypeError("reading unit must be nonempty");
  if (!nonempty(reading.source)) throw new TypeError("reading source must be nonempty");
  if (price !== null && (typeof price !== "bigint" || price < 0n)) throw new RangeError("price must be a nonnegative bigint or null");
  if (reading.state === "valid" && price === null) throw new TypeError("a valid reading needs a price");
  if (reading.state === "unavailable" && price !== null) throw new TypeError("an unavailable reading carries no price");
  if (priceDenominator !== undefined && (price === null || typeof priceDenominator !== "bigint" || priceDenominator < 1n)) {
    throw new RangeError("a price denominator must be a positive bigint beside a price");
  }
  if (position !== undefined && !isPosition(position)) throw new TypeError("reading position is malformed");
  if (range !== undefined) reading.range = checkedRange(range, price, priceDenominator ?? 1n);
  return reading;
}

function isOrdinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPosition(value: unknown): value is PriceReadingPosition {
  if (typeof value !== "object" || value === null) return false;
  const { slot, transactionIndex, signature, source, index } = value as Record<keyof PriceReadingPosition, unknown>;
  return isOrdinal(slot) && isOrdinal(index) && (transactionIndex === undefined || isOrdinal(transactionIndex))
    && nonempty(signature) && nonempty(source);
}

function copyPosition({ slot, transactionIndex, signature, source, index }: PriceReadingPosition): PriceReadingPosition {
  return { slot, ...(transactionIndex === undefined ? {} : { transactionIndex }), signature, source, index };
}

/** How `a` lies in the chain relative to `b`. Unproven: in one slot, and the block position of one is unknown. */
function chainOrder(a: PriceReadingPosition, b: PriceReadingPosition): "before" | "same" | "after" | "unproven" {
  const by = (x: number, y: number) => x < y ? "before" : x > y ? "after" : "same";
  if (a.slot !== b.slot) return by(a.slot, b.slot);
  // Each program counts its own events, so two programs in one transaction have no common order.
  if (a.signature === b.signature) return a.source === b.source ? by(a.index, b.index) : "unproven";
  const { transactionIndex: x } = a, { transactionIndex: y } = b;
  return x === undefined || y === undefined || x === y ? "unproven" : by(x, y);
}

/** Readings without a position are already ordered by time here. */
function provenAfter(a: PriceReadingPosition | null, b: PriceReadingPosition | null | undefined): boolean {
  return a === null || b === null || b === undefined || chainOrder(a, b) === "after";
}

/** The reading's price in lowest terms, so equal prices look equal in the evidence. */
function heldReading(reading: PriceReading, price: bigint): HeldReading {
  const denominator = reading.priceDenominator ?? 1n;
  let divisor = price, rest = denominator;
  while (rest !== 0n) [divisor, rest] = [rest, divisor % rest];
  return { price: price / divisor, denominator: denominator / divisor, observedAt: reading.at,
    position: reading.position === undefined ? null : copyPosition(reading.position) };
}

/** At or past the line, in the rule's direction. */
function crossed(rule: PriceCrossRule, { price, denominator }: PriceRatio): boolean {
  const line = rule.threshold * denominator;
  return rule.direction === "above" ? price >= line : price <= line;
}

/** Strictly beyond the far edge of the band, so the rule may arm again. Exact integer comparison. */
function beyondBand(rule: PriceCrossRule, { price, denominator }: PriceRatio): boolean {
  const band = BigInt(rule.bandBps), line = rule.threshold * denominator;
  return rule.direction === "above"
    ? price * BPS < line * (BPS - band)
    : price * BPS > line * (BPS + band);
}

/** The range holds a price beyond the band and one at or past the line, so it proves neither side. */
function coversBand(rule: PriceCrossRule, range: PriceReadingRange | undefined): boolean {
  if (range === undefined || rule.bandBps === 0) return false;
  const { lowest, highest } = range;
  return rule.direction === "above"
    ? beyondBand(rule, lowest) && (highest === null || crossed(rule, highest))
    : crossed(rule, lowest) && (highest === null || beyondBand(rule, highest));
}

function observed({ price, denominator, observedAt }: HeldReading): PriceCrossObserved {
  return { price: price.toString(), ...(denominator === 1n ? {} : { priceDenominator: denominator.toString() }), observedAt };
}

/** For a message: exact, or cut after six decimals and then marked as such. The evidence has the exact ratio. */
function shown({ price, priceDenominator }: Pick<PriceCrossObserved, "price" | "priceDenominator">): string {
  if (priceDenominator === undefined) return price;
  const denominator = BigInt(priceDenominator), scaled = BigInt(price) * 1_000_000n;
  const digits = (scaled / denominator).toString().padStart(7, "0");
  const text = (digits.slice(0, -6) + "." + digits.slice(-6)).replace(/\.?0+$/u, "");
  return scaled % denominator === 0n ? text : "about " + text;
}

// ---------------------------------------------------------------- memory across a restart

const digitsPattern = /^(0|[1-9][0-9]{0,199})$/u;

function lineOf(rule: PriceCrossRule): string {
  const { source, direction, threshold, bandBps, unit } = rule;
  return JSON.stringify([source.kind === "token" ? source.mint : null, direction, threshold.toString(), bandBps, unit]);
}

function remember(held: HeldReading | undefined): PriceCrossRemembered | null {
  return held === undefined ? null : { price: held.price.toString(), priceDenominator: held.denominator.toString(),
    observedAt: held.observedAt, position: held.position === null ? null : copyPosition(held.position) };
}

function malformedMemory(): never {
  throw new TypeError("price-cross memory is malformed; the alerts cannot tell what they already sent");
}

function isTime(value: unknown): value is number {
  return isOrdinal(value) && value <= MAX_READING_TIME;
}

function restoredPosition(value: unknown): PriceReadingPosition | null {
  return value === null ? null : isPosition(value) ? copyPosition(value) : malformedMemory();
}

function restoredReading(value: PriceCrossRemembered | null): HeldReading | undefined {
  if (value === null) return undefined;
  if (typeof value !== "object") return malformedMemory();
  const { price, priceDenominator, observedAt, position } = value;
  if (typeof price !== "string" || !digitsPattern.test(price) || typeof priceDenominator !== "string" ||
      !digitsPattern.test(priceDenominator) || priceDenominator === "0" || !isTime(observedAt)) return malformedMemory();
  return { price: BigInt(price), denominator: BigInt(priceDenominator), observedAt, position: restoredPosition(position) };
}

/** Undefined for a rule whose line has changed. */
function restoredRule(rule: PriceCrossRule, value: PriceCrossMemory): RuleMemory | undefined {
  const { line, phase, lastAt, lastPosition, turnedAt, armedBy, lastValid, lastFiredAt, touched } = value;
  if (typeof line !== "string" || typeof touched !== "boolean" || (lastAt !== null && !isTime(lastAt)) ||
      (lastFiredAt !== null && !isTime(lastFiredAt)) || !["unseeded", "armed", "disarmed"].includes(phase)) return malformedMemory();
  const own: RuleMemory = { phase, touched, lastPosition: restoredPosition(lastPosition), turnedAt: restoredPosition(turnedAt),
    armedBy: restoredReading(armedBy), lastValid: restoredReading(lastValid),
    ...(lastAt === null ? {} : { lastAt }), ...(lastFiredAt === null ? {} : { lastFiredAt }) };
  const seeded = phase !== "unseeded";
  if ((own.armedBy !== undefined) !== seeded || (own.lastValid !== undefined) !== seeded || (seeded && lastAt === null)) return malformedMemory();
  return line === lineOf(rule) ? own : undefined;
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
  return mint + " price " + shown(evidence) + " " + evidence.unit + " is now " + (evidence.direction === "above" ? "at or above" : "at or below")
    + " the " + evidence.threshold + " line (" + evidence.source + ", observed " + new Date(evidence.observedAt * 1000).toISOString()
    + "; previous valid reading " + shown(evidence.previous) + " at " + new Date(evidence.previous.observedAt * 1000).toISOString()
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
  if (options.memory !== undefined) {
    const restored: Record<string, true> = Object.create(null);
    for (const entry of options.memory) {
      if (typeof entry !== "object" || entry === null || typeof entry.ruleId !== "string" || restored[entry.ruleId]) malformedMemory();
      restored[entry.ruleId] = true;
      const rule = rules.find(candidate => candidate.id === entry.ruleId);
      if (rule !== undefined) memory[rule.id] = restoredRule(rule, entry) ?? memory[rule.id]!;
    }
  }

  return {
    seen: () => seenReadings.stats(),
    memory: () => rules.map(rule => {
      const own = memory[rule.id]!; // Created for every validated rule above.
      return { ruleId: rule.id, line: lineOf(rule), phase: own.phase, lastAt: own.lastAt ?? null,
        lastPosition: own.lastPosition ? copyPosition(own.lastPosition) : null,
        turnedAt: own.turnedAt ? copyPosition(own.turnedAt) : null,
        armedBy: remember(own.armedBy), lastValid: remember(own.lastValid), lastFiredAt: own.lastFiredAt ?? null, touched: own.touched };
    }),
    phase(ruleId: string): PriceCrossPhase {
      const own = memory[ruleId];
      if (own === undefined) throw new Error("unknown alert rule id");
      return own.phase;
    },
    observe(given: PriceReading, key: string): PriceCrossOutcome {
      const reading = checkReading(given, key);
      // A repeat of a reading with a position is known by that position, so its key takes no memory.
      if (reading.position === undefined) {
        if (seenReadings.has(key)) return { key, duplicate: true, deliveries: [], results: [], suppressed: [] };
        seenReadings.add(key);
      }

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
        const position = reading.position === undefined ? null : copyPosition(reading.position);
        if (position !== null && own.lastPosition) {
          const order = chainOrder(position, own.lastPosition);
          if (order === "before" || order === "same") {
            report("out-of-order", "reading in slot " + String(position.slot) + " does not come after the last accepted one in slot "
              + String(own.lastPosition.slot));
            continue;
          }
        } else if (own.lastAt !== undefined && reading.at <= own.lastAt) {
          report("out-of-order", "reading at " + String(reading.at) + " is not newer than the last accepted one at " + String(own.lastAt));
          continue;
        }
        own.lastAt = reading.at;
        own.lastPosition = position;

        if (reading.state !== "valid") {
          const carried = reading.price === null ? "" : " (carried price " + shown(observed(heldReading(reading, reading.price))) + " ignored)";
          report(reading.state, "price " + reading.state + " from " + reading.source + carried + "; never triggers or re-arms");
          continue;
        }
        if (coversBand(rule, reading.range)) {
          report("waiting", "the trade is too small to tell on which side of the band the price is");
          continue;
        }
        const price = reading.price!; // checkReading: a valid reading has a price.
        const current = heldReading(reading, price);
        const previous = own.lastValid;
        own.lastValid = current;
        const proven = provenAfter(position, own.turnedAt);
        const unproven = "; not proven to come after the reading in slot " + String(own.turnedAt?.slot) + " that set the phase";

        if (own.phase === "unseeded") {
          own.armedBy = current;
          own.turnedAt = position;
          if (crossed(rule, current)) {
            own.phase = "disarmed";
            report("seeded", "baseline seeded at or past the line; waits for the price to leave the band before it can fire");
          } else {
            own.phase = "armed";
            report("seeded", "baseline seeded on the near side of the line; armed");
          }
          continue;
        }

        if (own.phase === "disarmed") {
          if (beyondBand(rule, current) && !proven) {
            report("waiting", "disarmed; price is beyond the band" + unproven);
          } else if (beyondBand(rule, current)) {
            own.phase = "armed";
            own.armedBy = current;
            own.turnedAt = position;
            report("rearmed", "price left the band beyond " + priceCrossRearmLevel(rule) + "; armed");
          } else {
            report("waiting", "disarmed; price has not left the band beyond " + priceCrossRearmLevel(rule));
          }
          continue;
        }

        // Armed. Leaving the band again changes nothing; only a crossing matters.
        if (!crossed(rule, current)) { report("waiting", "armed; price has not reached the line"); continue; }
        if (!proven) { report("waiting", "armed; price is at or past the line" + unproven); continue; }
        const verdict = checkAlert(rule, event, own.lastFiredAt, () => own.touched);
        if (!verdict.fire) { report("held", verdict.reason + "; still armed"); continue; }
        own.phase = "disarmed";
        own.turnedAt = position;
        own.lastFiredAt = reading.at;
        if (rule.firstTouchOnly === true) own.touched = true;

        const armedBy = own.armedBy!; // Set by the seed or the re-arm that armed the rule.
        // An armed rule has seen at least its seeding reading.
        const before = provenAfter(position, previous!.position) ? previous! : armedBy;
        const evidence: PriceCrossEvidence = {
          state: "observed",
          source: reading.source,
          observedAt: reading.at,
          unit: rule.unit,
          price: current.price.toString(),
          ...(current.denominator === 1n ? {} : { priceDenominator: current.denominator.toString() }),
          threshold: rule.threshold.toString(),
          direction: rule.direction,
          bandBps: rule.bandBps,
          rearmLevel: priceCrossRearmLevel(rule),
          armedBy: observed(armedBy),
          previous: observed(before),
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
