import { requireReconCompliance } from "@bark/compliance";
import { isDeepStrictEqual } from "node:util";
import type { Evidence } from "@bark/evidence";
import type { CanonicalTokenId, ProjectId, Repository } from "@bark/project";
import type { MarketSnapshot } from "@bark/venues";
import { assertEvidence, marketCopy } from "./data.js";

export const MARKET_SORTS = ["recency", "volume", "holders", "graduationProgress"] as const;
export type MarketSort = typeof MARKET_SORTS[number];

export interface RankingInputs {
  /** Last observed activity, Unix seconds. */
  readonly recency: Evidence<number>;
  /** Source-reported trailing 24h USD volume (display units, not chain base units). */
  readonly volume: Evidence<NonNullable<MarketSnapshot["volume24hUsd"]>>;
  /** Owner count from a provider with a disclosed population, never top account count. */
  readonly holders: Evidence<number>;
  /** Graduation progress, basis points. No curve computation. The evidence
   * `method` names its {@link GraduationProgressBasis}; only `quote-raised`
   * values rank (see {@link graduationProgressBasis}). */
  readonly graduationProgress: Evidence<number>;
}

/** What a graduation-progress value measures. Its evidence `method` is
 * exactly one of these strings; the wire shape is unchanged.
 * The bases measure different things. Half of a fresh pump.fun curve's
 * tokens sold reads 50.00% as `tokens-sold` but 20.69% as `quote-raised`
 * (res-pump-effective-reserves, section 2).
 * - `quote-raised`: quote raised over the quote needed to graduate.
 *   Read from the decoded on-chain curve (`curveGraduation` in `@bark/pumpfun`).
 * - `tokens-sold`: curve tokens sold over the tokens the curve offers.
 * - `provider-unpublished:<provider>`: a provider value with no published formula.
 *   The provider name is lowercase, for example `geckoterminal`. */
export type GraduationProgressBasis = "quote-raised" | "tokens-sold" | `provider-unpublished:${string}`;

/** The one basis that ranks. Other bases are shown with their name, never ranked. */
export const RANKED_GRADUATION_PROGRESS_BASIS = "quote-raised" satisfies GraduationProgressBasis;

const PROVIDER_UNPUBLISHED = /^provider-unpublished:[a-z0-9][a-z0-9.-]{0,63}$/u;

/** The basis a graduation-progress evidence `method` names, or null when it
 * names none. Legacy methods (for example `market.graduation-progress`), the
 * evidence layer's `method not disclosed` and near misses (case, spacing, a
 * missing provider name) all return null. A null basis never ranks. */
export function graduationProgressBasis(method: unknown): GraduationProgressBasis | null {
  if (method === "quote-raised" || method === "tokens-sold") return method;
  return typeof method === "string" && PROVIDER_UNPUBLISHED.test(method) ? method as GraduationProgressBasis : null;
}

export interface SearchDocument {
  readonly id: ProjectId;
  readonly name: Evidence<string>;
  readonly symbol: Evidence<string>;
  readonly address: Evidence<CanonicalTokenId>;
  readonly rankingInputs: RankingInputs;
}

/** Derived cache only. The host supplies a stable id scoped to its data
 * source and commitment; a snapshot does not grant listing admission. */
export interface SearchIndexSnapshot {
  readonly id: string;
  readonly documents: readonly SearchDocument[];
}
export type SearchMatch = "exact-address" | "prefix" | "approximate-prefix" | "browse";
export interface SearchHit extends SearchDocument { readonly match: SearchMatch }
export interface SearchResult {
  readonly query: string;
  readonly sort: MarketSort;
  readonly ordering: readonly ["exact-address", "selected-data-desc", "prefix", "approximate-prefix", "project-id-asc"];
  readonly rankingInputs: readonly MarketSort[];
  readonly total: number;
  readonly results: readonly SearchHit[];
}

const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
/** Line breaks and tabs separate words. NEL (U+0085) is not in JavaScript `\s`. */
const WORD_BREAKS = /[\t\n\v\f\r\u0085]/gu;
/** Characters a reader cannot see: controls, lone surrogates and default
 * ignorables (zero-width spaces and joiners, bidi marks, soft hyphen). */
const INVISIBLE = /[\p{Cc}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu;
/** Printable ASCII is what most names are, and only case can change in it. */
const PLAIN_ASCII = /^[\x20-\x7e]*$/u;
/** A leading, trailing or repeated space, which `normalize` removes. */
const EXTRA_SPACE = /^ | $| {2}/u;
/** NFKC runs again at the end, because dropping invisibles and lowercasing can
 * both leave composable sequences. Final sigma is the only context-dependent
 * lowercase mapping. Folding it keeps word prefixes matching. */
const foldUnicode = (text: string): string => text.normalize("NFKC")
  .replace(WORD_BREAKS, " ").replace(INVISIBLE, "").toLowerCase().replaceAll("\u03c2", "\u03c3")
  .normalize("NFKC");
/** Text-matching form, applied alike to queries and indexed text. Plain ASCII
 * without extra spaces only needs lowercasing. The full fold returns the same. */
const normalize = (text: string): string => PLAIN_ASCII.test(text) && !EXTRA_SPACE.test(text)
  ? text.toLowerCase() : foldUnicode(text).replace(/\s+/gu, " ").trim();
const nonempty = (text: string): boolean => typeof text === "string" && text.trim() !== "";
const nonnegative = (value: number): boolean => Number.isFinite(value) && value >= 0;
const count = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;
const observed = <T>(entry: Evidence<T>): T | null => entry.state === "observed" ? entry.value : null;

/** Canonical plain data gives the same snapshot bytes for equivalent input
 * ordering (including nested object properties). The named rank inputs above
 * are exhaustive; additional placement metadata cannot escape via evidence.
 * The copy is frozen all the way down, so an answer may share it. */
function searchCopy<T>(value: T): T {
  const canonical = (item: unknown): unknown => {
    // Match the project repository's canonical numeric domain in both the
    // standalone index and its durable checkpoint.
    if (Object.is(item, -0)) throw new TypeError("Invalid search numeric representation");
    if (Array.isArray(item)) return Object.freeze(item.map(canonical));
    if (item === null || typeof item !== "object") return item;
    return Object.freeze(Object.fromEntries(Object.entries(item).sort(([a], [b]) => compareText(a, b))
      .map(([key, child]) => [key, canonical(child)])));
  };
  return canonical(marketCopy(value)) as T;
}

/** Keep declared evidence fields, not arbitrary provider extensions. Model
 * card information is retained as supplied by the evidence layer. */
function rankEvidence<T>(
  entry: Evidence<T>, valid: (value: T) => boolean, project: (value: T) => T = value => value,
): Evidence<T> {
  assertEvidence(entry, valid);
  const { kind, source, method, observedAt, coverage, confidence, modelCard } = entry;
  if (kind !== "fact" && kind !== "interpretation" && kind !== "risk" ||
      source !== null && !nonempty(source) || !nonempty(method) ||
      observedAt !== null && !nonnegative(observedAt) ||
      modelCard !== null && (typeof modelCard !== "object" || Array.isArray(modelCard)))
    throw new TypeError("Invalid search evidence metadata");
  if (confidence !== null &&
      !(confidence?.basis === "source-reported" && nonnegative(confidence.score) && confidence.score <= 1) &&
      !(confidence?.basis === "heuristic" && ["low", "medium", "high"].includes(confidence.level)))
    throw new TypeError("Invalid search confidence");
  const base = {
    kind, source, method, observedAt,
    coverage: { examined: coverage.examined, total: coverage.total },
    confidence: confidence === null ? null : confidence.basis === "source-reported"
      ? { basis: confidence.basis, score: confidence.score } : { basis: confidence.basis, level: confidence.level },
    modelCard,
  };
  return entry.state === "observed"
    ? { ...base, state: "observed", value: project(entry.value) }
    : { ...base, state: entry.state, value: null };
}

function oneEdit(a: ArrayLike<string>, b: ArrayLike<string>): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length === b.length && a[i] === b[j + 1] && a[i + 1] === b[j]) {
      i += 2; j += 2; continue;
    }
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Text indexable by code point. Without surrogates the string already is. */
const points = (text: string): string | readonly string[] => /[\ud800-\udfff]/.test(text) ? Array.from(text) : text;

/** Bounded prefix matching on code points, so an emoji or other astral character
 * is one typo. No dictionary, language-specific collation, or provider ranking. */
function approximatePrefix(query: string, field: string): boolean {
  const typed = points(query), target = points(field);
  return typed.length >= 3 && [typed.length - 1, typed.length, typed.length + 1]
    .some(length => length <= target.length && oneEdit(typed, target.slice(0, length)));
}

/** `query` is the trimmed input, compared byte for byte with addresses.
 * `folded` is its text-matching form. */
function match(document: SearchDocument, query: string, folded: string): SearchMatch | null {
  // Empty, blank and invisible-only queries browse. An empty string must never
  // reach the prefix test below, where every field would match it.
  if (!folded) return "browse";
  const address = observed(document.address)?.address;
  if (address === query) return "exact-address"; // case-sensitive chain address
  const text = [document.id, observed(document.name), observed(document.symbol)]
    .filter((value): value is string => value !== null).map(normalize);
  if (address?.startsWith(query) || text.some(field => field.startsWith(folded))) return "prefix";
  if ((address !== undefined && approximatePrefix(query, address)) || text.some(field => approximatePrefix(folded, field)))
    return "approximate-prefix";
  return null;
}

const MATCH_ORDER: Record<SearchMatch, number> = { "exact-address": 0, prefix: 1, "approximate-prefix": 2, browse: 3 };

/** The value a sort ranks by. Null is "unknown" and sorts after every ranked
 * value, so an unranked value never reads as 0. Graduation progress ranks only
 * `quote-raised` values: another basis, or none, measures something else. */
function rankedValue(entry: Evidence<number>, sort: MarketSort): number | null {
  if (sort === "graduationProgress" && graduationProgressBasis(entry.method) !== RANKED_GRADUATION_PROGRESS_BASIS) return null;
  return observed(entry);
}

function compareMetric(left: number | null, right: number | null): number {
  if (left === null) return right === null ? 0 : 1;
  if (right === null) return -1;
  return left > right ? -1 : left < right ? 1 : 0;
}

/** A matching document with what orders it. `metric` is read once per search,
 * not once per comparison. */
interface Candidate {
  readonly document: SearchDocument;
  readonly match: SearchMatch;
  readonly metric: number | null;
}

/** The order `SearchResult.ordering` names. It is total, because project ids
 * are unique, so two candidates never compare equal. */
const compareCandidates = (a: Candidate, b: Candidate): number =>
  Number(b.match === "exact-address") - Number(a.match === "exact-address")
    || compareMetric(a.metric, b.metric)
    || MATCH_ORDER[a.match] - MATCH_ORDER[b.match] || compareText(a.document.id, b.document.id);

/** Offer one candidate to `best`, which stays sorted and never holds more than
 * `limit`. Most candidates lose to the last one kept, after one comparison. */
function keepBest(best: Candidate[], candidate: Candidate, limit: number): void {
  if (best.length === limit) {
    if (compareCandidates(candidate, best[limit - 1]) > 0) return;
    best.pop();
  }
  let low = 0, high = best.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (compareCandidates(candidate, best[middle]) < 0) high = middle; else low = middle + 1;
  }
  best.splice(low, 0, candidate);
}

/** Detached snapshot, one record per project. Only the listed documents supplied by
 * the caller are indexed; listing filtering is performed before constructing it.
 */
export class MarketSearchIndex {
  private documents: readonly SearchDocument[];

  constructor(documents: readonly SearchDocument[]) {
    if (!Array.isArray(documents)) throw new TypeError("Search documents require an array");
    if (documents.length > 0) requireReconCompliance("promotion");
    const ids = new Set<ProjectId>();
    this.documents = Array.from(documents, ({ id, name, symbol, address, rankingInputs }: SearchDocument) => {
      if (!nonempty(id) || ids.has(id)) throw new TypeError("Invalid or duplicate project id");
      ids.add(id);
      const { recency, volume, holders, graduationProgress } = rankingInputs;
      return searchCopy({
        id,
        name: rankEvidence(name, nonempty),
        symbol: rankEvidence(symbol, nonempty),
        address: rankEvidence(address, value => nonempty(value?.chain) && nonempty(value?.address),
          ({ chain, address }) => ({ chain, address })),
        rankingInputs: {
          recency: rankEvidence(recency, nonnegative),
          volume: rankEvidence(volume, nonnegative),
          holders: rankEvidence(holders, count),
          graduationProgress: rankEvidence(graduationProgress, value => count(value) && value <= 10_000),
        },
      });
    }).sort((a, b) => compareText(a.id, b.id));
  }

  /** A new index of the documents held here under `keep`, which were validated and
   * detached when this index was built, and of `added`, which are validated now. */
  revise(keep: ReadonlySet<ProjectId>, added: readonly SearchDocument[]): MarketSearchIndex {
    if (keep.size > 0 || added.length > 0 || this.documents.length > 0) requireReconCompliance("promotion");
    const next = new MarketSearchIndex(added);
    const kept = this.documents.filter(document => keep.has(document.id));
    if (kept.length !== keep.size || next.documents.some(document => keep.has(document.id)))
      throw new TypeError("Invalid or duplicate project id");
    next.documents = [...kept, ...next.documents].sort((a, b) => compareText(a.id, b.id));
    return next;
  }

  snapshot(id: string): SearchIndexSnapshot {
    if (this.documents.length > 0) requireReconCompliance("promotion");
    if (!nonempty(id)) throw new TypeError("Missing search snapshot id");
    return marketCopy({ id, documents: this.documents });
  }

  /** The answer of `search`, with the documents of this index instead of copies.
   * They are frozen. For a caller that copies what it passes on anyway. */
  rank(query: string, sort?: MarketSort, limit?: number): SearchResult {
    return this.search(query, sort, limit, ranked => ranked);
  }

  /** The result echoes the trimmed query. The order is total (project ids are
   * unique), so it never depends on the order documents were supplied in.
   * `copy` is for `rank`, so that both have the one approval check below. */
  search(query: string, sort: MarketSort = "recency", limit = 50, copy: (ranked: SearchResult) => SearchResult = marketCopy): SearchResult {
    // The length bound applies to the input, before any normalization work.
    // NFKC expands one character to at most 18, so that work stays bounded too.
    const q = typeof query === "string" ? query.trim() : null;
    if (q === null || q.length > 128 || !MARKET_SORTS.includes(sort) ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 200)
      throw new TypeError("Invalid search parameters");
    // An old listed index in memory is subject to current approval on every
    // read. Unlike cross-entity factual search, this contract is all publication.
    requireReconCompliance("promotion");
    const folded = normalize(q);
    // One pass: count every match, keep only the page. The order is total, so
    // the page equals the head of all matches sorted.
    const best: Candidate[] = [];
    let total = 0;
    for (const document of this.documents) {
      const matched = match(document, q, folded);
      if (matched === null) continue;
      total++;
      keepBest(best, { document, match: matched, metric: rankedValue(document.rankingInputs[sort], sort) }, limit);
    }
    return copy({
      query: q, sort,
      ordering: ["exact-address", "selected-data-desc", "prefix", "approximate-prefix", "project-id-asc"],
      rankingInputs: [...MARKET_SORTS],
      total, results: best.map(({ document, match }) => ({ ...document, match })),
    });
  }
}

/** Local append-only search checkpoint, using the same detached repository
 * contract as listing metadata (memory or file). TODO(Q08): no cross-store
 * atomicity or production datastore. Rebuild from currently listed facts;
 * never use a retained checkpoint to establish a listing or projection. */
export class MarketSearchStore {
  constructor(private readonly repository: Repository<SearchIndexSnapshot>, readonly id: string) {
    if (!nonempty(id)) throw new TypeError("Missing search snapshot id");
  }

  private restore(snapshot: SearchIndexSnapshot): MarketSearchIndex {
    const index = new MarketSearchIndex(snapshot.documents);
    if (!isDeepStrictEqual(index.snapshot(this.id), snapshot)) throw new TypeError("Invalid search snapshot");
    return index;
  }

  get(): MarketSearchIndex | null {
    requireReconCompliance("promotion");
    const previous = this.repository.get(this.id);
    return previous === undefined ? null : this.restore(previous.value);
  }

  rebuild(documents: readonly SearchDocument[]): MarketSearchIndex {
    requireReconCompliance("promotion");
    const index = new MarketSearchIndex(documents);
    const snapshot = index.snapshot(this.id);
    const previous = this.repository.get(this.id);
    if (previous !== undefined) {
      this.restore(previous.value);
      if (isDeepStrictEqual(previous.value, snapshot)) return index;
    }
    this.repository.append(snapshot, previous?.version ?? 0);
    return index;
  }
}
