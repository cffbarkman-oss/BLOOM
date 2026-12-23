import { checkAlert, DEFAULT_FIRST_TOUCH_CAPACITY, firstTouchKey, type AlertEvent, type AlertState } from "./alerts.js";
import {
  createConcentrationAlerts,
  type ConcentrationObservation,
  type ConcentrationOutcome,
  type ConcentrationRule,
} from "./concentration-alert.js";

/**
 * One digest over many mints' concentration alerts.
 *
 * The concentration alerter judges one observation at a time and reports each crossing. This module
 * reads a window of its outcomes and answers: how many mints were really evaluated, which alerts are
 * new to this reader, which repeat an alert an earlier digest (or an earlier line of this one) already
 * told, and what the highest observed share was. It is pure: nothing is sent or stored, no clock is
 * read, and no input is changed. The caller keeps the returned state and passes it to the next digest;
 * the first digest starts from `emptyAlertState()`. State is required, because a forgotten state would
 * silently report every repeat as new.
 *
 * What the numbers mean:
 * - An alert is an upward crossing the alerter delivered. It is new when the state does not yet hold
 *   its first-touch marker (rule and mint), and deduplicated otherwise. This holds for every rule, whether or
 *   not the rule itself is `firstTouchOnly`; the rule's throttle was already applied by the alerter.
 * - A fall below the threshold is counted on its own. It never takes or needs a marker, so it can never
 *   turn a later first rise into a "repeat". It is an observation, not a sign of safety.
 * - A mint is evaluated when at least one rule watching it at the same top N had a known share to read. A mint with only missing amounts, only duplicates or no matching rule is still listed, with
 *   `evaluated: false` and no share. Missing data is never shown as a low share.
 * - `highest` covers every evaluated observation, delivered or not, so a mint that sat far above the
 *   threshold without crossing it is not left out.
 *
 * Everything is checked before anything is summarized. The rules and observations go through the
 * alerter's own checks, and each outcome must agree with its observation and account for every rule,
 * so a wrong threshold, a negative time or a mismatched pair throws instead of skewing a count.
 */

/** One observation with the outcome `createConcentrationAlerts(...).observe` returned for it. */
export interface ConcentrationDigestReading {
  readonly observation: Readonly<ConcentrationObservation>;
  readonly outcome: Readonly<ConcentrationOutcome>;
}

export interface ConcentrationDigestInput {
  /** The rules the alerter was created with. */
  readonly rules: readonly ConcentrationRule[];
  /** Read by observation time; at equal times, in the order given (the order the alerter saw them). */
  readonly readings: readonly ConcentrationDigestReading[];
  /** First-touch markers of earlier digests: `emptyAlertState()`, or the last summary's `state`. */
  readonly state: Readonly<AlertState>;
  /** Markers kept in the returned state. The oldest are forgotten and may alert as new again. */
  readonly firstTouchCapacity?: number;
}

/** An exact observed share: floor(topAmount * 10000 / supply). */
export interface ConcentrationDigestShare {
  mint: string;
  shareBps: number;
  topN: number;
  observedAt: number;
  source: string;
}

export interface ConcentrationDigestAlert {
  ruleId: string;
  status: "new" | "deduplicated" | "fell-below";
  at: number;
  topN: number;
  shareBps: number;
  thresholdBps: number;
}

export interface ConcentrationDigestEntry {
  mint: string;
  /** False when no matching rule had a known share to read; then `highest` and `latest` are null. */
  evaluated: boolean;
  newlyTriggered: number;
  deduplicated: number;
  fellBelow: number;
  /** Observations a rule could not read because an amount was missing or the supply was zero. */
  unknownObservations: number;
  /** Largest evaluated share; the earliest one on a tie. */
  highest: ConcentrationDigestShare | null;
  /** Most recent evaluated share. */
  latest: ConcentrationDigestShare | null;
  /** Every delivery of this mint: by time, then in input order, then in rule order. */
  alerts: ConcentrationDigestAlert[];
}

export interface ConcentrationDigestSummary {
  /** Mints with at least one evaluated observation. */
  evaluatedMints: number;
  /** Mints that appear in the input without one. */
  unevaluatedMints: number;
  newlyTriggered: number;
  deduplicated: number;
  fellBelow: number;
  /** Repeated observations: flagged by the alerter, or given twice with the same mint and key. */
  duplicateObservations: number;
  unknownObservations: number;
  /** Largest evaluated share of any mint, null when nothing was evaluated. Ties: the first mint listed. */
  highest: ConcentrationDigestShare | null;
  /** One entry per mint, in code-unit order of the mint string. */
  entries: ConcentrationDigestEntry[];
  /** Pass this to the next digest. */
  state: AlertState;
  /** Markers forgotten because the capacity was reached. */
  evictedMarkers: number;
}

const BPS = 10_000n;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkMarkers(state: unknown): asserts state is AlertState {
  if (!isRecord(state) || !isRecord(state["seen"]) || !isRecord(state["lastFiredAt"])) {
    throw new TypeError("digest state must hold seen and lastFiredAt");
  }
  if (Object.values(state["seen"]).some(marker => marker !== true)) throw new TypeError("first-touch markers must be true");
  if (Object.values(state["lastFiredAt"]).some(at => typeof at !== "number" || !Number.isFinite(at) || at < 0)) {
    throw new RangeError("last fire times must be finite and nonnegative");
  }
}

function shareOf(observation: ConcentrationObservation): number | null {
  const { topAmount, supply } = observation;
  return topAmount === null || supply === null || supply === 0n ? null : Number(topAmount * BPS / supply);
}

/** A concentration event carries no wallet and no quote, just as in the alerter. */
function eventOf(observation: ConcentrationObservation): AlertEvent {
  return { mint: observation.mint, quoteSize: 0n, at: observation.at };
}

function watches(rule: ConcentrationRule, observation: ConcentrationObservation): boolean {
  return rule.topN === observation.topN && checkAlert(rule, eventOf(observation), undefined, () => false).fire;
}

/** Throws unless the outcome is one the alerter could have returned for this observation and these rules. */
function checkOutcome(reading: ConcentrationDigestReading, rulesById: Record<string, ConcentrationRule>, ruleCount: number): void {
  const { observation, outcome } = reading;
  if (typeof outcome.duplicate !== "boolean" || !Array.isArray(outcome.deliveries) || !Array.isArray(outcome.suppressed)) {
    throw new TypeError("concentration outcome must carry duplicate, deliveries and suppressed");
  }
  const named = [...outcome.deliveries, ...outcome.suppressed].map(item => item.ruleId);
  if (outcome.duplicate) {
    if (named.length > 0) throw new TypeError("a duplicate outcome cannot carry deliveries or suppressions");
    return;
  }
  const answered: Record<string, true> = Object.create(null);
  for (const ruleId of named) {
    if (rulesById[ruleId] === undefined) throw new Error("outcome names a rule the digest was not given");
    if (answered[ruleId] === true) throw new Error("outcome answers one rule twice");
    answered[ruleId] = true;
  }
  if (named.length !== ruleCount) throw new Error("outcome does not account for every rule");

  const shareBps = shareOf(observation);
  for (const { kind, ruleId, mint, at, evidence } of outcome.deliveries) {
    const rule = rulesById[ruleId]!; // Every named rule was found above.
    if (kind !== "holder-concentration" || !isRecord(evidence)) throw new TypeError("delivery is not a concentration alert");
    if (shareBps === null || !watches(rule, observation)) throw new Error("delivery without a share its rule could read");
    if (mint !== observation.mint || at !== observation.at || evidence.topN !== rule.topN || evidence.shareBps !== shareBps
      || evidence.thresholdBps !== rule.thresholdBps || evidence.direction !== (shareBps >= rule.thresholdBps ? "above" : "below")) {
      throw new Error("delivery disagrees with its observation or rule");
    }
  }
}

function higher(best: ConcentrationDigestShare | null, next: ConcentrationDigestShare | null): ConcentrationDigestShare | null {
  return next !== null && (best === null || next.shareBps > best.shareBps) ? next : best;
}

/**
 * Summarize a window of concentration outcomes against the first-touch state of earlier digests.
 *
 * The result depends on observation times, not on how the mints were interleaved. Throws on malformed
 * input before anything is counted; the caller's rules, readings and state are never changed.
 */
export function summarizeConcentrationDigest(input: ConcentrationDigestInput): ConcentrationDigestSummary {
  if (!isRecord(input) || !Array.isArray(input.rules as unknown) || !Array.isArray(input.readings as unknown)) {
    throw new TypeError("digest input must hold rules and readings lists");
  }
  const { rules, readings, state: before } = input;
  const capacity = input.firstTouchCapacity ?? DEFAULT_FIRST_TOUCH_CAPACITY;
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError("first-touch capacity must be a positive integer");
  checkMarkers(before);

  // A throwaway alerter: the authority on what a valid rule and observation is. Its verdicts are not used.
  const checker = createConcentrationAlerts({ rules: [...rules] });
  const rulesById: Record<string, ConcentrationRule> = Object.create(null);
  for (const rule of rules) rulesById[rule.id] = rule;
  for (const reading of readings) {
    if (!isRecord(reading) || !isRecord(reading.observation) || !isRecord(reading.outcome)) {
      throw new TypeError("a digest reading must hold an observation and its outcome");
    }
    checker.observe(reading.observation, reading.outcome.key);
    // Markers read "rule:mint", so a colon in a mint could make two different pairs share one marker.
    if (reading.observation.mint.includes(":")) throw new TypeError("a digest mint cannot contain a colon");
    checkOutcome(reading, rulesById, rules.length);
  }

  // Null prototypes: a rule id or mint named "__proto__" is an ordinary key.
  const seen: Record<string, true> = Object.assign(Object.create(null), before.seen);
  const lastFiredAt: Record<string, number> = Object.assign(Object.create(null), before.lastFiredAt);
  const byMint: Record<string, ConcentrationDigestEntry> = Object.create(null);
  const counted: Record<string, true> = Object.create(null);
  let duplicateObservations = 0;

  for (const { observation, outcome } of [...readings].sort((a, b) => a.observation.at - b.observation.at)) {
    const { mint, at, topN, source } = observation;
    const entry = byMint[mint] ??= {
      mint, evaluated: false, newlyTriggered: 0, deduplicated: 0, fellBelow: 0, unknownObservations: 0,
      highest: null, latest: null, alerts: [],
    };
    const replayKey = mint + ":" + outcome.key; // Unambiguous: the mint holds no colon.
    if (outcome.duplicate || counted[replayKey] === true) { duplicateObservations += 1; continue; }
    counted[replayKey] = true;
    if (!rules.some(rule => watches(rule, observation))) continue;
    const shareBps = shareOf(observation);
    if (shareBps === null) { entry.unknownObservations += 1; continue; }

    entry.evaluated = true;
    entry.latest = { mint, shareBps, topN, observedAt: at, source };
    entry.highest = higher(entry.highest, { ...entry.latest });

    for (const { ruleId, evidence } of outcome.deliveries) {
      const rule = { ...rulesById[ruleId]!, firstTouchOnly: true }; // checkOutcome found the rule.
      let status: ConcentrationDigestAlert["status"];
      if (evidence.direction === "below") {
        status = "fell-below";
        entry.fellBelow += 1;
      } else if (checkAlert(rule, eventOf(observation), undefined, key => seen[key] === true).fire) {
        status = "new";
        entry.newlyTriggered += 1;
        seen[firstTouchKey(rule, eventOf(observation))] = true;
        lastFiredAt[ruleId] = Math.max(at, lastFiredAt[ruleId] ?? 0);
      } else {
        // checkOutcome proved that the rule matches, so only the marker can refuse it here.
        status = "deduplicated";
        entry.deduplicated += 1;
      }
      entry.alerts.push({ ruleId, status, at, topN, shareBps, thresholdBps: evidence.thresholdBps });
    }
  }

  const markers = Object.keys(seen);
  const expired = markers.slice(0, Math.max(0, markers.length - capacity));
  for (const key of expired) delete seen[key];

  const listed = Object.values(byMint).sort((a, b) => a.mint < b.mint ? -1 : 1); // Mints are distinct.
  const total = (count: (entry: ConcentrationDigestEntry) => number): number => listed.reduce((sum, entry) => sum + count(entry), 0);
  const evaluatedMints = total(entry => entry.evaluated ? 1 : 0);
  const highest = listed.reduce<ConcentrationDigestShare | null>((best, entry) => higher(best, entry.highest), null);
  return {
    evaluatedMints,
    unevaluatedMints: listed.length - evaluatedMints,
    newlyTriggered: total(entry => entry.newlyTriggered),
    deduplicated: total(entry => entry.deduplicated),
    fellBelow: total(entry => entry.fellBelow),
    duplicateObservations,
    unknownObservations: total(entry => entry.unknownObservations),
    highest: highest === null ? null : { ...highest },
    entries: listed,
    state: { seen: { ...seen }, lastFiredAt: { ...lastFiredAt } },
    evictedMarkers: expired.length,
  };
}
