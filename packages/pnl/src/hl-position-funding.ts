/**
 * The funding of one open Hyperliquid position since it was opened, from the fills and payments of its account.
 *
 * The opening is the last fill that found no position, or one on the other side. Every payment after it counts,
 * with its sign. The sum is exact. It stays apart from the unrealized PnL of the venue, which leaves funding out.
 *
 * What is not known is never part of a "complete" sum:
 *
 *   - From the opening on, each fill must start where the last one ended, and the last one must lead to the position
 *     that is shown. A gap before the opening does not matter, because that fill itself says that it opens.
 *   - The venue merges old payments into one record per coin and UTC day. The one of the opening day only
 *     counts when nothing was held in the coin earlier that day, as far as the fills can show it.
 *
 * Known limit: a payment that the venue has not indexed yet is missing without any sign.
 */
import {
  DAY_MS, HOUR_MS, hasPositionGap, reachesEnd, shown, signedSize, units,
  type HyperliquidAccountHistory, type HyperliquidFundingPayment, type HyperliquidHistoryProblem, type PositionsAtMoment,
} from "./hl-fills-funding.js";

/**
 * merged-day: the record of the opening day can also hold payments for an earlier position.
 * opening-moment: a payment has the very time of the opening. Nobody knows which of the two came first.
 * The other ones say why later payments are missing.
 */
export type HyperliquidPositionFundingProblem = HyperliquidHistoryProblem | "merged-day" | "opening-moment";

/** Negative when the account paid more than it received. `openedAtMs` is the venue's time of the opening fill. */
export type HyperliquidPositionFunding =
  | { readonly status: "complete"; readonly value: string; readonly openedAtMs: number }
  | {
    readonly status: "incomplete";
    /** The sum of the payments that surely belong to the position. The real sum can be higher or lower. */
    readonly knownValue: string;
    readonly problems: readonly HyperliquidPositionFundingProblem[];
    readonly openedAtMs: number;
  }
  | {
    readonly status: "unknown";
    /**
     * fills-incomplete: fills are missing, so the last opening can be among them.
     * opening-not-seen: the position is older than the fills that could be read.
     */
    readonly reason: "fills-incomplete" | "opening-not-seen";
  };

interface Opening {
  readonly timeMs: number;
  /** Start of its UTC day. */
  readonly dayMs: number;
  /** False only when the fills show that the coin was not held on that day before. */
  readonly canHaveEarlier: boolean;
}

/** Pass the history of the portfolio that shows `position`. `venueTimeMs` is the time of the account answer. */
export function fundingSinceOpen(
  { coin, side, size }: PositionsAtMoment["positions"][number], venueTimeMs: number,
  { coins, fills, funding }: Pick<HyperliquidAccountHistory, "coins" | "fills" | "funding">,
): HyperliquidPositionFunding {
  if (!reachesEnd(fills.problems)) return { status: "unknown", reason: "fills-incomplete" };
  const lacksOldFills = fills.problems.includes("venue-limit");
  const hasCoinGap = coins.some((line) => line.coin === coin && hasPositionGap(line));
  // The history can go on after this position, when another dex answered later.
  const isOwn = (record: { readonly coin: string; readonly timeMs: number }): boolean =>
    record.coin === coin && record.timeMs <= venueTimeMs;
  /** Makes an amount positive when it is on the side of the position. */
  const sign = side === "long" ? 1n : -1n;

  let opening: Opening | undefined, held: bigint | undefined, heldAtMs = 0, hasGap = false;
  for (const fill of fills.records.filter(isOwn)) {
    const { timeMs } = fill, before = units(fill.positionBefore) * sign;
    if (before <= 0n) {
      const dayMs = timeMs - timeMs % DAY_MS;
      // Without a fill before it, an older position is only known from a gap: the account had shown one.
      const wasFlat = before === 0n
        && (held === undefined ? !lacksOldFills && !hasCoinGap : held === 0n && heldAtMs < dayMs);
      opening = { timeMs, dayMs, canHaveEarlier: !wasFlat };
      hasGap = false;
    } else if (held !== undefined && held !== before) {
      hasGap = true;
    }
    [held, heldAtMs] = [before + signedSize(fill) * sign, timeMs];
  }
  if (hasGap || (held !== undefined && held !== units(size))) return { status: "unknown", reason: "fills-incomplete" };
  if (opening === undefined) {
    return { status: "unknown", reason: hasCoinGap && !lacksOldFills ? "fills-incomplete" : "opening-not-seen" };
  }

  const { timeMs: openedAtMs, dayMs, canHaveEarlier } = opening;
  /** Whether a payment belongs to the position. When nobody can tell, the reason. */
  const belongs = ({ timeMs, payments, position }: HyperliquidFundingPayment): boolean | "merged-day" | "opening-moment" => {
    if (timeMs > openedAtMs) return true;
    // A record with the very start of the day as its time counts as merged, also with a single payment.
    if (timeMs === dayMs) {
      // More payments than the day had hours left contradict the fills.
      const hoursLeft = Math.floor((dayMs + DAY_MS - openedAtMs) / HOUR_MS);
      return canHaveEarlier || payments > hoursLeft ? "merged-day" : true;
    }
    // A payment for the other side came before the position turned.
    return timeMs === openedAtMs && units(position) * sign >= 0n ? "opening-moment" : false;
  };
  const judged = funding.records.filter(isOwn).map((payment) => ({ amount: payment.amount, verdict: belongs(payment) }));
  const sum = shown(judged.reduce((total, { amount, verdict }) => verdict === true ? total + units(amount) : total, 0n));
  const problems = [
    ...funding.problems,
    ...(["merged-day", "opening-moment"] as const).filter((reason) => judged.some(({ verdict }) => verdict === reason)),
  ];
  return problems.length === 0 ? { status: "complete", value: sum, openedAtMs }
    : { status: "incomplete", knownValue: sum, problems, openedAtMs };
}
