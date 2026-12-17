import { check, compare, exact, type Exact } from "./exact.js";
import type { Earning } from "./session.js";

/**
 * A reconciled Q03 trade earning carries the matched sheet rate and the original notional. `accrue` requires
 * this creator-leg witness and checks it with `checkCreatorLeg` (rev12-w-010, owner decision of 17 Dec 2026).
 */
export interface TradeEarning extends Earning {
  readonly trade: { readonly notional: bigint; readonly creatorBps: bigint };
}

/** An exact earning that is not a trade leg. It may be fractional and never carries a trade witness. */
export type NonTradeEarning = Earning & { readonly trade?: never };

type Charge = { readonly category: string; readonly bps: bigint };
/** A reviewed fee sheet (the frontier-fees `FeeSheet` shape) and the trade time it is in force from. */
export interface ReviewedFeeSheet {
  readonly effective: bigint;
  readonly sheet: {
    readonly synthetic: true;
    readonly provisional: true;
    readonly profile: "test";
    readonly version: string;
    readonly stages: readonly (readonly Charge[])[];
  };
}

const denominator = 10_000n;
// The unsigned base-unit range of the frontier-fees `amount` guard. The trunk rule prices nothing larger than this.
const maximum = (1n << 64n) - 1n;

/**
 * Candidate rule, not approved (owner pick A2, 8 Dec 2026). A66's check that a creator amount equals the
 * floor of the trade notional times the creator rate belongs to A66's notional rule, which nothing selects.
 * F5 does not call it: `accrue` checks the creator amount by the live rule instead (`checkCreatorLeg`).
 * Under the live rule (the trunk's waterfall, largest remainder) the creator row can be one unit above this floor.
 */
export function checkTradeEarning(trade: unknown, creator: Exact): void {
  check(trade !== null && typeof trade === "object" && "notional" in trade && "creatorBps" in trade,
    "missing creator leg basis");
  const { notional, creatorBps } = trade;
  check(typeof notional === "bigint" && notional >= 0n && typeof creatorBps === "bigint" &&
    creatorBps >= 0n && creatorBps < 10_000n &&
    compare(creator, exact(notional * creatorBps / 10_000n)) === 0n, "unmatched creator leg");
}

/**
 * Refuses a fee schedule that the creator-leg check cannot price from. The first sheet is in force from 0,
 * each later one from a strictly later trade time. Every sheet obeys the frontier-fees sheet rules
 * (synthetic, provisional, test profile, a version, non-empty stages, unique non-empty categories, each
 * stage below the whole basis) and has exactly one creator row. Versions are unique.
 */
export function checkFeeSheets(sheets: readonly ReviewedFeeSheet[]): void {
  check(Array.isArray(sheets) && sheets.length > 0, "missing reviewed fee sheet");
  sheets.forEach((entry, i) => {
    check(entry !== null && typeof entry === "object" && typeof entry.effective === "bigint" &&
      (i === 0 ? entry.effective === 0n : entry.effective > sheets[i - 1].effective), "invalid fee sheet schedule");
    const sheet = entry.sheet;
    check(sheet !== null && typeof sheet === "object" && sheet.synthetic === true && sheet.provisional === true &&
      sheet.profile === "test" && typeof sheet.version === "string" && sheet.version.trim() !== "" &&
      sheets.every((other, j) => j >= i || other.sheet.version !== sheet.version) &&
      Array.isArray(sheet.stages) && sheet.stages.length > 0 &&
      sheet.stages.every((stage: readonly Charge[]) => Array.isArray(stage) && stage.length > 0 &&
        stage.every(row => row !== null && typeof row === "object" && typeof row.category === "string" &&
          row.category.trim() !== "" && typeof row.bps === "bigint" && row.bps >= 0n) &&
        stage.reduce((sum, row) => sum + row.bps, 0n) < denominator), "invalid fee sheet");
    const categories: readonly string[] = sheet.stages.flat().map((row: Charge) => row.category);
    check(categories.every((category, j) => categories.indexOf(category) === j) && categories.includes("creator"),
      "invalid fee sheet");
  });
}

/**
 * The creator row of the trunk rule for one trade notional. That rule is frontier-fees `waterfall` without a
 * carry, the one `priceTerms` prices with (owner pick A2). Each stage charges the ceiling of its basis times its
 * summed stage rate. Every row gets the floor of its exact share, and the units left go one each to the largest positive
 * remainders, in row order on a tie. The next stage's basis is what the earlier stages left.
 */
export function creatorLegUnits(notional: bigint, sheet: ReviewedFeeSheet["sheet"]): bigint {
  check(typeof notional === "bigint" && notional >= 0n && notional <= maximum, "invalid creator-leg witness");
  let basis = notional;
  for (const stage of sheet.stages) {
    const charged = (basis * stage.reduce((sum, row) => sum + row.bps, 0n) + denominator - 1n) / denominator;
    const at = stage.map(row => row.category).indexOf("creator");
    if (at >= 0) {
      const remainder = (bps: bigint) => basis * bps % denominator;
      const left = charged - stage.reduce((sum, row) => sum + basis * row.bps / denominator, 0n);
      const own = remainder(stage[at].bps);
      const ahead = stage.reduce((count, row, i) => {
        const other = remainder(row.bps);
        return other > own || (other === own && i < at) ? count + 1n : count;
      }, 0n);
      return basis * stage[at].bps / denominator + (own > 0n && ahead < left ? 1n : 0n);
    }
    basis -= charged;
  }
  throw new RangeError("missing creator rate");
}

/**
 * rev12-w-010 (owner decision of 17 Dec 2026). A trade earning books only with its creator-leg witness. The
 * witness rate must be the creator rate of the reviewed sheet in force at the trade time (a 0% sheet is
 * valid), and the creator amount must be the whole units the trunk rule gives for the witness notional.
 */
export function checkCreatorLeg(earning: TradeEarning, sheets: readonly ReviewedFeeSheet[]): void {
  const witness: unknown = earning.trade;
  check(witness !== undefined, "missing creator-leg witness");
  const { notional, creatorBps } = (witness ?? {}) as { readonly notional?: unknown; readonly creatorBps?: unknown };
  check(witness !== null && typeof witness === "object" && typeof notional === "bigint" && notional >= 0n &&
    notional <= maximum && typeof creatorBps === "bigint", "invalid creator-leg witness");
  const { sheet } = sheets.filter(entry => entry.effective <= earning.occurrence).at(-1)!;
  check(creatorBps === sheet.stages.flat().find(row => row.category === "creator")!.bps,
    "creator rate is not the reviewed sheet rate");
  const amount = exact(earning.creator.numerator, earning.creator.denominator);
  check(amount.denominator === 1n, "creator leg is not whole units");
  check(amount.numerator === creatorLegUnits(notional, sheet), "creator leg is not the trunk rule amount");
}
