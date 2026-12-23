import { formatNumber } from "./format.js";
import { negotiateLocale, type Locale } from "./locale.js";

/** The outcome of locale negotiation for one request. It keeps nothing
 * from the caller's inputs. The raw preference and Accept-Language header are
 * read once, then dropped: never stored, echoed or returned. */
export interface LocaleContext {
  readonly locale: Locale;
  /** True when neither input named a supported language, so `locale` is the
   * default ("en"). False when the preference or a header range chose it, even
   * when that choice is also "en". */
  readonly fallbackUsed: boolean;
}

// The three constants below mirror negotiateLocale in locale.ts. The
// cross-check tests pin each one against negotiateLocale itself.
const HEADER_LIMIT = 4096;
const TAG_LIMIT = 100;
const RANGE = /^\s*([A-Za-z0-9-]+|\*)\s*(?:;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i;

function supportedLanguage(tag: string): Locale | undefined {
  if (tag.length > TAG_LIMIT) return undefined;
  try {
    const language = new Intl.Locale(tag).language;
    return language === "en" || language === "sv" ? language : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the header selects a supported language under negotiateLocale's
 * rules. Only positivity matters here, not ranking: a language counts
 * when its own ranges, or the wildcard when it has none, reach a quality above
 * zero. negotiateLocale keeps the highest quality per range, so one positive
 * range is enough, and an explicit q=0 range excludes the wildcard for it. */
function headerSelects(acceptLanguage: string): boolean {
  let enListed = false, enPositive = false;
  let svListed = false, svPositive = false;
  let wildcardPositive = false;
  for (const range of acceptLanguage.split(",")) {
    const match = RANGE.exec(range);
    if (!match) continue;
    const positive = match[2] === undefined || Number(match[2]) > 0;
    if (match[1] === "*") {
      wildcardPositive ||= positive;
      continue;
    }
    const language = supportedLanguage(match[1]!);
    if (language === "en") {
      enListed = true;
      enPositive ||= positive;
    } else if (language === "sv") {
      svListed = true;
      svPositive ||= positive;
    }
  }
  return (enListed ? enPositive : wildcardPositive) || (svListed ? svPositive : wildcardPositive);
}

/** Resolves the request locale with negotiateLocale (the only source of the
 * returned `locale`) and reports whether the default was used. A supported
 * preference wins, then weighted header ranges; q=0 ranges are excluded, and
 * a malformed header or one over 4096 characters falls back to "en". */
export function selectLocaleContext(preference?: string | null, acceptLanguage?: string | null): LocaleContext {
  const locale = negotiateLocale(preference, acceptLanguage);
  const fromPreference = typeof preference === "string" && supportedLanguage(preference.trim()) !== undefined;
  const fromHeader = typeof acceptLanguage === "string" && acceptLanguage.length <= HEADER_LIMIT && headerSelects(acceptLanguage);
  return Object.freeze({ locale, fallbackUsed: !fromPreference && !fromHeader });
}

/** Same guard as format.ts: a value cast to `Locale` throws instead of letting
 * ICU pick another locale. Checked up front so an empty batch refuses too. */
function checkedLocale(locale: Locale): Locale {
  switch (locale) {
    case "en":
    case "sv":
      return locale;
    default:
      locale satisfies never;
      throw new RangeError('unsupported locale: expected "en" or "sv"');
  }
}

/** Formats a batch of display numbers with formatNumber in one locale.
 * The result has a null prototype, so a key such as "__proto__" is an
 * ordinary own property. A duplicate or empty key, or any value that is not a
 * finite number, refuses the batch; nothing is silently overwritten
 * or dropped. Errors name the entry position, never its key or value.
 * Property order follows JavaScript object rules: integer-like keys come
 * first, ascending, and the other keys keep their input order. */
export function formatLocalizedSummary(locale: Locale, entries: readonly { readonly key: string; readonly value: number }[]): Record<string, string> {
  const checked = checkedLocale(locale);
  if (!Array.isArray(entries)) throw new TypeError("summary entries must be an array");
  const summary: Record<string, string> = Object.create(null);
  for (let position = 0; position < entries.length; position += 1) {
    const entry: unknown = entries[position];
    if (typeof entry !== "object" || entry === null) throw new TypeError("summary entry " + position + " must be an object");
    const { key, value } = entry as { key?: unknown; value?: unknown };
    if (typeof key !== "string" || key === "") throw new TypeError("summary entry " + position + " needs a non-empty string key");
    if (Object.hasOwn(summary, key)) throw new RangeError("summary entry " + position + " repeats an earlier key");
    if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError("summary entry " + position + " needs a finite number value");
    summary[key] = formatNumber(value, checked);
  }
  return summary;
}
