import { AsyncLocalStorage } from "node:async_hooks";

export type Locale = "en" | "sv";
const DEFAULT_LOCALE: Locale = "en";
const supported = ["en", "sv"] as const;
const context = new AsyncLocalStorage<Locale>();

function supportedLanguage(tag: string): Locale | undefined {
  if (tag.length > 100) return;
  try {
    const language = new Intl.Locale(tag).language;
    return language === "en" || language === "sv" ? language : undefined;
  } catch {
    return undefined;
  }
}

/** A supported preference wins. Otherwise use weighted language ranges, then
 * English. Unknown or malformed ranges are ignored; q=0 ranges are excluded.
 * A preference with any control character is ignored. A header range allows
 * only space and tab (HTTP white space) around its parts.
 * Never retain the header or treat its contents as an identity or preference. */
export function negotiateLocale(preference?: string | null, acceptLanguage?: string | null): Locale {
  const preferred = typeof preference === "string" && !/\p{Cc}/u.test(preference)
    ? supportedLanguage(preference.trim()) : undefined;
  if (preferred !== undefined) return preferred;
  if (typeof acceptLanguage !== "string" || acceptLanguage.length > 4096) return DEFAULT_LOCALE;

  type Candidate = { quality: number; index: number };
  const explicit = new Map<Locale, Candidate>();
  let wildcard: Candidate | undefined;
  const better = (next: Candidate, previous?: Candidate): boolean =>
    previous === undefined || next.quality > previous.quality;
  for (const [index, entry] of acceptLanguage.split(",").entries()) {
    // HTTP qvalue permits at most three decimal digits. Ignore malformed
    // parameters instead of accidentally giving them the default weight.
    // Keep the last white space part inside the group: two in a row make the
    // match quadratic, and this runs before the rate limiter.
    const match = /^[ \t]*([A-Za-z0-9-]+|\*)[ \t]*(?:;[ \t]*q[ \t]*=[ \t]*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)[ \t]*)?$/i.exec(entry);
    if (!match) continue;
    const candidate = { quality: match[2] === undefined ? 1 : Number(match[2]), index };
    if (match[1] === "*") {
      if (better(candidate, wildcard)) wildcard = candidate;
    } else {
      const language = supportedLanguage(match[1]);
      if (language !== undefined && better(candidate, explicit.get(language))) explicit.set(language, candidate);
    }
  }
  const ranked = supported.flatMap(locale => {
    const candidate = explicit.get(locale) ?? wildcard;
    return candidate === undefined || candidate.quality === 0 ? [] : [{ locale, ...candidate }];
  }).sort((a, b) => b.quality - a.quality || a.index - b.index);
  return ranked[0]?.locale ?? DEFAULT_LOCALE;
}

/** Localized request text, isolated across concurrent and nested callbacks.
 * Both arguments are checked before any context is entered, so a cast or
 * untyped caller can never make currentLocale() report another value.
 * A locale other than "en" or "sv" throws RangeError, with no coercion or tag
 * matching (negotiateLocale handles input text). A callback that is not a
 * function throws TypeError. Neither message echoes the refused value. */
export function withLocale<T>(locale: Locale, callback: () => T): T {
  if (locale !== "en" && locale !== "sv") throw new RangeError('unsupported locale: expected "en" or "sv"');
  if (typeof callback !== "function") throw new TypeError("locale callback must be a function");
  return context.run(locale, callback);
}

export function currentLocale(): Locale {
  return context.getStore() ?? DEFAULT_LOCALE;
}
