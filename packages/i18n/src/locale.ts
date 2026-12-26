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

/** The best tags of one header always go to Intl.Locale: more than a browser normally sends. */
const DIRECT_LOOKUPS = 16;

/** The only language Intl.Locale can find in this tag, or undefined when it finds
 * neither English nor Swedish or refuses the tag. A lookup costs 10 to 20
 * microseconds, also when it is refused, and a header has room for 2,048 tags.
 * Follows Intl.Locale, including where that differs from the published grammar.
 * The caller still looks up a tag that passes here: a few rare ones, such as
 * "en-x-lvariant", are refused only then. */
function likelyLanguage(tag: string): Locale | undefined {
  if (!/^(?:en|eng|sv|swe)(?:-|$)/i.test(tag)) return;
  const parts = tag.toLowerCase().split("-");
  const language = parts[0]!.startsWith("e") ? "en" : "sv";
  let at = 1;
  const next = (pattern: RegExp): boolean => pattern.test(parts[at] ?? "") && (at += 1) > 0;
  /** Script, region and variants; undefined when a variant is repeated. */
  const variants = (): Set<string> | undefined => {
    next(/^[a-z]{4}$/);
    next(/^(?:[a-z]{2}|\d{3})$/);
    const seen = new Set<string>();
    while (next(/^(?:[a-z0-9]{5,8}|\d[a-z0-9]{3})$/)) {
      if (seen.size === seen.add(parts[at - 1]!).size) return;
    }
    return seen;
  };
  if (variants() === undefined) return;
  const extensions = new Set<string>();
  while (at < parts.length) {
    const kind = parts[at]!;
    if (!next(/^[a-z0-9]$/) || extensions.has(kind)) return;
    extensions.add(kind);
    const start = at;
    if (kind === "x") {
      while (next(/^[a-z0-9]{1,8}$/));
      return at > start && at === parts.length ? language : undefined;
    }
    if (kind === "t") {
      if (next(/^(?:[a-z]{2,3}|[a-z]{5,8})$/)) {
        const found = variants();
        // Intl.Locale refuses "posix" as the only variant here, and only here.
        if (found === undefined || (found.size === 1 && found.has("posix"))) return;
      }
      while (next(/^[a-z]\d$/)) {
        if (!next(/^[a-z0-9]{3,8}$/)) return;
        while (next(/^[a-z0-9]{3,8}$/));
      }
    } else if (kind === "u") {
      // A key ends in a letter. Only after a repeated key does Intl.Locale also take a digit.
      const keys = new Set<string>();
      let repeated = false;
      while (next(/^[a-z0-9]{2,8}$/)) {
        const part = parts[at - 1]!;
        if (part.length > 2) continue;
        if (/[a-z]$/.test(part)) {
          repeated = keys.has(part);
          keys.add(part);
        } else if (!repeated) return;
      }
    } else while (next(/^[a-z0-9]{2,8}$/));
    if (at === start) return;
  }
  return language;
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
  const ranges: { tag: string; candidate: Candidate }[] = [];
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
      ranges.push({ tag: match[1], candidate });
    }
  }
  // Best first (the sort keeps header order for equal weights), so the first tag
  // found for a language is its best one.
  let lookups = 0;
  for (const { tag, candidate } of ranges.sort((a, b) => b.candidate.quality - a.candidate.quality)) {
    if (lookups >= DIRECT_LOOKUPS) {
      const likely = likelyLanguage(tag);
      if (likely === undefined || explicit.has(likely)) continue;
    }
    lookups += 1;
    const language = supportedLanguage(tag);
    if (language !== undefined && !explicit.has(language)) explicit.set(language, candidate);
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
