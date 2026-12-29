/** Reference paper analytics from supplied fictional observations, never an accounting authority. */
import type { Fill, ReportingFill } from "@bark/pnl";
import {
  PAPER_QUOTE_ASSET, type PaperAccount, type PaperAccountId, type PaperFill,
  type PaperLifetimeObservation, type PaperObservation, type PaperPerformance, type PaperPosition,
  type PaperReportingObservation, type PaperResult, type PaperWeightedAveragePosition, type ReturnRatio,
} from "./types.js";
import { checkAccount, checkContext, identifier, nonempty, validId, validTime } from "./validation.js";

/** Inject the existing @bark/pnl implementation; no new runtime dependencies. */
export type PaperPnlReader = Pick<typeof import("@bark/pnl"), "portfolio" | "weightedAverageCost" | "roundTrips" | "xirr">;

export interface PaperMark {
  readonly baseAssetId: string;
  /** Fictional cents per base unit, at the end of this reporting period. */
  readonly price: PaperObservation<ReturnRatio>;
}

export interface PaperExternalFlow {
  readonly id: `paper:flow:${string}`;
  readonly kind: "deposit" | "withdrawal" | "allocation-change";
  readonly atMs: number;
  /** Positive into, negative out of the simulated account. Not a trade or a refill instruction. */
  readonly quoteUnits: bigint;
  readonly equityBefore: PaperObservation<bigint>;
  readonly equityAfter: PaperObservation<bigint>;
}

/** The reporting window is separate from the account's complete lifetime cost basis history. */
export interface PaperPerformanceInput extends PaperResult {
  readonly accountId: PaperAccountId;
  readonly quoteAsset: typeof PAPER_QUOTE_ASSET;
  readonly startsAtMs: number;
  readonly endsAtMs: number;
  /** All account fills through endsAtMs, in append order. Partial history must be unavailable. */
  readonly fillHistory: PaperObservation<readonly PaperFill[]>;
  /** Supplied end marks; a missing mark does not have a zero price. */
  readonly marks: PaperObservation<readonly PaperMark[]>;
  /** Equity immediately before any start-time flows and after any end-time flows. */
  readonly startingEquity: PaperObservation<bigint>;
  readonly endingEquity: PaperObservation<bigint>;
  /** Complete reporting-period external flows; equal timestamps use supplied append order. */
  readonly externalFlows: PaperObservation<readonly PaperExternalFlow[]>;
}

/** Reference paper-only analytics port. Independent review and calibrated claims remain outside this contract. */
export interface PaperExtendedAnalytics {
  report(account: PaperAccount, input: PaperPerformanceInput): PaperResult &
    Pick<PaperPerformance, "purpose" | "accountId" | "weightedAverageCost" | "roundTrips" | "moneyWeightedReturn">;
}

type Missing = Exclude<PaperObservation<never>, { status: "observed" }>;

function unknown(): Missing {
  return { status: "unknown" };
}

function unavailable(reason: string): Missing {
  return { status: "unavailable", reason };
}

function observed<T>(value: T): PaperObservation<T> {
  return { status: "observed", value };
}

function reporting<T>(observation: PaperObservation<T>): PaperReportingObservation<T> {
  return { ...observation, purpose: "reporting-only" };
}

function lifetime<T>(observation: PaperObservation<T>): PaperLifetimeObservation<T> {
  return { ...reporting(observation), scope: "account-lifetime-through-end" };
}

/** Detach observation wrappers; explicitly absent observations propagate rather than default to zero. */
function read<S, T>(record: PaperObservation<S> | undefined, validate: (value: S) => T): PaperObservation<T> {
  if (record == null || record.status === "unknown") return unknown();
  if (record.status === "unavailable" && nonempty(record.reason)) return unavailable(record.reason);
  if (record.status !== "observed") throw new TypeError("Invalid paper observation");
  return observed(validate(record.value));
}

function equity(value: bigint): bigint {
  if (typeof value !== "bigint" || value < 0n) throw new TypeError("Expected nonnegative fictional equity");
  return value;
}

function markPrice(value: ReturnRatio): ReturnRatio {
  if (value == null || typeof value.numerator !== "bigint" || typeof value.denominator !== "bigint" ||
      value.numerator < 0n || value.denominator <= 0n) throw new TypeError("Invalid paper mark price");
  return { numerator: value.numerator, denominator: value.denominator };
}

function fillRecords(account: PaperAccount, end: number, fills: readonly PaperFill[]): Fill[] {
  if (!Array.isArray(fills)) throw new TypeError("Expected complete paper fill history");
  const ids = new Set<string>();
  const orders = new Set<string>();
  let previousTime = account.openedAtMs;
  return fills.map((fill: PaperFill, index: number) => {
    checkContext(fill, account.disclosure.seed);
    if (fill.accountId !== account.id || !validId(fill.id, "paper:fill:") ||
        !validId(fill.orderId, "paper:order:") || !identifier(fill.quoteRequestId) ||
        !identifier(fill.baseAssetId) || fill.baseAssetId === PAPER_QUOTE_ASSET ||
        (fill.side !== "buy" && fill.side !== "sell") ||
        typeof fill.baseUnits !== "bigint" || fill.baseUnits <= 0n ||
        typeof fill.quoteUnits !== "bigint" || fill.quoteUnits <= 0n ||
        !validTime(fill.filledAtMs) || fill.filledAtMs < previousTime || fill.filledAtMs > end ||
        ids.has(fill.id) || orders.has(fill.orderId)) throw new TypeError("Invalid paper fill history");
    ids.add(fill.id);
    orders.add(fill.orderId);
    previousTime = fill.filledAtMs;
    // Preserve fractional seconds and explicit synthetic append order for provisional ties.
    return {
      id: String(index).padStart(16, "0"), wallet: account.id, mint: fill.baseAssetId,
      side: fill.side, baseSize: fill.baseUnits, quoteSize: fill.quoteUnits, at: fill.filledAtMs / 1000,
      reportSequence: index,
    };
  });
}

function markRecords(marks: readonly PaperMark[]): Record<string, ReturnRatio> {
  if (!Array.isArray(marks)) throw new TypeError("Expected paper mark observations");
  const prices: Record<string, ReturnRatio> = Object.create(null) as Record<string, ReturnRatio>;
  const ids = new Set<string>();
  for (const mark of marks) {
    if (mark == null || !identifier(mark.baseAssetId) || mark.baseAssetId === PAPER_QUOTE_ASSET ||
        ids.has(mark.baseAssetId)) throw new TypeError("Invalid paper mark");
    ids.add(mark.baseAssetId);
    const price = read(mark.price, markPrice);
    if (price.status === "observed") prices[mark.baseAssetId] = price.value;
  }
  return prices;
}

function fifo(account: PaperAccount, input: PaperPerformanceInput, fills: PaperObservation<Fill[]>,
  pnl: PaperPnlReader): PaperPerformance["fifo"] {
  const marks = read(input.marks, markRecords);
  const scope = "account-lifetime-through-end" as const;
  const absent = (reason: Missing): PaperPerformance["fifo"] => ({
    scope, positions: reason, realizedPnl: reason, unrealizedPnl: reason, unvalued: reason,
  });
  if (fills.status !== "observed") return absent(fills);
  // Existing FIFO is deliberately unchanged, including its integer lot-level rounding.
  const result = pnl.portfolio(fills.value, account.id,
    marks.status === "observed" ? marks.value : Object.create(null) as Record<string, ReturnRatio>);
  if (result.positions.some((position) => position.oversold)) return absent(unavailable("incomplete-fifo-history"));
  const positions: PaperPosition[] = result.positions.map((position) => ({
    baseAssetId: position.mint, baseHeld: position.baseHeld, costBasis: position.costBasis,
    realizedPnl: position.realizedPnl, averageCost: position.averageCost, oversold: position.oversold,
    orderUnknown: position.orderUnknown,
  }));
  return {
    scope, positions: observed(positions), realizedPnl: observed(result.realizedPnl),
    unvalued: observed([...result.unvalued]),
    // @bark/pnl reports a partial aggregate when a held asset is unvalued; do not expose it as total PnL.
    unrealizedPnl: result.unvalued.length === 0 ? observed(result.unrealizedPnl) : unavailable("missing-end-marks"),
  };
}

function lifetimeMetrics(fills: PaperObservation<Fill[]>, pnl: PaperPnlReader):
  Pick<PaperPerformance, "weightedAverageCost" | "roundTrips"> {
  if (fills.status !== "observed") return { weightedAverageCost: lifetime(fills), roundTrips: lifetime(fills) };
  // Only explicit paper units here. The append sequence is known even when chain chronology
  // is not: the legacy FIFO reader above continues to report its own uncertainty unchanged.
  const records: ReportingFill[] = fills.value.map((fill, sequence) => ({
    ...fill, quoteMint: PAPER_QUOTE_ASSET, quoteDecimals: 0, sequence,
  }));
  const wac = pnl.weightedAverageCost(records);
  const trips = pnl.roundTrips(records);
  const positions: PaperObservation<readonly PaperWeightedAveragePosition[]> = wac.status === "observed"
    ? observed(wac.value.map((position) => ({
      purpose: position.purpose, baseAssetId: position.mint, quoteAsset: PAPER_QUOTE_ASSET,
      baseHeld: position.baseHeld, costBasis: position.costBasis, averageCost: position.averageCost,
      releasedCost: position.releasedCost, realizedPnl: position.realizedPnl,
    })))
    : unavailable(wac.reason);
  return {
    weightedAverageCost: lifetime(positions),
    roundTrips: lifetime(trips.status === "observed"
      ? observed(trips.value.reduce((count, position) => count + position.matches.length, 0))
      : unavailable(trips.reason)),
  };
}

function flowRecords(input: PaperPerformanceInput, records: readonly PaperExternalFlow[]): PaperExternalFlow[] {
  if (!Array.isArray(records)) throw new TypeError("Expected complete paper external-flow history");
  const seen = new Set<string>();
  let previousTime = input.startsAtMs;
  return records.map((flow: PaperExternalFlow) => {
    if (flow == null || !validId(flow.id, "paper:flow:") || seen.has(flow.id) ||
        !validTime(flow.atMs) || flow.atMs < previousTime || flow.atMs > input.endsAtMs ||
        typeof flow.quoteUnits !== "bigint" || flow.quoteUnits === 0n ||
        (flow.kind === "deposit" ? flow.quoteUnits < 0n :
          flow.kind === "withdrawal" ? flow.quoteUnits > 0n : flow.kind !== "allocation-change")) {
      throw new TypeError("Invalid paper external flow");
    }
    seen.add(flow.id);
    previousTime = flow.atMs;
    return {
      id: flow.id, atMs: flow.atMs, kind: flow.kind, quoteUnits: flow.quoteUnits,
      equityBefore: read(flow.equityBefore, equity), equityAfter: read(flow.equityAfter, equity),
    };
  });
}

/** Reduce only reference result fractions; no asset conversion or market valuation performed. */
function reduced(numerator: bigint, denominator: bigint): ReturnRatio {
  let a = numerator < 0n ? -numerator : numerator;
  let b = denominator;
  while (b !== 0n) [a, b] = [b, a % b];
  return { numerator: numerator / a, denominator: denominator / a };
}

function timeWeighted(
  start: bigint, end: bigint, flows: readonly PaperExternalFlow[],
): PaperObservation<ReturnRatio> {
  let product: ReturnRatio = { numerator: 1n, denominator: 1n };
  let previous = start;
  for (const flow of flows) {
    if (flow.equityBefore.status !== "observed") return flow.equityBefore;
    if (flow.equityAfter.status !== "observed") return flow.equityAfter;
    const before = flow.equityBefore.value;
    const after = flow.equityAfter.value;
    if (previous <= 0n) return unavailable("nonpositive-return-denominator");
    product = reduced(product.numerator * before, product.denominator * previous);
    previous = after;
  }
  if (previous <= 0n) return unavailable("nonpositive-return-denominator");
  product = reduced(product.numerator * end, product.denominator * previous);
  return observed(reduced(product.numerator - product.denominator, product.denominator));
}

/** Check all known boundary facts before using the weaker endpoint-only PnL result. */
function boundaryConflict(
  start: bigint, end: bigint, flows: readonly PaperExternalFlow[], startsAtMs: number, endsAtMs: number,
): Missing | undefined {
  let previous = observed(start);
  let previousTime = startsAtMs;
  for (const flow of flows) {
    const before = flow.equityBefore;
    const after = flow.equityAfter;
    if ((before.status === "observed" && after.status === "observed" &&
        after.value !== before.value + flow.quoteUnits) ||
        (before.status === "observed" && previous.status === "observed" &&
          previousTime === flow.atMs && before.value !== previous.value)) {
      return unavailable("inconsistent-flow-equity-boundary");
    }
    previous = after;
    previousTime = flow.atMs;
  }
  if (previousTime === endsAtMs && previous.status === "observed" && end !== previous.value) {
    return unavailable("inconsistent-ending-equity");
  }
}

function flowMetrics(input: PaperPerformanceInput, pnl: PaperPnlReader):
  Pick<PaperPerformance, "flowNeutralPnl" | "timeWeightedReturn" | "moneyWeightedReturn"> {
  const start = read(input.startingEquity, equity);
  const end = read(input.endingEquity, equity);
  const flows = read(input.externalFlows, (records) => flowRecords(input, records));
  const absent = (reason: Missing) => ({
    flowNeutralPnl: reason, timeWeightedReturn: reason, moneyWeightedReturn: reporting<number>(reason),
  });
  if (start.status !== "observed") return absent(start);
  if (end.status !== "observed") return absent(end);
  if (flows.status !== "observed") return absent(flows);
  const netFlow = flows.value.reduce((sum, flow) => sum + flow.quoteUnits, 0n);
  const conflict = boundaryConflict(start.value, end.value, flows.value, input.startsAtMs, input.endsAtMs);
  if (conflict !== undefined) return absent(conflict);
  // End-to-end profit/loss can be computed without intra-period equity marks if complete amounts are known.
  return {
    flowNeutralPnl: observed(end.value - start.value - netFlow),
    timeWeightedReturn: timeWeighted(start.value, end.value, flows.value),
    // Investor perspective: contributions are outflows, withdrawals are inflows, and period
    // ending equity is the terminal simulated value (not an actual liquidation).
    moneyWeightedReturn: pnl.xirr([
      { atMs: input.startsAtMs, amount: -start.value },
      ...flows.value.map(flow => ({ atMs: flow.atMs, amount: -flow.quoteUnits })),
      { atMs: input.endsAtMs, amount: end.value },
    ]),
  };
}

/** All figures are fictional analytics only. No allocation, execution, entitlement or reward effects. */
export function paperPerformance(account: PaperAccount, input: PaperPerformanceInput, pnl: PaperPnlReader): PaperPerformance {
  const disclosure = checkAccount(account);
  checkContext(input, disclosure.seed);
  if (input.accountId !== account.id || input.quoteAsset !== PAPER_QUOTE_ASSET ||
      !validTime(input.startsAtMs) || !validTime(input.endsAtMs) ||
      input.startsAtMs < account.openedAtMs || input.endsAtMs <= input.startsAtMs) {
    throw new TypeError("Invalid paper performance window or account binding");
  }
  const fills = read(input.fillHistory, (records) => fillRecords(account, input.endsAtMs, records));
  return {
    mode: "paper", disclosure, purpose: "reporting-only", accountId: account.id, quoteAsset: PAPER_QUOTE_ASSET,
    period: { startsAtMs: input.startsAtMs, endsAtMs: input.endsAtMs },
    primaryReturn: "time-weighted", ...flowMetrics(input, pnl), fifo: fifo(account, input, fills, pnl),
    ...lifetimeMetrics(fills, pnl),
  };
}
