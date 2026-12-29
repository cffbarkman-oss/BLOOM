/**
 * Bar closure (CH01-BARS, CH05-STUDIES): which bars are closed and which one is still forming at
 * an as-of time, the update policy that keeps study values off a bar that has not closed, and the
 * revision of a bar that had closed already.
 *
 * `buildCandles` has no clock. It turns every trade it is given into a bar, so the newest bar of a
 * live series is still changing and looks exactly like a finished one. A study drawn on it repaints:
 * the value drawn at 12:00:40 can change until the bar ends at 12:01:00. This module adds the clock,
 * so a chart can say which values are final.
 *
 *   - Buckets are half-open, [time, time + interval). A bar is "forming" exactly when
 *     time + interval > asOf. Otherwise it is "closed". At most one bar is forming: the one whose
 *     bucket holds `asOf`. A bar that starts after `asOf` cannot exist yet, so an as-of time before
 *     a bar's start is refused, never read as "forming".
 *   - Update policy (the catalogue study schema's `update_policy`). "close_only" computes a study
 *     from closed bars alone. The forming bucket gets no value, only the reason "forming".
 *     "intrabar" also computes a provisional value from the forming bar so far, marked
 *     `bar: "forming"` so no surface can mistake it for a final value. Under both policies the
 *     closed-bar points are computed from the closed bars only; the forming bar never reaches them.
 *   - A bar stream (`openBarStream`, `streamTrade`, `advanceBarStream`) builds the same bars trade
 *     by trade with a clock. A trade after the as-of time is refused (no look-ahead). A trade for a
 *     closed bucket is refused too (no repaint). The caller then takes the revision path.
 *   - Revision (`reviseClosedBars`, `reviseStudyAsOf`). Only a correction of the trade history changes
 *     a closed bar. A trade came late, came back changed, or was dropped by a reorganisation. The
 *     result names each changed bar, before and after. It marks each study point that read a changed
 *     input. A chart can then say "revised" instead of moving a final value unseen.
 *   - Late start (`seedBarStream`). A subscriber that joins late seeds its stream from the ordered
 *     trade history, corrected or not, and goes on from the bars an early subscriber holds.
 *
 * Streaming and batch agree: the bars a stream holds as of `asOf` are the bars `buildCandles` makes
 * from the same trades in the same arrival order, and a close_only value is the value the batch
 * study gives that bar over the complete history, for the same window start. The studies (sma@1,
 * ema@1, rsi@1, bb@1) run through their own modules: each formula has one implementation. This
 * module only decides which bars it may see.
 *
 * Times are Unix seconds. As-of times and window starts are safe nonnegative integers.
 *
 * Everything here is pure and deterministic. A stream is an immutable, frozen value: every
 * function returns a new one and never changes its input. Display data only, not an executable
 * price or a trading signal.
 */

import {
  assertCandles,
  bucketStart,
  buildCandles,
  correctTrades,
  INTERVAL_SECONDS,
  isInterval,
  sameCandle,
  type Candle,
  type IdentifiedTrade,
  type Interval,
  type Trade,
  type TradeCorrections,
} from "./candles.js";
import {
  computeStudy,
  EMA_FORMULA,
  MAX_STUDY_SAMPLES,
  samplesFromCandles,
  SMA_FORMULA,
  type EmaSpec,
  type SmaSpec,
  type StudyResult,
  type StudySample,
} from "./studies.js";
import { rsi, RSI_FORMULA, type RsiResult, type RsiSpec, type RsiUnavailableReason } from "./study-rsi.js";
import { bollinger, BOLLINGER_FORMULA, type BollingerResult, type BollingerSpec } from "./study-bollinger.js";

/** A bar is "forming" while its bucket holds the as-of time, then "closed". */
export type BarClosure = "closed" | "forming";

/** When a study may draw a value on the forming bar. */
export type UpdatePolicy = "close_only" | "intrabar";

export const UPDATE_POLICIES: readonly UpdatePolicy[] = Object.freeze(["close_only", "intrabar"]);

/** Bars as of one instant: the closed ones, plus the forming one if any. */
export interface BarsAsOf {
  interval: Interval;
  asOf: number;
  /** Start of the bucket that holds `asOf`: the forming bucket, with or without a bar. */
  formingTime: number;
  /** Bars whose bucket ended at or before `asOf`, in time order. Copies. */
  closed: Candle[];
  /** The bar of the forming bucket, or null when no trade has landed in it yet. A copy. */
  forming: Candle | null;
}

/** The studies this module can gate: sma@1 and ema@1 (studies.ts), rsi@1 and bb@1. */
export type ClosureStudySpec = SmaSpec | EmaSpec | RsiSpec | BollingerSpec;

/** The validated spec a study echoes back. */
export type ClosureStudyEcho = StudyResult["spec"] | RsiResult["spec"] | BollingerResult["spec"];

/** A study's own reasons ("warm-up", "unknown-input", rsi's "flat"), plus "forming": the bar has not closed. */
export type AsOfUnavailableReason = RsiUnavailableReason | "forming";

/**
 * One study point at an as-of time. `bar` says whether the bucket has closed. A "forming" point
 * with a value exists only under "intrabar" and is provisional: it can change until the bar closes.
 */
export type AsOfStudyPoint =
  | { time: number; bar: BarClosure; status: "available"; value: number }
  | { time: number; bar: BarClosure; status: "unavailable"; reason: AsOfUnavailableReason };

/** "value" for sma, ema and rsi; "middle", "upper" and "lower" for Bollinger bands, in that order. */
export type StudyLineName = "value" | "middle" | "upper" | "lower";

export interface AsOfStudyLine {
  name: StudyLineName;
  /** One point per bucket from `from` to the forming bucket, inclusive; the forming one is last. */
  points: AsOfStudyPoint[];
}

export interface AsOfStudyResult {
  spec: ClosureStudyEcho;
  policy: UpdatePolicy;
  interval: Interval;
  asOf: number;
  /** First bucket of the window. Stream and batch agree only for the same window start. */
  from: number;
  formingTime: number;
  lines: AsOfStudyLine[];
}

/** A closed bar that a correction changed, added or took away. */
export type RevisedBar =
  | { time: number; change: "changed"; before: Candle; after: Candle }
  /** The bucket had closed without a bar. */
  | { time: number; change: "added"; before: null; after: Candle }
  /** The bucket lost its last trade. It has no bar now, which is not a bar with zero volume. */
  | { time: number; change: "removed"; before: Candle; after: null };

/** What a trade correction did to the bars, as of one instant in time. */
export interface BarRevision {
  interval: Interval;
  asOf: number;
  /** Start of the forming bucket. Its bar is still open, so a change to it is not a revision. */
  formingTime: number;
  /** Closed bars that changed, in time order. Empty when no closed bar did. Copies. */
  revised: RevisedBar[];
  /** All bars before and after the correction, closed then forming, as `buildCandles` makes them. */
  before: Candle[];
  after: Candle[];
  /** The corrected history in time order: the input for `seedBarStream` and for the next correction. */
  trades: IdentifiedTrade[];
}

/**
 * One study point after a revision. `revised` is true when the point depends on a revised bar: its
 * value was computed from an input that changed, or its state changed. The value can still be equal,
 * for example after rounding. `before` holds the earlier point, so a surface can tell.
 */
export type RevisedStudyPoint =
  | (AsOfStudyPoint & { revised: false })
  | (AsOfStudyPoint & { revised: true; before: AsOfStudyPoint });

export interface RevisedStudyLine {
  name: StudyLineName;
  /** The same buckets as `AsOfStudyLine.points`. */
  points: RevisedStudyPoint[];
}

/** `studyAsOf` over the corrected bars, with every dependent point marked. */
export interface RevisedStudyResult extends Omit<AsOfStudyResult, "lines"> {
  lines: RevisedStudyLine[];
}

/** A stream's forming bar, with the timestamps that decide its open and close. */
export interface FormingBar {
  bar: Readonly<Candle>;
  /** Timestamp of the trade that set `open`: the earliest; on a tie, the first to arrive. */
  openAt: number;
  /** Timestamp of the trade that set `close`: the latest; on a tie, the last to arrive. */
  closeAt: number;
}

/** A stream's quote, fixed by its first trade, compared the way `buildCandles` compares trades. */
export interface StreamQuote {
  quoteMint: string | undefined;
  quoteDecimals: number | null;
}

/** Bars built trade by trade up to a clock. Make one with `openBarStream` or `seedBarStream`; never edit it. */
export interface BarStream {
  readonly interval: Interval;
  /** The stream's clock: no trade after it has been accepted. */
  readonly asOf: number;
  /**
   * Closed bars, oldest first, final. Bars older than any study window can reach (more than
   * MAX_STUDY_SAMPLES - 1 buckets before the forming bucket) are dropped, so a stream stays bounded.
   */
  readonly closed: readonly Readonly<Candle>[];
  /** The forming bucket's bar so far, or null until a trade lands in it. */
  readonly forming: Readonly<FormingBar> | null;
  /** Null until the first trade. */
  readonly quote: Readonly<StreamQuote> | null;
}

function checkedInterval(interval: unknown): Interval {
  if (!isInterval(interval)) throw new Error("unsupported candle interval");
  return interval;
}

function checkedAsOf(asOf: unknown): number {
  if (typeof asOf !== "number" || !Number.isSafeInteger(asOf) || asOf < 0) {
    throw new Error("as-of time must be a safe nonnegative integer of Unix seconds");
  }
  return asOf;
}

function checkedBarTime(time: unknown, interval: Interval): number {
  if (typeof time !== "number" || !Number.isSafeInteger(time) || time < 0) {
    throw new Error("bar time must be a safe nonnegative integer of Unix seconds");
  }
  if (bucketStart(time, interval) !== time) {
    throw new Error("bar at " + time + " is not aligned to the " + interval + " interval");
  }
  return time;
}

function checkedPolicy(policy: unknown): UpdatePolicy {
  if (!(UPDATE_POLICIES as readonly unknown[]).includes(policy)) {
    throw new Error("update policy must be one of " + UPDATE_POLICIES.join(", "));
  }
  return policy as UpdatePolicy;
}

/**
 * Whether the bar that starts at `barTime` is closed or forming at `asOf`: forming exactly when
 * barTime + interval > asOf. Refuses an as-of time before the bar's start.
 * Also refuses a bar time that is not a bucket start of the interval.
 */
export function barClosureAt(barTime: number, interval: Interval, asOf: number): BarClosure {
  const size = INTERVAL_SECONDS[checkedInterval(interval)];
  checkedAsOf(asOf);
  checkedBarTime(barTime, interval);
  if (asOf < barTime) {
    throw new Error("as-of time " + asOf + " is before the bar that starts at " + barTime);
  }
  // The difference of two safe integers is exact here. The sum time + size might not be.
  return asOf - barTime < size ? "forming" : "closed";
}

/**
 * Splits a candle series at an as-of time. The candles must pass `assertCandles` and be aligned to
 * the interval. Refuses the whole series if any bar starts after `asOf`. Inputs are not changed.
 *
 * A candle does not record when its trades happened. So `forming`, and with it an intrabar value,
 * may contain look-ahead unless every trade is at or before `asOf`. When replaying history, filter
 * the trades first. A stream needs no filter: it refuses later trades. `closed` and close_only
 * values never depend on it.
 */
export function barsAsOf(candles: readonly Candle[], interval: Interval, asOf: number): BarsAsOf {
  checkedInterval(interval);
  checkedAsOf(asOf);
  if (!Array.isArray(candles)) throw new Error("candles must be an array");
  assertCandles([...candles]);
  const closed: Candle[] = [];
  let forming: Candle | null = null;
  for (const candle of candles) {
    if (barClosureAt(candle.time, interval, asOf) === "forming") forming = { ...candle };
    else closed.push({ ...candle });
  }
  return { interval, asOf, formingTime: bucketStart(asOf, interval), closed, forming };
}

interface StudyRun {
  spec: ClosureStudyEcho;
  lines: { name: StudyLineName; points: readonly (StudyResult["points"][number] | RsiResult["points"][number])[] }[];
}

function checkedStudySpec(spec: unknown): ClosureStudySpec {
  if (typeof spec !== "object" || spec === null) throw new Error("study spec must be an object");
  const formula = (spec as { formula?: unknown }).formula;
  if (formula !== SMA_FORMULA && formula !== EMA_FORMULA && formula !== RSI_FORMULA && formula !== BOLLINGER_FORMULA) {
    throw new Error("study formula must be one of " +
      [SMA_FORMULA, EMA_FORMULA, RSI_FORMULA, BOLLINGER_FORMULA].join(", "));
  }
  return spec as ClosureStudySpec;
}

/** Runs one study through its own module; each module validates its spec and samples. */
function runStudy(samples: readonly StudySample[], spec: ClosureStudySpec): StudyRun {
  switch (spec.formula) {
    case SMA_FORMULA:
    case EMA_FORMULA: {
      const result = computeStudy(samples, spec);
      return { spec: result.spec, lines: [{ name: "value", points: result.points }] };
    }
    case RSI_FORMULA: {
      const result = rsi(samples, spec);
      return { spec: result.spec, lines: [{ name: "value", points: result.points }] };
    }
    case BOLLINGER_FORMULA: {
      const result = bollinger(samples, spec);
      return {
        spec: result.spec,
        lines: [
          { name: "middle", points: result.middle },
          { name: "upper", points: result.upper },
          { name: "lower", points: result.lower },
        ],
      };
    }
  }
}

/**
 * Computes a study over the window [`from`, forming bucket] as of `asOf`, under an update policy.
 *
 * Closed buckets become samples exactly as `samplesFromCandles` makes them (a closed bucket with
 * no bar is an unknown input), and the study runs on them alone, so the forming bar cannot change
 * a closed point. The last point of every line is the forming bucket:
 *   - close_only: always unavailable with reason "forming";
 *   - intrabar: the study's provisional point for the bar so far, marked `bar: "forming"`.
 *     With no trade in the bucket yet, unavailable with reason "forming".
 *
 * `from` must be a bucket start and not later than the forming bucket. The window holds at most
 * MAX_STUDY_SAMPLES buckets, the forming one included. Start it early enough to cover the warm-up.
 */
export function studyAsOf(
  candles: readonly Candle[],
  interval: Interval,
  spec: ClosureStudySpec,
  from: number,
  asOf: number,
  policy: UpdatePolicy,
): AsOfStudyResult {
  return runAsOf(candles, interval, spec, from, asOf, policy).result;
}

/** A study result, with what it was computed from. */
interface AsOfRun {
  result: AsOfStudyResult;
  /** One input per closed bucket of the window. */
  inputs: StudySample[];
  forming: Candle | null;
}

function runAsOf(
  candles: readonly Candle[],
  interval: Interval,
  spec: ClosureStudySpec,
  from: number,
  asOf: number,
  policy: UpdatePolicy,
): AsOfRun {
  checkedPolicy(policy);
  const pinned = checkedStudySpec(spec);
  const bars = barsAsOf(candles, interval, asOf);
  const size = INTERVAL_SECONDS[interval];
  if (typeof from !== "number" || !Number.isSafeInteger(from) || from < 0 || bucketStart(from, interval) !== from) {
    throw new Error("study window start must be a bucket start of the " + interval + " interval");
  }
  if (from > bars.formingTime) {
    throw new Error("study window must start at or before the forming bucket " + bars.formingTime);
  }
  if ((bars.formingTime - from) / size + 1 > MAX_STUDY_SAMPLES) {
    throw new Error("study window holds at most " + MAX_STUDY_SAMPLES + " buckets, the forming bucket included");
  }

  const closedSamples: StudySample[] = bars.formingTime > from
    ? samplesFromCandles(bars.closed, interval, pinned.source, from, bars.formingTime - size)
    : [];
  const closedRun = runStudy(closedSamples, pinned);
  // A separate run for the provisional value, so the closed points above never see the forming bar.
  const formingRun = policy === "intrabar" && bars.forming !== null
    ? runStudy([...closedSamples, { time: bars.formingTime, value: bars.forming[pinned.source] }], pinned)
    : null;

  const lines = closedRun.lines.map((line, index): AsOfStudyLine => {
    const points = line.points.map((point): AsOfStudyPoint => point.status === "available"
      ? { time: point.time, bar: "closed", status: "available", value: point.value }
      : { time: point.time, bar: "closed", status: "unavailable", reason: point.reason });
    const provisional = formingRun?.lines[index]?.points.at(-1);
    if (provisional === undefined) {
      points.push({ time: bars.formingTime, bar: "forming", status: "unavailable", reason: "forming" });
    } else if (provisional.status === "available") {
      points.push({ time: bars.formingTime, bar: "forming", status: "available", value: provisional.value });
    } else {
      points.push({ time: bars.formingTime, bar: "forming", status: "unavailable", reason: provisional.reason });
    }
    return { name: line.name, points };
  });

  return {
    result: { spec: closedRun.spec, policy, interval, asOf, from, formingTime: bars.formingTime, lines },
    inputs: closedSamples,
    forming: bars.forming,
  };
}

function assertNotAfter(trade: Trade, asOf: number): void {
  if (trade.timestamp > asOf) {
    throw new Error("trade at " + trade.timestamp + " is after the as-of time " + asOf);
  }
}

/** The closed buckets where two bar lists differ. Both lists are in strictly increasing time order. */
function closedChanges(before: readonly Candle[], after: readonly Candle[], formingTime: number): RevisedBar[] {
  const changed: RevisedBar[] = [];
  let i = 0;
  let j = 0;
  for (;;) {
    const time = Math.min(before[i]?.time ?? Infinity, after[j]?.time ?? Infinity);
    if (time >= formingTime) return changed;
    const old = before[i]?.time === time ? before[i] : undefined;
    const now = after[j]?.time === time ? after[j] : undefined;
    if (old !== undefined) i += 1;
    if (now !== undefined) j += 1;
    if (old === undefined) changed.push({ time, change: "added", before: null, after: { ...now! } });
    else if (now === undefined) changed.push({ time, change: "removed", before: { ...old }, after: null });
    else if (!sameCandle(old, now)) changed.push({ time, change: "changed", before: { ...old }, after: { ...now } });
  }
}

/**
 * Corrects a trade history and reports every closed bar that changes, as of `asOf`.
 *
 * `history` is what the current bars were built from. It holds each trade once. `corrections` holds the
 * trades that arrived late, again or changed. It also holds the ids that a reorganisation dropped (see
 * `correctTrades`).
 * An identical copy of a known trade changes nothing, so it revises nothing. The revised bars are
 * exactly the bars `buildCandles` makes from the corrected history.
 *
 * Refuses a trade after `asOf` (no look-ahead), and everything `correctTrades` and `buildCandles`
 * refuse. The inputs are not changed.
 */
export function reviseClosedBars(
  history: readonly IdentifiedTrade[],
  corrections: TradeCorrections,
  interval: Interval,
  asOf: number,
): BarRevision {
  checkedInterval(interval);
  checkedAsOf(asOf);
  const trades = correctTrades(history, corrections);
  for (const trade of [...history, ...corrections.trades]) assertNotAfter(trade, asOf);
  const before = buildCandles([...history], interval);
  const after = buildCandles(trades, interval);
  const formingTime = bucketStart(asOf, interval);
  return { interval, asOf, formingTime, revised: closedChanges(before, after, formingTime), before, after, trades };
}

/** Why a point says nothing about its inputs, or null when it does. "flat" does: no price moved. */
function silence(point: AsOfStudyPoint): AsOfUnavailableReason | null {
  return point.status === "available" || point.reason === "flat" ? null : point.reason;
}

/**
 * For each bucket of a window, the position of the oldest input that a value there reads. The last
 * entry is the forming bucket. sma and bb read `period` inputs. ema and rsi carry the whole run of known inputs.
 */
function oldestInputs(inputs: readonly StudySample[], spec: ClosureStudyEcho): number[] {
  const wholeRun = spec.formula === EMA_FORMULA || spec.formula === RSI_FORMULA;
  let runStart = 0;
  return Array.from({ length: inputs.length + 1 }, (_, position) => {
    if (inputs[position]?.value === null) runStart = position + 1;
    return wholeRun ? runStart : Math.max(runStart, position - spec.period + 1);
  });
}

/**
 * Computes a study over the corrected bars of a revision and marks each point that depends on a
 * revised bar. Window, policy and refusals are those of `studyAsOf`; without the marks, so is the
 * result.
 *
 * A study reads one field of a bar. A revision that leaves this field alone, for example a late trade
 * inside the range for a study of the close, changes no input and marks no point. sma and bb forget a
 * revised input after `period` buckets. ema and rsi never do: they mark every point up to the next gap.
 *
 * The provisional value of an intrabar study can depend on a revised bar as well, and is marked then.
 * A change to the forming bar alone marks nothing: that bar has not closed.
 */
export function reviseStudyAsOf(
  revision: BarRevision,
  spec: ClosureStudySpec,
  from: number,
  policy: UpdatePolicy,
): RevisedStudyResult {
  if (typeof revision !== "object" || revision === null) throw new Error("bar revision must come from reviseClosedBars");
  const { interval, asOf } = revision;
  const old = runAsOf(revision.before, interval, spec, from, asOf, policy);
  const now = runAsOf(revision.after, interval, spec, from, asOf, policy);
  const oldOldest = oldestInputs(old.inputs, old.result.spec);
  const nowOldest = oldestInputs(now.inputs, now.result.spec);
  // The newest changed input at or before each position, or -1. The forming bar is not an input here.
  let newest = -1;
  const newestChange = nowOldest.map((_, position) => {
    if (old.inputs[position]?.value !== now.inputs[position]?.value) newest = position;
    return newest;
  });
  const sameForming = (old.forming === null) === (now.forming === null);

  const lines = now.result.lines.map((line, index): RevisedStudyLine => ({
    name: line.name,
    points: line.points.map((point, position): RevisedStudyPoint => {
      const before = old.result.lines[index]!.points[position]!;
      const change = newestChange[position]!;
      const [was, is] = [silence(before), silence(point)];
      const read = (was === null && change >= oldOldest[position]!) || (is === null && change >= nowOldest[position]!);
      // Without a value on either side, the reason can still differ, as when a gap is filled. A forming
      // bar that has just appeared changes its own reason too, and that is no revision.
      const restated = was !== null && is !== null && was !== is && (point.bar === "closed" || sameForming);
      return read || restated ? { ...point, revised: true, before } : { ...point, revised: false };
    }),
  }));
  return { ...now.result, lines };
}

/** Starts an empty stream whose clock reads `asOf`. */
export function openBarStream(interval: Interval, asOf: number): BarStream {
  checkedInterval(interval);
  checkedAsOf(asOf);
  return Object.freeze({ interval, asOf, closed: Object.freeze([]), forming: null, quote: null });
}

/** The earliest bar any study window can reach once `formingTime` is the forming bucket. */
function earliestReach(formingTime: number, interval: Interval): number {
  return formingTime - (MAX_STUDY_SAMPLES - 1) * INTERVAL_SECONDS[interval];
}

/**
 * Starts a stream from an ordered trade history, for a subscriber that joins late. The stream equals
 * one that took the same trades live, one by one. Both go on with the same bars.
 *
 * The history must be in time order, oldest first, and trades with equal timestamps in the order they
 * happened. It is not sorted here: many sources answer newest first, and sorting such a list would
 * swap the open and the close of trades in one second. Also refuses a trade after `asOf`, and
 * everything `buildCandles` refuses. The history is not changed.
 */
export function seedBarStream(history: readonly Trade[], interval: Interval, asOf: number): BarStream {
  const empty = openBarStream(interval, asOf);
  if (!Array.isArray(history)) throw new Error("trade history must be an array");
  for (const trade of history) {
    if (typeof trade !== "object" || trade === null) throw new Error("trade must be an object");
  }
  const bars = buildCandles([...history], interval);
  history.forEach((trade: Trade, position) => {
    const earlier = history[position - 1] as Trade | undefined;
    if (earlier !== undefined && trade.timestamp < earlier.timestamp) {
      throw new Error("trade history must be in time order, oldest first: " + trade.timestamp + " follows " +
        earlier.timestamp);
    }
    assertNotAfter(trade, asOf);
  });
  const first = history[0] as Trade | undefined;
  if (first === undefined) return empty;

  const formingTime = bucketStart(asOf, interval);
  const reach = earliestReach(formingTime, interval);
  const last = history.at(-1) as Trade;
  const newest = bars.at(-1) as Candle;
  const opening = (history as readonly Trade[]).find((trade) => trade.timestamp >= formingTime);
  return Object.freeze({
    interval,
    asOf,
    closed: Object.freeze(bars.filter((bar) => bar.time >= reach && bar.time < formingTime).map((bar) => Object.freeze(bar))),
    forming: opening === undefined
      ? null
      : Object.freeze({ bar: Object.freeze(newest), openAt: opening.timestamp, closeAt: last.timestamp }),
    quote: Object.freeze({ quoteMint: first.quoteMint, quoteDecimals: first.quoteDecimals ?? null }),
  });
}

function checkedStream(stream: BarStream): BarStream {
  if (typeof stream !== "object" || stream === null || !Array.isArray(stream.closed)) {
    throw new Error("bar stream must come from openBarStream");
  }
  checkedInterval(stream.interval);
  checkedAsOf(stream.asOf);
  return stream;
}

/**
 * Adds one trade to the forming bar. The trade is validated exactly as `buildCandles` validates it.
 * It refuses three more:
 *   - a trade after the clock (advance the stream first);
 *   - a late trade, whose bucket has closed (`reviseClosedBars`, then `seedBarStream`);
 *   - a trade in a different quote mint or precision.
 *
 * Trades may arrive out of timestamp order inside the forming bucket. The open is the earliest
 * trade and the close the latest; equal timestamps keep arrival order, as in `buildCandles`.
 */
export function streamTrade(stream: BarStream, trade: Trade): BarStream {
  const { interval, asOf } = checkedStream(stream);
  if (typeof trade !== "object" || trade === null) throw new Error("trade must be an object");
  // One formula for a bar: the batch builder validates the trade and gives its one-trade bar.
  const single = buildCandles([trade], interval)[0] as Candle;
  if (trade.timestamp > asOf) {
    throw new Error("trade at " + trade.timestamp + " is after the as-of time " + asOf + "; advance the stream first");
  }
  const formingTime = bucketStart(asOf, interval);
  if (single.time < formingTime) {
    throw new Error("late trade at " + trade.timestamp + ": its bar closed at " +
      (single.time + INTERVAL_SECONDS[interval]) + "; rebuild from the batch path");
  }
  const quote: StreamQuote = { quoteMint: trade.quoteMint, quoteDecimals: trade.quoteDecimals ?? null };
  if (stream.quote !== null &&
      (stream.quote.quoteMint !== quote.quoteMint || stream.quote.quoteDecimals !== quote.quoteDecimals)) {
    throw new Error("cannot combine different quote mints or precisions in one bar stream");
  }

  const current = stream.forming;
  let next: FormingBar;
  if (current === null) {
    next = { bar: single, openAt: trade.timestamp, closeAt: trade.timestamp };
  } else {
    const opens = trade.timestamp < current.openAt;
    const closes = trade.timestamp >= current.closeAt;
    const bar = current.bar;
    next = {
      bar: {
        // The bar's quote fields come from its open trade, as `buildCandles` takes them from the first.
        ...(opens ? single : bar),
        open: opens ? trade.price : bar.open,
        high: Math.max(bar.high, trade.price),
        low: Math.min(bar.low, trade.price),
        close: closes ? trade.price : bar.close,
        volumeBase: bar.volumeBase + trade.baseSize,
        volumeQuote: bar.volumeQuote + trade.quoteSize,
        trades: bar.trades + 1,
      },
      openAt: opens ? trade.timestamp : current.openAt,
      closeAt: closes ? trade.timestamp : current.closeAt,
    };
  }
  return Object.freeze({
    interval,
    asOf,
    closed: stream.closed,
    forming: Object.freeze({ bar: Object.freeze(next.bar), openAt: next.openAt, closeAt: next.closeAt }),
    quote: stream.quote ?? Object.freeze(quote),
  });
}

/**
 * Moves the clock forward to `asOf`. Equal is allowed, backwards is refused. When the forming
 * bucket ends, its bar closes and is final; buckets passed without a trade get no bar. Closed bars
 * that no study window ending at the new forming bucket can reach are dropped.
 */
export function advanceBarStream(stream: BarStream, asOf: number): BarStream {
  const { interval } = checkedStream(stream);
  checkedAsOf(asOf);
  if (asOf < stream.asOf) {
    throw new Error("as-of time cannot move backwards: " + asOf + " is before " + stream.asOf);
  }
  const formingTime = bucketStart(asOf, interval);
  if (formingTime === bucketStart(stream.asOf, interval)) return Object.freeze({ ...stream, asOf });

  const all = stream.forming === null ? stream.closed : [...stream.closed, stream.forming.bar];
  // The earliest window studyAsOf accepts from now on starts here; nothing before it can be read again.
  const reach = earliestReach(formingTime, interval);
  return Object.freeze({
    interval,
    asOf,
    closed: Object.freeze(all.filter((bar) => bar.time >= reach)),
    forming: null,
    quote: stream.quote,
  });
}

/** The stream's bars, closed then forming, as fresh mutable copies for `barsAsOf` and `studyAsOf`. */
export function streamBars(stream: BarStream): Candle[] {
  checkedStream(stream);
  const bars = stream.closed.map((bar) => ({ ...bar }));
  if (stream.forming !== null) bars.push({ ...stream.forming.bar });
  return bars;
}
