import en from "../locales/en.json" with { type: "json" };
import sv from "../locales/sv.json" with { type: "json" };
import { currentLocale, type Locale } from "./locale.js";
import { placeholderSignature, renderMessage } from "./message.js";
import type { MessageParameters } from "./format.js";

const catalogues: Readonly<Record<Locale, { readonly messages: Readonly<Record<string, string>> }>> = { en, sv };

/** Runtime guards for callers that cast past the types. `catalogues` is an
 * ordinary object, so a bare lookup of "toString", "__proto__" or "fr" would
 * reach Object.prototype or undefined and fail with an unrelated TypeError.
 * A non-string id or locale is never coerced: an object whose toString()
 * returns a real id or "en" is refused, not rendered. */
export function translate(id: string, params: MessageParameters = {}, locale: Locale = currentLocale()): string {
  if (typeof id !== "string") throw new TypeError("message id must be a string");
  if (!record(params)) throw new TypeError("message parameters must be an object, not null or an array");
  if (typeof locale !== "string" || !Object.hasOwn(catalogues, locale)) {
    throw new RangeError('unsupported locale: expected "en" or "sv"');
  }
  const messages = catalogues[locale].messages;
  if (!Object.hasOwn(messages, id)) throw new Error("unknown message id: " + id);
  return renderMessage(messages[id], params, locale);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A string is iterable too, but its single characters are not message ids. */
function iterableObject(value: unknown): value is Iterable<unknown> {
  return value !== null && typeof value === "object" && typeof (value as { [Symbol.iterator]?: unknown })[Symbol.iterator] === "function";
}

function kindOf(value: unknown): string {
  return value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
}

/** Used by the offline gate; no hidden fallback for missing translations.
 * `usedIds` must be an iterable object of non-empty strings: a missing list
 * would otherwise read as "no ids used" and a string as one id per character.
 * Bad input throws (TypeError for a wrong type, RangeError for an empty id);
 * problems in the catalogues are still returned as text. The iterable is
 * read exactly once, so a generator works. */
export function validateCatalogues(english: unknown, swedish: unknown, usedIds: Iterable<string>): string[] {
  const problems: string[] = [];
  if (!iterableObject(usedIds)) throw new TypeError("usedIds must be an iterable of message ids, got " + kindOf(usedIds));
  const ids = new Set(usedIds);
  for (const id of ids as Set<unknown>) {
    if (typeof id !== "string") throw new TypeError("usedIds entries must be strings, got " + kindOf(id));
    if (id === "") throw new RangeError("usedIds entries must be non-empty strings");
  }
  const signatures = new Map<string, string>();
  for (const [locale, catalogue] of [["en", english], ["sv", swedish]] as const) {
    if (!record(catalogue) || !record(catalogue.messages)) {
      problems.push(locale + ": invalid catalogue");
      continue;
    }
    if (catalogue["machine-draft"] !== (locale === "sv")) problems.push(locale + ": invalid machine-draft marker");
    if (Object.keys(catalogue).some(key => key !== "machine-draft" && key !== "messages")) problems.push(locale + ": unexpected catalogue field");
    for (const id of ids) if (!Object.hasOwn(catalogue.messages, id)) problems.push(locale + ": missing message " + id);
    for (const [id, template] of Object.entries(catalogue.messages)) {
      if (!/^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/.test(id)) problems.push(locale + ": invalid id " + id);
      if (!ids.has(id)) problems.push(locale + ": unused message " + id);
      if (typeof template !== "string" || template.trim() === "") {
        problems.push(locale + ": invalid message " + id);
        continue;
      }
      try {
        const sig = placeholderSignature(template);
        if (locale === "en") signatures.set(id, sig);
        else if (signatures.has(id) && signatures.get(id) !== sig) problems.push(locale + ": placeholder mismatch for " + id);
      } catch (error) {
        problems.push(locale + ": " + id + ": " + (error instanceof Error ? error.message : String(error)));
      }
    }
  }
  return problems;
}
