/** Pure formatting helpers shared by the CLI commands and their tests. */
import { NATIVE_SOL_MINT, UNKNOWN_QUOTE_MINT, type Denomination } from "@bark/solana";

/**
 * Largest precision `formatTokens` renders. SPL mints may declare up to 255
 * decimals; `formatAmount` prints those as exact base units instead.
 */
const MAX_TOKEN_DECIMALS = 36;

/** A non-bigint amount is a caller bug, so refuse it rather than coerce it. */
function requireBigint(value: unknown, name: string): void {
  if (typeof value !== "bigint") {
    throw new TypeError(name + " must be a bigint");
  }
}

/**
 * Display parameters (digits, decimals, size) must be safe integers in the
 * range [min, max]. A non-number throws TypeError, any other bad value RangeError.
 */
function requireCount(value: unknown, name: string, min: number, max: number): void {
  if (typeof value !== "number") {
    throw new TypeError(name + " must be a number");
  }
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(name + " must be an integer from " + min + " to " + max);
  }
}

/** Truncates (never rounds) lamports to `digits` (0-9) fraction digits of SOL. */
export function formatSol(lamports: bigint, digits = 6): string {
  requireBigint(lamports, "lamports");
  requireCount(digits, "digits", 0, 9);
  const negative = lamports < 0n;
  const absolute = negative ? -lamports : lamports;
  const whole = absolute / 1_000_000_000n;
  const fraction = (absolute % 1_000_000_000n).toString().padStart(9, "0").slice(0, digits);
  const body = digits === 0 ? whole.toString() : whole.toString() + "." + fraction;
  return negative ? "-" + body : body;
}

/**
 * Truncates base units to `digits` fraction digits, grouping the whole part.
 * `decimals` is 0-36 and `digits` at most `decimals`. By default `digits` is
 * 4, or `decimals` if smaller.
 */
export function formatTokens(baseUnits: bigint, decimals = 6, digits = Math.min(4, decimals)): string {
  requireBigint(baseUnits, "baseUnits");
  requireCount(decimals, "decimals", 0, MAX_TOKEN_DECIMALS);
  requireCount(digits, "digits", 0, decimals);
  const negative = baseUnits < 0n;
  const absolute = negative ? -baseUnits : baseUnits;
  const divisor = 10n ** BigInt(decimals);
  const whole = (absolute / divisor).toLocaleString("en-US");
  const fraction = (absolute % divisor).toString().padStart(decimals, "0").slice(0, digits);
  const body = digits === 0 ? whole : whole + "." + fraction;
  return negative ? "-" + body : body;
}

/** Renders a fraction as a percentage with 0-20 `digits`. Non-finite input renders "n/a". */
export function formatPercent(fraction: number, digits = 2): string {
  requireCount(digits, "digits", 0, 20);
  if (!Number.isFinite(fraction)) {
    return "n/a";
  }
  return (fraction * 100).toFixed(digits) + "%";
}

/**
 * Shortens an address for display to `size` characters at each end, joined
 * by "...". `size` is at least 1 (default 4).
 */
export function shortKey(value: string, size = 4): string {
  if (typeof value !== "string") {
    throw new TypeError("value must be a string");
  }
  requireCount(size, "size", 1, Number.MAX_SAFE_INTEGER);
  if (value.length <= size * 2 + 3) {
    return value;
  }
  return value.slice(0, size) + "..." + value.slice(-size);
}

/**
 * Renders USD with two decimals and K/M suffixes. A negative value takes the
 * suffix of its magnitude after a leading minus ("-$2.50K"). It keeps that
 * minus when it rounds to "-$0.00"; negative zero prints "$0.00".
 */
export function formatUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "n/a";
  }
  const sign = value < 0 ? "-" : "";
  const magnitude = Math.abs(value);
  if (magnitude >= 1_000_000) {
    return sign + "$" + (magnitude / 1_000_000).toFixed(2) + "M";
  }
  if (magnitude >= 1_000) {
    return sign + "$" + (magnitude / 1_000).toFixed(2) + "K";
  }
  return sign + "$" + magnitude.toFixed(2);
}

/**
 * Characters that let external text rewrite what an operator sees: C0
 * controls (including ESC, CR, LF and TAB), DEL, C1 controls, bidirectional
 * embeddings, overrides, isolates and marks (U+202A-U+202E, U+2066-U+2069,
 * U+200E, U+200F, U+061C) and the Unicode line and paragraph separators.
 */
const TERMINAL_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * Neutralises externally sourced text before human terminal output. Each
 * control is replaced with U+FFFD, so tampering stays visible. CLI-internal
 * helper; not part of the package entry.
 */
export function terminalText(value: string): string {
  return value.replace(TERMINAL_CONTROLS, "\ufffd");
}

/**
 * Affirmative assurance words (safe, safer, safest, safely, safety, verified)
 * as whole words. Negated forms stay visible because they are cautions:
 * "unsafe", "unverified", "non-verified", "not verified", "never safe".
 */
const ASSURANCE_WORDS = /(?<!\p{L})(?<!\b(?:not|never|non|no)[\s_-]*)(?:safe(?:ly|r|st|ty)?|verified)(?!\p{L})/giu;

/** Replaces each affirmative assurance word with "[omitted]" (text is NFKC-normalised first). */
export function withoutAssurance(value: string): string {
  return value.normalize("NFKC").replace(ASSURANCE_WORDS, "[omitted]");
}

/**
 * Formats raw units in their denomination. Native SOL prints as SOL; a known
 * mint with known precision prints the decimal amount and the mint; unknown
 * precision prints exact base units with the mint instead of a guessed
 * decimal amount. A precision beyond 36 decimals, which `formatTokens`
 * refuses, prints as exact base units too.
 */
export function formatAmount(units: bigint, denomination: Denomination, digits = 6): string {
  const { mint, decimals } = denomination;
  if (mint === UNKNOWN_QUOTE_MINT) {
    return units.toString() + " base units (mint and precision unknown)";
  }
  if (decimals === null) {
    return units.toString() + " base units of " + terminalText(mint) + " (precision unknown)";
  }
  if (decimals > MAX_TOKEN_DECIMALS) {
    return units.toString() + " base units of " + terminalText(mint) + " (precision " + decimals + " decimals, beyond display range)";
  }
  if (mint === NATIVE_SOL_MINT && decimals === 9) {
    return formatSol(units, digits) + " SOL";
  }
  return formatTokens(units, decimals, Math.min(digits, decimals)) + " of " + terminalText(mint);
}
