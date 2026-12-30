/**
 * Markers for what happened on chain: the viewer's confirmed marketplace buys and sells, and the verified
 * graduation of the token.
 *
 * `buildTradeGraduationMarkers` is a pure function over everything the host has received so far. The host keeps the
 * events in the order in which they arrived, with the rollback and removal notices between them, and calls it
 * again after each change. A replay after a restart gives the same markers.
 *
 * Which events get a marker:
 *
 *   - Only those of the chart's network and mint. A trade must also be from the viewer's wallet. Anything else is
 *     left out without a word: it is not about this chart.
 *   - Only confirmed or finalized ones. A failed transaction traded nothing.
 *   - A graduation only when its decoder verified it. Anyone can create a pool for a mint, so a new pool
 *     proves nothing. A token graduates only once, so two reports of it give one marker.
 *
 * Which copy of an event counts. The id decides what is one event.
 *
 *   - The strongest commitment wins, whatever the order of arrival. So a late or older copy changes nothing.
 *   - Copies that are equally strong must agree. If not, nobody knows which one is right, and the event is
 *     withheld. A value that one copy leaves open is taken from another copy of the same block.
 *   - A notice takes back what arrived before it. The transaction can land again on the new fork, then in another block.
 *   - A later copy from the block that was taken back may just be late. It is withheld until a stronger commitment
 *     proves the block again. This is the rule of the live tape in `@bark/stream`.
 *   - An event that first arrives after the notice looks like any new one. If its fork is dead, it never
 *     becomes final, and so it turns stale.
 *   - A finalized event never leaves for a notice. The two contradict each other, so its evidence is "unknown" then.
 *
 * What is not known is said, never guessed:
 *
 *   - An event that may belong on the chart but cannot be drawn is listed in `withheld` with the reason.
 *   - `trades` and `graduation` say what the markers may be missing. Without such a doubt, `complete` is true.
 *   - A marker keeps its own second and names its bucket. When the chart has no candle there, `hasCandle` is false.
 *
 * Nothing is read, kept, signed or sent here. The result holds the viewer's own trades, so it is private. Only a
 * marker with the audience "public" may go to a page that others can see.
 */

import { bucketStart, isInterval, type Candle, type Interval } from "./candles.js";
import type { LiveChartCommitment, LiveChartNetwork } from "./live-market-chart-session.js";
import type { MarkerEvidence, ObservedMarker, OwnTradeMarker, VerifiedGraduationMarker } from "./markers.js";

interface MarkerEventBase {
  /** The network that the host read it from. Another network than the chart's is left out. */
  readonly network: string;
  /** The canonical event id. Every source must give one event the same id. */
  readonly id: string;
  readonly signature: string;
  readonly slot: number;
  /** Unix seconds from the block. Leave it out, or pass null, when the source does not report it. */
  readonly blockTime?: number | null;
  readonly commitment: LiveChartCommitment;
  readonly mint?: string | null;
}

/**
 * One trade. A live tape row of `@bark/stream` fits as it is:
 * `{ type: "trade", network: snapshot.network, ...row }`. Pass marketplace trades only: the chart cannot tell
 * where the viewer placed an order.
 */
export interface TradeMarkerEvent extends MarkerEventBase {
  readonly type: "trade";
  /** The wallet that traded. */
  readonly trader?: string | null;
  readonly outcome: "buy" | "sell" | "unknown-side" | "failed";
  /** Token base units. */
  readonly baseSize?: bigint | null;
  /** The source also saw this trade with other facts in the same block. */
  readonly disputed?: boolean;
}

/** One pool that a token may have graduated to. */
export interface GraduationMarkerEvent extends MarkerEventBase {
  readonly type: "graduation";
  /**
   * True only when the decoder established that the token's own launch program moved it to the pool. For PumpSwap that
   * is the kind "graduation" of `decodePumpswapMarkers`, never "pool-created". For LaunchLab it is an "observed"
   * migration. A curve that is full, or a new pool by itself, is not verified.
   */
  readonly verified: boolean;
  /** The pool where the token trades from then on. */
  readonly pool?: string | null;
}

export type MarkerEvent =
  | TradeMarkerEvent
  | GraduationMarkerEvent
  /** The cluster left the fork above this slot. */
  | { readonly type: "rollback"; readonly network: string; readonly slot: number }
  /**
   * The source took this event back: it was rolled back, it moved to another block, or it was never final. Do not send
   * this for an eviction. An evicted trade still happened.
   */
  | { readonly type: "removed"; readonly network: string; readonly id: string };

/** What the host knows about one source of events. */
export interface MarkerSourceReading {
  /** complete: the chart's whole time range was read, up to `observedAt`. */
  readonly coverage: "complete" | "partial" | "unknown";
  /** Unix seconds up to which the source was read. Null when nobody knows. */
  readonly observedAt: number | null;
}

/**
 * Why markers may be missing or out of date.
 * partial: the source may lack events, or an event was withheld.
 * stale: the source was read longer than `maxAgeSeconds` ago, or a marker is stale.
 * unknown: nobody said how complete the source is, or how old. Or a marker's evidence is unknown.
 */
export type MarkerSourceLabel = "partial" | "stale" | "unknown";

export interface MarkerSourceStatus {
  /** True only without a label. "No marker" means that nothing happened only then. */
  readonly complete: boolean;
  readonly labels: readonly MarkerSourceLabel[];
  readonly observedAt: number | null;
}

/**
 * Why an event has no marker.
 * unconfirmed: only processed so far.
 * conflict: equally strong copies disagree, or two different transactions claim to be the graduation.
 * unknown-mint, unknown-trader, unknown-side: the source did not say. It may be the chart's token or the viewer's trade.
 * unknown-time: no block time, or one ahead of the clock. So its candle is unknown.
 * rolled-back: a notice took its block back. A later copy names the same block. A trade that only
 * disappeared is not listed.
 * unverified: a pool for the token, without proof that the token graduated to it.
 */
export type MarkerWithheldReason =
  | "unconfirmed" | "conflict" | "unknown-mint" | "unknown-trader" | "unknown-side" | "unknown-time" | "rolled-back"
  | "unverified";

export interface WithheldMarker {
  readonly type: "trade" | "graduation";
  readonly id: string;
  readonly reason: MarkerWithheldReason;
}

export interface TradeGraduationMarkerInput {
  readonly network: LiveChartNetwork;
  readonly mint: string;
  /** The viewer's own wallet. The host must have checked that it is theirs. Null without one: then no trade is shown. */
  readonly wallet: string | null;
  readonly interval: Interval;
  /** The candles on the chart, oldest first. Slots of a live chart fit when those without a candle are left out. */
  readonly candles: readonly Pick<Candle, "time">[];
  /** In the order of arrival. At most MAX_MARKER_EVENTS. */
  readonly events: readonly MarkerEvent[];
  /** Null or left out when the source was not read. That is unknown, not empty. */
  readonly trades?: MarkerSourceReading | null;
  readonly graduations?: MarkerSourceReading | null;
  /** The host's clock, unix seconds. */
  readonly asOf: number;
  /** After this many seconds a reading is stale. So is an event that is still not final. Solana needs about 13. */
  readonly maxAgeSeconds: number;
}

export interface TradeGraduationMarkers {
  readonly network: LiveChartNetwork;
  readonly mint: string;
  readonly interval: Interval;
  readonly asOf: number;
  /** Oldest first. `markersInWindow` cuts them to the visible part. */
  readonly markers: readonly (OwnTradeMarker | VerifiedGraduationMarker)[];
  readonly withheld: readonly WithheldMarker[];
  readonly trades: MarkerSourceStatus;
  readonly graduation: MarkerSourceStatus;
}

export const MAX_MARKER_EVENTS = 100_000;

const NETWORKS: readonly unknown[] = ["devnet", "localnet", "synthetic"];
/** SPL token amounts are unsigned 64-bit integers. */
const MAX_AMOUNT = 2n ** 64n - 1n;
/** Longer than any event id. A signature has at most 88 characters. */
const MAX_TEXT_LENGTH = 256;
/** Block times are estimates of the validators. This much ahead of the clock is still normal. */
const MAX_AHEAD_SECONDS = 60;

/**
 * How much a copy proves.
 * gone: a later notice took it back.
 * late: it came after such a notice, from the same block and no stronger.
 * contradicted: it is finalized, and a later notice took it back all the same.
 */
const RANK = Object.freeze({ gone: -2, late: -1, processed: 0, contradicted: 1, confirmed: 2, finalized: 3 });

/** What a copy may leave open. Null means that it does not say. */
interface Facts {
  readonly mint: string | null;
  readonly trader: string | null;
  readonly time: number | null;
  readonly outcome: "buy" | "sell" | "failed" | null;
  readonly amount: bigint | null;
  readonly verified: boolean | null;
  readonly pool: string | null;
}

/** One delivery of an event, or what several deliveries of it say together. */
interface Copy extends Facts {
  readonly type: "trade" | "graduation";
  readonly id: string;
  readonly signature: string;
  readonly slot: number;
  /** The rank of its commitment alone. */
  readonly level: number;
  readonly rank: number;
  readonly disputed: boolean;
}

function fields(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) throw new TypeError(what + " must be an object");
  return value as Readonly<Record<string, unknown>>;
}

/** A copy of the list. Its length is read once and bounded, and its iterator is not used. */
function eventList(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new TypeError("marker events must be an array");
  const given = value as readonly unknown[];
  const count = given.length;
  if (count > MAX_MARKER_EVENTS) throw new RangeError("marker events must hold at most " + MAX_MARKER_EVENTS + " entries");
  return Array.from({ length: count }, (_, at) => given[at]);
}

function text(value: unknown, what: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_TEXT_LENGTH) {
    throw new RangeError(what + " must be a string of 1 to " + MAX_TEXT_LENGTH + " characters");
  }
  return value;
}

function whole(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(what + " must be a nonnegative safe integer");
  }
  return value;
}

/** Reads a value that the source may leave open. */
function optional<T>(value: unknown, what: string, read: (value: unknown, what: string) => T): T | null {
  return value === undefined || value === null ? null : read(value, what);
}

function flag(value: unknown, what: string): boolean {
  if (typeof value !== "boolean") throw new TypeError(what + " must be a boolean");
  return value;
}

function baseUnits(value: unknown, what: string): bigint {
  if (typeof value !== "bigint" || value < 1n || value > MAX_AMOUNT) {
    throw new RangeError(what + " must be a bigint from 1 to 2^64 - 1. Leave it out when it is unknown");
  }
  return value;
}

const OPEN: Omit<Facts, "mint" | "trader"> =
  Object.freeze({ time: null, outcome: null, amount: null, verified: null, pool: null });

/** Whether an event is about the chart's token and the viewer, as far as it says. */
function mayBelong(event: Pick<Copy, "mint" | "trader">, mint: string, wallet: string | null): boolean {
  return (event.mint === null || event.mint === mint) && (event.trader === null || event.trader === wallet);
}

/** What one event says. Each field is read once. Its details matter only when the event may belong here. */
function readCopy(
  given: Readonly<Record<string, unknown>>, type: "trade" | "graduation", what: string, mint: string, wallet: string | null,
  rankOf: (id: string, slot: number, commitment: unknown) => Pick<Copy, "level" | "rank">,
): Copy {
  const {
    id: givenId, signature, slot: givenSlot, commitment, mint: givenMint, trader: givenTrader, disputed, blockTime, outcome,
    baseSize, verified, pool,
  } = given;
  const id = text(givenId, what + " id");
  const slot = whole(givenSlot, what + " slot");
  const envelope = {
    type, id, slot, ...rankOf(id, slot, commitment),
    signature: text(signature, what + " signature"),
    mint: optional(givenMint, what + " mint", text),
    trader: type === "trade" ? optional(givenTrader, what + " trader", text) : null,
    disputed: type === "trade" && optional(disputed, what + " disputed", flag) === true,
  };
  if (!mayBelong(envelope, mint, wallet)) return { ...envelope, ...OPEN };
  const time = optional(blockTime, what + " block time", whole);
  if (type === "graduation") {
    return {
      ...envelope, ...OPEN, time, verified: flag(verified, what + " verified"), pool: optional(pool, what + " pool", text),
    };
  }
  if (outcome !== "buy" && outcome !== "sell" && outcome !== "failed" && outcome !== "unknown-side") {
    throw new RangeError(what + " outcome must be buy, sell, failed or unknown-side");
  }
  return {
    ...envelope, ...OPEN, time, outcome: outcome === "unknown-side" ? null : outcome,
    amount: optional(baseSize, what + " base size", baseUnits),
  };
}

/**
 * Every delivery with its rank. The walk starts at the end of the list, so a delivery meets only the notices that
 * came after it.
 */
function readEvents(events: readonly unknown[], network: string, mint: string, wallet: string | null): Copy[] {
  const removed: Record<string, true> = Object.create(null) as Record<string, true>;
  /** The lowest slot that the cluster went back to later on. */
  let floor = Infinity;
  const rankOf = (id: string, slot: number, commitment: unknown): Pick<Copy, "level" | "rank"> => {
    if (commitment !== "processed" && commitment !== "confirmed" && commitment !== "finalized") {
      throw new RangeError("a marker event has an unknown commitment");
    }
    const level = RANK[commitment];
    if (slot <= floor && removed[id] !== true) return { level, rank: level };
    return { level, rank: commitment === "finalized" ? RANK.contradicted : RANK.gone };
  };
  return events.map((event, at) => ({ event, what: "marker event " + at })).reverse().flatMap(({ event, what }): Copy[] => {
    const given = fields(event, what);
    const { type, network: from } = given;
    if (text(from, what + " network") !== network) return [];
    switch (type) {
      case "rollback":
        floor = Math.min(floor, whole(given["slot"], what + " slot"));
        return [];
      case "removed":
        removed[text(given["id"], what + " id")] = true;
        return [];
      case "trade":
      case "graduation":
        return type === "trade" && wallet === null ? [] : [readCopy(given, type, what, mint, wallet, rankOf)];
      default:
        throw new RangeError(what + " has an unknown type");
    }
  });
}

/** The copies that still count for something. The transaction is the unit: its events share one block and one fate. */
function withoutGone(copies: readonly Copy[]): Copy[] {
  /** By block and transaction: the strongest level that was taken back. */
  const taken: Record<string, number> = Object.create(null) as Record<string, number>;
  const blockOf = ({ slot, signature }: Copy): string => slot + ":" + signature;
  for (const copy of copies) {
    if (copy.rank !== copy.level) taken[blockOf(copy)] = Math.max(taken[blockOf(copy)] ?? RANK.gone, copy.level);
  }
  return copies.filter(({ rank }) => rank !== RANK.gone).map((copy) => {
    const { rank, level } = copy;
    const late = rank === level && level !== RANK.finalized && level <= (taken[blockOf(copy)] ?? RANK.gone);
    return late ? { ...copy, rank: RANK.late } : copy;
  });
}

/** The one value that the copies give. Null when none gives one, undefined when two of them differ. */
function agreed<T>(values: readonly (T | null)[]): T | null | undefined {
  const known = values.filter((value) => value !== null);
  return known.every((value) => value === known[0]) ? known[0] ?? null : undefined;
}

function strongest(copies: readonly Copy[]): number {
  return copies.reduce<number>((most, copy) => Math.max(most, copy.rank), RANK.gone);
}

/** What the copies of one event say together, or undefined when nobody can tell. See the rules at the top. */
function settle(copies: readonly Copy[]): Copy | undefined {
  const rank = strongest(copies);
  const best = copies.filter((copy) => copy.rank === rank);
  const slot = agreed(best.map((copy) => copy.slot));
  const signature = agreed(best.map((copy) => copy.signature));
  if (slot == null || signature == null || best.some((copy) => copy.disputed)) return undefined;
  const weaker = copies.filter((copy) => copy.rank < rank && copy.slot === slot && copy.signature === signature);
  const fact = <K extends keyof Facts>(key: K): Facts[K] | undefined => {
    const value = agreed<Facts[K]>(best.map((copy) => copy[key]));
    return value === null ? agreed<Facts[K]>(weaker.map((copy) => copy[key])) : value;
  };
  const [mint, trader, time, outcome, amount, verified, pool] = [
    fact("mint"), fact("trader"), fact("time"), fact("outcome"), fact("amount"), fact("verified"), fact("pool"),
  ];
  if (mint === undefined || trader === undefined || time === undefined || outcome === undefined || amount === undefined
    || verified === undefined || pool === undefined) return undefined;
  const { type, id } = best.reduce((first, copy) => (copy.id < first.id ? copy : first));
  return { type, id, rank, level: rank, disputed: false, signature, slot, mint, trader, time, outcome, amount, verified, pool };
}

/** The copies of each event together, ordered by event id. */
function byEvent(copies: readonly Copy[]): Copy[][] {
  const groups: Record<string, Copy[]> = Object.create(null) as Record<string, Copy[]>;
  for (const copy of copies) (groups[copy.id] ??= []).push(copy);
  return Object.keys(groups).sort().map((id) => groups[id]!);
}

/** A reading as far as it can be used: an age that is not known is null. */
interface Reading {
  readonly coverage: "complete" | "partial" | "unknown";
  readonly observedAt: number | null;
  readonly age: number | null;
}

function readSource(value: unknown, what: string, asOf: number): Reading {
  if (value === undefined || value === null) return { coverage: "unknown", observedAt: null, age: null };
  const { coverage, observedAt: given } = fields(value, what);
  if (coverage !== "complete" && coverage !== "partial" && coverage !== "unknown") {
    throw new RangeError(what + " coverage must be complete, partial or unknown");
  }
  const observedAt = optional(given, what + " observedAt", whole);
  // A reading from the future has no known age, because the two clocks do not agree.
  const age = observedAt === null || observedAt > asOf + MAX_AHEAD_SECONDS ? null : Math.max(0, asOf - observedAt);
  return { coverage, observedAt, age };
}

function statusOf(
  { coverage, observedAt, age }: Reading, markers: readonly ObservedMarker[], withheld: boolean, maxAge: number,
): MarkerSourceStatus {
  const shows = (evidence: MarkerEvidence): boolean => markers.some((marker) => marker.evidence === evidence);
  const labels: MarkerSourceLabel[] = [
    ...(coverage === "partial" || withheld ? ["partial" as const] : []),
    ...((age !== null && age > maxAge) || shows("stale") ? ["stale" as const] : []),
    ...(coverage === "unknown" || age === null || shows("unknown") ? ["unknown" as const] : []),
  ];
  return Object.freeze({ complete: labels.length === 0, labels: Object.freeze(labels), observedAt });
}

function evidenceOf(rank: number, time: number, { age }: Reading, asOf: number, maxAge: number): MarkerEvidence {
  if (rank === RANK.finalized) return "finalized";
  if (rank === RANK.contradicted) return "unknown";
  if (asOf - time > maxAge || (age !== null && age > maxAge)) return "stale";
  return age === null ? "unknown" : "provisional";
}

/** Added to the label, so a surface that prints only labels says it too. */
const EVIDENCE_TEXT: Readonly<Record<MarkerEvidence, string>> = Object.freeze({
  finalized: "", provisional: ", not final yet", stale: ", stale: not seen final", unknown: ", outcome unknown",
});

/** The buckets that have a candle. A hole in the list is refused at once, so a huge length is cheap to refuse. */
function candleStarts(candles: unknown, interval: Interval): Readonly<Record<number, true>> {
  if (!Array.isArray(candles)) throw new TypeError("candles must be an array");
  const starts: Record<number, true> = Object.create(null) as Record<number, true>;
  let previous = -1;
  for (let at = 0, { length } = candles; at < length; at += 1) {
    const time = whole(fields(candles[at], "candle " + at)["time"], "candle time");
    if (time <= previous) throw new RangeError("candles must be strictly increasing in time");
    if (bucketStart(time, interval) !== time) throw new RangeError("a candle does not start on the chart's interval");
    starts[time] = true;
    previous = time;
  }
  return starts;
}

/**
 * Builds the markers. Throws TypeError or RangeError when the input is malformed, or when the network is not
 * devnet, localnet or synthetic. An event that is only incomplete is withheld instead. The result is frozen.
 */
export function buildTradeGraduationMarkers(input: TradeGraduationMarkerInput): TradeGraduationMarkers {
  const {
    network, mint: givenMint, wallet: givenWallet, interval, candles, events, trades, graduations, asOf: now, maxAgeSeconds,
  } = input;
  if (!NETWORKS.includes(network)) {
    throw new RangeError("chart markers are for devnet, localnet or synthetic events, got " + String(network));
  }
  const mint = text(givenMint, "chart mint");
  const wallet = optional(givenWallet, "viewer wallet", text);
  if (!isInterval(interval)) throw new RangeError("unsupported candle interval");
  const asOf = whole(now, "asOf");
  const maxAge = whole(maxAgeSeconds, "maxAgeSeconds");
  const starts = candleStarts(candles, interval);
  // Without a wallet nobody looked for the viewer's trades, however complete the source is.
  const tradeSource = readSource(wallet === null ? null : trades, "trades reading", asOf);
  const graduationSource = readSource(graduations, "graduations reading", asOf);
  const copies = withoutGone(readEvents(eventList(events), network, mint, wallet));

  const hide = ({ type, id }: Copy, reason: MarkerWithheldReason): WithheldMarker => Object.freeze({ type, id, reason });
  const timely = (event: Copy): event is Copy & { readonly time: number } =>
    event.time !== null && event.time <= asOf + MAX_AHEAD_SECONDS;

  /** The settled events of one type that may belong here. The others are withheld. */
  const settled = (type: Copy["type"]): { readonly known: Copy[]; readonly withheld: WithheldMarker[] } => {
    const known: Copy[] = [];
    const withheld: WithheldMarker[] = [];
    for (const group of byEvent(copies.filter((copy) => copy.type === type))) {
      const event = settle(group);
      const rank = strongest(group);
      const unconfirmed = rank === RANK.late ? "rolled-back" : rank === RANK.processed ? "unconfirmed" : null;
      if (event === undefined) {
        const ours = group.find((copy) => mayBelong(copy, mint, wallet));
        if (ours !== undefined) withheld.push(hide(ours, unconfirmed ?? "conflict"));
      } else if (mayBelong(event, mint, wallet) && event.outcome !== "failed") {
        if (event.mint === null) withheld.push(hide(event, "unknown-mint"));
        else if (type === "trade" && event.trader === null) withheld.push(hide(event, "unknown-trader"));
        else if (unconfirmed !== null) withheld.push(hide(event, unconfirmed));
        else known.push(event);
      }
    }
    return { known, withheld };
  };

  const observed = (
    { id, signature, slot, rank, time }: Copy & { readonly time: number }, source: Reading,
  ): ObservedMarker & { readonly time: number } => {
    const candleTime = bucketStart(time, interval);
    return {
      id, network, mint, signature, slot, time, evidence: evidenceOf(rank, time, source, asOf, maxAge), candleTime,
      hasCandle: starts[candleTime] === true,
    };
  };

  const own = settled("trade");
  const ownMarkers = own.known.flatMap((event): OwnTradeMarker[] => {
    const { outcome, amount } = event;
    if (outcome !== "buy" && outcome !== "sell") own.withheld.push(hide(event, "unknown-side"));
    else if (!timely(event)) own.withheld.push(hide(event, "unknown-time"));
    else {
      const facts = observed(event, tradeSource);
      const label = outcome + EVIDENCE_TEXT[facts.evidence] + (amount === null ? ", amount unknown" : "");
      return [Object.freeze({ ...facts, audience: "private", kind: outcome, label, amount })];
    }
    return [];
  });

  // Two programs can report one graduation, each with its own id. So the token's reports are settled once more, together.
  const moves = settled("graduation");
  const proven = moves.known.filter(({ verified }) => verified === true);
  const graduation = proven.length === 0 ? null : settle(proven);
  const drawn = graduation != null && timely(graduation)
    ? { ...observed(graduation, graduationSource), pool: graduation.pool } : null;
  const graduationMarkers: VerifiedGraduationMarker[] = drawn === null ? [] : [Object.freeze({
    ...drawn, audience: "public", kind: "graduation", label: "graduation" + EVIDENCE_TEXT[drawn.evidence],
  })];
  // It graduated once. Where that is known, no other pool matters any more.
  const otherMoves = drawn !== null ? [] : [
    ...moves.withheld,
    ...moves.known.filter(({ verified }) => verified !== true).map((event) => hide(event, "unverified")),
    ...proven.map((event) => hide(event, graduation === undefined ? "conflict" : "unknown-time")),
  ];

  return Object.freeze({
    network, mint, interval, asOf,
    markers: Object.freeze([...ownMarkers, ...graduationMarkers]
      .sort((a, b) => a.time - b.time || a.slot - b.slot || (a.id < b.id ? -1 : 1))),
    withheld: Object.freeze([...own.withheld, ...otherMoves]),
    trades: statusOf(tradeSource, ownMarkers, own.withheld.length > 0, maxAge),
    graduation: statusOf(graduationSource, graduationMarkers, otherMoves.length > 0, maxAge),
  });
}
