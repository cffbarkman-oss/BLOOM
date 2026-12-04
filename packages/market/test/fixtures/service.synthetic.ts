import { createEvidenceBundle, evidence, type Context } from "@bark/evidence";
import { InMemoryRepository } from "@bark/project";
import { createVenueRegistry, discover, FixtureReplaySource, projectEvents, type FixtureEvent, type FixturePayload } from "@bark/projection";
import { ListingService, MarketService, RouteQuoteService, type ListingRecord, type MarketProjectInputs, type ReadOnlyQuoteVenue } from "../../src/index.js";

export const synthetic = true;
export const at = "2026-01-01T00:00:10.000Z";
export const seconds = Date.parse(at) / 1000;
export const context: Context = { source: "synthetic-feed", observedAt: seconds, coverage: { examined: 1, total: null }, confidence: null };
export const tools = { evidence, createEvidenceBundle };
export const registry = createVenueRegistry([{ programId: "synthetic-program", name: "fixture", role: "curve", accounts: {} }]);

export function event(projectId: string, slot: number, payload: FixturePayload, commitment: FixtureEvent["commitment"] = "confirmed"): FixtureEvent {
  const signature = "synthetic-event-" + projectId + "-" + slot;
  return {
    "synthetic": true, id: signature + ":0", signature, index: 0, slot, blockTime: seconds + slot,
    kind: payload.type === "trade" ? "trade" : payload.type === "holders" ? "liquidity" : "launch",
    source: "bark", projectId, mint: "mint-" + projectId, chain: "solana-localnet",
    programId: "synthetic-program", commitment, observedAt: new Date((seconds + slot) * 1000).toISOString(), payload,
  };
}
export const events: readonly FixtureEvent[] = [
  event("alpha", 1, { type: "stage", stage: "published" }),
  event("alpha", 2, { type: "trade", baseSize: 9007199254740993n, quoteSize: 42n, side: "buy" }),
  event("alpha", 3, { type: "holders", snapshotReference: "synthetic-holder-1", accounts: [{ address: "account-alpha", amount: "4" }], totalSupply: "10" }),
  event("beta", 4, { type: "stage", stage: "published" }),
  event("gamma", 5, { type: "stage", stage: "published" }),
  event("delta", 6, { type: "stage", stage: "published" }),
  event("final-only", 7, { type: "stage", stage: "published" }, "finalized"),
];
export const originReference = { id: "synthetic-origin", source: "synthetic-registry", observedAt: at };

export function fixture(venue?: ReadOnlyQuoteVenue) {
  const projection = projectEvents(new FixtureReplaySource(events), registry);
  const repository = new InMemoryRepository<ListingRecord>(() => at);
  const listings = new ListingService(repository);
  const inputs = new Map<string, MarketProjectInputs>([
    ["alpha", {
      origin: { status: "observed", value: "bark-launched", evidence: originReference },
      identity: evidence("fact", "synthetic.identity", { state: "observed", value: { name: "Alpha Art", symbol: "ALPHA" } }, context),
      ranking: { volume: evidence("fact", "synthetic.volume", { state: "observed", value: 0 }, context) },
      priceUsd: evidence("fact", "synthetic.price", { state: "unavailable" }),
      liquidityUsd: evidence("fact", "synthetic.liquidity", { state: "unknown" }),
      evidence: [evidence("fact", "synthetic.snapshot", { state: "observed", value: 0n }, context)],
      chart: evidence("fact", "synthetic.chart", { state: "observed", value: {
        interval: "1m", candles: [{ time: 1767225600, open: 1, high: 1, low: 1, close: 1, volumeBase: 9007199254740993n, volumeQuote: 42n, quoteMint: "synthetic-quote", quoteDecimals: 6, trades: 1 }],
        markers: [{ time: 1767225600, kind: "launch", label: "publication" }],
      } }, context),
    }],
    ["beta", { origin: { status: "observed", value: "external", evidence: originReference } }],
    ["gamma", { origin: { status: "unavailable", reason: "source unavailable" } }],
    ["delta", { origin: { status: "observed", value: "bark-launched", evidence: originReference } }],
  ]);
  const service = new MarketService({ projection, discover, commitment: "confirmed", tools, listings, inputs,
    quotes: new RouteQuoteService(venue, tools) });
  return { service, projection, repository, listings, inputs };
}
export const quoteRequest = { inputMint: "synthetic-input", outputMint: "mint-alpha", amount: 9007199254740993n, network: "simulation" } as const;
