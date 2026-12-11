/** Offline host import of host-supplied English reference drafts. A successful
 * parse supplies authoring inputs, not permission to review or publish them.
 * This exact-format loader deliberately does not implement general YAML. */
import { readFileSync } from "node:fs";
import {
  validateHelpMarkdown, validateHelpTitle, type HelpContentInput,
} from "./help-content.js";

export const ENGLISH_HELP_SEED_SLUGS = Object.freeze([
  "alerts", "discovery", "getting-started", "paper-trading", "privacy-export", "token-pages",
] as const);

export interface EnglishHelpSeed extends HelpContentInput {
  readonly synthetic: true;
  readonly locale: "en";
  readonly version: 1;
  readonly status: "draft";
  readonly reviewerId: null;
}

function invalidSeed(): never {
  throw new RangeError("invalid English help seed");
}

/** Parse the source only if its exact authoring metadata agrees with the
 * trusted manifest; reject duplicate or unexpected headers and unsafe body
 * syntax. The lexical copy restriction is a fixture constraint, not a
 * publication policy or a substitute for an independent reviewer. */
export function parseEnglishHelpSeed(expectedSlug: string, source: string): EnglishHelpSeed {
  if (!(ENGLISH_HELP_SEED_SLUGS as readonly string[]).includes(expectedSlug) ||
      typeof source !== "string" || source.length > 8192 ||
      source.includes("\r") || !source.endsWith("\n")) return invalidSeed();
  const kind = expectedSlug === "getting-started" ? "checklist" : "article";
  const lines = source.slice(0, -1).split("\n");
  const header = [
    "---", "synthetic: true", "slug: " + expectedSlug, "locale: en",
    "kind: " + kind, "version: 1", "status: draft", "reviewerId: null",
  ];
  if (header.some((line, i) => lines[i] !== line) ||
      !lines[8]?.startsWith("title: ") || lines[9] !== "---") return invalidSeed();
  const title = lines[8].slice(7);
  const body = lines.slice(10).join("\n");
  try {
    validateHelpTitle(title);
    validateHelpMarkdown(body);
  } catch { return invalidSeed(); }
  if (!body.startsWith("Draft pending review.\n\n") ||
      !body.endsWith("to be written after counsel review.") ||
      /\b(?:money|fees?|eligib\w*|invest\w*|funds?|payouts?|financial)\b/i.test(title + "\n" + body)) return invalidSeed();

  return Object.freeze({ synthetic: true, slug: expectedSlug, locale: "en", kind,
    title, body, version: 1, status: "draft", reviewerId: null });
}

/** Explicit offline load by a trusted host. Read and validate the entire
 * manifest before returning any inputs. No directories or filenames from a
 * route, auto-seeding on startup, network or publication side effects. */
export function readEnglishHelpSeeds(directory: URL): readonly EnglishHelpSeed[] {
  if (!(directory instanceof URL) || directory.protocol !== "file:" ||
      !directory.pathname.endsWith("/") || directory.hash !== "" || directory.search !== "") return invalidSeed();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  return Object.freeze(ENGLISH_HELP_SEED_SLUGS.map(slug => {
    const markdown = readFileSync(new URL(slug + ".md", directory));
    return parseEnglishHelpSeed(slug, decoder.decode(markdown));
  }));
}
