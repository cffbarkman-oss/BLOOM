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

export type LiveQuoteRequest = {readonly projectId: string; readonly inputMint: string; readonly outputMint: string; readonly amount: string};
export type LiveReads = {
  readonly search: (query: string) => Promise<MarketSearch>;
  readonly project: (projectId: string) => Promise<MarketProject>;
  readonly token: (mint: string) => Promise<LegacyTokenPage>;
  readonly quote: (request: LiveQuoteRequest) => Promise<MarketQuote>;
};
export function liveReads(host: string, transport: typeof fetch = fetch): LiveReads {
  // Opened by each read. So a page without a web origin fails only its live reads, not the whole application.
  const client = () => {
    const {origin} = new URL(host);
    return new BarkApiClient(origin, async (input, init) => {
      const url = new URL(String(input));
      if (url.origin !== origin || init?.method !== "GET" || !/^\/(?:market|tokens)\//.test(url.pathname)) throw Error("Unexpected live read");
      const response = await transport(url, {...init, credentials:"omit", cache:"no-store", redirect:"error", referrerPolicy:"no-referrer"});
      // The contract dev server and the fixture preview label every answer. Neither is a live source.
      if (response.headers.has("x-bark-scenario") || (response.headers.get("x-bark-synthetic") ?? "false") !== "false") {
        throw Error("A synthetic answer is not live data");
      }
      return response;
    });
  };
  return {
    search: async query => query === "" ? client().getMarketDiscovery({query:{sort:"recency",limit:LIVE_LIMIT}})
      : client().getMarketSearch({query:{q:query,limit:LIVE_LIMIT}}),
    project: async projectId => client().getMarketProjectsByProjectId({params:{projectId}}),
    token: async mint => client().getTokensByMint({params:{mint}}),
    quote: async ({projectId, ...request}) => client().getMarketProjectsByProjectIdQuote({params:{projectId}, query:{...request, network:"devnet"}}),
  };
}

/** Why a live read gave nothing. It never holds the source's own text. */
export function readFailure(error: unknown): string {
  if (!(error instanceof ApiClientError)) return "This page cannot ask the live source.";
  const kind = error.code;
  // A host without the read answers 404 in its own words.
  if (kind === "invalid-response" && error.status === 404) return "This host does not offer the read.";
  if (kind === "transport-failure") return "The live source did not answer, or its answer was not live data.";
  if (kind === "rate_limited") return "The live source refuses more requests for now. Wait before you try again.";
  if (kind === "not_found") return "The live source has no such record.";
  if (kind === "not_implemented" || kind === "compliance-pending" || kind === "unauthorized") return "This host does not offer the read.";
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
