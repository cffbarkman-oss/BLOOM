import { HelpContentStore, type HelpContentRevision } from "@bark/community";
import { SearchIndex } from "./search.js";

/** Trusted backend result, not a public wire DTO. The route maps revisions
 * to public fields and removes editorial identities. */
export interface HelpContentSearchResult {
  readonly synthetic: true;
  readonly rankingVersion: string;
  readonly items: readonly HelpContentRevision[];
  readonly total: number;
  readonly suggestions: readonly string[];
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
 * cache or asynchronous publication/update race is possible. */
export function searchHelpContent(store: HelpContentStore, locale: string, q: string): HelpContentSearchResult {
  const rows = store.list({ id: "help-search", role: "reader" }, locale);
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
  return {
    synthetic: true, rankingVersion: result.rankingVersion,
    items: result.items.map(hit => bySlug.get(hit.subjectId)!),
    total: result.total, suggestions: result.suggestions,
  };
}
