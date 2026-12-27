/**
 * Exact amount arithmetic.
 *
 * Token amounts are bigint base units and never pass through a float unless a
 * caller explicitly asks for a display number. This is the rule that keeps
 * launchpad pricing, fee splits and portfolio math from drifting by dust.
 */

export const LAMPORTS_PER_SOL = 1_000_000_000n;
export const BPS_DENOMINATOR = 10_000n;

export class AmountError extends Error {
  public override readonly name = "AmountError";
}

/**
 * Largest `decimals` value the amount helpers accept. The cap stops a hostile
 * value such as 1e9 from building a huge padding string or power of ten. It
 * is far wider than any mint (SPL Token keeps decimals in a u8) on purpose:
 * `@bark/market` reuses `formatAmount` as a fixed-point printer for candle
 * prices. A terminating price takes as many digits as the larger count of 2s
 * or 5s in its reduced base size, and market allows base sizes up to
 * 10^128 - 1, so a base size of 2^425 needs 425 digits. A recurring price
 * needs at most 157. 1,024 leaves room above both.
 */
const MAX_DECIMALS = 1_024;

/** Throws AmountError unless `decimals` is a safe integer in 0..MAX_DECIMALS. */
function assertDecimals(decimals: unknown): asserts decimals is number {
  if (typeof decimals !== "number" || !Number.isSafeInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    throw new AmountError("Decimals must be an integer from 0 to " + MAX_DECIMALS);
  }
}

/** Throws AmountError unless `amount` is a bigint count of base units. */
function assertBaseUnits(amount: unknown): asserts amount is bigint {
  if (typeof amount !== "bigint") {
    throw new AmountError("Amount must be a bigint in base units");
  }
}

/** Reject native u64 amounts whose precision cannot be trusted after JSON parsing. */
export function assertSafeLamports(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(field + " must be a non-negative safe integer in lamports");
  }
}

/**
 * Parses a human decimal string ("1.25") into base units for a given number of
 * decimals. Rejects values with more precision than the mint can represent
 * instead of silently truncating.
 */
export function parseAmount(value: string, decimals: number): bigint {
  assertDecimals(decimals);
  if (typeof value !== "string") {
    throw new AmountError("Amount must be a decimal string");
  }
  const trimmed = value.trim();
  const match = /^(-)?(\d*)(?:\.(\d*))?$/.exec(trimmed);
  if (trimmed.length === 0 || match === null) {
    throw new AmountError("Invalid decimal amount: " + JSON.stringify(value));
  }

  const sign = match[1] === "-" ? -1n : 1n;
  const whole = match[2] ?? "";
  const fraction = match[3] ?? "";

  if (whole.length === 0 && fraction.length === 0) {
    throw new AmountError("Invalid decimal amount: " + JSON.stringify(value));
  }
  if (fraction.length > decimals) {
    throw new AmountError(
      "Amount " + value + " has more than " + decimals + " decimal places",
    );
  }

  const padded = fraction.padEnd(decimals, "0");
  const combined = (whole.length > 0 ? whole : "0") + padded;
  return sign * BigInt(combined);
}

export interface FormatAmountOptions {
  /** Trim trailing zeros in the fractional part (default true). */
  trim?: boolean;
  /** Group the integer part with separators (default false). */
  grouping?: boolean;
}

/** Formats base units back into a decimal string. */
export function formatAmount(
  amount: bigint,
  decimals: number,
  options: FormatAmountOptions = {},
): string {
  assertBaseUnits(amount);
  assertDecimals(decimals);
  if (options === null || typeof options !== "object") {
    throw new AmountError("Format options must be an object");
  }
  const trim = options.trim ?? true;
  const grouping = options.grouping ?? false;
  if (typeof trim !== "boolean" || typeof grouping !== "boolean") {
    throw new AmountError("Format options trim and grouping must be booleans");
  }

  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const divisor = 10n ** BigInt(decimals);
  const whole = absolute / divisor;
  let fraction = decimals === 0 ? "" : (absolute % divisor).toString().padStart(decimals, "0");

  if (trim) {
    fraction = fraction.replace(/0+$/, "");
  }

  let wholeText = whole.toString();
  if (grouping) {
    wholeText = wholeText.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  const body = fraction.length > 0 ? wholeText + "." + fraction : wholeText;
  return negative ? "-" + body : body;
}

export function solToLamports(sol: string): bigint {
  if (typeof sol !== "string") throw new AmountError("SOL amount must be a decimal string");
  return parseAmount(sol, 9);
}

export function lamportsToSol(lamports: bigint): number {
  assertBaseUnits(lamports);
  return Number(lamports) / Number(LAMPORTS_PER_SOL);
}

/** Converts base units to a JS number. Lossy above 2^53 - use for display only. */
export function toNumber(amount: bigint, decimals: number): number {
  assertBaseUnits(amount);
  assertDecimals(decimals);
  return Number(amount) / 10 ** decimals;
}

/**
 * A number operand would make the helpers below return a fraction or Infinity,
 * not an exact integer. Every operand must therefore be a bigint.
 */
function assertBigintOperands(a: unknown, b: unknown, c: unknown): void {
  if (typeof a !== "bigint" || typeof b !== "bigint" || typeof c !== "bigint") {
    throw new AmountError("mulDiv operands must be bigints");
  }
}

/** floor(a * b / c) for non-negative operands; throws on division by zero. */
export function mulDivFloor(a: bigint, b: bigint, c: bigint): bigint {
  assertBigintOperands(a, b, c);
  if (c === 0n) {
    throw new AmountError("Division by zero");
  }
  return (a * b) / c;
}

/** ceil(a * b / c) for non-negative operands; throws on division by zero. */
export function mulDivCeil(a: bigint, b: bigint, c: bigint): bigint {
  assertBigintOperands(a, b, c);
  if (c === 0n) {
    throw new AmountError("Division by zero");
  }
  const product = a * b;
  const quotient = product / c;
  return product % c === 0n ? quotient : quotient + 1n;
}

export type RoundingMode = "floor" | "ceil";

/** Applies a basis-point rate (1 bps = 0.01%). */
export function applyBps(
  amount: bigint,
  bps: number | bigint,
  rounding: RoundingMode = "floor",
): bigint {
  assertBaseUnits(amount);
  if (typeof bps !== "bigint" && !Number.isSafeInteger(bps)) {
    throw new AmountError("Basis points must be a bigint or a safe integer");
  }
  if (rounding !== "floor" && rounding !== "ceil") {
    throw new AmountError('Rounding must be "floor" or "ceil"');
  }
  const rate = BigInt(bps);
  if (rate < 0n) {
    throw new AmountError("Basis points must be non-negative");
  }
  return rounding === "ceil"
    ? mulDivCeil(amount, rate, BPS_DENOMINATOR)
    : mulDivFloor(amount, rate, BPS_DENOMINATOR);
}

/**
 * part / whole as a display float; never NaN or Infinity. Returns 0 when an
 * operand is not a number or bigint, when either operand is not finite as a
 * number, when the denominator is zero, and when the quotient overflows.
 */
export function ratio(part: bigint | number, whole: bigint | number): number {
  // The typeof checks come first so an object operand never runs its valueOf.
  if ((typeof part !== "number" && typeof part !== "bigint") ||
    (typeof whole !== "number" && typeof whole !== "bigint")) {
    return 0;
  }
  const numerator = Number(part);
  const denominator = Number(whole);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return 0;
  }
  const quotient = numerator / denominator;
  return Number.isFinite(quotient) ? quotient : 0;
}
