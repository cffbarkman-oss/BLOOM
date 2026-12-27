/// <reference lib="es2023.intl" />
// es2023.intl declares Intl's `signDisplay: "negative"`, which Node >= 22.12 implements.
import { currentLocale, type Locale } from "./locale.js";

export type MessageParameter = string | number | bigint;
export type MessageParameters = Readonly<Record<string, MessageParameter>>;

/** Runtime guard for the compile-time `Locale` union. A value cast to `Locale`
 * ("fr", "", "en-US", null) throws RangeError; ICU would otherwise pick a
 * fallback locale without saying so. The `never` check stops the build if
 * `Locale` gains a member that is not listed here. */
function supportedLocale(locale: Locale): Locale {
  switch (locale) {
    case "en":
    case "sv":
      return locale;
    default:
      locale satisfies never;
      throw new RangeError('unsupported locale: expected "en" or "sv"');
  }
}

/** Unicode control characters (C0, DEL, C1) and bidirectional formatting
 * characters. Either can break a display line or make a unit read as a
 * different unit (U+202E turns "LOS" into "SOL" on screen). */
const UNIT_FORBIDDEN = /[\p{Cc}\p{Bidi_Control}]/u;

/** `signDisplay: "negative"` keeps the sign of every negative value and drops
 * it for negative zero, both -0 itself and a negative that rounds to zero at
 * 20 fraction digits, so neither renders as "-0". */
export function formatNumber(value: number | bigint, locale: Locale = currentLocale()): string {
  if (typeof value !== "bigint" && (typeof value !== "number" || !Number.isFinite(value))) {
    throw new TypeError("expected a finite number or bigint");
  }
  return new Intl.NumberFormat(supportedLocale(locale), { maximumFractionDigits: 20, signDisplay: "negative" }).format(value);
}

/** Exact fixed-scale display only. No rounding, inferred units, conversions,
 * valuation or authoritative arithmetic. Unknown precision/unit must not be
 * substituted by callers. Intl formats the integral part as a bigint. A
 * negative amount below one whole unit keeps its sign ("-0.000000001"), unlike
 * formatNumber's negative zero, because the full amount is not zero. */
export function formatAmount(baseUnits: bigint, decimals: number, unit: string, locale: Locale = currentLocale()): string {
  if (typeof baseUnits !== "bigint") throw new TypeError("amount must be bigint");
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 100) throw new RangeError("invalid amount precision");
  if (typeof unit !== "string") throw new TypeError("explicit amount unit required");
  if (UNIT_FORBIDDEN.test(unit)) throw new TypeError("amount unit must not contain control or bidirectional formatting characters");
  if (unit.trim() === "" || unit !== unit.trim()) throw new TypeError("explicit amount unit required");
  const checkedLocale = supportedLocale(locale);
  const magnitude = baseUnits < 0n ? -baseUnits : baseUnits;
  const digits = magnitude.toString().padStart(decimals + 1, "0");
  const integral = BigInt(decimals === 0 ? digits : digits.slice(0, -decimals));
  const signed = baseUnits < 0n ? (integral === 0n ? -0 : -integral) : integral;
  const number = new Intl.NumberFormat(checkedLocale, { maximumFractionDigits: 0 }).format(signed);
  if (decimals === 0) return number + " " + unit;
  const separator = new Intl.NumberFormat(checkedLocale).formatToParts(0.1).find(part => part.type === "decimal")!.value;
  return number + separator + digits.slice(-decimals) + " " + unit;
}
