/**
 * Capacity replay audit for the synthetic frontier ledger. It replays one boost window and
 * one claim charge bound, step by step, using exact fractions only.
 *
 * - Boost ceiling: boostCap(eligibleCents, absoluteCents, capBps), in USD cents.
 *   The absolute ceiling clamps the percentage share of eligible funds.
 *   A capBps of 0n disables the boost.
 * - Units: each step draws whole units at one upper price, in cents per unit.
 *   Before a step, remainingUnits(ceiling, used, upperPrice) is the most that step may draw.
 *   Drawing more is "units-over-capacity". Drawing exactly that many saturates the window
 *   and is still allowed.
 * - Charges: chargeCapacity(principal, chargeCapBps) bounds the cumulative charge
 *   against one claim principal, so splitting a charge cannot evade it.
 *   Going past it is "charge-over-capacity". The zero-fee profile uses chargeCapBps 0n,
 *   so any charge above 0n is flagged.
 * - Recorded figures: a step may state what the ledger recorded after it, as used cents,
 *   remaining units and charged base units. Each figure is checked against the replay
 *   ("*-mismatch"). Each is also checked against the previous recorded figure. Used and
 *   charged never fall, and remaining units never rise under one price
 *   ("used-decreased", "charged-decreased", "remaining-increased"). The first recorded
 *   figure is checked against the opening state, where nothing is used or charged.
 *
 * Status: "flagged" when any finding exists. "empty" when there are no steps, so
 * nothing was checked. "incomplete" when there is no finding but a step left out a figure.
 * A missing figure is a gap, never a pass. Otherwise "consistent", the only status
 * with `verified` true.
 *
 * The replay goes on after a finding and lists every breach. Malformed input
 * throws RangeError and returns nothing. That covers a non-bigint amount, negative units
 * or charge, an empty or repeated step id, a zero or malformed price, and any bound
 * argument that bounds.ts refuses. Only an absent (undefined) figure is a gap.
 * A null or otherwise malformed figure is refused.
 *
 * Pure and offline: it does no I/O, reads no clock and never modifies the given input.
 * It checks synthetic figures for consistency. It is not settlement, a charge
 * or an audit by an outside party.
 */
import { boostCap, chargeCapacity, remainingUnits } from "./bounds.js";
import { check, compare, exact, minus, plus, type Exact } from "./exact.js";

/** Boost ceiling inputs, as boostCap takes them. */
export interface LedgerCapacityBoost {
  /** Eligible programme funds in USD cents. */
  readonly eligibleCents: bigint;
  /** Absolute ceiling in USD cents. */
  readonly absoluteCents: bigint;
  /** Share of eligible funds in basis points, from 0n to 10000n. */
  readonly capBps: bigint;
}

/** What the ledger recorded after a step. Any of the figures may be missing. */
export interface LedgerCapacityRecorded {
  /** Cumulative cents used under the ceiling. */
  readonly used?: Exact;
  /** Whole units the ledger still showed as available. */
  readonly remainingUnits?: bigint;
  /** Cumulative charge against the principal, in base units. */
  readonly charged?: bigint;
}

export interface LedgerCapacityStep {
  /** Unique, non-empty step id. */
  readonly id: string;
  /** Whole units drawn at the window's upper price, 0n or more. */
  readonly units: bigint;
  /** Base units charged against the principal, 0n or more. */
  readonly charge: bigint;
  readonly recorded?: LedgerCapacityRecorded;
}

export interface LedgerCapacityAuditInput {
  /** Claim principal in base units, above 0n. */
  readonly principal: bigint;
  /** Claim charge cap in basis points, from 0n to 10000n. */
  readonly chargeCapBps: bigint;
  readonly boost: LedgerCapacityBoost;
  /** Upper price in cents per whole unit, above 0, for the whole window. */
  readonly upperPrice: Exact;
  /** Steps in ledger order. */
  readonly steps: readonly LedgerCapacityStep[];
}

export type LedgerCapacityAuditStatus = "empty" | "consistent" | "incomplete" | "flagged";

export type LedgerCapacityFindingCode =
  /** The step drew more whole units than remainingUnits allowed before it. */
  | "units-over-capacity"
  /** The step took the cumulative charge past chargeCapacity. */
  | "charge-over-capacity"
  /** A recorded figure differs from the exact replay. */
  | "used-mismatch"
  | "remaining-mismatch"
  | "charged-mismatch"
  /** A recorded figure moved the wrong way since the previous one. */
  | "used-decreased"
  | "remaining-increased"
  | "charged-decreased";

export interface LedgerCapacityFinding {
  readonly code: LedgerCapacityFindingCode;
  /** The step id. */
  readonly step: string;
  /** Zero-based position of the step. */
  readonly position: number;
  /** The bound, replayed figure or previous recorded figure, as an integer or "n/d" text. */
  readonly expected: string;
  /** What the step drew, charged or recorded, in the same form. */
  readonly observed: string;
}

export type LedgerCapacityFigure = "used" | "remainingUnits" | "charged";

/** A figure that a step did not record. The replay could not confirm it. */
export interface LedgerCapacityGap {
  readonly step: string;
  readonly position: number;
  readonly figure: LedgerCapacityFigure;
}

/** One replayed step. "Before" values hold just before it, "after" values just after it. */
export interface LedgerCapacityStepAudit {
  readonly id: string;
  readonly position: number;
  readonly units: bigint;
  readonly charge: bigint;
  /** remainingUnits before the step. */
  readonly availableUnits: bigint;
  /** Charge capacity left before the step, 0n once spent or overdrawn. */
  readonly availableCharge: bigint;
  readonly usedAfter: Exact;
  readonly chargedAfter: bigint;
  readonly remainingUnitsAfter: bigint;
  /** No further whole unit fits under the ceiling after this step. */
  readonly saturated: boolean;
}

export interface LedgerCapacityTotals {
  readonly units: bigint;
  /** Cents used, overdrawn steps included. */
  readonly used: Exact;
  readonly charged: bigint;
  readonly remainingUnits: bigint;
  /** Cents left under the ceiling, 0 when overdrawn. */
  readonly remainingQuote: Exact;
  /** Cents used beyond the ceiling, 0 within it. */
  readonly overdrawnQuote: Exact;
  /** Charge capacity left, 0n when overcharged. */
  readonly remainingCharge: bigint;
  /** Base units charged beyond the capacity, 0n within it. */
  readonly overcharged: bigint;
}

export interface LedgerCapacityAuditSummary {
  readonly status: LedgerCapacityAuditStatus;
  /** True only for "consistent": every figure was recorded, replayed and inside its bound. */
  readonly verified: boolean;
  readonly chargeCapacity: bigint;
  /** The boost ceiling in cents, as boostCap returns it. */
  readonly boostCeiling: Exact;
  /** The absolute ceiling is strictly below the percentage share, so it set the ceiling. */
  readonly boostClamped: boolean;
  readonly upperPrice: Exact;
  /** remainingUnits with nothing used. */
  readonly openingUnits: bigint;
  readonly steps: readonly LedgerCapacityStepAudit[];
  readonly totals: LedgerCapacityTotals;
  readonly findings: readonly LedgerCapacityFinding[];
  readonly gaps: readonly LedgerCapacityGap[];
}

const ZERO = exact(0n);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function requireAmount(value: unknown, reason: string): bigint {
  check(typeof value === "bigint" && value >= 0n, reason);
  return value;
}

function requireFraction(value: unknown, reason: string): Exact {
  check(isRecord(value), reason);
  const numerator = value.numerator;
  const denominator = value.denominator;
  check(typeof numerator === "bigint" && typeof denominator === "bigint" &&
    numerator >= 0n && denominator > 0n, reason);
  return exact(numerator, denominator);
}

function fractionText(value: Exact): string {
  return value.denominator === 1n ? `${value.numerator}` : `${value.numerator}/${value.denominator}`;
}

/** Replays the steps against the boost ceiling and charge capacity. See the module comment. */
export function summarizeLedgerCapacityAudit(input: LedgerCapacityAuditInput): LedgerCapacityAuditSummary {
  check(isRecord(input), "invalid capacity audit input");
  const principal = input.principal;
  const chargeCapBps = input.chargeCapBps;
  check(typeof principal === "bigint" && typeof chargeCapBps === "bigint", "invalid charge cap");
  const capacity = chargeCapacity(principal, chargeCapBps);

  const boost: unknown = input.boost;
  check(isRecord(boost), "invalid boost cap");
  const eligibleCents = requireAmount(boost.eligibleCents, "invalid boost cap");
  const absoluteCents = requireAmount(boost.absoluteCents, "invalid boost cap");
  const boostBps = boost.capBps;
  check(typeof boostBps === "bigint", "invalid boost cap");
  const ceiling = boostCap(eligibleCents, absoluteCents, boostBps);
  const boostClamped = compare(ceiling, exact(eligibleCents * boostBps, 10000n)) < 0n;

  const price = requireFraction(input.upperPrice, "unknown upper price");
  // remainingUnits refuses a zero price with this same reason.
  const openingUnits = remainingUnits(ceiling, ZERO, price);

  const steps: unknown = input.steps;
  check(Array.isArray(steps), "invalid capacity steps");

  const replayed: LedgerCapacityStepAudit[] = [];
  const findings: LedgerCapacityFinding[] = [];
  const gaps: LedgerCapacityGap[] = [];
  const firstPosition: Record<string, number> = Object.create(null);
  let used = ZERO;
  let charged = 0n;
  let drawn = 0n;
  let lastUsed = ZERO;
  let lastCharged = 0n;
  let lastRemaining = openingUnits;

  for (let position = 0; position < steps.length; position++) {
    const step: unknown = steps[position];
    const at = `step ${position}: `;
    check(isRecord(step), at + "invalid step");
    const id = step.id;
    check(typeof id === "string" && id.length > 0, at + "invalid step id");
    check(firstPosition[id] === undefined, at + `repeats step ${firstPosition[id]}`);
    firstPosition[id] = position;
    const units = requireAmount(step.units, at + "invalid units");
    const charge = requireAmount(step.charge, at + "invalid charge");
    const recordedInput: unknown = step.recorded;
    const recorded: unknown = recordedInput === undefined ? {} : recordedInput;
    check(isRecord(recorded), at + "invalid recorded figures");
    const recordedUsedInput = recorded.used;
    const recordedRemainingInput = recorded.remainingUnits;
    const recordedChargedInput = recorded.charged;
    const recordedUsed = recordedUsedInput === undefined ? undefined
      : requireFraction(recordedUsedInput, at + "invalid recorded used");
    const recordedRemaining = recordedRemainingInput === undefined ? undefined
      : requireAmount(recordedRemainingInput, at + "invalid recorded remaining units");
    const recordedCharged = recordedChargedInput === undefined ? undefined
      : requireAmount(recordedChargedInput, at + "invalid recorded charge");

    const flag = (code: LedgerCapacityFindingCode, expected: string, observed: string) =>
      findings.push({ code, step: id, position, expected, observed });

    const availableUnits = remainingUnits(ceiling, used, price);
    const availableCharge = charged < capacity ? capacity - charged : 0n;
    if (units > availableUnits) flag("units-over-capacity", `${availableUnits}`, `${units}`);
    if (charge > availableCharge) flag("charge-over-capacity", `${availableCharge}`, `${charge}`);

    used = plus(used, exact(units * price.numerator, price.denominator));
    charged += charge;
    drawn += units;
    const remainingAfter = remainingUnits(ceiling, used, price);

    if (recordedUsed === undefined) gaps.push({ step: id, position, figure: "used" });
    else {
      if (compare(recordedUsed, used) !== 0n) flag("used-mismatch", fractionText(used), fractionText(recordedUsed));
      if (compare(recordedUsed, lastUsed) < 0n) flag("used-decreased", fractionText(lastUsed), fractionText(recordedUsed));
      lastUsed = recordedUsed;
    }
    if (recordedRemaining === undefined) gaps.push({ step: id, position, figure: "remainingUnits" });
    else {
      if (recordedRemaining !== remainingAfter) flag("remaining-mismatch", `${remainingAfter}`, `${recordedRemaining}`);
      if (recordedRemaining > lastRemaining) flag("remaining-increased", `${lastRemaining}`, `${recordedRemaining}`);
      lastRemaining = recordedRemaining;
    }
    if (recordedCharged === undefined) gaps.push({ step: id, position, figure: "charged" });
    else {
      if (recordedCharged !== charged) flag("charged-mismatch", `${charged}`, `${recordedCharged}`);
      if (recordedCharged < lastCharged) flag("charged-decreased", `${lastCharged}`, `${recordedCharged}`);
      lastCharged = recordedCharged;
    }

    replayed.push({
      id, position, units, charge, availableUnits, availableCharge,
      usedAfter: used, chargedAfter: charged, remainingUnitsAfter: remainingAfter, saturated: remainingAfter === 0n,
    });
  }

  const within = compare(used, ceiling) <= 0n;
  const status: LedgerCapacityAuditStatus = replayed.length === 0 ? "empty"
    : findings.length > 0 ? "flagged" : gaps.length > 0 ? "incomplete" : "consistent";
  return {
    status,
    verified: status === "consistent",
    chargeCapacity: capacity,
    boostCeiling: ceiling,
    boostClamped,
    upperPrice: price,
    openingUnits,
    steps: replayed,
    totals: {
      units: drawn,
      used,
      charged,
      remainingUnits: remainingUnits(ceiling, used, price),
      remainingQuote: within ? minus(ceiling, used) : ZERO,
      overdrawnQuote: within ? ZERO : minus(used, ceiling),
      remainingCharge: charged < capacity ? capacity - charged : 0n,
      overcharged: charged > capacity ? charged - capacity : 0n,
    },
    findings,
    gaps,
  };
}
