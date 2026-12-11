/** In-process simulation. All credentials, observations and identifiers are inert fixture data. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { hashKey, KeyStore, type ApiKey, type Scope } from "@bark/auth";
import type { ApiError } from "@bark/api";
import { evidence, createEvidenceBundle } from "@bark/evidence";
import { InMemoryRepository } from "@bark/project";
import { discover, FixtureReplaySource, projectEvents, createVenueRegistry, type FixtureEvent, type FixturePayload } from "@bark/projection";
import { ListingService, MarketService, RouteQuoteService, type ListingRecord, type MarketProjectInputs, type MarketProjectPage, type RouteQuoteRequest } from "@bark/market";
import { FileEventStore } from "@bark/runner";
import { createServer, InMemoryIdempotencyStore, type IdempotencyStore, type MarketOptions } from "../../src/index.js";

export const synthetic = true;
/** A deliberately invalid injected DTO, never a published observation. */
export const disallowedResponse = { "synthetic": true, nested: { verified: "fixture-field" } } as unknown as MarketProjectPage;
export const now = 1_700_000_000;
const at = new Date(now * 1000).toISOString();
export const projectId = "synthetic-bark-project";
export const projectMint = "synthetic-bark-mint";
export const externalId = "synthetic-external-project";
export const externalMint = "synthetic-external-mint";
export const pendingId = "synthetic-pending-project";
export const amount = 9007199254740993123n;
export const adminId = "synthetic-market-admin-a";
export const secondAdminId = "synthetic-market-admin-b";
export const admin = "bk_" + "synthetic-market-admin-a-test-only";
export const secondAdmin = "bk_" + "synthetic-market-admin-b-test-only";
export const read = "bk_" + "synthetic-market-read-test-only";
export const trade = "bk_" + "synthetic-market-trade-test-only";
const reference = { id: "synthetic-origin", source: "fixture-origin", observedAt: at };
const context = { source: "fixture-market", observedAt: now, coverage: { examined: 1, total: 1 }, confidence: null };
const tools = { evidence, createEvidenceBundle };
const programId = "synthetic-market-program";

function event(id: string, mint: string, slot: number, payload: FixturePayload): FixtureEvent {
  const signature = "synthetic-market-event-" + slot;
  return {
    "synthetic": true, id: signature + ":0", signature, index: 0, slot, blockTime: now - 10 + slot,
    kind: payload.type === "trade" ? "trade" : "launch", source: "bark", projectId: id,
    chain: id === externalId ? "solana-devnet" : "solana-localnet",
    mint, programId, commitment: "confirmed", observedAt: at, payload,
  };
}

const fixture = {
  "synthetic": true,
  events: [
    event(projectId, projectMint, 1, { type: "stage", stage: "published" }),
    event(projectId, projectMint, 2, { type: "trade", baseSize: amount, quoteSize: 5n }),
    event(externalId, externalMint, 3, { type: "stage", stage: "published" }),
    event(pendingId, "synthetic-pending-mint", 4, { type: "stage", stage: "published" }),
  ],
} as const;

const inputs = new Map<string, MarketProjectInputs>([
  [projectId, {
    origin: { status: "observed", value: "bark-launched", evidence: reference },
    identity: evidence("fact", "fixture.identity", { state: "observed", value: { name: "Sample Bark Token", symbol: "SBT" } }, context),
  }],
  [externalId, {
    origin: { status: "observed", value: "external", evidence: reference },
    identity: evidence("fact", "fixture.identity", { state: "observed", value: { name: "Sample External", symbol: "EXT" } }, context),
  }],
]);

function record(id: string, credential: string, scope: Scope): ApiKey {
  return { id, prefix: "bk_synthetic", hash: hashKey(credential), scopes: [scope], label: "inert test fixture",
    createdAt: now, expiresAt: null };
}

interface HarnessOptions {
  readonly configured?: boolean;
  readonly quotes?: boolean;
  readonly overrides?: Partial<MarketOptions["service"]>;
  readonly idempotency?: IdempotencyStore;
}

interface RequestOptions {
  readonly method?: "GET" | "POST";
  readonly body?: unknown;
  readonly key?: string;
  readonly token?: string;
  readonly acceptLanguage?: string;
}

export type Wire<T> = T extends bigint ? string : T extends object ? { [K in keyof T]: Wire<T[K]> } : T;
export type ReadResult<K extends Exclude<keyof MarketOptions["service"], "listingWorkflow">> = Wire<NonNullable<Awaited<ReturnType<MarketService[K]>>>>;

export async function startMarket(options: HarnessOptions = {}) {
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
  const projection = projectEvents(new FixtureReplaySource(fixture.events),
    createVenueRegistry([{ programId, name: "Fixture venue", role: "curve", accounts: {} }]));
  const quoteCalls: RouteQuoteRequest[] = [];
  const quotes = options.quotes === false ? undefined : new RouteQuoteService({
    async quote(request) {
      quoteCalls.push(structuredClone(request));
      return { state: "observed", context, value: {
        request, quote: { inAmount: request.amount, outAmount: amount },
        fees: { feeBps: 0, feeMint: request.outputMint }, expiry: { lastValidBlockHeight: amount },
      } };
    },
  }, tools);
  const service = new MarketService({ projection, discover, tools, listings, commitment: "confirmed", inputs, quotes });
  const ports: MarketOptions["service"] = {
    search: service.search.bind(service), discovery: service.discovery.bind(service),
    project: service.project.bind(service), holders: service.holders.bind(service),
    evidence: service.evidence.bind(service), quote: service.quote.bind(service),
    review: service.review.bind(service), delist: service.delist.bind(service), ...options.overrides,
  };
  const dir = mkdtempSync(join(tmpdir(), "bark-market-synthetic-"));
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")), now: () => now,
    keys: new KeyStore([
      record(adminId, admin, "admin"), record(secondAdminId, secondAdmin, "admin"),
      record("synthetic-market-read", read, "read"), record("synthetic-market-trade", trade, "trade"),
    ]),
    ...(options.configured === false ? {} : { market: { service: ports, idempotency: options.idempotency ?? new InMemoryIdempotencyStore() } }),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("synthetic test server not listening");
  const base = "http://127.0.0.1:" + address.port;
  return {
    "synthetic": true, server, base, listings, quoteCalls,
    async close() {
      await new Promise<void>((resolve, reject) => server.close(cause => cause ? reject(cause) : resolve()));
      rmSync(dir, { recursive: true, force: true });
    },
    async request<T = ApiError>(path: string, requestOptions: RequestOptions = {}) {
      const headers = new Headers();
      if (requestOptions.acceptLanguage !== undefined) headers.set("Accept-Language", requestOptions.acceptLanguage);
      if (requestOptions.token !== undefined) headers.set("Authorization", "Bearer " + requestOptions.token);
      if (requestOptions.key !== undefined) headers.set("Idempotency-Key", requestOptions.key);
      let body: string | undefined;
      if (requestOptions.body !== undefined) {
        body = JSON.stringify(requestOptions.body);
        headers.set("Content-Type", "application/json");
      }
      const response = await fetch(base + path, { method: requestOptions.method ?? "GET", headers, body });
      return { status: response.status, headers: response.headers, body: await response.json() as T };
    },
  };
}
