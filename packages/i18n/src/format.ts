import { currentLocale, type Locale } from "./locale.js";

export type MessageParameter = string | number | bigint;
export type MessageParameters = Readonly<Record<string, MessageParameter>>;

export function formatNumber(value: number | bigint, locale: Locale = currentLocale()): string {
  if (typeof value !== "bigint" && (typeof value !== "number" || !Number.isFinite(value))) {
    throw new TypeError("expected a finite number or bigint");
  }
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 20 }).format(value);
}

/** Exact fixed-scale display only. No rounding, inferred units, conversions,
 * valuation or authoritative arithmetic. Unknown precision/unit must not be
 * substituted by callers. Intl formats the integral part as a bigint. */
export function formatAmount(baseUnits: bigint, decimals: number, unit: string, locale: Locale = currentLocale()): string {
  if (typeof baseUnits !== "bigint") throw new TypeError("amount must be bigint");
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 100) throw new RangeError("invalid amount precision");
  if (typeof unit !== "string" || unit.trim() === "" || unit !== unit.trim()) throw new TypeError("explicit amount unit required");
  const magnitude = baseUnits < 0n ? -baseUnits : baseUnits;
  const digits = magnitude.toString().padStart(decimals + 1, "0");
  const integral = BigInt(decimals === 0 ? digits : digits.slice(0, -decimals));
  const signed = baseUnits < 0n ? (integral === 0n ? -0 : -integral) : integral;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(signed);
  if (decimals === 0) return number + " " + unit;
  const separator = new Intl.NumberFormat(locale).formatToParts(0.1).find(part => part.type === "decimal")!.value;
  return number + separator + digits.slice(-decimals) + " " + unit;
}
