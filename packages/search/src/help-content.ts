import { HelpContentStore, type HelpContentKind, type HelpContentRevision } from "@bark/community";
import { SearchIndex } from "./search.js";
import type { SearchFacetOptions } from "./types.js";

/** Trusted backend result, not a public wire DTO. The route maps revisions
 * to public fields and removes editorial identities. */
export interface HelpContentSearchResult {
  readonly synthetic: true;
  readonly rankingVersion: string;
  readonly items: readonly HelpContentRevision[];
  readonly total: number;
  readonly suggestions: readonly string[];
  /** Counts of `items` by article or checklist, which add up to `total`. Present
   * only when the caller asked for it. */
  readonly facets?: { readonly kind: Readonly<Record<HelpContentKind, number>> };
}

/** Dedicated prompt-64 text index, rebuilt from the current published view.
 * Editorial text uses the internal post-text path (no project/ticker identity,
 * similarity label, links or address metadata). No pseudo-post is emitted,
 * and we do not add help documents to the cross-entity social index.
 *
 * The synthetic store checks S102 publication authority and the exact locale
 * before supplying any rows. Drafts, withdrawn revisions, deleted content and
 * other locales do not contribute to a term, count, ranking or suggestion.
 * The request-scoped index has no persistent state, so no stale visibility
 * cache or asynchronous publication/update race is possible.
 *
 * Arguments are checked before the store is read, so a caller bug cannot
 * reach publication state or the index. A non-object store, or one without a
 * callable `list`, is a TypeError, as is a non-string locale or query. An
 * empty or whitespace-padded locale is a RangeError. The store still owns the
 * canonical BCP 47 check (`HelpContentError` "bad_request"). Query length,
 * well-formedness and terms stay the index contract. An empty,
 * whitespace-only or term-less punctuation query is refused with a
 * RangeError, never answered as an empty match, and the route answers 400.
 * The result is a frozen five-field envelope, and its two arrays are frozen too.
 * `facets: true` adds a sixth field, frozen as well.
 *
 * A title or body that folding makes too long is indexed up to the last whole
 * word that fits. So one article cannot stop the search for its locale. */
export function searchHelpContent(
  store: HelpContentStore, locale: string, q: string, options?: SearchFacetOptions,
): HelpContentSearchResult {
  // Read `list` once: a getter cannot hand the check and the call different values.
  const list: unknown = store !== null && typeof store === "object" ? (store as { readonly list?: unknown }).list : undefined;
  if (typeof list !== "function") throw new TypeError("help content search: store must be an object with a list method");
  if (typeof locale !== "string") throw new TypeError("help content search: locale must be a string");
  if (locale.length === 0 || locale.trim() !== locale) {
    throw new RangeError("help content search: locale must be non-empty and trimmed");
  }
  if (typeof q !== "string") throw new TypeError("help content search: query must be a string");
  const listed: unknown = Reflect.apply(list, store, [{ id: "help-search", role: "reader" }, locale]);
  if (!Array.isArray(listed)) throw new TypeError("help content search: store list must return an array");
  const rows = listed as readonly HelpContentRevision[];
  const bySlug = new Map(rows.map(row => [row.slug, row]));
  const index = new SearchIndex();
  for (const row of rows) {
    index.upsert({
      synthetic: true, kind: "post", id: row.slug, title: row.title, text: row.body,
      ticker: null, address: null, ownerId: null, visibility: "public", state: "visible",
      observedAt: null, barkLaunched: null, verifiedProject: null,
    });
  }
  const result = index.search(q, {
    viewerId: null,
    canView: doc => doc.kind === "post" && bySlug.has(doc.id),
  });
  const items = Object.freeze(result.items.map(hit => bySlug.get(hit.subjectId)!));
  const count = (kind: HelpContentKind) => items.filter(row => row.kind === kind).length;
  const page: HelpContentSearchResult = {
    synthetic: true, rankingVersion: result.rankingVersion, items,
    total: result.total, suggestions: Object.freeze([...result.suggestions]),
    ...(options?.facets === true ? { facets: Object.freeze({
      kind: Object.freeze({ article: count("article"), checklist: count("checklist") }),
    }) } : {}),
  };
  return Object.freeze(page);
}
