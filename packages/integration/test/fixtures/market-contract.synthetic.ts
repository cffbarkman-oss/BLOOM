/** Synthetic captured read observations only. No listeners, fetches, transaction
 * operations, live keys, or calculated economic/settlement fields. */
import { hashKey, type ApiKey } from "@bark/auth";
import { createEvidenceBundle, evidence, IntelReader } from "@bark/evidence";
import { InMemoryRepository } from "@bark/project";
import { createVenueRegistry, discover, FixtureReplaySource, projectEvents,
  type FixtureEvent, type FixturePayload } from "@bark/projection";
import { ListingService, MarketService, RouteQuoteService, type ListingRecord,
  type MarketProjectInputs } from "@bark/market";
import { InMemoryIdempotencyStore, type MarketOptions, type IntelOptions } from "@bark/server";
import { eventId } from "@bark/stream";

interface MarketReadCase {
  readonly path: string;
  readonly params?: Record<string, string>;
  readonly query?: Record<string, string | number>;
  readonly token?: string;
}

export function marketFixture(clock: () => number = () => 1_700_000_000): {
  readonly synthetic: true;
  readonly market: MarketOptions;
  readonly intel: IntelOptions;
  readonly cases: MarketReadCase[];
  readonly intelKey: ApiKey;
  readonly intelToken: string;
} {
  const now = clock();
  const observedAt = new Date((now - 10) * 1000).toISOString();
  const projectId = "synthetic-contract-market-project";
  const mint = "synthetic-contract-market-mint";
  const creator = "synthetic-contract-creator";
  const programId = "synthetic-contract-curve";
  const chain = "solana-localnet";
  const amount = 9007199254740993123n;
  const quoteMint = "synthetic-contract-quote-mint";
  const snapshotReference = "synthetic-contract-holder-snapshot";
  const context = { source: "synthetic-contract-market", observedAt: now - 10,
    coverage: { examined: 1, total: null }, confidence: null };
  const fixtureReference = { id: "synthetic-contract-origin", source: context.source, observedAt };
  const tools = { evidence, createEvidenceBundle };
  const observed = <T>(method: string, value: T) => evidence("fact", method, { state: "observed", value }, context);

  function event(slot: number, payload: FixturePayload, id = projectId, token = mint): FixtureEvent {
    const signature = "synthetic-contract-market-event-" + slot;
    const kind = payload.type === "trade" ? "trade" : payload.type === "holders" ? "liquidity" : "launch";
    return {
      synthetic: true, id: eventId(signature, 0, "bark", kind), signature, index: 0, slot,
      blockTime: now - 100 + slot, kind, source: "bark", projectId: id,
      chain, mint: token, programId, commitment: "finalized", observedAt, payload,
    };
  }

  const frozen = {
    synthetic: true,
    events: [
      event(1, { type: "launch", creatorAddress: creator }, "synthetic-contract-prior", "synthetic-contract-prior-mint"),
      event(2, { type: "launch", creatorAddress: creator }),
      event(3, { type: "stage", stage: "published" }),
      event(4, { type: "trade", baseSize: amount, quoteSize: 7n, price: 1.25, side: "buy", quoteMint }),
      event(6, { type: "holders", snapshotReference, accounts: [
        { address: "synthetic-contract-holder-a", amount: amount.toString() },
        { address: "synthetic-contract-holder-b", owner: "synthetic-contract-owner", amount: "7" },
      ], totalSupply: "9007199254740994000" }),
    ],
  } as const;
  const projection = projectEvents(new FixtureReplaySource(frozen.events),
    createVenueRegistry([{ programId, name: "Synthetic curve", role: "curve", accounts: {} }]));

  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => observedAt));
  const origin = { status: "observed", value: "bark-launched", evidence: fixtureReference } as const;
  const inputs = new Map<string, MarketProjectInputs>([[projectId, {
    origin,
    identity: observed("fixture.identity", { name: "Synthetic listed token", symbol: "SYN" }),
    ranking: { holders: observed("fixture.owner-count", 123) },
    chart: observed("fixture.chart", {
      interval: "1m", candles: [{
        time: now - 60, open: 1.25, high: 1.25, low: 1.25, close: 1.25,
        volumeBase: amount, volumeQuote: 7n, trades: 1, quoteMint,
      }],
      markers: [{ time: now - 100, kind: "launch", label: "Synthetic launch record" }],
    }),
    evidence: [observed("fixture.market-field", "Synthetic captured observation")],
  }]]);

  // Canned host-reported/provider-independent quote preview; no price or fee math.
  const quotes = new RouteQuoteService({
    async quote(request) {
      return { state: "observed", context, value: {
        request, quote: {
          inAmount: request.amount, outAmount: amount, slippageBps: 10,
          otherAmountThreshold: 9n, priceImpactPct: 0.1, contextSlot: 5, timeTaken: 0.002,
          swapUsdValue: 1, routePlan: [{ ammKey: "synthetic-contract-venue", label: "Synthetic route",
            inputMint: request.inputMint, outputMint: request.outputMint, inAmount: request.amount,
            outAmount: amount, percent: 100, updateContextSlot: null }],
        },
        fees: { feeBps: 0, feeMint: request.outputMint }, expiry: { lastValidBlockHeight: amount },
      } };
    },
  }, tools);
  const service = new MarketService({ projection, discover, tools, listings, commitment: "finalized", inputs, quotes, clock });
  service.review(projectId, "synthetic-contract-reviewer", observedAt);

  const reader = new IntelReader({ projection, chain, commitment: "finalized", historyMaximum: 3 });
  const intelToken = "bk_synthetic-contract-intel-fixture";
  const intelKey: ApiKey = {
    id: "synthetic-contract-intel-read", prefix: "bk_synthetic", hash: hashKey(intelToken),
    scopes: ["read"], label: "synthetic read fixture", createdAt: now, expiresAt: null,
  };
  const params = { projectId };
  const cases: MarketReadCase[] = [
    { path: "/v1/market/:asset/candles", params: { asset: mint }, query: { chain, interval: "1s", commitment: "finalized", from: now - 97, to: now - 94, limit: 2 } },
    { path: "/market/discovery", query: { limit: 1 } },
    { path: "/market/search", query: { q: mint, sort: "holders" } },
    { path: "/market/projects/:projectId", params },
    { path: "/market/projects/:projectId/holders", params },
    { path: "/market/projects/:projectId/evidence", params },
    { path: "/market/projects/:projectId/quote", params, query: { inputMint: quoteMint, outputMint: mint, amount: "7", network: "simulation" } },
    { path: "/intel/tokens/:mint/evidence", params: { mint }, token: intelToken },
    { path: "/intel/creators/:address/history", params: { address: creator }, query: { limit: 1 }, token: intelToken },
    { path: "/intel/tokens/:mint/holders", params: { mint }, token: intelToken },
  ];
  return {
    synthetic: true, market: { service, idempotency: new InMemoryIdempotencyStore() },
    intel: { reader }, cases, intelKey, intelToken,
  };
}
