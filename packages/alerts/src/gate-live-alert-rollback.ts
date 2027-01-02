/**
 * Price and graduation alerts on live devnet or localnet trades.
 *
 * `createLiveMarketAlerts` takes the reports of a live feed, in the shapes of @bark/stream:
 *
 *   event      a decoded trade or graduation, at the commitment it was observed at
 *   status     a transaction reached a commitment level
 *   clock      the chain reached a slot
 *   rollback   the cluster left the fork above a slot
 *
 * It returns delivery records and sends nothing. `createLiveAlertEngine` (engine.ts) stores and sends them.
 *
 * Which observations can trigger an alert:
 * - Only finalized ones. A confirmed event waits until its transaction is finalized in the same slot. If the
 *   slot is rolled back, if the transaction lands in another slot, or if it is not final in time, the event is
 *   dropped. A finalized copy that arrives later still counts. A processed event is not kept at all.
 * - Only fresh ones. An event older than `maxAgeSeconds` is reported as stale. It never fires and never
 *   re-arms a price rule. An event that is ahead of the host clock has no known age, so it does not count either.
 *   The engine checks the age again before each send, because a failed save or a slow channel can hold an alert back.
 * - Only those of the configured network. Every input names its network. Mainnet cannot be configured.
 *   Data with a synthetic marker is refused.
 * - Only trades with a known price: a known quote mint, a positive amount on both sides, and a layout that
 *   the decoder knows. The price is the exact ratio of the two amounts.
 * - Only trades large enough for the rule's band. Both amounts are whole units after the program rounded them,
 *   so each can be one unit off. If that alone can move the price across the whole band, a price rule reports
 *   the trade as waiting and takes nothing else from it. Otherwise anybody could set off every price alert on
 *   a token with a trade of one unit.
 *
 * Expiry. An alert that is too old when its turn comes, or whose age is then unknown, does not go out. The engine
 * reports it as expired, in words that do not call its price current, and never sends it on a later call. Its rule
 * has fired all the same: a price rule stays disarmed until the price leaves the band, and a graduation rule stays
 * used. That is also what a crash between the save and the send leaves behind.
 *
 * Restart. `memory()` returns what the rules know, as plain JSON data. Store it together with the feed's
 * checkpoint, and pass it to the next run. A replay of old events then triggers nothing again, because each price rule
 * remembers its position in the chain and each graduation rule remembers that it fired. Waiting confirmed
 * events are not part of the memory. Their finalized copies bring them back. After a cluster reset, slots
 * begin again. Start without the memory then.
 *
 * Bounds. At most MAX_LIVE_RULES rules with one small record each, plus at most `maxWaiting` events that wait. No
 * memory of old event ids is needed.
 *
 * A finalized event is never taken back. If a rollback notice names a slot below one, then the notice is wrong
 * or the cluster was restarted. An alert that went out stays out, and it does not go out twice.
 */

import { createHash } from "node:crypto";
import { checkAlert, type AlertRule } from "./alerts.js";
import type { Delivery } from "./delivery.js";
import {
  createPriceCrossAlerts,
  type PriceCrossAlerts, type PriceCrossDelivery, type PriceCrossMemory, type PriceCrossRule, type PriceCrossStatus,
  type PriceReading, type PriceReadingPosition, type PriceReadingRange,
} from "./price-cross-alert.js";
import { BoundedHold, type SeenStats } from "./seen-set.js";
import { isSolanaAddress } from "./telegram-commands.js";

/** The networks that live alerts may watch. Mainnet is not one of them. */
export type LiveAlertNetwork = "devnet" | "localnet";
export type LiveAlertCommitment = "processed" | "confirmed" | "finalized";

/** An event of the shared stream. `EventEnvelope` of @bark/stream satisfies it. */
export interface LiveAlertEvent {
  readonly id: string;
  readonly kind: string;
  readonly source: string;
  readonly slot: number;
  /** Position in the block. Absent means unknown. */
  readonly transactionIndex?: number;
  readonly index: number;
  /** Unix seconds from the block. */
  readonly blockTime: number;
  readonly signature: string;
  readonly mint?: string;
  /** For a trade, the payload of `TradePayload` in @bark/stream. */
  readonly payload: unknown;
}

/** What the host passes on. Each kind is a notice of @bark/stream with the network it came from. */
export type LiveAlertInput = { readonly network: string } & (
  | { readonly kind: "event"; readonly commitment: LiveAlertCommitment; readonly event: LiveAlertEvent }
  | { readonly kind: "status"; readonly signature: string; readonly level: LiveAlertCommitment; readonly slot: number; readonly observedSlot: number }
  | { readonly kind: "clock"; readonly observedSlot: number }
  | { readonly kind: "rollback"; readonly slot: number });

/** The finalized event behind an alert. */
export interface LiveAlertOrigin {
  readonly network: LiveAlertNetwork;
  readonly commitment: "finalized";
  readonly eventId: string;
  readonly source: string;
  readonly signature: string;
  readonly slot: number;
  /** Unix seconds from the block. */
  readonly blockTime: number;
}

interface LiveAlertIdentity {
  /** The same rule and event always give the same id, so a receiver can recognise a repeat. */
  readonly alertId: string;
  readonly origin: LiveAlertOrigin;
}
export type LivePriceDelivery = PriceCrossDelivery & LiveAlertIdentity;
export type LiveGraduationDelivery = Delivery & LiveAlertIdentity & { readonly kind: "graduation" };
export type LiveAlertDelivery = LivePriceDelivery | LiveGraduationDelivery;

/** What one event did to one rule: a price rule's status, or for a graduation rule one of the last three or "fired". */
export interface LiveAlertRuleResult {
  readonly ruleId: string;
  readonly eventId: string;
  readonly status: PriceCrossStatus | "already-alerted";
  readonly reason: string;
}

/**
 * Why a waiting event left without an alert.
 * rolled-back: see the rollback notice.
 * moved: a stronger commitment names another slot. Deliver the transaction again as it is there.
 * not-finalized: nothing showed it as final within `maxUnfinalizedSlots`. Its outcome is unknown here.
 * disputed: two copies of it disagree. A finalized copy settles that.
 * evicted: more than `maxWaiting` events waited.
 */
export type LiveAlertDropReason = "rolled-back" | "moved" | "not-finalized" | "disputed" | "evicted";
export interface LiveAlertDrop {
  readonly eventId: string;
  readonly slot: number;
  readonly reason: LiveAlertDropReason;
}

export type LiveAlertOutcome =
  /** Finalized events reached the rules, so `memory()` can have changed. No other status changes it. */
  | { readonly status: "evaluated" }
  /** The event waits for its finalization. */
  | { readonly status: "waiting" }
  /** The input is known already, or it concerns nothing here except what `dropped` lists. */
  | { readonly status: "unchanged" }
  /**
   * not-alertable: another kind of event.
   * not-watched: no rule watches its token.
   * not-final: a processed event. It is not kept, so deliver it again when it is confirmed or finalized.
   * unknown-signature: a status for a transaction of which no event waits. Deliver its events.
   */
  | { readonly status: "ignored"; readonly reason: "not-alertable" | "not-watched" | "not-final" | "unknown-signature" }
  /** Nothing has changed. */
  | { readonly status: "refused"; readonly reason: "wrong-network" | "synthetic" | "malformed"; readonly message: string };

export type LiveAlertStep = LiveAlertOutcome & {
  readonly deliveries: readonly LiveAlertDelivery[];
  readonly results: readonly LiveAlertRuleResult[];
  readonly dropped: readonly LiveAlertDrop[];
};

/** What must survive a restart. Plain JSON data. It names rules, tokens, prices and public transactions. */
export interface LiveAlertMemory {
  readonly version: 1;
  readonly network: LiveAlertNetwork;
  readonly price: readonly PriceCrossMemory[];
  /** The graduation rules that have fired. */
  readonly graduated: readonly { readonly ruleId: string; readonly mint: string; readonly eventId: string }[];
}

export interface LiveMarketAlertOptions {
  readonly network: LiveAlertNetwork;
  /** The unit of each rule comes from `livePriceUnit`. */
  readonly priceRules?: readonly PriceCrossRule[];
  /** Each watches one token and fires once. */
  readonly graduationRules?: readonly AlertRule[];
  /** The oldest event that may trigger, in seconds before `now`. Finality alone takes about 13. Default 120, at most a day. */
  readonly maxAgeSeconds?: number;
  /** Slots after which a confirmed event no longer waits. Solana finalizes in about 32. Default 150. */
  readonly maxUnfinalizedSlots?: number;
  /** Most confirmed events that wait. Default 1,000, at most 10,000. */
  readonly maxWaiting?: number;
  /** From `memory()` of the run before. Malformed memory, or that of another network, throws. */
  readonly memory?: LiveAlertMemory;
}

export interface LiveMarketAlerts {
  /** The oldest event that may trigger, in seconds. Whoever sends a delivery has to check its age against this once more. */
  readonly maxAgeSeconds: number;
  /** Take one input. `now` is Unix seconds from the host's clock. Bad data is refused; only a bad `now` throws. */
  apply(input: LiveAlertInput, now: number): LiveAlertStep;
  memory(): LiveAlertMemory;
  /** The waiting events, and how many were pushed out. */
  waiting(): SeenStats;
}

export const MAX_LIVE_RULES = 5_000;
/** Block times are estimates of the validators. This much ahead of the host clock is still normal. */
const MAX_AHEAD_SECONDS = 60;
const MAX_TIME = 253_402_300_799;
const MAX_BASE_UNITS = 10n ** 18n;
const U64_MAX = (1n << 64n) - 1n;
const signaturePattern = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/u;
const sourcePattern = /^[a-z0-9][a-z0-9-]{0,31}$/u;
const unitPattern = /^quote:([1-9A-HJ-NP-Za-km-z]{32,44})-per-(?:([1-9][0-9]{0,18})-base-units|base-unit)$/u;

/**
 * The unit of a live price rule: raw units of the quote token for `baseUnits` raw units of the traded token.
 *
 * A threshold is a whole number in this unit, so `baseUnits` sets the precision. For a token with 6 decimals
 * and a SOL quote, `livePriceUnit(SOL, 1_000_000n)` counts lamports for one token.
 */
export function livePriceUnit(quoteMint: string, baseUnits: bigint): string {
  if (!isSolanaAddress(quoteMint)) throw new TypeError("a live price unit needs the address of the quote mint");
  if (typeof baseUnits !== "bigint" || baseUnits < 1n || baseUnits > MAX_BASE_UNITS) {
    throw new RangeError("a live price unit needs from 1 to 10^18 base units");
  }
  return "quote:" + quoteMint + "-per-" + (baseUnits === 1n ? "base-unit" : baseUnits.toString() + "-base-units");
}

interface LivePrice {
  readonly quoteMint: string;
  readonly quoteSize: bigint;
  readonly baseSize: bigint;
}

/** One event, copied out of the caller's object. */
interface Sighting extends PriceReadingPosition {
  readonly id: string;
  readonly kind: "trade" | "graduation";
  readonly blockTime: number;
  readonly mint: string;
  /** Null for a graduation, and for a trade whose price is not known. */
  readonly price: LivePrice | null;
}
interface WaitingSighting extends Sighting {
  readonly disputed: boolean;
}

interface PriceGroup {
  readonly unit: string;
  readonly baseUnits: bigint;
  readonly alerts: PriceCrossAlerts;
}
interface GraduationWatch {
  readonly rule: AlertRule;
  /** The event it fired for. */
  firedBy: string | null;
}
interface TokenWatch {
  readonly price: PriceGroup[];
  readonly graduation: GraduationWatch[];
}

const isOrdinal = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isLevel = (value: unknown): value is LiveAlertCommitment =>
  value === "processed" || value === "confirmed" || value === "finalized";
const isAmount = (value: unknown): value is bigint => typeof value === "bigint" && value >= 0n && value <= U64_MAX;

/** Its message is for the host. It never repeats the data. */
class Refusal extends Error {
  constructor(readonly reason: "wrong-network" | "synthetic" | "malformed", message: string) { super(message); }
}
function malformed(message: string): never { throw new Refusal("malformed", message); }
function record(value: unknown, what: string): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : malformed(what + " must be an object");
}
function live(marker: unknown): void {
  if (marker !== undefined && marker !== false) throw new Refusal("synthetic", "synthetic data cannot trigger a live alert");
}

/** The exact price of a trade, or null when it is not known. */
function priceOf(payload: unknown): LivePrice | null {
  const { synthetic, price, baseSize, quoteSize, quoteMint, layout } = record(payload, "a trade payload");
  live(synthetic);
  if (!isAmount(baseSize) || baseSize === 0n) return malformed("a trade needs a positive u64 base size");
  if (quoteSize !== undefined && !isAmount(quoteSize)) return malformed("a quote size must be a u64 bigint");
  if (price !== undefined && price !== null && !(typeof price === "number" && Number.isFinite(price) && price >= 0)) {
    return malformed("a trade price must be a finite number, or null when it is unknown");
  }
  // `price` is a rounded float. It only says whether the decoder could price the trade.
  const priced = typeof price === "number" && price > 0 && layout === undefined;
  return priced && quoteSize !== undefined && quoteSize > 0n && typeof quoteMint === "string" && isSolanaAddress(quoteMint)
    ? { quoteMint, quoteSize, baseSize } : null;
}

/** Reads each field of the caller's event once. */
function sightingOf(value: unknown, watched: (mint: string) => boolean): Sighting | "not-alertable" | "not-watched" {
  const { synthetic, id, kind, source, slot, transactionIndex, index, blockTime, signature, mint, payload } = record(value, "an event");
  live(synthetic);
  if (typeof kind !== "string") return malformed("an event needs a kind");
  if (kind !== "trade" && kind !== "graduation") return "not-alertable";
  if (typeof mint !== "string") return malformed("a trade or graduation needs a mint");
  if (!watched(mint)) return "not-watched";
  if (typeof signature !== "string" || !signaturePattern.test(signature)) return malformed("an event needs a transaction signature");
  if (typeof source !== "string" || !sourcePattern.test(source)) return malformed("an event needs a source");
  if (!isOrdinal(slot) || !isOrdinal(index) || (transactionIndex !== undefined && !isOrdinal(transactionIndex))) {
    return malformed("slot, index and transaction index must be nonnegative whole numbers");
  }
  if (!isOrdinal(blockTime) || blockTime === 0 || blockTime > MAX_TIME) return malformed("block time must be in Unix seconds");
  const canonical = [signature, source, kind, String(index)].join(":");
  // The second form is the older id that @bark/stream still accepts.
  if (id !== canonical && id !== signature + ":" + String(index)) return malformed("the event id does not match its fields");
  if (kind === "graduation" && typeof payload === "object" && payload !== null) live((payload as Record<string, unknown>).synthetic);
  return { id: canonical, kind, source, slot, ...(transactionIndex === undefined ? {} : { transactionIndex }), index, blockTime,
    signature, mint, price: kind === "trade" ? priceOf(payload) : null };
}

/** The exact prices that two amounts can stand for when each is at most one unit off. Both are at least 1. */
function rangeOf({ quoteSize, baseSize }: LivePrice, baseUnits: bigint): PriceReadingRange {
  return { lowest: { price: (quoteSize - 1n) * baseUnits, denominator: baseSize + 1n },
    highest: baseSize === 1n ? null : { price: (quoteSize + 1n) * baseUnits, denominator: baseSize - 1n } };
}

/** An input as own, checked data. */
type Checked =
  | { readonly kind: "event"; readonly commitment: LiveAlertCommitment; readonly sighting: ReturnType<typeof sightingOf> }
  | { readonly kind: "status"; readonly signature: string; readonly level: LiveAlertCommitment; readonly slot: number; readonly observedSlot: number }
  | { readonly kind: "clock"; readonly observedSlot: number }
  | { readonly kind: "rollback"; readonly slot: number };

/** Throws for anything that cannot be used. The caller has changed nothing yet. */
function checkedInput(input: unknown, network: LiveAlertNetwork, watched: (mint: string) => boolean): Checked {
  const { network: from, synthetic, kind, commitment, event, signature, level, slot, observedSlot } = record(input, "an input");
  if (from !== network) throw new Refusal("wrong-network", "the input is not from " + network);
  live(synthetic);
  switch (kind) {
    case "event":
      if (!isLevel(commitment)) return malformed("an event needs its commitment");
      return { kind, commitment, sighting: sightingOf(event, watched) };
    case "status":
      if (typeof signature !== "string" || !signaturePattern.test(signature) || !isLevel(level) || !isOrdinal(slot) || !isOrdinal(observedSlot)) {
        return malformed("a status needs a signature, a level and two slots");
      }
      return { kind, signature, level, slot, observedSlot };
    case "clock":
      return isOrdinal(observedSlot) ? { kind, observedSlot } : malformed("a clock notice needs a slot");
    case "rollback":
      return isOrdinal(slot) ? { kind, slot } : malformed("a rollback notice needs a slot");
    default:
      return malformed("unknown kind of input");
  }
}

/** Copies of one event in one slot must say the same. A block position may be missing in one of them. */
function sameFacts(a: Sighting, b: Sighting): boolean {
  return a.blockTime === b.blockTime && a.mint === b.mint && a.price?.quoteMint === b.price?.quoteMint &&
    a.price?.quoteSize === b.price?.quoteSize && a.price?.baseSize === b.price?.baseSize;
}

function wholeNumber(value: number | undefined, fallback: number, max: number, name: string): number {
  const chosen = value ?? fallback;
  if (!Number.isSafeInteger(chosen) || chosen < 1 || chosen > max) throw new RangeError(name + " must be a whole number from 1 to " + String(max));
  return chosen;
}

function tokenOf(rule: AlertRule): string {
  if (typeof rule.id !== "string" || rule.id.trim() === "") throw new Error("alert rule id must be nonempty");
  if (rule.source.kind !== "token" || !isSolanaAddress(rule.source.mint)) throw new Error("live alert rules watch one token by its address");
  return rule.source.mint;
}

/** To start without the memory would send old alerts again, so the host has to decide. */
function malformedMemory(): never {
  throw new TypeError("live alert memory is malformed or belongs to another network");
}

export function createLiveMarketAlerts(options: LiveMarketAlertOptions): LiveMarketAlerts {
  const { network, memory, priceRules = [], graduationRules = [] } = options;
  if (network !== "devnet" && network !== "localnet") throw new RangeError("live alerts support only devnet and localnet");
  const maxAge = wholeNumber(options.maxAgeSeconds, 120, 86_400, "maxAgeSeconds");
  const maxUnfinalized = wholeNumber(options.maxUnfinalizedSlots, 150, 1_000_000, "maxUnfinalizedSlots");
  const waiting = new BoundedHold<WaitingSighting>(wholeNumber(options.maxWaiting, 1_000, 10_000, "maxWaiting"));
  if (priceRules.length + graduationRules.length > MAX_LIVE_RULES) throw new RangeError("too many live alert rules");
  if (memory !== undefined && (memory === null || typeof memory !== "object" || memory.version !== 1 || memory.network !== network ||
      !Array.isArray(memory.price) || !Array.isArray(memory.graduated))) {
    malformedMemory();
  }

  const ruleIds: Record<string, true> = Object.create(null);
  const tokens: Record<string, TokenWatch> = Object.create(null);
  const watch = (rule: AlertRule): TokenWatch => {
    const mint = tokenOf(rule);
    if (ruleIds[rule.id]) throw new Error("duplicate alert rule id");
    ruleIds[rule.id] = true;
    return tokens[mint] ??= { price: [], graduation: [] };
  };

  // Rules of one token and unit share one alerter, so a trade only costs the rules on its token.
  const remembered: Record<string, PriceCrossMemory[]> = Object.create(null);
  for (const entry of memory?.price ?? []) {
    if (typeof entry?.ruleId !== "string") malformedMemory();
    (remembered[entry.ruleId] ??= []).push(entry);
  }
  const grouped: Record<string, PriceCrossRule[]> = Object.create(null);
  for (const rule of priceRules) {
    watch(rule);
    (grouped[tokenOf(rule) + " " + rule.unit] ??= []).push(rule);
  }
  for (const rules of Object.values(grouped)) {
    const { unit } = rules[0]!;
    const parts = typeof unit === "string" ? unitPattern.exec(unit) : null;
    const baseUnits = BigInt(parts?.[2] ?? "1");
    if (parts === null || livePriceUnit(parts[1]!, baseUnits) !== unit) throw new TypeError("a live price rule needs a unit from livePriceUnit");
    const alerts = createPriceCrossAlerts({ rules, memory: rules.flatMap(rule => remembered[rule.id] ?? []) });
    tokens[tokenOf(rules[0]!)]!.price.push({ unit, baseUnits, alerts });
  }

  const fired: Record<string, { readonly mint: string; readonly eventId: string }> = Object.create(null);
  for (const entry of memory?.graduated ?? []) {
    if (typeof entry?.ruleId !== "string" || typeof entry.mint !== "string" || typeof entry.eventId !== "string" || fired[entry.ruleId]) {
      malformedMemory();
    }
    fired[entry.ruleId] = { mint: entry.mint, eventId: entry.eventId };
  }
  for (const rule of graduationRules) {
    if (rule.minQuote !== undefined) throw new Error("graduation rules take no quote threshold");
    const { graduation } = watch(rule), mark = fired[rule.id];
    graduation.push({ rule: { ...rule, source: { ...rule.source }, channels: [...rule.channels] },
      firedBy: mark?.mint === tokenOf(rule) ? mark.eventId : null });
  }
  const watches = Object.values(tokens);

  /** The newest slot that any input showed. */
  let head = 0;

  function identify(ruleId: string, sighting: Sighting): LiveAlertIdentity {
    const { id: eventId, source, signature, slot, blockTime } = sighting;
    return { alertId: "live-alert:" + createHash("sha256").update(JSON.stringify([network, ruleId, eventId])).digest("hex"),
      origin: { network: network as LiveAlertNetwork, commitment: "finalized", eventId, source, signature, slot, blockTime } };
  }

  /** Shows a finalized event to the rules on its token. */
  function evaluate(sighting: Sighting, now: number, deliveries: LiveAlertDelivery[], results: LiveAlertRuleResult[]): void {
    const { id: eventId, kind, source, slot, blockTime: at, mint, price } = sighting;
    const ahead = at - now > MAX_AHEAD_SECONDS, stale = now - at > maxAge;
    const where = source + " on " + network + ", finalized in slot " + String(slot);
    const { price: groups, graduation } = tokens[mint]!; // Only events of watched tokens get here.
    if (kind === "graduation") {
      for (const own of graduation) {
        const report = (status: LiveAlertRuleResult["status"], reason: string) => results.push({ ruleId: own.rule.id, eventId, status, reason });
        const verdict = checkAlert(own.rule, { mint, quoteSize: 0n, at }, undefined, () => false);
        if (!verdict.fire) report("not-applicable", verdict.reason);
        else if (own.firedBy !== null) report("already-alerted", "this rule has already reported a graduation of the token");
        else if (ahead) report("unavailable", "graduation time is ahead of the host clock, so its age is unknown");
        else if (stale) report("stale", "graduation is older than " + String(maxAge) + " seconds");
        else {
          own.firedBy = eventId;
          deliveries.push({ kind: "graduation", ruleId: own.rule.id, mint, channels: [...own.rule.channels], at,
            message: "Graduation of " + mint + " observed from " + where + ", at " + new Date(at * 1000).toISOString()
              + ". A graduation alert is an observation, not a trade signal or protection against loss.",
            ...identify(own.rule.id, sighting) });
          report("fired", "graduation observed");
        }
      }
      return;
    }
    const known = ahead ? null : price;
    for (const { unit, baseUnits, alerts } of groups) {
      const { slot, transactionIndex, signature, index } = sighting;
      const reading: PriceReading = {
        mint, at, state: known === null ? "unavailable" : stale ? "stale" : "valid",
        price: known === null ? null : known.quoteSize * baseUnits,
        ...(known === null ? {} : { priceDenominator: known.baseSize, range: rangeOf(known, baseUnits) }),
        // A trade against another quote token is in another unit, and the rule then says so.
        unit: known === null ? unit : livePriceUnit(known.quoteMint, baseUnits),
        source: where + (ahead ? ", with a block time ahead of the host clock" : ""),
        position: { slot, ...(transactionIndex === undefined ? {} : { transactionIndex }), signature, source, index },
      };
      const outcome = alerts.observe(reading, eventId);
      for (const { ruleId, status, reason } of outcome.results) results.push({ ruleId, eventId, status, reason });
      for (const delivery of outcome.deliveries) deliveries.push({ ...delivery, ...identify(delivery.ruleId, sighting) });
    }
  }

  function step(input: Checked, now: number): LiveAlertStep {
    const deliveries: LiveAlertDelivery[] = [], results: LiveAlertRuleResult[] = [], dropped: LiveAlertDrop[] = [];
    const done = (outcome: LiveAlertOutcome): LiveAlertStep => ({ ...outcome, deliveries, results, dropped });
    const drop = (reason: LiveAlertDropReason, left: readonly Sighting[]): void => {
      for (const { id: eventId, slot } of left) dropped.push({ eventId, slot, reason });
    };
    const reach = (slot: number): void => {
      head = Math.max(head, slot);
      drop("not-finalized", waiting.take(held => head - held.slot > maxUnfinalized));
    };

    switch (input.kind) {
      case "event": {
        const { commitment, sighting } = input;
        if (typeof sighting === "string") return done({ status: "ignored", reason: sighting });
        if (commitment === "processed") return done({ status: "ignored", reason: "not-final" });
        const { id, signature, slot } = sighting;
        const group = waiting.get(signature);
        if (commitment === "finalized") {
          // Copies of this transaction in other slots are from dead forks.
          drop("moved", group.filter(held => held.slot !== slot));
          waiting.set(signature, group.filter(held => held.slot === slot && held.id !== id));
          evaluate(sighting, now, deliveries, results);
          reach(slot);
          return done({ status: "evaluated" });
        }
        const copy = group.find(held => held.id === id && held.slot === slot);
        if (copy === undefined) drop("evicted", waiting.set(signature, [...group, { ...sighting, disputed: false }]));
        else if (!copy.disputed && !sameFacts(copy, sighting)) {
          waiting.set(signature, group.map(held => held === copy ? { ...copy, disputed: true } : held));
        }
        reach(slot);
        const waits = waiting.get(signature).some(held => held.id === id && held.slot === slot);
        return done({ status: copy === undefined && waits ? "waiting" : "unchanged" });
      }
      case "status": {
        const { signature, level, slot, observedSlot } = input;
        const group = waiting.get(signature), final = level === "finalized";
        // A processed block can be on a dead fork itself, so it says nothing about confirmed events.
        const here = level === "processed" ? group : group.filter(held => held.slot === slot);
        drop("moved", group.filter(held => !here.includes(held)));
        waiting.set(signature, final ? [] : here);
        const settled = final ? here.filter(held => !held.disputed).sort((a, b) => a.index - b.index) : [];
        if (final) drop("disputed", here.filter(held => held.disputed));
        for (const held of settled) evaluate(held, now, deliveries, results);
        reach(observedSlot);
        if (settled.length > 0) return done({ status: "evaluated" });
        return done(group.length === 0 ? { status: "ignored", reason: "unknown-signature" } : { status: "unchanged" });
      }
      case "clock":
        reach(input.observedSlot);
        return done({ status: "unchanged" });
      case "rollback":
        drop("rolled-back", waiting.take(held => held.slot > input.slot));
        // The chain goes on from here. Otherwise the new fork's confirmed events could look too old.
        head = Math.min(head, input.slot);
        return done({ status: "unchanged" });
    }
  }

  return {
    maxAgeSeconds: maxAge,
    apply(input, now) {
      if (!isOrdinal(now) || now > MAX_TIME) throw new RangeError("now must be in Unix seconds");
      let checked: Checked;
      try {
        checked = checkedInput(input, network, mint => tokens[mint] !== undefined);
      } catch (error) {
        const { reason, message } = error instanceof Refusal ? error : new Refusal("malformed", "the input cannot be read");
        return { status: "refused", reason, message, deliveries: [], results: [], dropped: [] };
      }
      return step(checked, now);
    },
    memory: () => ({ version: 1, network,
      price: watches.flatMap(({ price }) => price.flatMap(({ alerts }) => alerts.memory())),
      graduated: watches.flatMap(({ graduation }) => graduation.flatMap(({ rule, firedBy }) =>
        firedBy === null ? [] : [{ ruleId: rule.id, mint: tokenOf(rule), eventId: firedBy }])) }),
    waiting: () => waiting.stats(),
  };
}
