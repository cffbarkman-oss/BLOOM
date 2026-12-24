import {
  MAX_ADDRESS_LENGTH, MAX_QUERY_LENGTH, MAX_TICKER_LENGTH, MAX_TITLE_LENGTH,
  confusableSkeleton, tokenize, wellFormed,
} from "./tokenizer.js";

/** Typo-tolerant token lookup by name or symbol, with exact-mint precedence
 * and a symbol check against a caller-supplied reference list.
 *
 * Matching runs on the package's own normalisation: NFKC, case folding and
 * the conservative confusable skeleton of `confusableSkeleton` (Greek and
 * Cyrillic look-alikes, default-ignorable code points). It is not a complete
 * UTS #39 table. For ranking, digit/letter swaps such as `0`/`o` are typos.
 * The reference check folds further: `0`/`o`, `1`/`l`/`I` and `rn`/`m` count
 * as the same symbol there, so `B0NK` copies `BONK`.
 *
 * The caller passes only tokens the viewer may see; visibility, compliance and
 * privacy checks stay with `SearchIndex` and its host. Results are facts about
 * strings. No result is a safety, authenticity or ownership verdict.
 */

/** Typo matching is skipped when the normalised query is longer than this
 * many code points; exact and skeleton matches still apply. */
export const MAX_FUZZY_KEY_LENGTH = 64;
/** Largest edit distance any query may tolerate. */
export const MAX_FUZZY_DISTANCE = 2;
export const MAX_FUZZY_TOKENS = 10_000;
export const MAX_REFERENCE_SYMBOLS = 1_000;
export const DEFAULT_FUZZY_LIMIT = 20;
export const MAX_FUZZY_LIMIT = 100;

export interface FuzzyToken {
  readonly mint: string;
  readonly name: string;
  readonly symbol: string | null;
}

/** One well-known symbol and the mint the caller's list binds it to. The list
 * is caller-supplied evidence (for example a reviewed allowlist); this module
 * ships none. A symbol may name several mints. */
export interface ReferenceSymbol {
  readonly symbol: string;
  readonly mint: string;
}

/** How a token's symbol relates to the reference list.
 * - `unchecked`: no reference list was supplied, so nothing was compared.
 * - `unknown`: the token has no comparable symbol.
 * - `not-listed`: the symbol is not on the list. This is not a safety claim.
 * - `reference`: the symbol is on the list for this very mint.
 * - `impersonation`: the symbol (exactly, through the confusable skeleton, or
 *   through the digit/letter look-alike fold) is on the list for a different
 *   mint.
 */
export type ReferenceCheck =
  | { readonly state: "unchecked" }
  | { readonly state: "unknown" }
  | { readonly state: "not-listed" }
  | { readonly state: "reference"; readonly symbol: string }
  | {
    readonly state: "impersonation";
    /** The reference list's spelling of the copied symbol. */
    readonly symbol: string;
    /** Every mint the list binds that symbol to, sorted. */
    readonly referenceMints: readonly string[];
    /** `exact`: same folded words; `skeleton`: equal only after folding
     * separators and spacing, confusables or digit/letter look-alikes. */
    readonly via: "exact" | "skeleton";
  };

/** Ordinal match classes, strongest first. `exact` ignores case, width and
 * separators; `skeleton` also folds confusables and spaces; `typo` is within
 * the bounded edit distance. */
export type FuzzyMatch = "exact-mint" | "exact" | "skeleton" | "typo";
export type FuzzyField = "mint" | "symbol" | "name";

export interface FuzzyHit {
  readonly mint: string;
  readonly name: string;
  readonly symbol: string | null;
  readonly match: FuzzyMatch;
  readonly field: FuzzyField;
  /** Edit distance of a `typo` match; 0 for every other class. */
  readonly distance: number;
  readonly reference: ReferenceCheck;
}

export interface FuzzyResponse {
  /** True when the query is literally the mint of a supplied token. */
  readonly exactMint: boolean;
  readonly hits: readonly FuzzyHit[];
  /** Matching tokens before the limit. */
  readonly total: number;
}

export interface FuzzyOptions {
  readonly limit?: number;
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const RANKS: Readonly<Record<FuzzyMatch, number>> = { "exact-mint": 4, exact: 3, skeleton: 2, typo: 1 };

const mintText = (value: unknown): value is string => typeof value === "string" &&
  value.length <= MAX_ADDRESS_LENGTH && /^[A-Za-z0-9][A-Za-z0-9:._-]*$/.test(value);
const label = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length <= max && value.trim().length > 0 && wellFormed(value);

/** Normalised comparison key: the confusable skeleton without separators. */
export function fuzzyKey(value: string): string {
  return confusableSkeleton(value).replaceAll(" ", "");
}

/** Edit budget for a normalised query of `length` code points. Short keys
 * get none: one edit away from a 3-letter symbol is a different symbol. */
export function fuzzyBound(length: number): number {
  if (!Number.isSafeInteger(length) || length < 0) throw new RangeError("invalid fuzzy length");
  return length < 4 ? 0 : length < 8 ? 1 : MAX_FUZZY_DISTANCE;
}

/** Code points of well-formed text, counted without splitting it. */
function codePoints(value: string): number {
  let count = value.length;
  // Well-formed text has exactly one high surrogate per two-unit code point.
  for (let i = 0; i < value.length; i++) if ((value.charCodeAt(i) & 0xfc00) === 0xd800) count--;
  return count;
}

/** Optimal-string-alignment distance (insert, delete, substitute, swap two
 * adjacent code points), capped: any distance above `max` returns `max + 1`.
 * Inputs are compared per code point, not per UTF-16 unit. Lengths decide
 * first: a pair too far apart in length is refused before either is split.
 */
export function boundedEditDistance(a: string, b: string, max: number): number {
  if (typeof a !== "string" || typeof b !== "string" || !wellFormed(a) || !wellFormed(b) ||
      !Number.isSafeInteger(max) || max < 0 || max > MAX_FUZZY_DISTANCE) {
    throw new RangeError("invalid edit distance input");
  }
  const from = codePoints(a), to = codePoints(b);
  if (from > MAX_FUZZY_KEY_LENGTH || to > MAX_FUZZY_KEY_LENGTH) throw new RangeError("edit distance input too long");
  return Math.abs(from - to) > max ? max + 1 : cappedDistance([...a], [...b], max);
}

/** The distance table behind `boundedEditDistance`, over code points. The
 * caller checks both lengths and their difference first. */
function cappedDistance(left: readonly string[], right: readonly string[], max: number): number {
  let before: number[] = [];
  let previous = right.map((_, j) => j + 1);
  previous.unshift(0);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    let smallest = i;
    for (let j = 1; j <= right.length; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      let value = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
        value = Math.min(value, before[j - 2]! + 1);
      }
      current.push(value);
      if (value < smallest) smallest = value;
    }
    // Every later row is at least this row's minimum.
    if (smallest > max) return max + 1;
    before = previous;
    previous = current;
  }
  return Math.min(previous[right.length]!, max + 1);
}

interface QueryKeys {
  /** The query as given; only a literal mint matches it. */
  readonly text: string;
  readonly words: string;
  readonly key: string;
  /** The code points of `key`. */
  readonly points: readonly string[];
  readonly bound: number;
}

/** One name or symbol with its comparison forms. A form is null when folding
 * makes it longer than `MAX_TEXT_LENGTH`, and `requireForm` refuses it on use. */
interface FoldedField {
  readonly text: string;
  readonly words: string | null;
  readonly key: string | null;
  /** Code points in `key`. */
  readonly length: number;
}

/** A checked copy of one caller token. It keeps no reference to the input. */
interface FoldedToken {
  readonly mint: string;
  readonly name: FoldedField;
  readonly symbol: FoldedField | null;
}

interface FieldMatch {
  readonly match: FuzzyMatch;
  readonly distance: number;
  readonly field: FuzzyField;
}

const spacedWords = (value: string): string => tokenize(value).join(" ");

/** Fold text that already passed `label`, so that only its folded length can
 * still be refused. A refusal is kept as null rather than thrown: a one-shot
 * search never reads the name of the token whose mint was pasted. */
function foldedForm(fold: (value: string) => string, value: string): string | null {
  try {
    return fold(value);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function foldField(text: string): FoldedField {
  const key = foldedForm(fuzzyKey, text);
  return { text, words: foldedForm(spacedWords, text), key, length: key === null ? 0 : codePoints(key) };
}

function requireForm(form: string | null): string {
  if (form === null) throw new RangeError("invalid search text");
  return form;
}

function fieldMatch(query: QueryKeys, value: FoldedField, field: FuzzyField): FieldMatch | null {
  if (query.words !== "" && requireForm(value.words) === query.words) return { match: "exact", distance: 0, field };
  const key = requireForm(value.key);
  if (key === "") return null;
  if (key === query.key) return { match: "skeleton", distance: 0, field };
  if (query.bound === 0 || value.length > MAX_FUZZY_KEY_LENGTH ||
      Math.abs(query.points.length - value.length) > query.bound) return null;
  const distance = cappedDistance(query.points, [...key], query.bound);
  return distance <= query.bound ? { match: "typo", distance, field } : null;
}

function stronger(a: FieldMatch | null, b: FieldMatch | null): FieldMatch | null {
  if (a === null || b === null) return a ?? b;
  // Ties keep `a`, the symbol: a copied symbol is the sharper signal.
  return RANKS[b.match] > RANKS[a.match] || (b.match === a.match && b.distance < a.distance) ? b : a;
}

interface ReferenceGroup {
  readonly key: string;
  readonly symbol: string;
  readonly words: string[];
  readonly mints: string[];
}

interface ReferenceGroups {
  /** False when the caller supplied no reference at all. */
  readonly checked: boolean;
  /** Groups by `fuzzyKey`. */
  readonly byKey: Record<string, ReferenceGroup | undefined>;
  /** The same groups by `lookalikeKey`, sorted by key; used only when no
   * group has the token's own key. */
  readonly byLookalike: Record<string, ReferenceGroup[] | undefined>;
}

/** Reference-check-only fold applied after `fuzzyKey` (already case folded):
 * the digit/letter look-alikes of UTS #39 that ranking treats as typos. */
function lookalikeKey(key: string): string {
  return key.replaceAll("rn", "m").replace(/[01i]/g, char => char === "0" ? "o" : "l");
}

function referenceGroups(references: readonly ReferenceSymbol[]): ReferenceGroups {
  if (!Array.isArray(references) || references.length > MAX_REFERENCE_SYMBOLS) throw new RangeError("invalid reference list");
  const groups: Record<string, ReferenceGroup | undefined> = Object.create(null);
  for (const reference of references) {
    if (!reference || !label(reference.symbol, MAX_TICKER_LENGTH) || !mintText(reference.mint)) {
      throw new RangeError("invalid reference symbol");
    }
    const key = fuzzyKey(reference.symbol);
    if (key === "") throw new RangeError("invalid reference symbol");
    const group: ReferenceGroup = groups[key] ??= { key, symbol: reference.symbol, words: [], mints: [] };
    const words = spacedWords(reference.symbol);
    if (!group.words.includes(words)) group.words.push(words);
    if (!group.mints.includes(reference.mint)) group.mints.push(reference.mint);
  }
  const byLookalike: Record<string, ReferenceGroup[] | undefined> = Object.create(null);
  for (const key of Object.keys(groups).sort(compare)) {
    const group = groups[key]!;
    group.mints.sort(compare);
    (byLookalike[lookalikeKey(key)] ??= []).push(group);
  }
  return { checked: references.length > 0, byKey: groups, byLookalike };
}

/** Builds a new object, with a new mint list, each time. */
function referenceCheck(token: FoldedToken, groups: ReferenceGroups): ReferenceCheck {
  if (!groups.checked) return { state: "unchecked" };
  const { symbol } = token;
  if (symbol === null) return { state: "unknown" };
  const key = requireForm(symbol.key);
  if (key === "") return { state: "unknown" };
  const group = groups.byKey[key];
  if (group !== undefined) {
    if (group.mints.includes(token.mint)) return { state: "reference", symbol: group.symbol };
    return {
      state: "impersonation", symbol: group.symbol, referenceMints: [...group.mints],
      via: group.words.includes(requireForm(symbol.words)) ? "exact" : "skeleton",
    };
  }
  const alike = groups.byLookalike[lookalikeKey(key)];
  if (alike === undefined) return { state: "not-listed" };
  const own = alike.find(entry => entry.mints.includes(token.mint));
  if (own !== undefined) return { state: "reference", symbol: own.symbol };
  const referenceMints = alike.flatMap(entry => entry.mints).sort(compare)
    .filter((mint, at, sorted) => at === 0 || sorted[at - 1] !== mint);
  return { state: "impersonation", symbol: alike[0]!.symbol, referenceMints, via: "skeleton" };
}

/** Strongest match first; ties put the reference-listed mint first, then a
 * symbol match before a name match, then the mint in code-unit order. */
function compareHits(a: FuzzyHit, b: FuzzyHit): number {
  return RANKS[b.match] - RANKS[a.match] ||
    a.distance - b.distance ||
    Number(b.reference.state === "reference") - Number(a.reference.state === "reference") ||
    Number(a.field !== "symbol") - Number(b.field !== "symbol") ||
    compare(a.mint, b.mint);
}

function requireQuery(query: string): void {
  if (typeof query !== "string" || query.length === 0 || query.length > MAX_QUERY_LENGTH || !wellFormed(query)) {
    throw new RangeError("invalid search query");
  }
}

function pageLimit(limit: number | undefined): number {
  const size = limit ?? DEFAULT_FUZZY_LIMIT;
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_FUZZY_LIMIT) throw new RangeError("invalid fuzzy limit");
  return size;
}

function requireTokenList(tokens: readonly FuzzyToken[]): void {
  if (!Array.isArray(tokens) || tokens.length > MAX_FUZZY_TOKENS) throw new RangeError("invalid token list");
}

function queryKeys(text: string): QueryKeys {
  const key = fuzzyKey(text);
  if (key === "") throw new RangeError("empty search query");
  const points = [...key];
  return {
    text, words: spacedWords(text), key, points,
    bound: points.length > MAX_FUZZY_KEY_LENGTH ? 0 : fuzzyBound(points.length),
  };
}

/** Check, copy and fold `tokens`, handing each one to `visit` before the next
 * is read, so that the first bad token in list order names the error. */
function foldTokens(tokens: readonly FuzzyToken[], visit: (token: FoldedToken) => void): void {
  const seen: Record<string, true | undefined> = Object.create(null);
  for (const token of tokens) {
    if (!token) throw new RangeError("invalid fuzzy token");
    const { mint, name, symbol } = token;
    if (!mintText(mint) || !label(name, MAX_TITLE_LENGTH) || !(symbol === null || label(symbol, MAX_TICKER_LENGTH))) {
      throw new RangeError("invalid fuzzy token");
    }
    if (seen[mint]) throw new RangeError("duplicate token mint");
    seen[mint] = true;
    visit({ mint, name: foldField(name), symbol: symbol === null ? null : foldField(symbol) });
  }
}

/** The hit for one token, or null. It shares nothing with the list. */
function tokenHit(query: QueryKeys, token: FoldedToken, groups: ReferenceGroups): FuzzyHit | null {
  const found: FieldMatch | null = token.mint === query.text
    ? { match: "exact-mint", distance: 0, field: "mint" }
    : stronger(token.symbol === null ? null : fieldMatch(query, token.symbol, "symbol"),
      fieldMatch(query, token.name, "name"));
  if (found === null) return null;
  return {
    mint: token.mint, name: token.name.text, symbol: token.symbol === null ? null : token.symbol.text, ...found,
    reference: referenceCheck(token, groups),
  };
}

function ranked(hits: FuzzyHit[], limit: number): FuzzyResponse {
  hits.sort(compareHits);
  // Mints are unique, so at most one hit has this class. It sorts first.
  return { exactMint: hits[0]?.match === "exact-mint", hits: hits.slice(0, limit), total: hits.length };
}

/** Rank `tokens` against `query`. A query that is literally a token's mint
 * always ranks that token first. Every hit carries its reference check, so a
 * copied symbol is flagged wherever it ranks. An empty reference list leaves
 * every hit `unchecked`, never cleared.
 *
 * Every call checks and folds both lists again. To run several queries over
 * the same lists, use `prepareFuzzyTokens`.
 */
export function fuzzyTokenSearch(
  query: string,
  tokens: readonly FuzzyToken[],
  references: readonly ReferenceSymbol[] = [],
  options: FuzzyOptions = {},
): FuzzyResponse {
  requireQuery(query);
  const limit = pageLimit(options.limit);
  requireTokenList(tokens);
  const groups = referenceGroups(references);
  const keys = queryKeys(query);
  const hits: FuzzyHit[] = [];
  foldTokens(tokens, token => {
    const hit = tokenHit(keys, token, groups);
    if (hit !== null) hits.push(hit);
  });
  return ranked(hits, limit);
}

/** Check, fold and copy both lists once, then answer any number of queries.
 * Each query returns what `fuzzyTokenSearch` returns for the same lists and
 * limit, in new objects the caller may change.
 *
 * Errors differ in when they are reported. `fuzzyTokenSearch` reports them all
 * from its one call. Here a bad token list, reference or token throws while
 * preparing. Only a bad query or limit throws while querying. Preparing
 * folds every name, so a name whose folded form is too long is refused here
 * ("invalid search text"), while `fuzzyTokenSearch` still finds that token by
 * its mint.
 *
 * The prepared list belongs to the caller and is never refreshed. Later
 * changes to the input do not reach it. Prepare again when a token, a
 * reference or what the viewer may see changes.
 */
export function prepareFuzzyTokens(
  tokens: readonly FuzzyToken[],
  references: readonly ReferenceSymbol[] = [],
): (query: string, limit?: number) => FuzzyResponse {
  requireTokenList(tokens);
  const groups = referenceGroups(references);
  const folded: FoldedToken[] = [];
  foldTokens(tokens, token => {
    for (const field of [token.name, token.symbol]) {
      if (field === null) continue;
      requireForm(field.words);
      requireForm(field.key);
    }
    folded.push(token);
  });
  return (query, limit) => {
    requireQuery(query);
    const size = pageLimit(limit);
    const keys = queryKeys(query);
    const hits: FuzzyHit[] = [];
    for (const token of folded) {
      const hit = tokenHit(keys, token, groups);
      if (hit !== null) hits.push(hit);
    }
    return ranked(hits, size);
  };
}
