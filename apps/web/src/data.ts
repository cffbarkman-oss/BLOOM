import { ApiClientError, BarkApiClient, type LaunchpadDiscovery, type LegacyTokenPage, type MarketProject, type MarketQuote,
  type MarketSearch } from "@bark/api-client";
import { neutral } from "./text-screen.js";

const unknown = { state: "unknown", value: null, source: null, observedAt: null, coverage: "unknown" } as const;
const source = "Orchard fixture archive";
const observedAt = "2026-12-03T14:00:00Z";
const observation = { state: "observed", source, observedAt, coverage: "observed" } as const;
const records = [
  ["Orchard Almanac", "direct-pool-created", "unknown"],
  ["Copper Finch", "migrating", "near-graduation"],
  ["Midnight Grove", "abandoned", "unknown"],
  ["Thistle Creek", "failed", "unknown"],
] as const;

export const discoveryFixture = {
  synthetic: true, mode: "demo",
  evidence: { ...observation, coverage: "partial", value: {
    items: records.map(([id, stage, group]) => ({
      id, commitment: "confirmed",
      facts: { stage: { ...observation, value: stage }, tokenId: unknown, curveId: unknown,
        curveProgramId: unknown, poolId: unknown, poolProgramId: unknown, migrationTime: unknown,
        lastObservedActivity: unknown },
      interpretation: { group },
    })),
  } },
} satisfies LaunchpadDiscovery;

// Exercise the actual OpenAPI request and response validators without opening a socket.
export async function readDiscovery(body: unknown = discoveryFixture): Promise<LaunchpadDiscovery> {
  const client = new BarkApiClient("http://fixture.invalid", async (input, init) => {
    const url = new URL(String(input));
    if (init?.method !== "GET" || url.pathname !== "/launchpad/discovery"
      || url.searchParams.get("mode") !== "demo" || url.searchParams.get("commitment") !== "confirmed") {
      throw new Error("Unsupported fixture read");
    }
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  });
  const result = await client.request("GET /launchpad/discovery", { query: { mode: "demo", commitment: "confirmed" } });
  if (result.mode !== "demo" || result.synthetic !== true || (result.evidence.state === "observed"
    && result.evidence.value.items.some(row => row.commitment !== "confirmed"))) throw new Error("Fixture scope mismatch");
  return result;
}

// ---- Live devnet reads ----
// The same client and response validators, with a real transport. Nothing below can return the fixture above.
// A read that fails, or an answer that is not live devnet data, gives an error and never a substitute.

/** The name that @bark/projection gives this network. */
export const DEVNET_CHAIN = "solana-devnet";
/** The most tokens that the market source returns for one search. */
export const LIVE_LIMIT = 50;

/** What one answer of the live list says about the feed behind it. The server decides the state, and nothing here changes it. */
export type LiveFeed = {
  readonly state: "live" | "stale" | "unavailable";
  /** Why it is not live. Null exactly when it is. */
  readonly reason: string | null;
  /** Unix second at which the feed last confirmed the list. Null when unavailable. */
  readonly observedAt: number | null;
  /** The server's clock at the answer, in Unix seconds. */
  readonly asOf: number;
};
/** A list, and the state of its live feed. Without `feed` the state is unknown, which is never the same as live. */
export type LiveSearch = MarketSearch & {readonly feed?: LiveFeed};
export type LiveQuoteRequest = {readonly projectId: string; readonly inputMint: string; readonly outputMint: string; readonly amount: string};
export type LiveReads = {
  /** An empty query reads the live list. A text search has no live form, so it carries no feed state. */
  readonly search: (query: string) => Promise<LiveSearch>;
  readonly project: (projectId: string) => Promise<MarketProject>;
  readonly token: (mint: string) => Promise<LegacyTokenPage>;
  readonly quote: (request: LiveQuoteRequest) => Promise<MarketQuote>;
};

/** The live form of GET /market/discovery (LIVE_MARKET_TYPE in @bark/server). It is the only market read that reports a feed. */
const LIVE_MARKET_TYPE = "application/vnd.bark.live-market+json";
const STALE_REASONS = {
  "feed-stale": "Its source lost touch with the network.", expired: "Its source has not confirmed the list for too long.",
  "clock-mismatch": "Its last confirmation carries a time in the future.", "refresh-failed": "Its newest refresh failed.", "bank-behind": "Its node is behind the network.",
};
const MISSING_REASONS = {
  "feed-unavailable": "The host has no live data now.", "read-failed": "The host could not read it.",
  "nothing-observed": "It has seen no token yet. That does not mean that there are none.",
};
/** Our words for the server's codes. An unknown code still counts, but its text is never shown. */
const inWords = (codes: readonly unknown[], words: Readonly<Record<string, string>>) =>
  codes.map(code => typeof code === "string" && Object.hasOwn(words, code) ? words[code]! : "This page does not know its reason.")
    .filter((text, index, all) => all.indexOf(text) === index).join(" ");
/** A Unix second that a Date can hold. */
const isSecond = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 8_640_000_000_000;
/** A trade may be this far ahead of the answer, because two clocks differ. The server allows its feed the same. Beyond it the age is unknown. */
const CLOCK_TOLERANCE_SECONDS = 5;
const NO_AGE = {observedAt: null, asOf: null, ageSeconds: null, freshness: "unknown", limitSeconds: null};

/**
 * Splits a live answer into its feed state and the list, or gives null for a body that contradicts itself.
 * The list takes the shape of the plain answer, so the client checks every fact against the published schema.
 * The live form has no age limit for a single token: a quiet token is not stale. So its age is given without a verdict.
 */
function readLiveMarket(body: unknown): {readonly feed: LiveFeed; readonly list: unknown} | null {
  const {kind, status, synthetic, network, reason, staleReasons, observedAt, asOf, sort, total, items}: Readonly<Record<string, unknown>> = {...body as object};
  if (synthetic !== false || network !== DEVNET_CHAIN) throw Error("A synthetic answer or another network is not live devnet data");
  if (!isSecond(asOf)) return null;
  const list = {query: "", sort, ordering: ["selected-data-desc", "project-id-asc"], rankingInputs: ["recency"], coverage: {examined: null, total: null}};
  if (kind === "unavailable") return status !== kind ? null : {feed: {state: kind, reason: inWords([reason], MISSING_REASONS), observedAt: null, asOf},
    list: {...list, sort: "recency", total: 0, results: [], state: kind}};
  if (kind !== "snapshot" || !isSecond(observedAt) || !Array.isArray(items) || !Array.isArray(staleReasons)) return null;
  const state = staleReasons.length === 0 ? "live" : "stale";
  if (status !== state) return null;
  return {feed: {state, reason: state === "live" ? null : inWords(staleReasons, STALE_REASONS), observedAt, asOf},
    list: {...list, total, state: "observed", results: items.map(item => {
      const {observedAt: latest, ...facts}: Readonly<Record<string, unknown>> = {...item as object};
      const ageSeconds = typeof latest === "number" && latest <= asOf + CLOCK_TOLERANCE_SECONDS ? Math.max(0, Math.floor(asOf - latest)) : null;
      // The page reads neither the ages of fields nor a token's stream coverage. They stay unknown here.
      return {...facts, match: "browse", projectionAge: {...NO_AGE, observedAt: latest, asOf, ageSeconds},
        fieldAges: {name: NO_AGE, symbol: NO_AGE, address: NO_AGE, stage: NO_AGE, rankingInputs: {recency: NO_AGE, volume: NO_AGE, holders: NO_AGE, graduationProgress: NO_AGE}},
        streamCoverage: {kind: "fact", source: null, observedAt: null, method: "live list", coverage: list.coverage, modelCard: null, state: "unknown", value: null, confidence: null}};
    })}};
}

export function liveReads(host: string, transport: typeof fetch = fetch): LiveReads {
  // Opened by each read. So a page without a web origin fails only its live reads, not the whole application.
  // With `report`, a read asks for the live form first and hands over the feed state that comes with it.
  const client = (report?: (feed: LiveFeed) => void) => {
    const {origin} = new URL(host);
    return new BarkApiClient(origin, async (input, init) => {
      const url = new URL(String(input));
      if (url.origin !== origin || init?.method !== "GET" || !/^\/(?:market|tokens)\//.test(url.pathname)) throw Error("Unexpected live read");
      const headers = new Headers(init.headers);
      if (report) headers.set("accept", LIVE_MARKET_TYPE + ", application/json;q=0.5");
      const response = await transport(url, {...init, headers, credentials:"omit", cache:"no-store", redirect:"error", referrerPolicy:"no-referrer"});
      // The contract dev server and the fixture preview label every answer. Neither is a live source.
      if (response.headers.has("x-bark-scenario") || (response.headers.get("x-bark-synthetic") ?? "false") !== "false") {
        throw Error("A synthetic answer is not live data");
      }
      // An older host does not know the live form and answers in plain JSON. Then there is no report.
      if (!report || response.status !== 200 || response.headers.get("content-type")?.split(";")[0]!.trim().toLowerCase() !== LIVE_MARKET_TYPE) return response;
      const answer = readLiveMarket(await response.json());
      if (answer) report(answer.feed);
      // The client refuses `null`, and it still sees whether the host allowed anyone to store the answer.
      return new Response(JSON.stringify(answer?.list ?? null), {headers: {"content-type": "application/json", "cache-control": response.headers.get("cache-control") ?? ""}});
    });
  };
  return {
    search: async query => {
      if (query !== "") return client().getMarketSearch({query:{q:query,limit:LIVE_LIMIT}});
      let feed: LiveFeed | undefined;
      const found = await client(reported => { feed = reported; }).getMarketDiscovery({query:{sort:"recency",limit:LIVE_LIMIT}});
      return feed ? {...found, feed} : found;
    },
    project: async projectId => client().getMarketProjectsByProjectId({params:{projectId}}),
    token: async mint => client().getTokensByMint({params:{mint}}),
    quote: async ({projectId, ...request}) => client().getMarketProjectsByProjectIdQuote({params:{projectId}, query:{...request, network:"devnet"}}),
  };
}

export const NOT_OFFERED = "This host does not offer the read.";
/** Why a live read gave nothing. It never holds the source's own text. */
export function readFailure(error: unknown): string {
  if (!(error instanceof ApiClientError)) return "This page cannot ask the live source.";
  const kind = error.code;
  // A host without the read answers 404 in its own words.
  if (kind === "invalid-response" && error.status === 404) return NOT_OFFERED;
  if (kind === "transport-failure") return "The live source did not answer, or its answer was not live data.";
  if (kind === "rate_limited") return "The live source refuses more requests for now. Wait before you try again.";
  if (kind === "not_found") return "The live source has no such record.";
  if (kind === "not_implemented" || kind === "compliance-pending" || kind === "unauthorized") return NOT_OFFERED;
  return kind === "invalid-response" ? "The live source gave an answer that failed validation." : "The live source reported an error.";
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Bytes to base58, for public addresses and transaction ids. */
export function base58(bytes: Uint8Array): string {
  let rest = 0n, zeros = "", text = "";
  for (const byte of bytes) {
    rest = rest * 256n + BigInt(byte);
    if (rest === 0n) zeros += "1";
  }
  for (; rest > 0n; rest /= 58n) text = BASE58[Number(rest % 58n)] + text;
  return zeros + text;
}
/** The one base58 spelling of exactly 32 bytes. */
export function isAddress(value: unknown): value is string {
  if (typeof value !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  let rest = 0n;
  for (const digit of value) rest = rest * 58n + BigInt(BASE58.indexOf(digit));
  const lead = /^1*/.exec(value)![0].length;
  return lead + (rest === 0n ? 0 : Math.ceil(rest.toString(16).length / 2)) === 32;
}

type Fact<T> = {readonly state: "observed"; readonly value: T; readonly source: string | null; readonly method: string}
  | {readonly state: "unknown" | "unavailable"; readonly value: null};
/** An observed value, or null. A value is no observation when its own source or method calls it synthetic. */
export function liveValue<T>(fact: Fact<T>): T | null {
  return fact.state === "observed" && !/synthetic|fixture|mock/i.test(fact.source + " " + fact.method) ? fact.value : null;
}
type CreatorText = {readonly text: string | null; readonly missing: "unknown" | "withheld"};
/** Creator text for display. Hidden, listed or overlong wording is withheld whole. */
function creatorText(fact: Fact<string>, longest: number): CreatorText {
  const value = liveValue(fact);
  return value === null ? {text:null, missing:"unknown"} : neutral(value) && value.length <= longest ? {text:value.trim(), missing:"unknown"} : {text:null, missing:"withheld"};
}
/** A token may not carry the name of the asset that pays for it. Its mint address is shown instead. */
const posesAsSol = (text: string) => /^(?:dev(?:net)?)?w?sol(?:ana)?$/.test(text.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase());

export type LiveToken = {
  readonly projectId: string;
  readonly mint: string;
  readonly name: CreatorText;
  readonly symbol: CreatorText;
  readonly listing: string | null;
  readonly stage: string | null;
  readonly commitment: string;
  readonly age: MarketSearch["results"][number]["projectionAge"];
};
/** One market record as a devnet token. Null when it is on another network, synthetic, or has no exact mint. */
export function liveToken(row: Pick<MarketProject, "id" | "name" | "symbol" | "address" | "listing" | "stage" | "commitment" | "projectionAge">): LiveToken | null {
  const address = liveValue(row.address), listing = liveValue(row.listing), stage = liveValue(row.stage);
  if (address === null || address.chain !== DEVNET_CHAIN || !isAddress(address.address) || !row.id.trim()) return null;
  const symbol = creatorText(row.symbol, 32);
  return {projectId:row.id, mint:address.address, name:creatorText(row.name, 64),
    symbol:symbol.text !== null && posesAsSol(symbol.text) ? {text:null, missing:"withheld"} : symbol, listing:listing?.status ?? null,
    stage:neutral(stage) ? stage : null, commitment:row.commitment, age:row.projectionAge};
}

export { amountText, type DisplayAmount } from "./amount.js";
