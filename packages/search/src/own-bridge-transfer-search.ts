/**
 * Search over a signed-in user's own bridge transfers, by provider, asset and status.
 *
 *   const sources = new SearchSources(index, { ...ports, ownBridgeTransfers: viewer => listFor(viewer) });
 *   sources.searchOwnBridgeTransfers("mayan usdc completed", identity, { now, freshnessLimitSeconds: 60 });
 *
 * Each search reads the host's list again, and none of it is kept afterwards. `SearchIndex` checks who asks.
 * This module checks the list and builds the answer. It has no network, clock or stored data.
 *
 * Rules:
 * - Each record names its owner. A record of another user is skipped unread. It changes no result, count or label.
 * - A transfer is found by the words that its result shows. Every query word has to match one of them, or
 *   the start of one. An address finds only a transfer of exactly that asset.
 * - A status counts while its evidence is complete and fresh, or once both chains are final. Otherwise it reads
 *   `unknown`. The label next to it says why, and the last status seen stays visible.
 * - An empty answer means "no such transfer" only with `coverage: "complete"` and `unknownExcluded: 0`.
 * - Fields are copied one by one. No account, transaction, evidence text or unlisted field reaches a result.
 * - Test networks only. A record on another network is left out, which makes the answer `partial`.
 *
 * Not checked here: whether a reading is true. That is the work of the timeline in @bark/lifecycle.
 * Nothing here quotes, signs, cancels or sends. Showing it to users waits for the legal answer on provider
 * terms (BRIDGE2, 24 Dec 2026).
 */
import { marketAge, type MarketAge } from "@bark/market";
import { isMintAddress, type AssetQuery } from "./paste-resolve.js";
import type { LiveAssetSearchOptions, LiveLabel } from "./search-live-assets.js";
import { MAX_TICKER_LENGTH, confusableSkeleton, tokenize, wellFormed } from "./tokenizer.js";

/** Records that one search reads. A longer list is cut here, which makes the answer `partial`. */
export const MAX_OWN_BRIDGE_TRANSFERS = 5_000;

/** The providers in scope (BRIDGE2). */
const PROVIDERS = { "mayan-swift": "Mayan Swift", "debridge-dln": "deBridge DLN" } as const;
const UNKNOWN_PROVIDER = { id: "unknown", name: "Unknown provider" } as const;

/** The test networks of @bark/lifecycle. A mainnet has no entry here. */
const NETWORKS = {
  "solana:devnet": "Solana devnet",
  "solana:testnet": "Solana testnet",
  "solana:localnet": "Solana localnet",
  "eip155:11155111": "Ethereum Sepolia",
  "eip155:97": "BNB Smart Chain testnet",
  "eip155:421614": "Arbitrum Sepolia",
  "eip155:84532": "Base Sepolia",
  "eip155:998": "HyperEVM testnet",
} as const;

/** The statuses of the lifecycle timeline, without its `unknown`. */
const STATUSES = ["awaiting-source", "in-transit", "delivering", "completed", "expired", "refunding", "refunded"] as const;
/** The steps of the lifecycle timeline, in its order. */
const STEPS = ["source", "destination", "expiry", "refund"] as const;
/** Fixed safety wording for an unknown outcome (6 Dec 2026 #7). */
const OUTCOME_UNKNOWN = "Outcome unknown. Don't retry.";

const MAX_UNITS = 2n ** 256n - 1n;
const TRANSFER_ID = /^[0-9A-Za-z_.:-]{1,128}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** A date, a time and a zone. Without a zone, the zone of this machine would decide. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export type OwnBridgeProviderId = keyof typeof PROVIDERS | "unknown";
export type OwnBridgeNetwork = keyof typeof NETWORKS;
export type OwnBridgeStatusWord = typeof STATUSES[number];

/** What is read of an asset in a timeline. */
interface TimelineAsset {
  readonly chain: string;
  readonly assetId: string;
  readonly decimals: number;
}

/** What is read of a `BridgeTimeline` from @bark/lifecycle. Pass the timeline unchanged. */
export interface OwnBridgeTimeline {
  readonly transfer: {
    /** Any other provider than the two in scope is labelled unknown. Its text is never repeated. */
    readonly provider: string;
    readonly transferId: string;
    readonly sent: { readonly asset: TimelineAsset; readonly units: bigint };
    readonly minimumReceived: { readonly asset: TimelineAsset };
  };
  readonly status: string;
  readonly final: boolean;
  readonly steps: readonly {
    readonly step: string;
    readonly status: string;
    readonly evidence: { readonly observedAt: string } | null;
  }[];
}

/** One transfer from the host's own records. */
export interface OwnBridgeTransferRecord {
  /** The Bark user who made the transfer, from Bark's own record and never from a request. */
  readonly ownerId: string;
  /** True for a fixture or a mock. It is shown on the result. */
  readonly synthetic: boolean;
  /** ISO time at which the user started the transfer. Null when it is not known. */
  readonly startedAt: string | null;
  /** Raw token metadata. Null when it is not known. Anyone can copy a symbol, so it identifies nothing. */
  readonly sentSymbol: string | null;
  readonly receivedSymbol: string | null;
  readonly timeline: OwnBridgeTimeline;
}

/** The host's answer for one user. `unknown`: nobody looked. `unavailable`: the read failed. */
export type OwnBridgeTransferList =
  | {
    readonly state: "observed";
    /** ISO time at which the list was read. */
    readonly observedAt: string;
    /** True only when the list holds every transfer of the user. */
    readonly complete: boolean;
    readonly transfers: readonly OwnBridgeTransferRecord[];
  }
  | { readonly state: "unknown" | "unavailable" };

export interface OwnBridgeAsset {
  readonly chain: OwnBridgeNetwork;
  readonly network: string;
  /** The full mint or token contract. Show all of it. EVM addresses are in lower case. */
  readonly assetId: string;
  readonly decimals: number;
  readonly symbol: LiveLabel;
}

export interface OwnBridgeTransferStatus extends MarketAge {
  /** What can be relied on now. */
  readonly value: OwnBridgeStatusWord | "unknown";
  /**
   * - final: both chains are final, so its age no longer matters.
   * - current: all four readings are there and the oldest is fresh.
   * - stale: all four are there, but the oldest is too old.
   * - partial: some readings are missing. `freshness` still tells the age of the others.
   * - unavailable: there is no reading, and at least one attempt failed.
   * - unknown: there is no reading, they settle nothing, or their age is not known.
   */
  readonly reading: "final" | "current" | "stale" | "partial" | "unavailable" | "unknown";
  /** The status that the last complete evidence gave, also when it is too old to rely on. */
  readonly lastObserved: OwnBridgeStatusWord | null;
  /** Show it with an unknown status, so that nobody sends the transfer again. */
  readonly notice: typeof OUTCOME_UNKNOWN | null;
}

export interface OwnBridgeTransferHit {
  readonly synthetic: boolean;
  readonly provider: { readonly id: OwnBridgeProviderId; readonly name: string };
  /** The provider's order id. With the provider, it is what a click opens. */
  readonly transferId: string;
  /** Whole Unix seconds. */
  readonly startedAt: number | null;
  /** What the user sent, in exact base units. */
  readonly sent: OwnBridgeAsset & { readonly units: bigint };
  /** What the order pays out. It does not say that it was paid. */
  readonly receives: OwnBridgeAsset;
  readonly status: OwnBridgeTransferStatus;
  readonly match: "exact-asset" | "words" | "prefix";
}

export interface OwnBridgeTransferResponse {
  /** How the input was read. A link that gives no address finds nothing. */
  readonly query: AssetQuery;
  /**
   * - complete: every own transfer was searched, in a fresh list.
   * - partial: the list is not whole, is too long, or has a record that cannot be read. `age` still counts.
   * - stale: the list is whole but past the limit.
   * - unknown: nobody looked, or the list has no known age.
   * - unavailable: the read failed.
   * - not-permitted: nobody is signed in, or the privacy record forbids it. Nothing was read.
   */
  readonly coverage: "complete" | "partial" | "stale" | "unknown" | "unavailable" | "not-permitted";
  /** The age of the list. Each status has its own. */
  readonly age: MarketAge;
  /** All matches, also those beyond the limit. */
  readonly total: number;
  /** Own transfers that may be meant too. The provider, the status or a symbol is not known, so nobody can tell. */
  readonly unknownExcluded: number;
  /** Exact matches first, then the newest start. */
  readonly items: readonly OwnBridgeTransferHit[];
}

/** One own transfer, with the words that find it. */
interface Candidate {
  readonly hit: Omit<OwnBridgeTransferHit, "match">;
  /** As recorded. It only tells two unknown providers apart and is never shown. */
  readonly recordedProvider: string;
  readonly terms: readonly string[];
  /** The symbols with look-alike letters replaced, as in `SearchIndex`. */
  readonly lookalikes: readonly string[];
}

const PROVIDER_WORDS = tokenize(Object.values(PROVIDERS).join(" "));
const STATUS_WORDS = tokenize(STATUSES.join(" "));
const MATCH_ORDER: readonly string[] = ["exact-asset", "words", "prefix"] satisfies OwnBridgeTransferHit["match"][];

const listed = <Key extends string>(table: Readonly<Record<Key, string>>, key: unknown): key is Key =>
  typeof key === "string" && Object.hasOwn(table, key);
const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
/** Larger first, and null after every value. */
const newestFirst = (a: number | null, b: number | null): number => (b ?? -1) - (a ?? -1);
const anyStartsWith = (terms: readonly string[], start: string): boolean => terms.some(term => term.startsWith(start));

/** Whole Unix seconds. Null for anything that is not one exact moment. */
function secondOf(value: unknown): number | null {
  if (typeof value !== "string" || !TIMESTAMP.test(value)) return null;
  const second = Math.floor(Date.parse(value) / 1000);
  return second >= 0 ? second : null;
}

/** The rules for the labels of live assets. A refused symbol does not cost the user the transfer. */
function symbolOf(raw: unknown): LiveLabel {
  if (raw === null || raw === undefined) return { state: "unknown", value: null };
  const withheld: LiveLabel = { state: "withheld", value: null };
  if (typeof raw !== "string" || raw.length > MAX_TICKER_LENGTH || !wellFormed(raw)) return withheld;
  // Chain metadata is padded with NUL characters.
  const value = raw.replace(/\0+$/u, "").trim();
  if (value === "") return { state: "unknown", value: null };
  // A symbol that is an address would read as a second asset next to the real one.
  if (/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value) || !/[^\p{Z}\p{Default_Ignorable_Code_Point}]/u.test(value) ||
      isMintAddress(value) || EVM_ADDRESS.test(value)) return withheld;
  return { state: "observed", value };
}

function assetOf(raw: TimelineAsset, symbol: unknown): OwnBridgeAsset {
  const { chain, assetId, decimals } = raw;
  if (!listed(NETWORKS, chain) || typeof assetId !== "string" ||
      !(chain.startsWith("solana:") ? isMintAddress(assetId) : EVM_ADDRESS.test(assetId)) ||
      !Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw new TypeError("invalid bridge asset");
  return { chain, network: NETWORKS[chain], assetId: chain.startsWith("solana:") ? assetId : assetId.toLowerCase(),
    decimals, symbol: symbolOf(symbol) };
}

function statusOf(status: unknown, final: unknown, steps: unknown, { now, freshnessLimitSeconds }: LiveAssetSearchOptions): OwnBridgeTransferStatus {
  let failed = false;
  const times = STEPS.flatMap((name, at) => {
    const entry = Array.isArray(steps) ? steps[at] as Partial<OwnBridgeTimeline["steps"][number]> | null | undefined : undefined;
    if (entry === undefined || entry === null) return [];
    const { step, status: result, evidence } = entry;
    if (step !== name) return [];
    if (result === "unavailable") failed = true;
    const second = secondOf(evidence?.observedAt);
    return second === null ? [] : [second];
  });
  const whole = times.length === STEPS.length;
  const seen = whole ? STATUSES.find(word => word === status) ?? null : null;
  // A reading from the future has no known age, and an older one may not hide it.
  const counted = times.some(second => second > now) ? Math.max(...times) : Math.min(...times);
  const age = marketAge(times.length === 0 ? null : counted, now, freshnessLimitSeconds);
  const reading = times.length === 0 ? failed ? "unavailable" : "unknown"
    : !whole ? "partial"
    : seen === null ? "unknown"
    : final === true && (seen === "completed" || seen === "refunded") ? "final"
    : age.freshness === "fresh" ? "current" : age.freshness;
  const value = seen !== null && (reading === "final" || reading === "current") ? seen : "unknown";
  return { value, reading, lastObserved: seen, notice: value === "unknown" ? OUTCOME_UNKNOWN : null, ...age };
}

/** Reads every field once. Throws for a record that cannot be shown. */
function candidateOf(raw: OwnBridgeTransferRecord, options: LiveAssetSearchOptions): Candidate {
  const { synthetic, startedAt, sentSymbol, receivedSymbol, timeline: { transfer, status, final, steps } } = raw;
  const { provider, transferId, sent: { asset, units }, minimumReceived } = transfer;
  if (typeof synthetic !== "boolean" || typeof transferId !== "string" || !TRANSFER_ID.test(transferId) ||
      typeof units !== "bigint" || units < 1n || units > MAX_UNITS) throw new TypeError("invalid bridge transfer");
  const hit = {
    synthetic, provider: listed(PROVIDERS, provider) ? { id: provider, name: PROVIDERS[provider] } : { ...UNKNOWN_PROVIDER },
    transferId, startedAt: secondOf(startedAt),
    sent: { ...assetOf(asset, sentSymbol), units }, receives: assetOf(minimumReceived.asset, receivedSymbol),
    status: statusOf(status, final, steps, options),
  };
  const symbols = [hit.sent, hit.receives].flatMap(({ symbol }) => symbol.value ?? []);
  return {
    hit, recordedProvider: typeof provider === "string" ? provider : "",
    terms: [hit.provider.name, hit.sent.network, hit.receives.network, ...symbols,
      hit.status.value, hit.status.reading, hit.status.lastObserved ?? ""].flatMap(tokenize),
    lookalikes: symbols.flatMap(symbol => confusableSkeleton(symbol).split(" ")),
  };
}

/** All four readings are there, whatever they say. */
const isWhole = ({ observedAt, reading }: OwnBridgeTransferStatus): boolean => observedAt !== null && reading !== "partial";

/** The best evidence first: final, then whole, then newest. When a transfer is listed twice, an older or failed
 * reading never replaces a better one. A newer contradiction does replace an older status. */
function bestFirst({ hit: { status: a } }: Candidate, { hit: { status: b } }: Candidate): number {
  return Number(b.reading === "final") - Number(a.reading === "final") ||
    Number(isWhole(b)) - Number(isWhole(a)) || newestFirst(a.observedAt, b.observedAt);
}

const compareIdentity = (a: Candidate, b: Candidate): number =>
  compare(a.hit.transferId, b.hit.transferId) || compare(a.recordedProvider, b.recordedProvider);

/** How a transfer matches the query. `unknown`: it does not, but a fact that is not known may be what the user means. */
type Matcher = (candidate: Candidate) => OwnBridgeTransferHit["match"] | "unknown" | null;

function matcherFor(query: AssetQuery): Matcher {
  if (query.kind === "not-recognised") return () => null;
  const address = query.kind === "mint" ? query.mint : query.kind === "pair-or-mint" ? query.address
    : EVM_ADDRESS.test(query.text) ? query.text.toLowerCase() : null;
  if (address !== null)
    return ({ hit: { sent, receives } }) => sent.assetId === address || receives.assetId === address ? "exact-asset" : null;
  // The address kinds have ended above.
  const words = tokenize((query as Extract<AssetQuery, { kind: "text" }>).text)
    .map(word => ({ word, skeleton: confusableSkeleton(word) }));
  if (words.length === 0) throw new RangeError("empty search query");
  return ({ hit: { provider, sent, receives, status }, terms, lookalikes }) => {
    if (words.every(({ word }) => terms.includes(word))) return "words";
    const matches = ({ word, skeleton }: typeof words[number]) =>
      anyStartsWith(terms, word) || (skeleton !== "" && anyStartsWith(lookalikes, skeleton));
    if (words.every(matches)) return "prefix";
    const symbolOpen = sent.symbol.state !== "observed" || receives.symbol.state !== "observed";
    return words.every(entry => matches(entry) || symbolOpen ||
      (provider.id === "unknown" && anyStartsWith(PROVIDER_WORDS, entry.word)) ||
      (status.value === "unknown" && anyStartsWith(STATUS_WORDS, entry.word))) ? "unknown" : null;
  };
}

/** The host's list. A failed read and an answer that is no list are both `unavailable`. Its error may hold private details. */
function listOf(read: () => OwnBridgeTransferList) {
  try {
    const list = read();
    const { state } = list;
    if (state === "unknown") return { state } as const;
    if (state === "observed") {
      const { observedAt, complete, transfers } = list;
      if (Array.isArray(transfers)) return { state, observedAt: secondOf(observedAt), complete: complete === true,
        transfers: transfers as readonly OwnBridgeTransferRecord[], length: transfers.length } as const;
    }
  } catch { /* Answered below. */ }
  return { state: "unavailable" } as const;
}

/** Search the list of one user. `viewerId` is null when that user may not search, and then nothing is read. */
export function ownBridgeTransferAnswer(
  query: AssetQuery, viewerId: string | null, read: () => OwnBridgeTransferList, options: Required<LiveAssetSearchOptions>,
): OwnBridgeTransferResponse {
  const { now, freshnessLimitSeconds, limit } = options;
  const matchOf = matcherFor(query);
  const list = viewerId === null ? { state: "not-permitted" } as const : listOf(read);
  if (list.state !== "observed") return { query, coverage: list.state,
    age: marketAge(null, now, freshnessLimitSeconds), total: 0, unknownExcluded: 0, items: [] };

  const { transfers, length } = list;
  let whole = list.complete && length <= MAX_OWN_BRIDGE_TRANSFERS;
  const own: Candidate[] = [];
  for (let at = 0; at < length && at < MAX_OWN_BRIDGE_TRANSFERS; at += 1) {
    try {
      const raw = transfers[at]!, { ownerId } = raw;
      if (ownerId === viewerId) own.push(candidateOf(raw, options));
      // A record without an owner may be the user's own. One that names another user says nothing here.
      else if (typeof ownerId !== "string" || ownerId === "") whole = false;
    } catch { whole = false; }
  }
  own.sort((a, b) => compareIdentity(a, b) || bestFirst(a, b));
  const judged = own.filter((candidate, at) => at === 0 || compareIdentity(own[at - 1]!, candidate) !== 0)
    .map(candidate => ({ hit: candidate.hit, match: matchOf(candidate) }));
  const found = judged.flatMap(({ hit, match }) => match === null || match === "unknown" ? [] : [{ ...hit, match }])
    .sort((a, b) => MATCH_ORDER.indexOf(a.match) - MATCH_ORDER.indexOf(b.match) || newestFirst(a.startedAt, b.startedAt));
  const age = marketAge(list.observedAt, now, freshnessLimitSeconds);
  return {
    query, coverage: !whole ? "partial" : age.freshness === "fresh" ? "complete" : age.freshness, age,
    total: found.length, unknownExcluded: judged.filter(({ match }) => match === "unknown").length,
    items: found.slice(0, limit),
  };
}
