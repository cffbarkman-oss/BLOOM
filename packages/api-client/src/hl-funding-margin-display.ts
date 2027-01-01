/** One open testnet perpetual. The caller supplies both snapshots on every render.
 * No transport, account cache or trading capability. */
import { parseBaseUnits } from "./amount.js";
import {
  formatHyperliquidAmount, type HyperliquidAmount, type HyperliquidMarginMarkProblem,
  type HyperliquidMarginPosition, type HyperliquidMarginView,
} from "./hyperliquid-margin-liquidation.js";
import type { HyperliquidTimeProblem } from "./hyperliquid-market-data.js";

type FundingProblem = "missing" | "failed" | "partial" | HyperliquidTimeProblem;
type PositionProblem = "not-read" | "no-position" | HyperliquidTimeProblem;
type Gap<R extends string> = { readonly state: "unknown"; readonly reason: R };
type Amount = { readonly state: "observed"; readonly amount: string };

/** Preserve the sign and precision of the position's cumFunding.sinceOpen.
 * Positive means paid, negative means received. `@bark/pnl` uses the opposite sign.
 * Use the account snapshot time. Payment timestamps can be hours older. */
export type HlPositionFunding = {
  readonly network: "testnet";
  readonly user: string;
  readonly coin: string;
} & (Gap<FundingProblem> | (Amount & { readonly venueTimeMs: number }));

export interface HlFundingMarginInput {
  readonly view: HyperliquidMarginView;
  readonly coin: string;
  readonly funding?: HlPositionFunding | null;
  readonly nowMs: number;
  /** Use the margin client's age limit. Defaults to ten seconds. */
  readonly maxAgeMs?: number;
}

export interface HlFundingMarginDisplay {
  readonly network: "testnet";
  readonly dex: "main";
  readonly user: string;
  readonly coin: string;
  readonly venueTimeMs?: number;
  readonly side?: HyperliquidMarginPosition["side"];
  readonly marginMode?: HyperliquidMarginPosition["marginMode"];
  /** Position margin in USDC, independent of the account total. */
  readonly margin: Amount | Gap<PositionProblem | "missing">;
  /** Price units. Reached says nothing about whether liquidation occurred. */
  readonly distance:
    | (Amount & { readonly basisPointsOfMark: string })
    | { readonly state: "reached" }
    | Gap<PositionProblem | HyperliquidMarginMarkProblem | "not-provided">;
  /** Funding since open in USDC. Positive means paid, negative means received.
   * `@bark/pnl` uses the opposite sign. */
  readonly funding:
    | (Amount & { readonly direction: "paid" | "received" | "none" })
    | Gap<PositionProblem | FundingProblem | "snapshot-mismatch" | "invalid">;
}

const gap = <R extends string>(reason: R): Gap<R> => ({ state: "unknown", reason });
const observed = (amount: string): Amount => ({ state: "observed", amount });
const invalid = () => new TypeError("Invalid Hyperliquid margin display input");

/** Only own fields count. Sample an accessor once, with its original receiver. */
function field(source: unknown, key: string): unknown {
  if (typeof source !== "object" || source === null) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  if (!descriptor) return undefined;
  if (Object.hasOwn(descriptor, "value")) return descriptor.value;
  return descriptor.get && Reflect.apply(descriptor.get, source, []);
}

const address = (user: unknown) =>
  typeof user === "string" && /^0x[0-9a-fA-F]{40}$/.test(user) ? user.toLowerCase() : undefined;
const isCoin = (coin: unknown): coin is string => typeof coin === "string" && /^[A-Za-z0-9]+$/.test(coin);
const time = (ms: unknown): ms is number => typeof ms === "number" && Number.isSafeInteger(ms) && ms > 0;

interface Clock { now: unknown; maxAge: number }

/** Same two-second clock allowance as the source view. */
function problem(at: unknown, { now, maxAge }: Clock): HyperliquidTimeProblem | undefined {
  if (!time(at) || !time(now) || at - now > 2_000) return "clock-skew";
  return now - at > maxAge ? "stale" : undefined;
}

function positionOf(positions: unknown, coin: string): unknown {
  if (!Array.isArray(positions)) throw invalid();
  // Count actual indexed properties. Holes and duplicate matches make selection ambiguous.
  const keys = Object.getOwnPropertyNames(positions).filter(key => /^(0|[1-9][0-9]*)$/.test(key));
  if (field(positions, "length") !== keys.length) throw invalid();
  let selected: unknown;
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] !== String(i)) throw invalid();
    const row = field(positions, keys[i]!);
    if (selected !== undefined && row === selected) throw invalid();
    const name = field(row, "coin");
    if (!isCoin(name)) throw invalid();
    if (name !== coin) continue;
    if (selected !== undefined) throw invalid();
    selected = row;
  }
  return selected;
}

/** A 40-character venue decimal can carry 38 fractional digits.
 * Aligning two such prices can expand the difference to 78 digits. */
function amountOf(amount: unknown, limit = 10n ** 40n): HyperliquidAmount {
  const units = field(amount, "units"), decimals = field(amount, "decimals");
  if (typeof units !== "bigint" || typeof decimals !== "number" || !Number.isInteger(decimals)
    || decimals < 0 || decimals > 38 || units <= -limit || units >= limit) throw invalid();
  return { units, decimals };
}

function marginOf(reading: unknown): HlFundingMarginDisplay["margin"] {
  const state = field(reading, "state");
  if (state === "unknown" && field(reading, "reason") === "missing") return gap("missing");
  if (state !== "observed") throw invalid();
  return observed(formatHyperliquidAmount(amountOf(field(reading, "amount"))));
}

function distanceOf(
  position: unknown, marksAt: unknown, clock: Clock, side: "long" | "short",
): HlFundingMarginDisplay["distance"] {
  const liquidation = field(position, "liquidationPrice");
  if (field(liquidation, "state") !== "observed") return gap("not-provided");
  const price = amountOf(field(liquidation, "amount"));
  if (price.units <= 0n) return gap("not-provided");

  const mark = field(position, "markPrice");
  const markState = field(mark, "state");
  const issue = problem(marksAt, clock);
  if (markState === "unknown") {
    const reason = field(mark, "reason");
    if (reason === "not-read" || reason === "stale" || reason === "clock-skew") return gap(reason);
    if (reason === "missing" || reason === "delisted" || reason === "not-listed") return gap(issue ?? reason);
    throw invalid();
  }
  if (markState !== "observed") throw invalid();
  if (issue) return gap(issue);
  const markPrice = amountOf(field(mark, "amount"));
  if (markPrice.units <= 0n) return gap("missing");

  // A structurally supplied view must agree with both prices before showing even "reached".
  const decimals = Math.max(price.decimals, markPrice.decimals);
  const scaled = (a: HyperliquidAmount) => a.units * parseBaseUnits("1" + "0".repeat(decimals - a.decimals));
  const markUnits = scaled(markPrice), liquidationUnits = scaled(price);
  const remaining = side === "long" ? markUnits - liquidationUnits : liquidationUnits - markUnits;
  const distance = field(position, "distance");
  const state = field(distance, "state");
  if (state === "reached" && remaining <= 0n) return { state };
  if (state !== "observed" || remaining <= 0n) throw invalid();
  const amount = amountOf(field(distance, "amount"), 10n ** 78n), bps = field(distance, "basisPointsOfMark");
  if (amount.units !== remaining || amount.decimals !== decimals || bps !== remaining * 10_000n / markUnits) {
    throw invalid();
  }
  return { state, amount: formatHyperliquidAmount(amount), basisPointsOfMark: bps.toString() };
}

function fundingOf(
  input: HlFundingMarginInput, user: string, coin: string, at: number, clock: Clock,
): HlFundingMarginDisplay["funding"] {
  try {
    const row = field(input, "funding");
    if (field(row, "network") !== "testnet" || address(field(row, "user")) !== user || field(row, "coin") !== coin) {
      return gap("missing");
    }
    const state = field(row, "state");
    if (state === "unknown") {
      const reason = field(row, "reason");
      if (reason === "failed" || reason === "partial" || reason === "missing"
        || reason === "stale" || reason === "clock-skew") return gap(reason);
    }
    if (state !== "observed") return gap("invalid");
    const timestamp = field(row, "venueTimeMs");
    const issue = problem(timestamp, clock);
    if (issue) return gap(issue);
    // A position can close and reopen within the freshness window.
    if (timestamp !== at) return gap("snapshot-mismatch");
    const amount = field(row, "amount");
    if (typeof amount !== "string" || amount.length > 40 || !/^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(amount)) {
      return gap("invalid");
    }
    const direction = !/[1-9]/.test(amount) ? "none" : amount.startsWith("-") ? "received" : "paid";
    return { ...observed(amount), direction };
  } catch {
    // A failed funding read cannot suppress the position's risk information.
    return gap("failed");
  }
}

/** Render a fresh view on each tick. No position means no attributable funding.
 * Throws TypeError for an invalid scope or contradictory margin readings. */
export function hlFundingMarginDisplay(input: HlFundingMarginInput): HlFundingMarginDisplay {
  const view = field(input, "view"), coin = field(input, "coin");
  const user = address(field(view, "user"));
  if (field(view, "network") !== "testnet" || field(view, "dex") !== "main" || !user || !isCoin(coin)) throw invalid();
  const about = { network: "testnet", dex: "main", user, coin } as const;
  const unavailable = (reason: PositionProblem) => ({
    ...about, margin: gap(reason), distance: gap(reason), funding: gap(reason),
  });
  const state = field(view, "state");
  if (state === "unknown") {
    const reason = field(view, "reason");
    if (reason === "stale" || reason === "clock-skew" || reason === "not-read") return unavailable(reason);
    throw invalid();
  }
  if (state !== "observed") throw invalid();
  const limit = field(input, "maxAgeMs");
  const maxAge = limit === undefined ? 10_000 : limit;
  if (!time(maxAge)) throw invalid();
  const clock = { now: field(input, "nowMs"), maxAge };
  const venueTimeMs = field(view, "venueTimeMs");
  if (!time(venueTimeMs)) return unavailable("clock-skew");
  const issue = problem(venueTimeMs, clock);
  if (issue) return unavailable(issue);
  const position = positionOf(field(view, "positions"), coin);
  if (!position) return unavailable("no-position");
  if (amountOf(field(position, "size")).units <= 0n) throw invalid();
  const side = field(position, "side"), marginMode = field(position, "marginMode");
  if (side !== "long" && side !== "short") throw invalid();
  if (marginMode !== "isolated" && marginMode !== "cross" && marginMode !== "unknown") throw invalid();
  return {
    ...about, side, marginMode, venueTimeMs,
    margin: marginOf(field(position, "margin")),
    distance: distanceOf(position, field(view, "marksReceivedAtMs"), clock, side),
    funding: fundingOf(input, user, coin, venueTimeMs, clock),
  };
}
