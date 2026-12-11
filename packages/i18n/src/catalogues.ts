import en from "../locales/en.json" with { type: "json" };
import sv from "../locales/sv.json" with { type: "json" };
import { currentLocale, type Locale } from "./locale.js";
import { placeholderSignature, renderMessage } from "./message.js";
import type { MessageParameters } from "./format.js";

const catalogues: Readonly<Record<Locale, { readonly messages: Readonly<Record<string, string>> }>> = { en, sv };

export function translate(id: string, params: MessageParameters = {}, locale: Locale = currentLocale()): string {
  const messages = catalogues[locale].messages;
  if (!Object.hasOwn(messages, id)) throw new Error("unknown message id: " + id);
  return renderMessage(messages[id], params, locale);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Used by the offline gate; no hidden fallback for missing translations. */
export function validateCatalogues(english: unknown, swedish: unknown, usedIds: Iterable<string>): string[] {
  const problems: string[] = [];
  const ids = new Set(usedIds);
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
