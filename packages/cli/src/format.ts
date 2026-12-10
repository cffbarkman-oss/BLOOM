/** Pure formatting helpers shared by the CLI commands and their tests. */
import { NATIVE_SOL_MINT, UNKNOWN_QUOTE_MINT, type Denomination } from "@bark/solana";

export function formatSol(lamports: bigint, digits = 6): string {
  const negative = lamports < 0n;
  const absolute = negative ? -lamports : lamports;
  const whole = absolute / 1_000_000_000n;
  const fraction = (absolute % 1_000_000_000n).toString().padStart(9, "0").slice(0, digits);
  const body = digits === 0 ? whole.toString() : whole.toString() + "." + fraction;
  return negative ? "-" + body : body;
}

export function formatTokens(baseUnits: bigint, decimals = 6, digits = 4): string {
  const negative = baseUnits < 0n;
  const absolute = negative ? -baseUnits : baseUnits;
  const divisor = 10n ** BigInt(decimals);
  const whole = (absolute / divisor).toLocaleString("en-US");
  const fraction = (absolute % divisor).toString().padStart(decimals, "0").slice(0, digits);
  const body = digits === 0 ? whole : whole + "." + fraction;
  return negative ? "-" + body : body;
}

export function formatPercent(fraction: number, digits = 2): string {
  if (!Number.isFinite(fraction)) {
    return "n/a";
  }
  return (fraction * 100).toFixed(digits) + "%";
}

/** Truncates an address for display: 4 leading and 4 trailing characters. */
export function shortKey(value: string, size = 4): string {
  if (value.length <= size * 2 + 3) {
    return value;
  }
  return value.slice(0, size) + "..." + value.slice(-size);
}

export function formatUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "n/a";
  }
  if (value >= 1_000_000) {
    return "$" + (value / 1_000_000).toFixed(2) + "M";
  }
  if (value >= 1_000) {
    return "$" + (value / 1_000).toFixed(2) + "K";
  }
  return "$" + value.toFixed(2);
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
 * decimal amount.
 */
export function formatAmount(units: bigint, denomination: Denomination, digits = 6): string {
  const { mint, decimals } = denomination;
  if (mint === UNKNOWN_QUOTE_MINT) {
    return units.toString() + " base units (mint and precision unknown)";
  }
  if (decimals === null) {
    return units.toString() + " base units of " + terminalText(mint) + " (precision unknown)";
  }
  if (mint === NATIVE_SOL_MINT && decimals === 9) {
    return formatSol(units, digits) + " SOL";
  }
  return formatTokens(units, decimals, Math.min(digits, decimals)) + " of " + terminalText(mint);
}
