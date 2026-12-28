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

// The rules below mirror negotiateLocale in locale.ts. The cross-check tests
// compare the two. Change both together.
const HEADER_LIMIT = 4096;
const TAG_LIMIT = 100;
/** Reading stops after this many refused English or Swedish tags in one header. */
const MAX_REFUSED_TAGS = 16;
/** Only space and tab are HTTP white space, so "sv\n" and "sv\u00a0" are
 * malformed. The last white space part stays inside the group, because two
 * white space parts in a row would make the match quadratic. */
const RANGE = /^[ \t]*([A-Za-z0-9-]+|\*)[ \t]*(?:;[ \t]*q[ \t]*=[ \t]*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)[ \t]*)?$/i;
const CONTROL = /\p{Cc}/u;

function supportedLanguage(tag: string): Locale | undefined {
  if (tag.length > TAG_LIMIT) return undefined;
  try {
    const language = new Intl.Locale(tag).language;
    return language === "en" || language === "sv" ? language : undefined;
  } catch {
    return undefined;
  }
}

/** The language that a tag's first subtag promises. This cheap step runs before
 * the costly Intl.Locale check. No other first subtag resolves to either language. */
function promisedLanguage(tag: string): Locale | undefined {
  switch (tag.split("-", 1)[0]!.toLowerCase()) {
    case "en": case "eng": return "en";
    case "sv": case "swe": return "sv";
    default: return undefined;
  }
}

/** Whether the header gives English a quality above zero, by its best valid
 * range or else by the wildcard. Only called once negotiateLocale returned
 * "en", so a header without that chose nothing. Swedish ranges still matter:
 * refused ones count towards the limit. */
function headerChoosesEnglish(acceptLanguage: string): boolean {
  const ranges: { tag: string; promised: Locale; quality: number }[] = [];
  let wildcard = 0;
  for (const part of acceptLanguage.split(",")) {
    const match = RANGE.exec(part);
    if (!match) continue;
    const quality = match[2] === undefined ? 1 : Number(match[2]);
    if (match[1] === "*") {
      wildcard = Math.max(wildcard, quality);
      continue;
    }
    const promised = promisedLanguage(match[1]!);
    if (promised !== undefined) ranges.push({ tag: match[1]!, promised, quality });
  }
  let swedishFound = false;
  let refused = 0;
  // Best weight first, then header order: the reading order of negotiateLocale.
  for (const { tag, promised, quality } of ranges.sort((a, b) => b.quality - a.quality)) {
    if (promised === "sv" && swedishFound) continue;
    if (supportedLanguage(tag) === promised) {
      if (promised === "en") return quality > 0;
      swedishFound = true;
    } else if ((refused += 1) === MAX_REFUSED_TAGS) break;
  }
  return wildcard > 0;
}

/** Resolves the request locale with negotiateLocale (the only source of the
 * returned `locale`) and reports whether the default was used. A supported
 * preference wins, then weighted header ranges. A preference with a control
 * character is ignored; q=0 ranges are excluded; and a malformed header or one
 * over 4096 characters falls back to "en". Any locale other than "en" was
 * chosen by an input, so it is never reported as the fallback. */
export function selectLocaleContext(preference?: string | null, acceptLanguage?: string | null): LocaleContext {
  const locale = negotiateLocale(preference, acceptLanguage);
  const chosen = locale !== "en"
    || (typeof preference === "string" && !CONTROL.test(preference) && supportedLanguage(preference.trim()) !== undefined)
    || (typeof acceptLanguage === "string" && acceptLanguage.length <= HEADER_LIMIT && headerChoosesEnglish(acceptLanguage));
  return Object.freeze({ locale, fallbackUsed: !chosen });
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
