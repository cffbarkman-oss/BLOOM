/**
 * One digest per user and day over the tokens on that user's watchlist.
 *
 * It puts three facts per token into one message: how the price changed, whether liquidity fell by a warning
 * share, and whether a graduation was verified. Nothing is sent and nothing is stored. The caller gets a
 * delivery record for its channels, and the marks that it has to keep.
 *
 * Which day. A digest covers the last local calendar day that has ended in the user's time zone, so it never
 * describes a day that still runs. A day has 23 or 25 hours when the clocks change. A day that no run covered in
 * time is skipped: the next digest covers the last ended day only. A user who moves to another time zone can
 * miss some hours or see them twice, but never gets a second digest for one date.
 *
 * Once per day. `issued` holds the last day of each user. Pass in the marks of the previous run, and store
 * the returned ones before anything is sent. The marks are required, because without them every
 * run would look like the first. A crash between the two gives the same `digestId` again, so a receiver can drop
 * the repeat. When a user is deleted, delete the mark as well.
 *
 * Who gets one. Only a user whose opt-in is exactly true. Quiet hours hold the digest back until they end. Every
 * watchlist names its owner. A list of somebody else refuses that user's digest. A user record that cannot
 * be read refuses that one user and nobody else.
 *
 * What the labels mean, for the price and the liquidity of one token:
 * - complete: every read gave a value, and used readings are at most `maxAgeSeconds` apart. Both ends of
 *   the day count too.
 * - partial: there is a gap, a failed read or a reading that was refused. What is shown is only what was seen.
 * - stale: the last usable reading was already too old when the day ended, or a later read failed.
 * - unknown: there is nothing to compare.
 * The first reading is the last one from before the day, at most a day older. So a fall at midnight is not lost
 * between two digests. Missing data is never shown as zero, as "no change" or as an all-clear.
 *
 * Price changes are exact integer ratios. They are cut, not rounded, to a hundredth of a percent. The records hold the
 * exact prices. The texts are in English.
 */

import { createHash } from "node:crypto";
import type { Channel } from "./alerts.js";
import type { Delivery } from "./delivery.js";
import { createDigestBatcher, type Digest } from "./digest.js";
import { proposeWatchlistRules, type ProposalSet } from "./from-context.js";
import type { LiveAlertNetwork, LiveGraduationDelivery } from "./gate-live-alert-rollback.js";
import { liquidityDrop } from "./liquidity-drop.js";
import type { PollReading } from "./liquidity-watch.js";
import { DISCORD_MAX, TELEGRAM_MAX, escapeTelegramMarkdownV2 } from "./network-channels.js";
import { createPriceCrossAlerts, type PriceCrossObserved, type PriceReading } from "./price-cross-alert.js";
import { QUIET_HOURS_MAX_SECONDS, createQuietHours, type QuietHours, type QuietHoursPolicy } from "./quiet-hours.js";
import { BoundedSeenSet } from "./seen-set.js";
import { isSolanaAddress } from "./telegram-commands.js";

/** The rule id of the digest's delivery record. */
export const WATCHLIST_DIGEST_RULE_ID = "watchlist-daily-digest";

export type WatchlistDataLabel = "complete" | "partial" | "stale" | "unknown";

export interface WatchlistDigestUser {
  userId: string;
  /** Only exactly true gives a digest. */
  optedIn: boolean;
  /** IANA time zone. It decides when the user's day ends. */
  timeZone: string;
  /** Null when the user has set none. It must be given, so a lost setting cannot switch quiet hours off. */
  quietHours: Pick<QuietHoursPolicy, "startMinute" | "endMinute"> | null;
  channels: readonly Channel[];
  /** The user's own lists. `ownerId` comes from the store of the lists, not from this user record. */
  watchlists: readonly { ownerId: string; mints: readonly string[] }[];
}

/** A `PollReading` of `LiquidityWatch.poll` fits as it is. Null means a failed read or no pair, never zero. */
export type WatchlistLiquidityReading = Omit<PollReading, "usd"> & { usd: number | null };

export interface WatchlistGraduationFeed {
  /** The span whose finalized events were all seen, `toAt` exclusive. Null when that is not known. */
  watched: { fromAt: number; toAt: number } | null;
  /** From `createLiveMarketAlerts`. Repeats of one event are fine. */
  deliveries: readonly LiveGraduationDelivery[];
}

/** The last day a user got a digest for. Plain JSON data. */
export interface WatchlistDigestMark {
  userId: string;
  /** YYYY-MM-DD */
  day: string;
}

export interface WatchlistDigestInput {
  /** Unix seconds from the host's clock. */
  now: number;
  /** The network that all market data below comes from. */
  network: LiveAlertNetwork;
  users: readonly WatchlistDigestUser[];
  /** Give the day itself and the day before it, one unit per token. The order does not matter. */
  prices: readonly PriceReading[];
  /** The same span as for the prices. */
  liquidity: readonly WatchlistLiquidityReading[];
  graduations: WatchlistGraduationFeed;
  /** `issued` of the previous run, or an empty list at first. Malformed marks throw. */
  issued: readonly WatchlistDigestMark[];
  /** The longest time without a reading that still counts as complete. Default 3,600, at most a day. */
  maxAgeSeconds?: number;
  /** Time after midnight for late and finalizing data to arrive. Default 300, at most an hour. */
  settleSeconds?: number;
  /** A fall in liquidity from this share on is a warning, in basis points. Default 3,000. */
  minLiquidityDropBps?: number;
}

export interface WatchlistPriceDay {
  label: WatchlistDataLabel;
  /** Why the label is not "complete". */
  reasons: string[];
  /** Null when the change is not known. */
  change: {
    /** Exact. A change too small for one basis point is still "up" or "down". */
    direction: "up" | "down" | "flat";
    /** Whole basis points of the first price, cut towards zero, with a minus sign for a fall. */
    bps: string;
    unit: string;
    first: PriceCrossObserved;
    last: PriceCrossObserved;
  } | null;
}

export interface WatchlistLiquidityDay {
  label: WatchlistDataLabel;
  reasons: string[];
  /** The deepest fall from an earlier high, if it reached the warning share. Null is not an all-clear. */
  warning: { dropBps: number; fromUsd: number; toUsd: number; fromAt: number; at: number } | null;
  /** The last usable reading. */
  last: { usd: number; at: number } | null;
}

export interface WatchlistGraduationDay {
  label: WatchlistDataLabel;
  reasons: string[];
  /** A finalized graduation on this day. Null means that none was seen, which `label` puts in context. */
  verified: { at: number; slot: number; eventId: string } | null;
}

export interface WatchlistTokenDay {
  mint: string;
  price: WatchlistPriceDay;
  liquidity: WatchlistLiquidityDay;
  graduation: WatchlistGraduationDay;
  /** The token's line in the message. */
  text: string;
}

export interface WatchlistDailyDigest {
  /** The same user and day always give the same id. */
  digestId: string;
  userId: string;
  day: string;
  timeZone: string;
  network: LiveAlertNetwork;
  /** True only when every label is "complete" and no watchlist entry was left out. */
  complete: boolean;
  /** Graduations first, then liquidity warnings, then the largest price changes, then unknown ones. */
  tokens: WatchlistTokenDay[];
  /** Tokens that the message has no room for. They are in `tokens`. */
  notInMessage: number;
  /** Watchlist entries that are no token address. */
  skipped: ProposalSet["skipped"];
  /** The batch record, with one line per token. */
  digest: Digest;
  /** The one message, ready for `AlertChannel.send`. It has not been sent. */
  delivery: Delivery;
}

export type WatchlistDigestOutcome =
  | { userId: string; status: "produced"; digest: WatchlistDailyDigest }
  | { userId: string; status: "already-produced"; day: string }
  | { userId: string; status: "opted-out" }
  /** Run again at `nextAt`. The day is not used up. */
  | { userId: string; status: "held"; reason: "quiet-hours" | "day-just-ended"; nextAt: number }
  | { userId: string; status: "empty-watchlist"; day: string }
  /** No digest, and the day is not used up. `userId` is null when it cannot be read. */
  | { userId: string | null; status: "refused"; reason: string };

/** A reading that was not used. The token that it names is partial at best, unless its graduation is verified. */
export interface WatchlistRefusedReading {
  feed: "price" | "liquidity" | "graduation";
  /** Its place in the list that was given. */
  position: number;
  reason: string;
}

export interface WatchlistDigestRun {
  /** One per user, in the order given. */
  outcomes: WatchlistDigestOutcome[];
  /** Store this before sending, and pass it to the next run. It also keeps the marks of users who were not in this run. */
  issued: WatchlistDigestMark[];
  refused: WatchlistRefusedReading[];
}

const DAY = 86_400;
const BPS = 10_000n;

interface Point<T> {
  readonly at: number;
  /** Order inside one second: slot, block position and event index, -1 where unknown. */
  readonly place: readonly number[];
  /** Null when this read gave no usable value. */
  readonly value: T | null;
  /** The host itself called the reading stale. */
  readonly stale: boolean;
}
interface Known<T> { readonly at: number; readonly value: T }
interface Feed<T> { points: Point<T>[]; refused: number }
type Feeds<T> = Record<string, Feed<T>>;
interface Price { readonly price: bigint; readonly denominator: bigint; readonly unit: string }
interface Graduation { readonly slot: number; readonly eventId: string }

/** One local calendar day, and the user's way of writing a time in it. */
interface LocalDay {
  readonly day: string;
  readonly fromAt: number;
  /** Exclusive. */
  readonly toAt: number;
  when(at: number): string;
}

function isSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= QUIET_HOURS_MAX_SECONDS;
}

function isName(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** An own copy, so each field is read once. Null for anything that cannot be read as a record. */
function copyOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  try {
    return { ...value };
  } catch {
    return null;
  }
}

/** An own copy of a list, read by position. Null for anything that cannot be read as a list. */
function listOf(value: unknown): unknown[] | null {
  if (!Array.isArray(value)) return null;
  const copy: unknown[] = [];
  try {
    for (let position = 0, size = value.length; position < size; position += 1) copy.push(value[position]);
  } catch {
    return null;
  }
  return copy;
}

function requireList(value: unknown, what: string): unknown[] {
  const list = listOf(value);
  if (list === null) throw new TypeError("the watchlist digest needs a list of " + what);
  return list;
}

function wholeNumber(value: number | undefined, fallback: number, min: number, max: number, name: string): number {
  const chosen = value ?? fallback;
  if (!Number.isSafeInteger(chosen) || chosen < min || chosen > max) {
    throw new RangeError(name + " must be a whole number from " + String(min) + " to " + String(max));
  }
  return chosen;
}

// ---------------------------------------------------------------- the day

/** UTC midnight of a date, in Unix seconds. */
function utcMidnight(day: string): number {
  return Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 1000;
}

function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const midnight = utcMidnight(value);
  return isSeconds(midnight) && new Date(midnight * 1000).toISOString().slice(0, 10) === value;
}

/** The last local day that had ended at `now`. Throws for a time zone that is not known. */
function lastEndedDay(timeZone: string, now: number): LocalDay {
  // Only the clock of this object is used. The window is there because quiet hours need one.
  const clock = createQuietHours({ timeZone, startMinute: 0, endMinute: 1 });
  const dateAt = (at: number): string => clock.localTime(at).slice(0, 10);
  /** The first second of a local date. No zone is a full day away from UTC, so the search starts there. */
  const startOf = (date: string): number => {
    let before = utcMidnight(date) - DAY, start = utcMidnight(date) + DAY;
    while (start - before > 1) {
      const middle = Math.floor((before + start) / 2);
      if (dateAt(middle) < date) before = middle;
      else start = middle;
    }
    return start;
  };
  const toAt = startOf(dateAt(now));
  const day = dateAt(toAt - 1);
  return {
    day, toAt, fromAt: startOf(day),
    when(at) {
      const local = clock.localTime(at);
      return local.slice(0, 10) === day ? local.slice(11, 16) : local.slice(0, 16).replace("T", " ");
    },
  };
}

// ---------------------------------------------------------------- market data

const checker = createPriceCrossAlerts({ rules: [] }, new BoundedSeenSet(1));

/** The price alerter's own check decides what a valid reading is. */
function pricePoint(own: Record<string, unknown>): Point<Price> {
  const position = own.position === undefined ? undefined : copyOf(own.position);
  const reading = { ...own, ...(position === undefined ? {} : { position }) } as unknown as PriceReading;
  checker.observe(reading, "reading");
  const { at, state, price, priceDenominator, unit } = reading;
  const { slot = -1, transactionIndex = -1, index = -1 } = reading.position ?? {};
  return { at, place: [slot, transactionIndex, index], stale: state === "stale",
    value: state === "valid" && price !== null ? { price, denominator: priceDenominator ?? 1n, unit } : null };
}

function liquidityPoint({ observedAt, usd }: Record<string, unknown>): Point<number> {
  if (typeof observedAt !== "number" || !isSeconds(Math.floor(observedAt))) throw new RangeError("a liquidity reading needs a time in Unix seconds");
  if (usd !== null && !(typeof usd === "number" && Number.isFinite(usd) && usd >= 0)) {
    throw new RangeError("liquidity must be zero or more, or null when it is not known");
  }
  return { at: Math.floor(observedAt), place: [], stale: false, value: usd };
}

/** Accepts only what the live alerts report: a finalized graduation on the network of this run. */
function graduationPoint({ kind, at, origin }: Record<string, unknown>, network: LiveAlertNetwork): Point<Graduation> {
  const from = copyOf(origin);
  if (kind !== "graduation" || from === null) throw new TypeError("not a graduation with its origin");
  const { network: seenOn, commitment, eventId, slot, blockTime } = from;
  if (seenOn !== network) throw new TypeError("the graduation is not from " + network);
  if (commitment !== "finalized") throw new TypeError("the graduation is not finalized, so it is not verified");
  if (!isName(eventId) || !isSeconds(slot) || !isSeconds(at) || at !== blockTime) throw new TypeError("the graduation's event is malformed");
  return { at, place: [slot], stale: false, value: { slot, eventId } };
}

/** The key for readings that name no token. It is no address, so no token can have it. */
const UNNAMED = "";

/** The readings of each token, in time order. */
function gather<T>(feed: WatchlistRefusedReading["feed"], list: readonly unknown[], refused: WatchlistRefusedReading[],
  read: (own: Record<string, unknown>) => Point<T>): Feeds<T> {
  const feeds: Feeds<T> = Object.create(null) as Feeds<T>;
  for (const [position, entry] of list.entries()) {
    const own = copyOf(entry);
    const mint = own !== null && typeof own.mint === "string" && isSolanaAddress(own.mint) ? own.mint : UNNAMED;
    const token = feeds[mint] ??= { points: [], refused: 0 };
    const refuse = (reason: string): void => {
      refused.push({ feed, position, reason });
      token.refused += 1;
    };
    if (own === null || mint === UNNAMED) {
      refuse(own === null ? "the reading cannot be read" : "the reading names no token address");
      continue;
    }
    try {
      token.points.push(read(own));
    } catch (error) {
      refuse(error instanceof Error ? error.message : "the reading cannot be used");
    }
  }
  for (const { points } of Object.values(feeds)) {
    points.sort((a, b) => a.at - b.at || a.place.reduce((order, value, rank) => order || value - (b.place[rank] ?? -1), 0));
  }
  return feeds;
}

interface DayView<T> {
  readonly label: WatchlistDataLabel;
  readonly reasons: string[];
  /** The last usable reading before the day, then all usable ones of the day. */
  readonly used: readonly Known<T>[];
}

function viewDay<T>(feed: Feed<T> | undefined, day: LocalDay, maxAge: number): DayView<T> {
  const { fromAt, toAt, when } = day;
  const points = (feed?.points ?? []).filter(point => point.at >= fromAt - DAY && point.at < toAt);
  const usable = points.flatMap(({ at, value }): Known<T>[] => value === null ? [] : [{ at, value }]);
  // A reading at midnight belongs to this day alone, so only this day can compare the step to it.
  const used = usable.slice(Math.max(0, usable.filter(({ at }) => at < fromAt).length - 1));
  const failed = points.filter(point => point.value === null && point.at >= fromAt).length + (feed?.refused ?? 0);
  const failures = failed === 0 ? [] : [String(failed) + (failed === 1 ? " reading was" : " readings were") + " not usable"];

  const last = used.at(-1);
  if (last === undefined) {
    const old = points.some(point => point.stale);
    return { label: old ? "stale" : "unknown", reasons: [old ? "only stale readings" : "no usable reading", ...failures], used };
  }
  const ended = toAt - last.at > maxAge || points.at(-1)?.value === null;
  let previous = Math.min(used[0]!.at, fromAt); // `last` exists, so there is a first one.
  let gap: readonly [number, number] = [previous, previous];
  for (const { at } of used) {
    if (at - previous > gap[1] - gap[0]) gap = [previous, at];
    previous = at;
  }
  const reasons = [
    ...(ended ? ["no usable reading after " + when(last.at)] : []),
    ...(gap[1] - gap[0] > maxAge ? ["no usable reading between " + when(gap[0]) + " and " + when(gap[1])] : []),
    ...failures,
  ];
  return { label: ended ? "stale" : reasons.length > 0 ? "partial" : "complete", reasons, used };
}

// ---------------------------------------------------------------- facts and their text

/** Hundredths of a percent, e.g. 1234 is "12.34%". */
function percent(bps: bigint): string {
  return (bps / 100n).toString() + "." + (bps % 100n).toString().padStart(2, "0") + "%";
}

function dollars(usd: number): string {
  return (usd > 0 && usd < 0.01 ? "under 0.01" : usd.toFixed(2)) + " USD";
}

/** " (partial: ...)", or nothing for complete data. */
function note({ label, reasons }: Pick<DayView<unknown>, "label" | "reasons">): string {
  return label === "complete" ? "" : " (" + label + ": " + reasons.join("; ") + ")";
}

/** For a change that is not known. The label is left out when it only repeats that. */
function why(fact: Pick<DayView<unknown>, "label" | "reasons">): string {
  return fact.label === "unknown" ? ": " + fact.reasons.join("; ") + "." : note(fact) + ".";
}

interface Told<T> { readonly fact: T; readonly text: string }

function tellPrice(view: DayView<Price>, when: LocalDay["when"]): Told<WatchlistPriceDay> & { readonly size: bigint } {
  const { label, reasons, used } = view;
  const first = used[0], last = used.at(-1);
  const unknown = (...causes: string[]) => {
    const fact: WatchlistPriceDay = { label: label === "stale" ? "stale" : "unknown", reasons: [...causes, ...reasons], change: null };
    return { fact, size: -1n, text: "Price change unknown" + why(fact) };
  };
  if (first === undefined || last === undefined) return unknown();
  // By time, because the same reading can be given twice.
  if (first.at === last.at) return unknown("only one usable reading");
  if (used.some(({ value }) => value.unit !== first.value.unit)) return unknown("the readings use more than one unit");
  if (first.value.price === 0n) return unknown("the first price was zero");

  const before = first.value.price * last.value.denominator, after = last.value.price * first.value.denominator;
  const direction = after > before ? "up" : after < before ? "down" : "flat";
  const size = (after > before ? after - before : before - after) * BPS / before;
  const seen = ({ at, value }: Known<Price>): PriceCrossObserved => ({ price: value.price.toString(),
    ...(value.denominator === 1n ? {} : { priceDenominator: value.denominator.toString() }), observedAt: at });
  const change = { direction, bps: (direction === "down" && size > 0n ? "-" : "") + size.toString(), unit: first.value.unit,
    first: seen(first), last: seen(last) } as const;
  const moved = direction === "flat" ? "Price ended where it began"
    : "Price " + direction + " " + (size === 0n ? "less than 0.01%" : percent(size));
  const span = label === "complete" ? "" : " from " + when(first.at) + " to " + when(last.at);
  return { fact: { label, reasons, change }, size, text: moved + span + note(view) + "." };
}

function tellLiquidity(view: DayView<number>, when: LocalDay["when"], minDropBps: number): Told<WatchlistLiquidityDay> {
  const { used } = view;
  const first = used[0], end = used.at(-1);
  if (first === undefined || end === undefined || first.at === end.at) {
    const fact: WatchlistLiquidityDay = { label: view.label === "stale" ? "stale" : "unknown", warning: null,
      reasons: [...(end === undefined ? [] : ["only one usable reading"]), ...view.reasons], last: end === undefined ? null : { usd: end.value, at: end.at } };
    const seen = end === undefined ? "" : " Last reading " + dollars(end.value) + " at " + when(end.at) + ".";
    return { fact, text: "Liquidity change unknown" + why(fact) + seen };
  }

  let high = first;
  let warning: WatchlistLiquidityDay["warning"] = null;
  for (const { at, value: usd } of used) {
    if (usd >= high.value) { high = { at, value: usd }; continue; }
    // Below the high, so the high is above zero, as `liquidityDrop` needs it.
    const { dropBps, triggered } = liquidityDrop({ previousUsd: high.value, currentUsd: usd }, { minDropBps });
    if (triggered && (warning === null || dropBps > warning.dropBps)) warning = { dropBps, fromUsd: high.value, toUsd: usd, fromAt: high.at, at };
  }
  const { label, reasons } = view;
  const closing = "Last reading " + dollars(end.value) + (label === "complete" ? "" : " at " + when(end.at)) + ".";
  // A fall that rounds to 100% is no drained pool while something is left.
  const share = (bps: number, left: number): string => bps === 10_000 && left > 0 ? "over 99.99%" : (bps / 100).toFixed(2) + "%";
  const text = warning !== null
    ? "Liquidity warning: fell " + share(warning.dropBps, warning.toUsd) + ", from " + dollars(warning.fromUsd) + " to "
      + dollars(warning.toUsd) + " at " + when(warning.at) + note(view) + "."
    : label === "complete" ? "No liquidity fall of " + share(minDropBps, 0) + " or more in the readings."
    : "Liquidity data is " + label + ": a fall may be missing (" + reasons.join("; ") + ").";
  return { fact: { label, reasons, warning, last: { usd: end.value, at: end.at } }, text: text + " " + closing };
}

/** How much of the day the graduation feed has seen. It is the same for every token. */
function viewGraduations({ watched, graduations }: Pick<Market, "watched" | "graduations">, day: LocalDay): Pick<DayView<Graduation>, "label" | "reasons"> {
  const { fromAt, toAt, when } = day;
  if (watched === null) return { label: "unknown", reasons: ["it is not known what the feed has seen"] };
  if (watched.fromAt <= fromAt && watched.toAt >= toAt) {
    // A report without a token could be about any of them.
    return graduations[UNNAMED] === undefined ? { label: "complete", reasons: [] } : { label: "partial", reasons: ["a report could not be read"] };
  }
  const start = Math.max(watched.fromAt, fromAt), end = Math.min(watched.toAt, toAt);
  return end <= start ? { label: "unknown", reasons: ["the feed has seen nothing of this day"] }
    : { label: "partial", reasons: ["the feed has only seen " + when(start) + " to " + when(end)] };
}

function tellGraduation(feed: Feed<Graduation> | undefined, seen: ReturnType<typeof viewGraduations>, day: LocalDay): Told<WatchlistGraduationDay> {
  const event = feed?.points.find(point => point.at >= day.fromAt && point.at < day.toAt);
  if (event?.value) {
    const { slot, eventId } = event.value;
    return { fact: { label: "complete", reasons: [], verified: { at: event.at, slot, eventId } },
      text: "Graduated at " + day.when(event.at) + ", finalized in slot " + String(slot) + "." };
  }
  if ((feed?.refused ?? 0) > 0) {
    return { fact: { label: seen.label === "unknown" ? "unknown" : "partial", verified: null,
      reasons: ["a graduation report could not be verified", ...seen.reasons] }, text: "A graduation report could not be verified." };
  }
  // A feed that missed something is said once, above the tokens.
  return { fact: { label: seen.label, reasons: [...seen.reasons], verified: null }, text: "" };
}

// ---------------------------------------------------------------- one user's digest

interface Market {
  readonly network: LiveAlertNetwork;
  readonly prices: Feeds<Price>;
  readonly liquidity: Feeds<number>;
  readonly graduations: Feeds<Graduation>;
  readonly watched: WatchlistGraduationFeed["watched"];
  readonly maxAge: number;
  readonly minDropBps: number;
}

function tellToken(mint: string, market: Market, day: LocalDay): { token: WatchlistTokenDay; rank: number; size: bigint } {
  const price = tellPrice(viewDay(market.prices[mint], day, market.maxAge), day.when);
  const liquidity = tellLiquidity(viewDay(market.liquidity[mint], day, market.maxAge), day.when, market.minDropBps);
  const graduation = tellGraduation(market.graduations[mint], viewGraduations(market, day), day);
  return {
    token: { mint, price: price.fact, liquidity: liquidity.fact, graduation: graduation.fact,
      text: mint + ": " + [graduation.text, liquidity.text, price.text].filter(text => text !== "").join(" ") },
    rank: graduation.fact.verified !== null ? 0 : liquidity.fact.warning !== null ? 1 : 2,
    size: price.size,
  };
}

const isComplete = ({ price, liquidity, graduation }: WatchlistTokenDay): boolean =>
  [price, liquidity, graduation].every(({ label }) => label === "complete");

function counted(count: number, one: string, many: string): string {
  return String(count) + " " + (count === 1 ? one : many);
}

/** The head stands first, so a length limit never takes the totals or the labels away. */
function headOf(tokens: readonly WatchlistTokenDay[], skipped: number, notShown: number, seen: ReturnType<typeof viewGraduations>, title: string): string {
  const incomplete = tokens.filter(token => !isComplete(token)).length;
  return [
    title,
    counted(tokens.length, "token", "tokens") + ": " + String(tokens.filter(token => token.graduation.verified !== null).length) + " graduated, "
      + counted(tokens.filter(token => token.liquidity.warning !== null).length, "liquidity warning", "liquidity warnings") + ", "
      + String(incomplete) + " with incomplete data.",
    ...(seen.label === "complete" ? [] : ["Graduation data is " + seen.label + ", so a graduation may be missing (" + seen.reasons.join("; ") + ")."]),
    ...(skipped === 0 ? [] : [counted(skipped, "watchlist entry was", "watchlist entries were") + " left out: not a token address."]),
    ...(notShown === 0 ? [] : [counted(notShown, "token does", "tokens do") + " not fit in this message."]),
    "These are observations, not trade signals. A token without a warning can still be risky.",
    "",
  ].join("\n");
}

/** How many lines fit the strictest channel, so that no channel has to cut the message. */
function fitting(head: string, lines: readonly string[], channels: readonly Channel[]): number {
  let plain = head.length, escaped = escapeTelegramMarkdownV2(head).length, count = 0;
  for (const line of lines) {
    plain += 1 + line.length;
    escaped += 1 + escapeTelegramMarkdownV2(line).length;
    if ((channels.includes("discord") && plain > DISCORD_MAX) || (channels.includes("telegram") && escaped > TELEGRAM_MAX)) break;
    count += 1;
  }
  return count;
}

interface Reader { readonly userId: string; readonly timeZone: string; readonly channels: readonly Channel[]; readonly mints: readonly string[] }

/** A string is the reason why there is no digest. Null means that nothing is watched. */
function digestFor({ userId, timeZone, channels, mints }: Reader, market: Market, day: LocalDay, now: number): WatchlistDailyDigest | string | null {
  // Only a token that this user's own list names gets a rule, and only a token with a rule gets a line.
  const { proposals, skipped } = proposeWatchlistRules({ mints, channels });
  if (proposals.length === 0) return skipped.length === 0 ? null : "no watchlist entry is a token address";
  const told = proposals.flatMap(({ rule }) => rule.source.kind === "token" ? [{ rule, ...tellToken(rule.source.mint, market, day) }] : [])
    .sort((a, b) => a.rank - b.rank || (a.size > b.size ? -1 : a.size < b.size ? 1 : byCodeUnit(a.token.mint, b.token.mint)));

  const batcher = createDigestBatcher({ periodSeconds: day.toAt - day.fromAt, originSeconds: day.fromAt });
  for (const { rule, token } of told) {
    // The facts are those of the whole day, so they are dated to its last second.
    const verdict = batcher.add(userId, { ruleId: rule.id, mint: token.mint, channels: rule.channels, message: token.text, at: day.toAt - 1 });
    if (!verdict.accepted) return verdict.reason;
  }
  const digest = batcher.flush(now).digests[0]!; // The day has ended, and it has at least one line.

  const tokens = told.map(({ token }) => token);
  const seen = viewGraduations(market, day);
  const title = "Watchlist digest for " + day.day + " (" + timeZone + ", " + market.network + ").";
  const lines = tokens.map(({ text }) => text);
  const shown = fitting(headOf(tokens, skipped.length, tokens.length, seen, title), lines, digest.channels);
  const notInMessage = tokens.length - shown;
  const message = [headOf(tokens, skipped.length, notInMessage, seen, title), ...lines.slice(0, shown)].join("\n");
  return {
    // A date has a fixed length, so no two pairs of day and user share one text.
    digestId: "watchlist-digest:" + createHash("sha256").update(day.day + ":" + userId).digest("hex"),
    userId, day: day.day, timeZone, network: market.network,
    complete: skipped.length === 0 && tokens.every(isComplete),
    tokens, notInMessage, skipped, digest,
    delivery: { ruleId: WATCHLIST_DIGEST_RULE_ID, mint: "watchlist", channels: [...digest.channels], message, at: now },
  };
}

/** The tokens of the user's lists, or the reason why they cannot be used. */
function watchedBy(userId: string, watchlists: unknown): string[] | string {
  const mints: unknown[] = [];
  for (const entry of listOf(watchlists) ?? [null]) {
    const own = copyOf(entry), listed = listOf(own?.mints);
    if (own === null || listed === null) return "the watchlists cannot be read";
    if (own.ownerId !== userId) return "a watchlist belongs to another user";
    mints.push(...listed);
  }
  return mints as string[]; // `proposeWatchlistRules` checks each one.
}

function marksOf(issued: unknown): Record<string, string> {
  const days: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const entry of requireList(issued, "issued marks")) {
    const { userId, day } = copyOf(entry) ?? {};
    if (!isName(userId) || !isDay(day) || days[userId] !== undefined) {
      throw new TypeError("the issued marks are malformed, so nobody knows who already got a digest");
    }
    days[userId] = day;
  }
  return days;
}

/**
 * Build the digests that are due at `now`, at most one per user.
 *
 * A malformed user or reading is refused and reported. Malformed marks, options or feeds throw before any
 * digest is made. The inputs are not changed.
 */
export function buildWatchlistDailyDigests(input: WatchlistDigestInput): WatchlistDigestRun {
  const { now, network, users, prices, liquidity, graduations, issued, maxAgeSeconds, settleSeconds, minLiquidityDropBps } = input;
  // Room for the search for midnight in any time zone.
  if (!isSeconds(now) || now < 5 * DAY || now > QUIET_HOURS_MAX_SECONDS - 5 * DAY) throw new RangeError("now must be in Unix seconds");
  if (network !== "devnet" && network !== "localnet") throw new RangeError("the watchlist digest supports only devnet and localnet");
  const maxAge = wholeNumber(maxAgeSeconds, 3_600, 1, DAY, "maxAgeSeconds");
  const settle = wholeNumber(settleSeconds, 300, 0, 3_600, "settleSeconds");
  const minDropBps = wholeNumber(minLiquidityDropBps, 3_000, 1, 10_000, "minLiquidityDropBps");
  const days = marksOf(issued);

  const { watched: span, deliveries } = copyOf(graduations) ?? {};
  const { fromAt, toAt } = copyOf(span) ?? {};
  if (span !== null && !(isSeconds(fromAt) && isSeconds(toAt) && fromAt <= toAt)) throw new TypeError("the watched span of the graduation feed is malformed");
  const refused: WatchlistRefusedReading[] = [];
  const market: Market = {
    network, maxAge, minDropBps,
    watched: span === null ? null : { fromAt: fromAt as number, toAt: toAt as number },
    prices: gather("price", requireList(prices, "price readings"), refused, pricePoint),
    liquidity: gather("liquidity", requireList(liquidity, "liquidity readings"), refused, liquidityPoint),
    graduations: gather("graduation", requireList(deliveries, "graduations"), refused, own => graduationPoint(own, network)),
  };

  const people = requireList(users, "users").map(copyOf);
  const given: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const own of people) if (isName(own?.userId)) given[own.userId] = (given[own.userId] ?? 0) + 1;
  const zones: Record<string, LocalDay> = Object.create(null) as Record<string, LocalDay>;

  const outcomes = people.map((own): WatchlistDigestOutcome => {
    if (own === null || !isName(own.userId)) return { userId: null, status: "refused", reason: "the user has no readable id" };
    const { userId, optedIn, timeZone, quietHours, channels, watchlists } = own;
    const refuse = (reason: string): WatchlistDigestOutcome => ({ userId, status: "refused", reason });
    // Two records of one user can disagree on the opt-in, so neither counts.
    if (given[userId] !== 1) return refuse("the user is given more than once");
    if (typeof optedIn !== "boolean") return refuse("the opt-in must be true or false");
    if (!optedIn) return { userId, status: "opted-out" };

    let day: LocalDay, quiet: QuietHours | null = null;
    try {
      if (!isName(timeZone)) return refuse("the time zone is missing");
      day = zones[timeZone] ??= lastEndedDay(timeZone, now);
      if (quietHours !== null) {
        const { startMinute, endMinute } = copyOf(quietHours) ?? {};
        quiet = createQuietHours({ timeZone, startMinute: startMinute as number, endMinute: endMinute as number });
      }
    } catch {
      return refuse("the time zone or the quiet hours cannot be applied");
    }
    const lastDay = days[userId];
    if (lastDay !== undefined && lastDay >= day.day) return { userId, status: "already-produced", day: day.day };
    const ready = Math.max(now, day.toAt + settle);
    const nextAt = quiet === null ? ready : quiet.nextOpen(ready);
    if (nextAt > now) return { userId, status: "held", reason: nextAt > ready ? "quiet-hours" : "day-just-ended", nextAt };

    const channelList = listOf(channels);
    if (channelList === null) return refuse("the channels must be a list");
    const mints = watchedBy(userId, watchlists);
    if (typeof mints === "string") return refuse(mints);
    const digest = digestFor({ userId, timeZone, channels: channelList as Channel[], mints }, market, day, now);
    if (digest === null) return { userId, status: "empty-watchlist", day: day.day };
    if (typeof digest === "string") return refuse(digest);
    days[userId] = day.day;
    return { userId, status: "produced", digest };
  });
  return { outcomes, refused, issued: Object.keys(days).sort(byCodeUnit).map(userId => ({ userId, day: days[userId]! })) };
}
