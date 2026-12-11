import { parseAmount } from "@bark/solana";

/**
 * Validate the source spelling of native numbers in integer fields.
 * Number.isSafeInteger alone cannot tell whether a fractional JSON literal
 * was rounded to an integer by JSON.parse. Prefer quoted amounts, and accept
 * only plain unsigned decimal integer tokens for the legacy numeric form.
 *
 * Call only after successful JSON.parse. Preserve every JSON string token
 * unchanged (including escapes), and quote the bare number tokens in a
 * shadow parse. This works on Node 20 as well as newer reviver APIs, without
 * rewriting the actual input object or interpreting numbers inside strings.
 */
export function assertPlainIntegerTokens(
  json: string,
  record: Record<string, unknown>,
  fields: readonly string[],
): void {
  const numeric = fields.filter(field => typeof record[field] === "number");
  if (numeric.length === 0) return;
  const shadow = JSON.parse(json.replace(
    /"(?:[^"\\]|\\[\s\S])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    token => token.startsWith('"') ? token : JSON.stringify(token),
  )) as Record<string, unknown>;
  for (const field of numeric) {
    const spelling = shadow[field];
    if (typeof spelling !== "string" || !/^(0|[1-9]\d*)$/.test(spelling)) {
      throw new RangeError(field + " must be a non-negative integer JSON token in decimal notation or an exact decimal string where supported");
    }
  }
}

/**
 * Exact nonnegative amount at a read-only CLI import boundary.
 * Declared decimals are token precision; existing base-unit files use zero.
 * Numeric JSON values are accepted only as nonnegative safe integer base
 * units. Decimal strings preserve precision beyond the JS safe-integer range.
 */
export function parseExactAmount(text: unknown, decimals: number, field = "amount"): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new RangeError(field + ": decimals must be an integer from 0 to 255");
  }
  if (typeof text === "number") {
    if (decimals !== 0) throw new TypeError(field + " must be a decimal string when decimals are nonzero");
    if (!Number.isSafeInteger(text) || text < 0 || Object.is(text, -0)) {
      throw new RangeError(field + " must be a non-negative safe integer or an exact decimal string");
    }
    return BigInt(text);
  }
  if (typeof text !== "string" || text.trim() !== text || !/^\d+(?:\.\d+)?$/.test(text)) {
    throw new TypeError(field + " must be a non-negative decimal string or safe integer base units");
  }
  const fraction = text.split(".")[1] ?? "";
  if (fraction.length > decimals) {
    throw new RangeError(field + " must have no more than " + decimals + " decimal places");
  }
  // The shared string parser is exact; do not use or modify the shared
  // number-to-amount conversion (AUD-073 is outside this read-side fix).
  return parseAmount(text, decimals);
}
