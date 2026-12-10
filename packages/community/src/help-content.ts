import { requireReconCompliance } from "@bark/compliance";
import { HELP_CONTENT_LOCALE_PATTERN, HELP_CONTENT_SLUG_PATTERN } from "@bark/api";
export const MAX_HELP_CONTENT_SLUG = 80;
export const MAX_HELP_CONTENT_TITLE = 512;
export const MAX_HELP_CONTENT_BODY = 4096;
export const MAX_HELP_CONTENT_ENTRIES = 256;
export const MAX_HELP_CONTENT_REVISIONS = 64;
export const HELP_CONTENT_KINDS = ["article", "checklist"] as const;
export const HELP_CONTENT_STATUSES = ["draft", "review", "published"] as const;

export type HelpContentKind = typeof HELP_CONTENT_KINDS[number];
export type HelpContentStatus = typeof HELP_CONTENT_STATUSES[number];
export type HelpContentRole = "reader" | "author" | "reviewer";

/** Trusted host-bound actor, not a request parameter or an identity proof. */
export interface HelpContentActor { readonly id: string; readonly role: HelpContentRole }
export interface HelpContentKey { readonly slug: string; readonly locale: string }
export interface HelpContentEdit { readonly title: string; readonly body: string }
export interface HelpContentInput extends HelpContentKey, HelpContentEdit {
  readonly kind: HelpContentKind;
}
export interface HelpContentRevision extends HelpContentInput {
  readonly synthetic: true;
  readonly version: number;
  readonly status: HelpContentStatus;
  readonly authorId: string;
  readonly reviewerId: string | null;
}

export class HelpContentError extends Error {
  constructor(readonly code: "bad_request" | "unauthorized" | "not_found" | "conflict") {
    super("help content: " + code);
  }
}

function badInput(): never { throw new HelpContentError("bad_request"); }
function unauthorized(): never { throw new HelpContentError("unauthorized"); }
function missing(): never { throw new HelpContentError("not_found"); }
function conflict(): never { throw new HelpContentError("conflict"); }

const localePattern = new RegExp(HELP_CONTENT_LOCALE_PATTERN);
const slugPattern = new RegExp(HELP_CONTENT_SLUG_PATTERN);


/** Accept a bounded canonical language/script/region subset of BCP 47.
 * No implicit fallback, case aliasing, private-use tags or extensions. */
export function canonicalHelpLocale(locale: unknown): string {
  if (typeof locale !== "string" || locale.length > 12 || !localePattern.test(locale)) return badInput();
  try {
    if (Intl.getCanonicalLocales(locale)[0] === locale) return locale;
  } catch { /* invalid tag */ }
  return badInput();
}

function validateSlug(slug: unknown): asserts slug is string {
  if (typeof slug !== "string" || slug.length > MAX_HELP_CONTENT_SLUG ||
      !slugPattern.test(slug)) badInput();
}

/** Deny control/format scalars, including unpaired surrogates, and parser
 * input that can produce HTML, entities, link references or escapes.
 * Check both original and compatibility-normalized strings conservatively.
 * Consumers still render with HTML and autolinks disabled; this is not an
 * arbitrary Markdown-to-HTML sanitizer. */
function validatePassiveText(input: unknown, max: number, multiline: boolean): asserts input is string {
  if (typeof input !== "string" || input.length === 0 || input.length > max || !input.trim()) return badInput();
  for (const value of [input, input.normalize("NFKC")]) {
    // LF is the only accepted control character, and only in a body.
    const lines = multiline ? value.replace(/\n/g, "") : value;
    if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(lines) ||
        /[<>\\&]/u.test(value) || /:\/\/|\bwww\.|\b(?:javascript|data|vbscript|file|mailto):/iu.test(value))
      badInput();
    // Checkboxes are the sole accepted square bracket markup. Restrict their
    // use to list-prefix markers, never link destinations or reference labels.
    const prose = multiline ? value.replace(/^(?:- |\* |\+ )\[[ xX]\] /gm, "") : value;
    if (/[\[\]]/u.test(prose)) badInput();
  }
}

export function validateHelpTitle(title: unknown): asserts title is string {
  validatePassiveText(title, MAX_HELP_CONTENT_TITLE, false);
}

/** Conservative Markdown subset: plain prose, headings, lists and checkbox
 * markers, emphasis and code spans; no raw HTML, links/images, reference
 * definitions, escapes, entities or URI autolinks. */
export function validateHelpMarkdown(body: unknown): asserts body is string {
  validatePassiveText(body, MAX_HELP_CONTENT_BODY, true);
}

function actorValid(actor: HelpContentActor): void {
  if (!actor || typeof actor.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$(?![\s\S])/.test(actor.id) ||
      !["reader", "author", "reviewer"].includes(actor.role)) unauthorized();
}

function ownFields(input: unknown, expected: readonly string[]): boolean {
  return input !== null && typeof input === "object" && !Array.isArray(input) &&
    Object.keys(input).length === expected.length && expected.every(key =>
      Object.hasOwn(Object.getOwnPropertyDescriptor(input, key) ?? {}, "value"));
}

function validateEdit(input: HelpContentEdit): void {
  if (!ownFields(input, ["title", "body"])) badInput();
  validateHelpTitle(input.title);
  validateHelpMarkdown(input.body);
}

function keyOf(key: HelpContentKey): string {
  if (key === null || typeof key !== "object") return badInput();
  validateSlug(key.slug);
  return canonicalHelpLocale(key.locale) + ":" + key.slug;
}

function validateVersion(expectedVersion: number): void {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) badInput();
}

interface Entry {
  readonly revisions: HelpContentRevision[];
  deleted: boolean;
}

function latest(entry: Entry): HelpContentRevision { return entry.revisions[entry.revisions.length - 1]!; }
function editorial(actor: HelpContentActor, row: HelpContentRevision): boolean {
  return actor.role === "reviewer" || (actor.role === "author" && actor.id === row.authorId);
}
function visible(actor: HelpContentActor, row: HelpContentRevision): boolean {
  return actor.role === "reader" ? row.status === "published" : editorial(actor, row);
}

/** Single-process synthetic content backend. Every returned row is a frozen
 * snapshot; no host can mutate the retained review or publication version.
 * A new edit withdraws the previous publication. Delete tombstones the
 * locale/slug pair but retains editorial revision history; no stale replay
 * can re-create the same identity.
 *
 * TODO(frontier: F14): Q05 approved publication copy, scope, identity,
 * retention and independent review. Neither synthetic role grants nor a
 * differing reviewer are production authority.
 */
export class HelpContentStore {
  readonly #entries = new Map<string, Entry>();

  create(actor: HelpContentActor, input: HelpContentInput): HelpContentRevision {
    requireReconCompliance("publication");
    actorValid(actor);
    if (actor.role !== "author") return unauthorized();
    if (!ownFields(input, ["slug", "locale", "kind", "title", "body"]) || !HELP_CONTENT_KINDS.includes(input.kind))
      return badInput();
    const key = keyOf(input);
    validateHelpTitle(input.title);
    validateHelpMarkdown(input.body);
    if (this.#entries.has(key) || this.#entries.size >= MAX_HELP_CONTENT_ENTRIES) return conflict();
    const row: HelpContentRevision = Object.freeze({
      synthetic: true, slug: input.slug, locale: input.locale, kind: input.kind,
      title: input.title, body: input.body, version: 1, status: "draft", authorId: actor.id, reviewerId: null,
    });
    this.#entries.set(key, { revisions: [row], deleted: false });
    return row;
  }

  get(actor: HelpContentActor, key: HelpContentKey): HelpContentRevision {
    requireReconCompliance("publication");
    actorValid(actor);
    const entry = this.#entries.get(keyOf(key));
    if (entry === undefined || entry.deleted || !visible(actor, latest(entry))) return missing();
    return latest(entry);
  }

  list(actor: HelpContentActor, locale: string): readonly HelpContentRevision[] {
    requireReconCompliance("publication");
    actorValid(actor);
    const canonical = canonicalHelpLocale(locale);
    const rows: HelpContentRevision[] = [];
    for (const entry of this.#entries.values()) {
      const row = latest(entry);
      if (!entry.deleted && row.locale === canonical && visible(actor, row)) rows.push(row);
    }
    rows.sort((a, b) => a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
    return Object.freeze(rows);
  }

  history(actor: HelpContentActor, key: HelpContentKey): readonly HelpContentRevision[] {
    requireReconCompliance("publication");
    actorValid(actor);
    if (actor.role === "reader") return unauthorized();
    const entry = this.#entries.get(keyOf(key));
    if (!entry) return missing();
    if (!editorial(actor, latest(entry))) return missing();
    return Object.freeze([...entry.revisions]);
  }

  #current(key: HelpContentKey): Entry {
    const entry = this.#entries.get(keyOf(key));
    if (!entry || entry.deleted) return missing();
    return entry;
  }

  #author(actor: HelpContentActor, key: HelpContentKey, expectedVersion: number): Entry {
    actorValid(actor);
    if (actor.role !== "author") return unauthorized();
    const entry = this.#current(key);
    if (latest(entry).authorId !== actor.id) return missing();
    validateVersion(expectedVersion);
    if (latest(entry).version !== expectedVersion) return conflict();
    return entry;
  }

  #append(entry: Entry, updates: HelpContentEdit & { status: HelpContentStatus; reviewerId: string | null }): HelpContentRevision {
    const old = latest(entry);
    if (entry.revisions.length >= MAX_HELP_CONTENT_REVISIONS) return conflict();
    const row: HelpContentRevision = Object.freeze({
      synthetic: true, kind: old.kind, slug: old.slug, locale: old.locale, authorId: old.authorId,
      title: updates.title, body: updates.body, version: old.version + 1,
      status: updates.status, reviewerId: updates.reviewerId,
    });
    entry.revisions.push(row);
    return row;
  }

  edit(actor: HelpContentActor, key: HelpContentKey, expectedVersion: number, input: HelpContentEdit): HelpContentRevision {
    requireReconCompliance("publication");
    const entry = this.#author(actor, key, expectedVersion);
    validateEdit(input);
    return this.#append(entry, { title: input.title, body: input.body, status: "draft", reviewerId: null });
  }

  submit(actor: HelpContentActor, key: HelpContentKey, expectedVersion: number): HelpContentRevision {
    requireReconCompliance("publication");
    const entry = this.#author(actor, key, expectedVersion);
    const row = latest(entry);
    if (row.status !== "draft") return conflict();
    return this.#append(entry, { title: row.title, body: row.body, status: "review", reviewerId: null });
  }

  publish(actor: HelpContentActor, key: HelpContentKey, expectedVersion: number): HelpContentRevision {
    requireReconCompliance("publication");
    actorValid(actor);
    if (actor.role !== "reviewer") return unauthorized();
    const entry = this.#current(key);
    const row = latest(entry);
    if (row.authorId === actor.id) return unauthorized();
    validateVersion(expectedVersion);
    if (row.version !== expectedVersion || row.status !== "review") return conflict();
    return this.#append(entry, { title: row.title, body: row.body, status: "published", reviewerId: actor.id });
  }

  delete(actor: HelpContentActor, key: HelpContentKey, expectedVersion: number): HelpContentRevision {
    requireReconCompliance("publication");
    const entry = this.#author(actor, key, expectedVersion);
    entry.deleted = true;
    return latest(entry);
  }
}
