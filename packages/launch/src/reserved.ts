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
 *
 * Every exported function that computes from a schedule fails closed. It throws, rather than
 * returning a number, for a schedule that validateReserved refuses, for a total supply that is
 * not a non-negative bigint and for a moment that is not a finite number. A release figure
 * computed from bad input is a wrong figure shown to a buyer, so none is computed. Checks run in
 * argument order, so the first bad argument names the error.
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
  | "rounds-too-many"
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
 *
 * A hole in a sparse rounds array is a missing round and is named like a null round, even where
 * Array.prototype supplies a value at that index. More than 10,000 rounds can never sum to
 * 10,000 bps of whole positive shares, so such a list is refused before any round is read. That
 * keeps the walk bounded, even over a sparse array of length 2^32 - 1, the longest there is.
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
  const rounds = reserved.rounds;
  if (!Array.isArray(rounds) || rounds.length === 0) {
    errors.push({ code: "rounds-empty", message: "a reserve needs at least one release round" });
    return errors;
  }
  if (rounds.length > BPS) {
    errors.push({
      code: "rounds-too-many",
      message: "a reserve fits at most " + BPS + " rounds of 1 bps or more, got " + rounds.length,
    });
    return errors;
  }

  let previous = Number.NEGATIVE_INFINITY;
  let total = 0;
  for (let index = 0; index < rounds.length; index++) {
    // Own elements only: a hole reads as no round at all.
    const round = Object.hasOwn(rounds, index) ? rounds[index] : undefined;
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

/** Throws a TypeError unless the total supply is a bigint, and a RangeError if it is negative. */
function assertSupply(totalSupply: bigint): void {
  if (typeof totalSupply !== "bigint") {
    throw new TypeError("total supply must be a bigint, a count of base units; got type " + typeof totalSupply);
  }
  if (totalSupply < 0n) {
    throw new RangeError("total supply must not be negative, got " + totalSupply.toString());
  }
}

/**
 * Throws a TypeError unless the moment is a number, and a RangeError unless it is finite. A
 * fraction of a second is accepted: rounds open at whole seconds, so it compares exactly.
 */
function assertMoment(nowSeconds: number): void {
  if (typeof nowSeconds !== "number") {
    throw new TypeError("now must be a number of Unix seconds, got type " + typeof nowSeconds);
  }
  if (!Number.isFinite(nowSeconds)) {
    throw new RangeError("now must be a finite number of Unix seconds, got " + String(nowSeconds));
  }
}

// The arithmetic behind the exported functions, run only on arguments those functions have checked.

function reserveOf(totalSupply: bigint, reservedBps: number): bigint {
  return (totalSupply * BigInt(reservedBps)) / BigInt(BPS);
}

function openedBps(rounds: readonly ReleaseRound[], nowSeconds: number): number {
  let cumulative = 0;
  for (const round of rounds) {
    if (round.opensAt <= nowSeconds) {
      cumulative += round.shareBps;
    }
  }
  return cumulative;
}

function releasedOf(reserve: bigint, cumulativeBps: number): bigint {
  return (reserve * BigInt(cumulativeBps)) / BigInt(BPS);
}

/**
 * Total supply held in reserve, in base units, floored.
 *
 * Throws a TypeError or RangeError for a total supply that is not a non-negative bigint, and the
 * assertReserved error for an invalid schedule.
 */
export function reservedAmount(totalSupply: bigint, reserved: ReservedSupply): bigint {
  assertSupply(totalSupply);
  assertReserved(reserved);
  return reserveOf(totalSupply, reserved.reservedBps);
}

/**
 * Cumulative share released by a given moment, in basis points of the reserve.
 *
 * Throws the assertReserved error for an invalid schedule, and a TypeError or RangeError for a
 * moment that is not a finite number.
 */
export function releasedBpsAt(reserved: ReservedSupply, nowSeconds: number): number {
  assertReserved(reserved);
  assertMoment(nowSeconds);
  return openedBps(reserved.rounds, nowSeconds);
}

/**
 * Reserved supply released by a moment, in base units.
 *
 * Floored once at the end rather than per round, so the total released at the final round is
 * exactly the reserved amount - no dust left stranded in the reserve account. Throws as
 * reservedAmount and releasedBpsAt do.
 */
export function releasedAmountAt(
  totalSupply: bigint,
  reserved: ReservedSupply,
  nowSeconds: number,
): bigint {
  assertSupply(totalSupply);
  assertReserved(reserved);
  assertMoment(nowSeconds);
  return releasedOf(reserveOf(totalSupply, reserved.reservedBps), openedBps(reserved.rounds, nowSeconds));
}

/**
 * The next round that has not opened yet, or null when everything has released. Throws as
 * releasedBpsAt does, so a NaN moment never reads as everything released.
 */
export function nextRound(reserved: ReservedSupply, nowSeconds: number): ReleaseRound | null {
  assertReserved(reserved);
  assertMoment(nowSeconds);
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

/**
 * The full schedule as a table, for rendering before a buyer signs anything. Throws as reservedAmount
 * does. Rounds open in strictly increasing order, so the cumulative share of a row is the share
 * released at its opening, and each row costs one step, not a walk over every round.
 */
export function reserveTable(totalSupply: bigint, reserved: ReservedSupply): ReserveRow[] {
  assertSupply(totalSupply);
  assertReserved(reserved);
  const reserve = reserveOf(totalSupply, reserved.reservedBps);
  const rows: ReserveRow[] = [];
  let cumulative = 0;
  reserved.rounds.forEach((round, index) => {
    cumulative += round.shareBps;
    rows.push({
      round: index,
      opensAt: round.opensAt,
      shareBps: round.shareBps,
      cumulativeBps: cumulative,
      releasedAmount: releasedOf(reserve, cumulative),
    });
  });
  return rows;
}
