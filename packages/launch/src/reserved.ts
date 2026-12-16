/**
 * Reserved supply with staged release.
 *
 * Modelled on Aka (F05), whose open API exposes reservePercent (65), reserveAmount,
 * dropBalanceNative and dropNextRoundMinTimestamp - that is, the release schedule as DATA
 * rather than as a promise in a document.
 *
 * The design constraint that matters: a buyer must be able to compute, from public state
 * alone, exactly how much reserved supply unlocks and when. Anything less is a dump schedule
 * with a marketing page. So every function here is pure, deterministic and takes the current
 * time as an argument rather than reading a clock.
 */

const BPS = 10_000;

export interface ReleaseRound {
  /** Unix seconds when this round opens. A whole number. */
  opensAt: number;
  /** Share of the reserved amount released by this round, in basis points of the reserve. A whole number. */
  shareBps: number;
}

export interface ReservedSupply {
  /** Share of total supply held back from the curve, in basis points. */
  reservedBps: number;
  /** Ordered rounds. Shares must sum to exactly 10000 bps. */
  rounds: ReleaseRound[];
}

export type ReservedErrorCode =
  | "reserved-empty"
  | "reserved-bps-out-of-range"
  | "rounds-empty"
  | "round-share-invalid"
  | "rounds-not-ordered"
  | "rounds-do-not-sum";

export interface ReservedError {
  code: ReservedErrorCode;
  message: string;
}

export const RESERVED_BOUNDS = {
  /** A reserve above 90% leaves nothing for price discovery. */
  maxReservedBps: 9_000,
} as const;

/**
 * Validates a reserve schedule, returning named reasons rather than a boolean.
 *
 * Every share and opening time must be a whole number. A NaN, a fraction or a value of the wrong
 * type is a named reason here: reservedAmount and releasedAmountAt convert the shares to bigints
 * and would otherwise fail there, at the point of release.
 */
export function validateReserved(reserved: ReservedSupply): ReservedError[] {
  const errors: ReservedError[] = [];

  if (typeof reserved !== "object" || reserved === null) {
    errors.push({ code: "reserved-empty", message: "a reserve must state its share and its release rounds" });
    return errors;
  }
  if (!Number.isSafeInteger(reserved.reservedBps) || reserved.reservedBps <= 0 || reserved.reservedBps > RESERVED_BOUNDS.maxReservedBps) {
    errors.push({
      code: "reserved-bps-out-of-range",
      message: "reserved share must be a whole number between 1 and " + RESERVED_BOUNDS.maxReservedBps + " bps",
    });
  }
  if (!Array.isArray(reserved.rounds) || reserved.rounds.length === 0) {
    errors.push({ code: "rounds-empty", message: "a reserve needs at least one release round" });
    return errors;
  }

  let previous = Number.NEGATIVE_INFINITY;
  let total = 0;
  for (const round of reserved.rounds) {
    if (typeof round !== "object" || round === null) {
      errors.push({ code: "round-share-invalid", message: "every round must state when it opens and what it releases" });
      continue;
    }
    if (!Number.isSafeInteger(round.shareBps) || round.shareBps <= 0) {
      errors.push({ code: "round-share-invalid", message: "every round must release a positive whole number of basis points" });
    }
    if (!Number.isSafeInteger(round.opensAt) || round.opensAt <= previous) {
      errors.push({
        code: "rounds-not-ordered",
        message: "rounds must open at whole Unix seconds, in strictly increasing time order",
      });
    }
    previous = round.opensAt;
    total += typeof round.shareBps === "number" ? round.shareBps : NaN;
  }
  if (total !== BPS) {
    errors.push({
      code: "rounds-do-not-sum",
      message: "round shares sum to " + total + " bps, they must sum to exactly 10000",
    });
  }
  return errors;
}

/** Throws unless the reserve schedule is valid. */
export function assertReserved(reserved: ReservedSupply): void {
  const errors = validateReserved(reserved);
  if (errors.length > 0) {
    throw new Error("invalid reserved supply - " + errors.map((e) => e.code + ": " + e.message).join("; "));
  }
}

/** Total supply held in reserve, in base units. */
export function reservedAmount(totalSupply: bigint, reserved: ReservedSupply): bigint {
  return (totalSupply * BigInt(reserved.reservedBps)) / BigInt(BPS);
}

/** Cumulative share released by a moment, in basis points of the reserve. */
export function releasedBpsAt(reserved: ReservedSupply, nowSeconds: number): number {
  let cumulative = 0;
  for (const round of reserved.rounds) {
    if (round.opensAt <= nowSeconds) {
      cumulative += round.shareBps;
    }
  }
  return cumulative;
}

/**
 * Reserved supply released by a moment, in base units.
 *
 * Floored once at the end rather than per round, so the total released at the final round is
 * exactly the reserved amount - no dust left stranded in the reserve account.
 */
export function releasedAmountAt(
  totalSupply: bigint,
  reserved: ReservedSupply,
  nowSeconds: number,
): bigint {
  const amount = reservedAmount(totalSupply, reserved);
  const cumulative = releasedBpsAt(reserved, nowSeconds);
  return (amount * BigInt(cumulative)) / BigInt(BPS);
}

/** The next round that has not opened yet, or null when everything has released. */
export function nextRound(reserved: ReservedSupply, nowSeconds: number): ReleaseRound | null {
  for (const round of reserved.rounds) {
    if (round.opensAt > nowSeconds) {
      return round;
    }
  }
  return null;
}

export interface ReserveRow {
  round: number;
  opensAt: number;
  shareBps: number;
  cumulativeBps: number;
  releasedAmount: bigint;
}

/** The full schedule as a table, for rendering before a buyer signs. */
export function reserveTable(totalSupply: bigint, reserved: ReservedSupply): ReserveRow[] {
  const rows: ReserveRow[] = [];
  let cumulative = 0;
  reserved.rounds.forEach((round, index) => {
    cumulative += round.shareBps;
    rows.push({
      round: index,
      opensAt: round.opensAt,
      shareBps: round.shareBps,
      cumulativeBps: cumulative,
      releasedAmount: releasedAmountAt(totalSupply, reserved, round.opensAt),
    });
  });
  return rows;
}
