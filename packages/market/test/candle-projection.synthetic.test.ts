import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "@bark/project";
import { createProgramRegistry, discover, emptyPipelineState, FixtureReplaySource, projectEvents,
  ProjectionPipelineFeed, type FixtureEvent, type PipelineState, type PipelineStore } from "@bark/projection";
import { DISPLAY_ONLY, ListingService, ListingWorkflow, MarketService, type ListingRecord,
  type ListingRequest, type MarketCandleQuery, type MarketProjectInputs } from "../src/index.js";
import { at, event, events, fixture, originReference, registry, seconds, tools } from "./fixtures/service.synthetic.js";

const SYNTHETIC = true;
const asset = {chain: "solana-localnet", address: "mint-alpha"};
const origin = {status: "observed", value: "bark-launched", evidence: originReference} as const;
const inputs: ReadonlyMap<string, MarketProjectInputs> = new Map([["alpha", {origin}]]);
const request: MarketCandleQuery = {interval: "1s", commitment: "confirmed", from: seconds + 1, to: seconds + 4};

test("candles and 24h statistics use only the requested chain and commitment and current listing", () => {
  const confirmed: FixtureEvent = {...event("alpha", 2, {type: "trade", baseSize: 4n,
    quoteSize: 10n, price: 123, quoteMint: "synthetic-quote"}), transactionIndex: 2, synthetic: SYNTHETIC};
  const finalized: FixtureEvent = {...confirmed, commitment:"finalized", payload: {type:"trade",
    baseSize: 100n, quoteSize: 1n, quoteMint:"synthetic-quote"}};
  const noTrade = event("delta", 3, {type:"stage", stage:"published"});
  const projection = projectEvents(new FixtureReplaySource([confirmed, finalized, noTrade]), registry);
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
  const service = new MarketService({projection, discover, commitment:"confirmed", tools, listings,
    inputs:new Map([...inputs, ["delta", {origin}]])});
  assert.equal(service.candles(asset, request), null, "no listing yet");
  service.review("alpha", "synthetic-admin", at);
  service.review("delta", "synthetic-admin", at);
  const result = service.candles(asset, request)!;
  assert.equal(result.synthetic, true);
  assert.equal(result.disclosure, DISPLAY_ONLY);
  assert.deepEqual(result.candles.map(c => c.status), ["no-observations", "observed", "no-observations"]);
  assert.equal(result.candles[0]!.volumeBase, null);
  assert.equal(result.candles[1]!.open, "2.5", "old float price is not used");
  assert.equal(result.candles[1]!.finality, "provisional");
  assert.equal(result.stats.volumeBase, 4n);
  assert.equal(result.stats.trades, 1);
  assert.equal(result.stats.usd, "unavailable");
  assert.deepEqual(result.stats.asset, asset);
  assert.equal(result.stats.to, request.to);
  const stable = service.candles(asset, {...request, commitment:"finalized"})!;
  assert.equal(stable.candles[1]!.open, "0.01");
  assert.equal(stable.candles[1]!.finality, "finalized");
  assert.equal(stable.stats.volumeBase, 100n);
  assert.equal(service.candles({...asset, chain:"solana-devnet"}, request), null);
  const delta = {...asset, address:"mint-delta"};
  assert.equal(service.candles(delta, {...request, commitment:"finalized"}), null, "no track fallback");
  const noObservations = service.candles(delta, request)!;
  assert.ok(noObservations.candles.every(c => c.status === "no-observations" && c.open === null));
  assert.equal(noObservations.stats.coverage, "unknown");
  assert.equal(noObservations.stats.volumeBase, null);
  // A mutable result is isolated from the cached series, and the cache never
  // grants read visibility after delisting.
  Object.assign(result.candles[1]!, {open:"999"});
  assert.equal(service.candles(asset, request)?.candles[1]?.open, "2.5");
  service.delist("alpha", "administrative", "synthetic-admin", at);
  assert.equal(service.candles(asset, request), null);
  assert.equal(service.candles(asset, {...request, commitment:"finalized"}), null);
  assert.ok(service.project("alpha")?.history.value?.length);
});

test("listing workflow removal hides both previously cached projection tracks", () => {
  const {listings} = fixture();
  const finalized: FixtureEvent = {...events[1]!, commitment:"finalized"};
  const projection = projectEvents(new FixtureReplaySource([...events, finalized]), registry);
  const workflow = new ListingWorkflow(new InMemoryRepository<ListingRequest>(() => at), {
    synthetic: true, assetOf: id => id === "alpha" ? {asset, origin} : null,
    legacyListing: id => listings.get(id), independentReviewer: () => false,
  });
  const submission = {id:"synthetic-candle-listing", projectId:"alpha", asset, evidenceRefs:[originReference.id]};
  workflow.submit(submission, "requester", at);
  const service = new MarketService({projection, discover, commitment:"confirmed", tools, listings, inputs, workflow});
  assert.equal(service.candles(asset, request), null);
  const time = (offset: number) => new Date(Date.parse(at) + offset * 1000).toISOString();
  workflow.startReview(submission.id, "reviewer", time(1));
  workflow.decide(submission.id, "reviewer", time(2));
  listings.review({projectId:"alpha", origin}, "legacy-admin", time(3));
  const result = service.candles(asset, request)!;
  assert.equal(result.candles[1]?.priceStatus, "unknown-denomination");
  assert.equal(result.candles[1]?.volumeBase, 9_007_199_254_740_993n);
  assert.equal(service.candles(asset, {...request, commitment:"finalized"})?.candles[1]?.finality, "finalized");
  workflow.remove(submission.id, "listing-policy", "reviewer", time(4));
  assert.equal(service.candles(asset, request), null);
  assert.equal(service.candles(asset, {...request, commitment:"finalized"}), null);
  assert.ok(service.project("alpha")?.history.value?.length);
});

class MemoryPipelineStore implements PipelineStore {
  state = emptyPipelineState();
  load(): PipelineState { return structuredClone(this.state); }
  save(state: PipelineState): void { this.state = structuredClone(state); }
}

test("market caches rebuild on full feed replacement, including very late and removed observations", () => {
  const programs = createProgramRegistry();
  const programId = [...programs.values()].find(row => row.venue === "pumpfun")!.programId;
  const trade = (slot: number, baseSize: bigint): FixtureEvent =>
    ({...event("alpha", slot, {type:"trade", baseSize, quoteSize:2n, quoteMint:"synthetic-quote"}),
      programId, source:"pumpfun"});
  const store = new MemoryPipelineStore();
  const feed = new ProjectionPipelineFeed(store, programs);
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
  const service = new MarketService({pipeline:feed, commitment:"confirmed", tools, listings, inputs});
  const range = {sourceId:"synthetic-candle-replay", from:1, to:1000};
  const lateRequest = {...request, from:seconds + 1000, to:seconds + 1001};
  feed.run(new FixtureReplaySource([trade(1000, 12n)]), range);
  service.review("alpha", "synthetic-admin", at);
  assert.equal(service.candles(asset, lateRequest)?.stats.volumeBase, 12n);
  feed.run(new FixtureReplaySource([trade(1, 5n)]), range);
  assert.equal(service.candles(asset, request)?.stats.volumeBase, 5n);
  assert.equal(service.candles(asset, lateRequest)?.stats.volumeBase, 17n);
  // Replace the local synthetic snapshot; do not retain a removed occurrence.
  store.state = emptyPipelineState();
  feed.run(new FixtureReplaySource([trade(1, 5n)]), range);
  const replacement = service.candles(asset, lateRequest)!;
  assert.equal(replacement.candles[0]?.status, "no-observations");
  assert.equal(replacement.stats.volumeBase, 5n);
  service.close();
});
