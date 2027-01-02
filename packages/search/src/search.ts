import { reconCompliance, requireReconCompliance } from "@bark/compliance";
import type { PrivacyExportRow } from "@bark/compliance";
import { privacySubjectActive, type PrivacyVisibility } from "@bark/projection";
import {
  MAX_ADDRESS_LENGTH, MAX_ID_LENGTH, MAX_QUERY_LENGTH, MAX_TEXT_LENGTH, MAX_TICKER_LENGTH, MAX_TITLE_LENGTH,
  confusableSkeleton, foldTitle, tokenize, tokenizeBody, wellFormed,
} from "./tokenizer.js";
import { resolveAssetQuery, type AssetQuery } from "./paste-resolve.js";
import {
  MAX_LIVE_ASSETS, MAX_LIVE_ASSET_BATCH, liveAssetDocument, liveAssetHit, liveAssetOptions, readLiveAsset, symbolKey,
  withLatestFacts, type LiveAsset, type LiveAssetAudience, type LiveAssetIntake, type LiveAssetMatch, type LiveAssetObservation,
  type LiveAssetRefusal, type LiveAssetResponse, type LiveAssetSearchOptions,
} from "./search-live-assets.js";
import { liveMarketPage, liveMarketRequest, type LiveMarketOptions, type LiveMarketRequest, type LiveMarketResponse,
} from "./search-live-market-buyers.js";
import { ownBridgeTransferAnswer, type OwnBridgeTransferList, type OwnBridgeTransferResponse } from "./own-bridge-transfer-search.js";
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
/** A handle as `SocialService` stores it. */
const storedHandle = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9_]{1,32}$/.test(value);
const nullableText = (value: unknown, max: number): boolean => value === null || text(value, max);
const nullableBoolean = (value: unknown): boolean => value === null || typeof value === "boolean";

function validateDocument(doc: SearchDocument, handle: unknown): void {
  if (doc.synthetic !== true || !kindSet.has(doc.kind) || !identity(doc.id) ||
      !text(doc.title, MAX_TITLE_LENGTH) || !nullableText(doc.ticker, MAX_TICKER_LENGTH) ||
      !text(doc.text, MAX_TEXT_LENGTH, true) ||
      !(doc.address === null || (identity(doc.address) && doc.address.length <= MAX_ADDRESS_LENGTH)) ||
      !(doc.ownerId === null || identity(doc.ownerId)) ||
      !(handle === undefined || (doc.kind === "profile" && storedHandle(handle))) ||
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
  if (doc.handle !== undefined) for (const token of tokenize(doc.handle)) terms.add(token);
  if (doc.text !== doc.address) {
    for (const token of tokenizeBody(doc.text)) terms.add(token);
  }
  return { doc, terms, skeletonTerms, names, skeletonNames };
}

/** The handle that a query spells out, as `alice` or `@alice` in any case, or null.
 * It is compared whole, like an address: no words, prefixes or look-alikes. */
function askedHandle(query: string): string | null {
  const match = /^@?([A-Za-z0-9_]{1,32})$/.exec(query.trim());
  return match === null ? null : match[1]!.toLowerCase();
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

const boundAudience = (audience: SearchAudience): boolean => Boolean(audience) &&
  (audience.viewerId === null || identity(audience.viewerId)) && typeof audience.canView === "function";

function compareNullableDescending<T extends number | boolean>(a: T | null, b: T | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return Number(b) - Number(a);
}

type Ranked = Pick<SearchHit, "id" | "subjectId" | "components">;

function compareHits(a: Ranked, b: Ranked): number {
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
    this.#liveText?.bindPrivacy(privacy);
  }

  private subjectActive(ownerId: string | null): boolean {
    return this.#privacy === undefined || privacySubjectActive(this.#privacy, ownerId);
  }
  readonly #documents = new Map<string, IndexedDocument>();
  readonly #words = new Postings();
  readonly #skeletons = new Postings();
  readonly #addresses = new Postings();
  /** Live assets by chain and mint. `asset` is null after a withdrawal: the slot
   * stays, so that a late older observation cannot bring the asset back. */
  readonly #liveAssets = new Map<string, { readonly slot: number; readonly asset: LiveAsset | null }>();
  /** Text rows of the shown live assets. They are kept apart from `#documents`,
   * so `search` never returns one. Created on first use. */
  #liveText: SearchIndex | undefined;

  upsert(doc: SearchDocument): void {
    if (!doc || doc.synthetic !== true || !kindSet.has(doc.kind) || !identity(doc.id))
      throw new RangeError("invalid search identity");
    // Withdraw the previous terms before processing a replacement. A malformed
    // update for an identifiable record cannot leave stale searchable content.
    this.remove(doc.kind, doc.id);
    const handle = doc.handle;
    validateDocument(doc, handle);
    if (!this.subjectActive(doc.ownerId) || doc.state !== "visible" || doc.visibility === "private" || doc.visibility === "unknown") return;
    // A denied replacement has withdrawn its prior index terms, never
    // persisted/promoted its replacement, and cannot revive them on replay.
    requireReconCompliance(searchComplianceCategory(doc));
    const snapshot = Object.freeze({
      synthetic: true as const, kind: doc.kind, id: doc.id, title: doc.title, ticker: doc.ticker,
      text: doc.text, address: doc.address, ownerId: doc.ownerId, visibility: doc.visibility,
      state: doc.state, observedAt: doc.observedAt, barkLaunched: doc.barkLaunched, verifiedProject: doc.verifiedProject,
      ...(doc.associatedProjectId === undefined ? {} : { associatedProjectId: doc.associatedProjectId }),
      ...(handle === undefined ? {} : { handle }),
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
    if (this.#liveText) for (const row of this.#liveText.privacyRows(ownerId)) rows.push(row);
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
    if (this.#liveText) for (const row of this.#liveText.removeOwner(ownerId)) {
      this.#liveAssets.delete(row.id);
      removed.push(row);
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
    if (!boundAudience(audience)) return respond([], []);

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

    // Only the owner of the asked handle matches it exactly. Two visible claims to
    // one handle mean that a row is out of date, so then neither is the owner.
    const asked = askedHandle(query);
    const claims = asked === null ? [] : eligible.filter(item => item.doc.handle === asked);
    const handleOwner = claims.length === 1 ? claims[0] : undefined;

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
      // A display name that copies a handle is words, never an exact match.
      const exact = doc.handle === undefined ? exactName : item === handleOwner;
      const components: SearchComponents = {
        verifiedMatch, exactAddress, textMatch: exact ? 3 : allExact ? 2 : prefix ? 1 : 0,
        recency: doc.observedAt, barkLaunched: doc.barkLaunched,
      };
      return {
        id: key, kind: doc.kind, subjectId: doc.id, title: doc.title,
        ...(doc.handle === undefined ? {} : { handle: doc.handle }),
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
            (item === handleOwner ||
             (foldedName !== "" && item.names.has(foldedName)) ||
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

  /** Every row this audience may see, under the checks and the order of `search`. */
  private browse(audience: SearchAudience): Ranked[] {
    if (!boundAudience(audience)) return [];
    return [...this.#documents.values()].filter(({ doc }) => this.subjectActive(doc.ownerId) && canSearch(doc, audience))
      .map(({ doc }) => ({ id: position(doc.kind, doc.id), subjectId: doc.id, components: {
        verifiedMatch: false, exactAddress: false, textMatch: 0 as const, recency: doc.observedAt, barkLaunched: doc.barkLaunched } }))
      .sort(compareHits);
  }

  private liveText(): SearchIndex {
    if (this.#liveText === undefined) {
      const text = new SearchIndex();
      if (this.#privacy !== undefined) text.bindPrivacy(this.#privacy);
      this.#liveText = text;
    }
    return this.#liveText;
  }

  /** Take what a trusted host read about devnet or localnet assets. One bad
   * row is reported and does not stop the others. An observation that may not be
   * shown always withdraws the asset; it then needs a newer slot to come back.
   * An asset missing from a batch is left alone: it goes stale, not away. */
  observeLiveAssets(batch: readonly LiveAssetObservation[]): LiveAssetIntake {
    if (!Array.isArray(batch) || batch.length > MAX_LIVE_ASSET_BATCH) throw new RangeError("invalid live asset batch");
    const text = this.liveText();
    const refused: { index: number; reason: LiveAssetRefusal }[] = [];
    let indexed = 0, withheld = 0, superseded = 0;
    for (let index = 0; index < batch.length; index++) {
      const reading = readLiveAsset(batch[index]!);
      const prior = reading.id === null ? undefined : this.#liveAssets.get(reading.id);
      if (reading.asset === null) {
        // As in upsert: a malformed update cannot leave stale content searchable.
        if (reading.id !== null && prior !== undefined) {
          text.remove("token", reading.id);
          this.#liveAssets.set(reading.id, { slot: prior.slot, asset: null });
        }
        refused.push({ index, reason: reading.reason });
        continue;
      }
      const { id, asset } = reading;
      const doc = liveAssetDocument(asset);
      const shown = asset.state === "visible" && asset.visibility !== "private" && asset.visibility !== "unknown" &&
        this.subjectActive(asset.ownerId) && searchDocumentAllows(doc);
      if (shown && !reading.finalized) {
        refused.push({ index, reason: "commitment" });
      } else if (prior === undefined && this.#liveAssets.size >= MAX_LIVE_ASSETS) {
        refused.push({ index, reason: "full" });
      } else if (!shown) {
        text.remove("token", id);
        this.#liveAssets.set(id, { slot: Math.max(asset.slot, prior?.slot ?? 0), asset: null });
        withheld++;
      } else if (prior !== undefined && (asset.slot < prior.slot || (prior.asset === null && asset.slot === prior.slot))) {
        superseded++;
      } else {
        const old = prior?.asset;
        if (!old || old.name.value !== asset.name.value || old.symbol.value !== asset.symbol.value ||
            old.origin !== asset.origin || old.ownerId !== asset.ownerId || old.visibility !== asset.visibility) text.upsert(doc);
        this.#liveAssets.set(id, { slot: asset.slot, asset: old ? withLatestFacts(old, asset) : asset });
        indexed++;
      }
    }
    return { indexed, withheld, superseded, refused };
  }

  /** The live assets this audience may see, best match first. Null browses all of
   * them. An address matches only the asset with exactly that mint. */
  private liveMatches(input: AssetQuery | null, audience: LiveAssetAudience): readonly LiveAssetMatch[] {
    if (input?.kind === "not-recognised") return [];
    const bound: SearchAudience = {
      viewerId: audience?.viewerId ?? null,
      // A missing audience throws here, and `canSearch` denies on any exception.
      canView: doc => audience.canView(this.#liveAssets.get(doc.id)!.asset!),
    };
    const text = this.liveText();
    const found = input === null ? text.browse(bound)
      : input.kind === "text" ? text.search(input.text, bound).items
      : text.search(input.kind === "mint" ? input.mint : input.address, bound).items.filter(item => item.components.exactAddress);
    return found.map(item => ({ asset: this.#liveAssets.get(item.subjectId)!.asset!, components: item.components }));
  }

  /** Find live assets by name, symbol, exact mint or venue link. Visibility comes
   * first, as in `search`: an asset the viewer may not see changes no result,
   * total or symbol flag. An address finds only the asset with that mint, never
   * one that has the address in its name or symbol. Order: `LIVE_ASSET_ORDER`. */
  searchLiveAssets(query: string, audience: LiveAssetAudience, options: LiveAssetSearchOptions): LiveAssetResponse {
    const checked = liveAssetOptions(options);
    const input = resolveAssetQuery(query);
    const loaded = this.#liveAssets.size > 0;
    const matches = this.liveMatches(input, audience);
    const assets = matches.map(match => match.asset);
    const symbols = new Map<string, number>();
    const keys = assets.map(symbolKey);
    for (const key of keys) if (key !== null) symbols.set(key, (symbols.get(key) ?? 0) + 1);
    return {
      query: input, loaded, total: matches.length,
      items: assets.slice(0, checked.limit).map((asset, i) => {
        const key = keys[i]!;
        return liveAssetHit(asset, matches[i]!.components, key !== null && symbols.get(key)! > 1, checked);
      }),
    };
  }

  /** Browse or search the live assets as a buyer. Filter by tradability, liquidity
   * and risk, then sort and page. Visibility and compliance come first, as in
   * `searchLiveAssets`, so an asset the viewer may not see changes no result,
   * count, flag or cursor. Rules and fields: search-live-market-buyers.ts. */
  searchLiveMarket(request: LiveMarketRequest, audience: LiveAssetAudience, options: LiveMarketOptions): LiveMarketResponse {
    const checked = liveMarketRequest(request, options);
    const input = checked.browse ? null : resolveAssetQuery(checked.query);
    // Read the audience once, so results and cursor belong to the same viewer.
    const viewerId = audience?.viewerId ?? null, canView = audience?.canView;
    const matches = this.liveMatches(input, { viewerId, canView: asset => canView.call(audience, asset) });
    return liveMarketPage(matches, checked, { query: input, viewerId, loaded: this.#liveAssets.size > 0 });
  }

  /** Find the bridge transfers of one signed-in user by provider, asset and status.
   * `read` gives the host's current list for exactly this user. It is called once,
   * and only for a user whom the privacy sidecar allows. The list never enters
   * the index, so no other search can find a transfer. This is the user's private
   * history, not a publication. Rules and fields: own-bridge-transfer-search.ts. */
  searchOwnBridgeTransfers(query: string, viewerId: string | null, read: () => OwnBridgeTransferList,
    options: LiveAssetSearchOptions): OwnBridgeTransferResponse {
    const checked = liveAssetOptions(options);
    const permitted = identity(viewerId) && this.subjectActive(viewerId);
    return ownBridgeTransferAnswer(resolveAssetQuery(query), permitted ? viewerId : null, read, checked);
  }
}
