import { reconCompliance, requireReconCompliance } from "@bark/compliance";
import type { PrivacyExportRow } from "@bark/compliance";
import { privacySubjectActive, type PrivacyVisibility } from "@bark/projection";
import {
  MAX_ADDRESS_LENGTH, MAX_ID_LENGTH, MAX_QUERY_LENGTH, MAX_TEXT_LENGTH, MAX_TICKER_LENGTH, MAX_TITLE_LENGTH,
  confusableSkeleton, foldTitle, tokenize, tokenizeBody, wellFormed,
} from "./tokenizer.js";
import { SEARCH_KINDS, type SearchAudience, type SearchComponents, type SearchDocument, type SearchFacetOptions,
  type SearchFacets, type SearchHit, type SearchKind, type SearchResponse } from "./types.js";

/** Explicit synthetic lexicographic order, without product/economic weights.
 * TODO(frontier: F15): Q09 popularity/safety signals and production rank policy.
 * No such signal is available to the comparator or output contract.
 */
export const RANKING_CONFIG = Object.freeze({
  version: "search-rank-v1",
  order: Object.freeze(["verifiedMatch", "exactAddress", "textMatch", "recency", "barkLaunched", "id"] as const),
  unknownLast: true,
});
export const RANKING_VERSION = RANKING_CONFIG.version;
export const MAX_SUGGESTIONS = 10;
const kindSet = new Set<string>(SEARCH_KINDS);
const identity = (value: unknown): value is string => typeof value === "string" &&
  value.length <= MAX_ID_LENGTH && /^[A-Za-z0-9][A-Za-z0-9:._-]*$/.test(value);
const text = (value: unknown, max: number, empty = false): value is string =>
  typeof value === "string" && value.length <= max && (empty || value.trim().length > 0) && wellFormed(value);
const nullableText = (value: unknown, max: number): boolean => value === null || text(value, max);
const nullableBoolean = (value: unknown): boolean => value === null || typeof value === "boolean";

function validateDocument(doc: SearchDocument): void {
  if (doc.synthetic !== true || !kindSet.has(doc.kind) || !identity(doc.id) ||
      !text(doc.title, MAX_TITLE_LENGTH) || !nullableText(doc.ticker, MAX_TICKER_LENGTH) ||
      !text(doc.text, MAX_TEXT_LENGTH, true) ||
      !(doc.address === null || (identity(doc.address) && doc.address.length <= MAX_ADDRESS_LENGTH)) ||
      !(doc.ownerId === null || identity(doc.ownerId)) ||
      !(doc.associatedProjectId === undefined || (doc.kind === "token" && identity(doc.associatedProjectId))) ||
      !["public", "followers", "friends", "private", "unknown"].includes(doc.visibility) ||
      !["visible", "hidden", "removed", "unknown"].includes(doc.state) ||
      !(doc.observedAt === null || (Number.isSafeInteger(doc.observedAt) && doc.observedAt >= 0)) ||
      !nullableBoolean(doc.barkLaunched) || !nullableBoolean(doc.verifiedProject)) {
    throw new RangeError("invalid search document");
  }
}

function position(kind: SearchKind, id: string): string { return kind + ":" + id; }

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function lowerBound(items: readonly string[], target: string): number {
  let start = 0, end = items.length;
  while (start < end) {
    const mid = Math.floor((start + end) / 2);
    if (items[mid]! < target) start = mid + 1;
    else end = mid;
  }
  return start;
}

/** Inverted term postings, with a lazy sorted vocabulary for prefix ranges.
 * Replacements and deletions touch only the record's own postings. Bulk loads
 * belong before the first prefix query, which sorts once; later changes splice.
 */
class Postings {
  readonly #terms = new Map<string, Set<string>>();
  #vocabulary: string[] | null = null;

  add(term: string, id: string): void {
    const existing = this.#terms.get(term);
    if (existing) existing.add(id);
    else {
      this.#terms.set(term, new Set([id]));
      this.#vocabulary?.splice(lowerBound(this.#vocabulary, term), 0, term);
    }
  }

  remove(term: string, id: string): void {
    const existing = this.#terms.get(term);
    if (!existing) return;
    existing.delete(id);
    if (existing.size === 0) {
      this.#terms.delete(term);
      this.#vocabulary?.splice(lowerBound(this.#vocabulary, term), 1);
    }
  }

  exact(term: string): ReadonlySet<string> | undefined { return this.#terms.get(term); }

  addPrefix(prefix: string, output: Set<string>): void {
    this.#vocabulary ??= [...this.#terms.keys()].sort(compare);
    for (let i = lowerBound(this.#vocabulary, prefix); i < this.#vocabulary.length; i++) {
      const term = this.#vocabulary[i]!;
      if (!term.startsWith(prefix)) break;
      for (const id of this.#terms.get(term)!) output.add(id);
    }
  }
}

interface IndexedDocument {
  readonly doc: Readonly<SearchDocument>;
  readonly terms: ReadonlySet<string>;
  readonly skeletonTerms: ReadonlySet<string>;
  readonly names: ReadonlySet<string>;
  readonly skeletonNames: ReadonlySet<string>;
}

function indexing(doc: Readonly<SearchDocument>): IndexedDocument {
  const terms = new Set<string>();
  const names = new Set<string>();
  const skeletonNames = new Set<string>();
  const skeletonTerms = new Set<string>();
  // An address used as a fallback display name is still an exact address,
  // never a normalized text field or a source of prefix/skeleton matches.
  for (const field of [doc.title, doc.ticker]) {
    if (field === null || field === doc.address) continue;
    // Post titles are snippets, not names or identities, and help titles are
    // indexed as post titles. One that folds past the bound is cut like a body.
    // A name or ticker is still refused.
    const tokens = doc.kind === "post" ? tokenizeBody(field) : tokenize(field);
    for (const token of tokens) terms.add(token);
    if (doc.kind === "post") continue;
    if (tokens.length) names.add(tokens.join(" "));
    const skeleton = confusableSkeleton(field);
    if (skeleton) {
      skeletonNames.add(skeleton);
      for (const token of skeleton.split(" ")) skeletonTerms.add(token);
    }
  }
  if (doc.text !== doc.address) {
    for (const token of tokenizeBody(doc.text)) terms.add(token);
  }
  return { doc, terms, skeletonTerms, names, skeletonNames };
}

function intersect(current: Set<string> | null, next: Set<string>): Set<string> {
  if (current === null) return next;
  const [small, large] = current.size <= next.size ? [current, next] : [next, current];
  for (const id of small) if (!large.has(id)) small.delete(id);
  return small;
}

/** Only explicitly observed external origin can be treated as an unrestricted
 * project/token research row. Unknown origin is not a negative Bark finding;
 * social copy has no approved publication classification. Room and non-public
 * scopes require Q05 eligibility review as well. These are denial boundaries,
 * not an inferred legal taxonomy or a substitute for current host visibility.
 */
function searchComplianceCategory(doc: Readonly<SearchDocument>) {
  if (doc.kind === "room" || doc.visibility !== "public") return "eligibility-restricted";
  if (doc.kind === "post" || doc.kind === "profile") return "publication";
  return doc.barkLaunched === false ? "unrestricted" : "promotion";
}

export function searchDocumentAllows(doc: Readonly<SearchDocument>): boolean {
  return reconCompliance(searchComplianceCategory(doc)).state === "allow";
}

function canSearch(doc: Readonly<SearchDocument>, audience: SearchAudience): boolean {
  if (doc.state !== "visible" || doc.visibility === "private" || doc.visibility === "unknown") return false;
  if (doc.visibility !== "public" && audience.viewerId === null) return false;
  if (!searchDocumentAllows(doc)) return false;
  try { return audience.canView(doc) === true; } catch { return false; }
}

function compareNullableDescending<T extends number | boolean>(a: T | null, b: T | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return Number(b) - Number(a);
}

function compareHits(a: SearchHit, b: SearchHit): number {
  const left = a.components, right = b.components;
  return Number(right.verifiedMatch) - Number(left.verifiedMatch) ||
    Number(right.exactAddress) - Number(left.exactAddress) ||
    right.textMatch - left.textMatch ||
    compareNullableDescending(left.recency, right.recency) ||
    compareNullableDescending(left.barkLaunched, right.barkLaunched) ||
    compare(a.id, b.id);
}

/** Count `values` by category. A category without a value gets 0. */
function countByCategory<K extends string | number>(categories: readonly K[], values: readonly K[]): Readonly<Record<K, number>> {
  const counts = Object.fromEntries(categories.map(category => [category, 0])) as Record<K, number>;
  for (const value of values) counts[value]++;
  return Object.freeze(counts);
}

/** Reads the hits alone. A record that is not a hit cannot reach a count. */
function facetsOf(items: readonly SearchHit[]): SearchFacets {
  return Object.freeze({
    kind: countByCategory(SEARCH_KINDS, items.map(item => item.kind)),
    textMatch: countByCategory([3, 2, 1, 0], items.map(item => item.components.textMatch)),
    origin: countByCategory(["bark-launched", "external", "unknown"], items.map(({ components: { barkLaunched } }) =>
      barkLaunched === null ? "unknown" : barkLaunched ? "bark-launched" : "external")),
  });
}

/** Single-process reference index. Source adapters apply accepted updates,
 * and reads require current trusted visibility (including bilateral blocks).
 * Not a durable store or a public production-purpose discovery grant.
 */
export class SearchIndex {
  #privacy: PrivacyVisibility | undefined;

  /** Bind once from the trusted source composition. Subsequent audiences or
   * sources cannot replace a deletion sidecar with a more permissive one. */
  bindPrivacy(privacy: PrivacyVisibility): void {
    if (privacy?.synthetic !== true || (this.#privacy !== undefined && this.#privacy !== privacy)) {
      throw new Error("Invalid privacy binding");
    }
    this.#privacy = privacy;
  }

  private subjectActive(ownerId: string | null): boolean {
    return this.#privacy === undefined || privacySubjectActive(this.#privacy, ownerId);
  }
  readonly #documents = new Map<string, IndexedDocument>();
  readonly #words = new Postings();
  readonly #skeletons = new Postings();
  readonly #addresses = new Postings();

  upsert(doc: SearchDocument): void {
    if (!doc || doc.synthetic !== true || !kindSet.has(doc.kind) || !identity(doc.id))
      throw new RangeError("invalid search identity");
    // Withdraw the previous terms before processing a replacement. A malformed
    // update for an identifiable record cannot leave stale searchable content.
    this.remove(doc.kind, doc.id);
    validateDocument(doc);
    if (!this.subjectActive(doc.ownerId) || doc.state !== "visible" || doc.visibility === "private" || doc.visibility === "unknown") return;
    // A denied replacement has withdrawn its prior index terms, never
    // persisted/promoted its replacement, and cannot revive them on replay.
    requireReconCompliance(searchComplianceCategory(doc));
    const snapshot = Object.freeze({
      synthetic: true as const, kind: doc.kind, id: doc.id, title: doc.title, ticker: doc.ticker,
      text: doc.text, address: doc.address, ownerId: doc.ownerId, visibility: doc.visibility,
      state: doc.state, observedAt: doc.observedAt, barkLaunched: doc.barkLaunched, verifiedProject: doc.verifiedProject,
      ...(doc.associatedProjectId === undefined ? {} : { associatedProjectId: doc.associatedProjectId }),
    });
    const indexed = indexing(snapshot);
    const key = position(snapshot.kind, snapshot.id);
    this.#documents.set(key, indexed);
    for (const term of indexed.terms) this.#words.add(term, key);
    for (const term of indexed.skeletonTerms) this.#skeletons.add(term, key);
    if (snapshot.address !== null) this.#addresses.add(snapshot.address, key);
  }

  remove(kind: SearchKind, id: string): void {
    const key = position(kind, id);
    const previous = this.#documents.get(key);
    if (!previous) return;
    for (const term of previous.terms) this.#words.remove(term, key);
    for (const term of previous.skeletonTerms) this.#skeletons.remove(term, key);
    if (previous.doc.address !== null) this.#addresses.remove(previous.doc.address, key);
    this.#documents.delete(key);
  }

  /** Subject-bound export of the derived synthetic index. Content snippets,
   * titles, links and source IDs are deliberately withheld: ownership of an
   * index entry is not proof that those fields identify only its owner.
   * Unknown sidecar status is unavailable rather than a known empty index.
   */
  privacyRows(ownerId: string): readonly PrivacyExportRow[] {
    requireReconCompliance("privacy");
    if (this.#privacy?.synthetic !== true) throw new Error("Privacy sidecar required");
    const state = this.#privacy.state(ownerId);
    if (state === "tombstoned") return [];
    if (state !== "active") throw new Error("Subject privacy state unavailable");
    const rows: PrivacyExportRow[] = [];
    for (const { doc } of this.#documents.values()) {
      if (doc.ownerId !== ownerId) continue;
      rows.push({ fields: [
        { name: "ownerId", subject: ownerId, disclosure: "subject-only", value: ownerId },
        { name: "kind", subject: ownerId, disclosure: "subject-only", value: doc.kind },
        { name: "visibility", subject: ownerId, disclosure: "subject-only", value: doc.visibility },
      ] });
    }
    return rows;
  }

  /** Synthetic subject discard: remove document, text, skeleton and address
   * postings together. This is not the authority to decide a deletion.
   */
  removeOwner(ownerId: string): readonly Pick<SearchDocument, "kind" | "id">[] {
    requireReconCompliance("privacy");
    const removed: Pick<SearchDocument, "kind" | "id">[] = [];
    for (const { doc } of this.#documents.values()) {
      if (doc.ownerId !== ownerId) continue;
      this.remove(doc.kind, doc.id);
      removed.push({ kind: doc.kind, id: doc.id });
    }
    return removed;
  }

  search(query: string, audience: SearchAudience, options?: SearchFacetOptions): SearchResponse {
    if (typeof query !== "string" || query.length === 0 || query.length > MAX_QUERY_LENGTH ||
        !wellFormed(query)) throw new RangeError("invalid search query");
    const words = tokenize(query);
    const queryWords = [...new Set(words)];
    const foldedName = words.join(" ");
    const skeletonName = confusableSkeleton(query);
    if (queryWords.length === 0 && !skeletonName) throw new RangeError("empty search query");
    const addressMatches = this.#addresses.exact(query);

    const respond = (items: SearchHit[], suggestions: string[]): SearchResponse => ({
      synthetic: true, rankingVersion: RANKING_VERSION, items, total: items.length, suggestions,
      ...(options?.facets === true ? { facets: facetsOf(items) } : {}),
    });
    if (!audience || !(audience.viewerId === null || identity(audience.viewerId)) ||
        typeof audience.canView !== "function") return respond([], []);

    // Run an all-word prefix intersection. Name/ticker skeleton matches can
    // contribute alongside ordinary text; never pass an address to the word index.
    let wordCandidates: Set<string> | null = null;
    for (const term of queryWords) {
      const matches = new Set<string>();
      this.#words.addPrefix(term, matches);
      const skeleton = confusableSkeleton(term);
      if (skeleton && !skeleton.includes(" ")) this.#skeletons.addPrefix(skeleton, matches);
      wordCandidates = intersect(wordCandidates, matches);
      if (wordCandidates.size === 0) break;
    }
    const candidates = new Set(wordCandidates);
    // Ignorable characters can split ordinary words but not a skeleton.
    // Include matching name/ticker skeletons in their own all-word branch.
    let skeletonCandidates: Set<string> | null = null;
    if (skeletonName) {
      for (const term of new Set(skeletonName.split(" "))) {
        const matches = new Set<string>();
        this.#skeletons.addPrefix(term, matches);
        skeletonCandidates = intersect(skeletonCandidates, matches);
        if (skeletonCandidates.size === 0) break;
      }
    }
    if (skeletonCandidates) for (const id of skeletonCandidates) candidates.add(id);
    if (addressMatches) for (const id of addressMatches) candidates.add(id);

    // Resolve visibility BEFORE calculating score, count, suggestion or
    // verified-identity context. An invisible project cannot affect labels.
    const eligible: IndexedDocument[] = [];
    for (const id of candidates) {
      const item = this.#documents.get(id);
      if (item && this.subjectActive(item.doc.ownerId) && canSearch(item.doc, audience)) eligible.push(item);
    }

    let matchingVerified = false;
    const verifiedAddresses = new Map<string, string>();
    const items: SearchHit[] = eligible.map(item => {
      const { doc } = item;
      const exactName = foldedName !== "" && item.names.has(foldedName);
      const sameSkeleton = skeletonName !== "" && item.skeletonNames.has(skeletonName);
      const verifiedMatch = doc.kind === "project" && doc.verifiedProject === true && (exactName || sameSkeleton);
      if (verifiedMatch) {
        matchingVerified = true;
        if (doc.address !== null) verifiedAddresses.set(doc.id, doc.address);
      }
      const exactAddress = doc.address !== null && doc.address === query;
      const allExact = queryWords.length !== 0 && queryWords.every(term => item.terms.has(term));
      const key = position(doc.kind, doc.id);
      const prefix = wordCandidates?.has(key) || skeletonCandidates?.has(key);
      const components: SearchComponents = {
        verifiedMatch, exactAddress, textMatch: exactName ? 3 : allExact ? 2 : prefix ? 1 : 0,
        recency: doc.observedAt, barkLaunched: doc.barkLaunched,
      };
      return {
        id: key, kind: doc.kind, subjectId: doc.id, title: doc.title,
        ticker: doc.ticker, address: doc.address, label: null, components,
      };
    });
    if (matchingVerified) {
      for (let i = 0; i < items.length; i++) {
        const hit = items[i]!;
        const item = eligible[i]!;
        // Token/project duplicate presentation at the same literal address
        // is not a competing name; no ownership attestation is implied.
        const sameToken = hit.kind === "token" && hit.address !== null &&
          item.doc.associatedProjectId !== undefined && verifiedAddresses.get(item.doc.associatedProjectId) === hit.address;
        if (!hit.components.verifiedMatch && !sameToken &&
            ((foldedName !== "" && item.names.has(foldedName)) ||
             (skeletonName !== "" && item.skeletonNames.has(skeletonName)))) {
          items[i] = { ...hit, label: "similar name" };
        }
      }
    }
    items.sort(compareHits);

    const suggestions: string[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      for (const value of [item.title, item.ticker]) {
        if (value === null) continue;
        const key = foldTitle(value);
        if (!seen.has(key)) {
          seen.add(key);
          suggestions.push(value);
          if (suggestions.length === MAX_SUGGESTIONS) break;
        }
      }
      if (suggestions.length === MAX_SUGGESTIONS) break;
    }
    return respond(items, suggestions);
  }
}
