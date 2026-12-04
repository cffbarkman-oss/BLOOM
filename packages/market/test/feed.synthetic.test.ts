import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileRepository, InMemoryRepository } from "@bark/project";
import { createProgramRegistry, emptyPipelineState, FilePipelineStore, FixtureReplaySource, ProjectionPipelineFeed,
  type FixtureEvent, type FixturePayload, type PipelineState, type PipelineStore } from "@bark/projection";
import { ListingService, MarketSearchStore, MarketService, marketAge,
  type ListingRecord, type MarketProjectInputs, type SearchIndexSnapshot } from "../src/index.js";
import { at, context, event, originReference, seconds, tools } from "./fixtures/service.synthetic.js";

const registry = createProgramRegistry();
const pumpProgram = [...registry.values()].find(row => row.venue === "pumpfun")!.programId;
const range = { sourceId: "synthetic-market-feed", from: 1, to: 20 };
const publication = (projectId: string, slot: number, payload: FixturePayload,
  commitment: FixtureEvent["commitment"] = "confirmed"): FixtureEvent => ({
  ...event(projectId, slot, payload, commitment), programId: pumpProgram, source: "pumpfun",
});
const origin = { status: "observed", value: "bark-launched", evidence: originReference } as const;
const actor = "synthetic-admin";
const indexId = "market-confirmed-synthetic";
const inputs: ReadonlyMap<string, MarketProjectInputs> = new Map([["alpha", {
  origin, identity: tools.evidence("fact", "synthetic.identity", { state: "observed", value: { name: "Alpha", symbol: "ALP" } }, context),
}]]);
const initial = [
  publication("alpha", 1, { type: "stage", stage: "published" }),
  publication("alpha", 2, { type: "trade", baseSize: 9_007_199_254_740_993n, quoteSize: 12n }),
  publication("final-only", 4, { type: "stage", stage: "published" }, "finalized"),
  publication("alpha", 5, { type: "stage", stage: "migrating" }, "finalized"),
];
const update = publication("alpha", 9, { type: "trade", baseSize: 11n, quoteSize: 5n });

class MemoryPipelineStore implements PipelineStore {
  state = emptyPipelineState();
  writes = 0;
  failAt: number | undefined;
  load(): PipelineState { return structuredClone(this.state); }
  save(state: PipelineState): void {
    if (++this.writes === this.failAt) throw new Error("Synthetic pipeline interruption");
    this.state = structuredClone(state);
  }
}

test("market automatically consumes durable pipeline snapshots, persists search rebuilds and retains separate listing decisions", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-feed-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pipelineStore = new FilePipelineStore(join(dir, "projection"));
  const listingPath = join(dir, "listing.synthetic.jsonl");
  const searchPath = join(dir, "search.synthetic.jsonl");
  const listings = new ListingService(new FileRepository<ListingRecord>(listingPath, () => at));
  const repository = new FileRepository<SearchIndexSnapshot>(searchPath, () => at);
  const searchStore = new MarketSearchStore(repository, indexId);
  const pipeline = new ProjectionPipelineFeed(pipelineStore, registry);
  let now = seconds + 8;
  let clockCalls = 0;
  const service = new MarketService({ pipeline, commitment: "confirmed", tools, listings, inputs, searchStore,
    clock: () => { clockCalls++; return now; }, freshnessLimitSeconds: 5 });
  t.after(() => service.close());
  assert.equal(service.discovery().state, "unknown");
  pipeline.run(new FixtureReplaySource(initial), range);
  assert.equal(service.project("alpha")?.stage.value, "published");
  assert.equal(service.project("alpha")?.listing.state, "unknown");
  assert.equal(service.project("final-only")?.address.state, "unknown");
  assert.equal(service.project("final-only")?.projectionAge.ageSeconds, null);
  assert.equal(service.discovery().total, 0);
  service.review("alpha", actor, at);
  const beforeRead = clockCalls;
  const listed = service.discovery().results[0]!;
  assert.equal(clockCalls, beforeRead + 1, "one observation clock value for the entire response");
  assert.equal(listed.id, "alpha");
  assert.deepEqual(listed.projectionAge, { observedAt: seconds + 2, asOf: now,
    ageSeconds: 6, limitSeconds: 5, freshness: "stale" });
  assert.equal(listed.fieldAges.rankingInputs.holders.freshness, "unknown");
  assert.equal(listed.fieldAges.name.ageSeconds, 8);
  const before = repository.history(indexId).length;

  now = seconds + 10;
  pipeline.run(new FixtureReplaySource([update, ...initial]), range);
  const fresh = service.search("mint-alpha").results[0]!;
  assert.equal(fresh.match, "exact-address");
  assert.equal(fresh.projectionAge.ageSeconds, 1);
  assert.equal(fresh.projectionAge.freshness, "fresh");
  assert.equal(fresh.fieldAges.stage.ageSeconds, 9);
  assert.equal(fresh.fieldAges.stage.freshness, "stale");
  assert.equal(fresh.rankingInputs.recency.value, seconds + 9);
  assert.equal(service.project("alpha")?.history.value?.[0].value?.baseSize, 9_007_199_254_740_993n);
  assert.equal(repository.history(indexId).length, before + 1);
  const indexed = new MarketSearchStore(new FileRepository<SearchIndexSnapshot>(searchPath, () => at), indexId);
  assert.equal(indexed.get()?.search("mint-alpha").results[0].rankingInputs.recency.value, seconds + 9);

  // Reopening and re-delivering the identical durable projection do not add
  // a revision merely because the host consumes it at a later time.
  const restarted = new MarketService({ pipeline: new ProjectionPipelineFeed(pipelineStore, registry),
    commitment: "confirmed", tools, listings: new ListingService(new FileRepository<ListingRecord>(listingPath, () => at)),
    inputs, searchStore: indexed, clock: () => now, freshnessLimitSeconds: 5 });
  t.after(() => restarted.close());
  assert.deepEqual(restarted.discovery(), service.discovery());
  const reopened = new FileRepository<SearchIndexSnapshot>(searchPath, () => at);
  assert.equal(reopened.history(indexId).length, before + 1);
  pipeline.replay();
  now = seconds + 20;
  assert.equal(service.discovery().results[0].projectionAge.freshness, "stale");
  assert.equal(repository.history(indexId).length, before + 1, "GET and duplicate replay are not new revisions");

  assert.equal(service.delist("alpha", "administrative", actor, at)?.record.status, "delisted");
  assert.equal(searchStore.get()?.search("").total, 0);
  pipeline.replay();
  assert.equal(service.discovery().total, 0);
  assert.equal(service.project("alpha")?.listing.value?.status, "delisted");
  assert.equal(service.project("alpha")?.history.value?.length, 2);
  service.close();
  pipeline.run(new FixtureReplaySource([publication("new-project", 11, { type: "stage", stage: "published" })]), range);
  assert.equal(service.project("new-project"), null);
});

test("projection age is based on the actual observation, not replay time, and future/missing timestamps stay unknown", () => {
  assert.deepEqual(marketAge(seconds, null, 1), {
    observedAt: seconds, asOf: null, ageSeconds: null, freshness: "unknown", limitSeconds: 1,
  });
  assert.equal(marketAge(seconds, seconds + 2, null).ageSeconds, 2);
  assert.equal(marketAge(seconds, seconds + 2, null).freshness, "unknown");
  assert.equal(marketAge(seconds + 1, seconds, 5).ageSeconds, null);
  assert.equal(marketAge(null, seconds, 5).freshness, "unknown");
  assert.equal(marketAge(seconds, seconds, 0).ageSeconds, 0);
  assert.throws(() => marketAge(seconds, seconds, -1), /Invalid marketplace/);
  const pipeline = new ProjectionPipelineFeed(new MemoryPipelineStore(), registry);
  pipeline.run(new FixtureReplaySource(initial), range);
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
  const service = new MarketService({ pipeline, commitment: "confirmed", tools, listings, inputs });
  assert.equal(service.project("alpha")?.projectionAge.ageSeconds, null);
  assert.equal(service.project("alpha")?.projectionAge.observedAt, seconds + 2);
  assert.equal(service.project("alpha")?.projectionAge.freshness, "unknown");
  service.close();
});

test("pipeline feed publishes only successful durable runs; replay and retry retain detached snapshots", () => {
  const store = new MemoryPipelineStore();
  const pipeline = new ProjectionPipelineFeed(store, registry);
  const listed: number[] = [];
  const detachFirst = pipeline.subscribe(result => {
    (result.projection.projects as Map<string, unknown>).clear();
    (result.discovery.confirmed as unknown[]).splice(0);
  });
  const detachSecond = pipeline.subscribe(result => listed.push(result.discovery.confirmed.length));
  assert.deepEqual(listed, [0]);
  store.failAt = 2;
  assert.throws(() => pipeline.run(new FixtureReplaySource(initial), range), /Synthetic pipeline interruption/);
  assert.deepEqual(listed, [0]);
  store.failAt = undefined;
  const result = pipeline.run(new FixtureReplaySource(initial), range);
  assert.equal(result.projection.projects.size, 2);
  assert.deepEqual(listed, [0, 2]);
  detachFirst();
  detachSecond();
  pipeline.replay();
  assert.deepEqual(listed, [0, 2]);
});

test("a subscriber failure is distinct from durable projection failure and does not prevent other subscribers", () => {
  const store = new MemoryPipelineStore();
  const pipeline = new ProjectionPipelineFeed(store, registry);
  let fail = false;
  const detachFirst = pipeline.subscribe(() => {
    if (fail) throw new Error("Synthetic derived read-model error");
  });
  let received = 0;
  const secondListener: Parameters<ProjectionPipelineFeed["subscribe"]>[0] = result => { received = result.records.length; };
  const detachSecond = pipeline.subscribe(secondListener);
  fail = true;
  assert.throws(() => pipeline.run(new FixtureReplaySource(initial), range), /Durable projection available; subscriber update failed/);
  assert.equal(store.state.records.length, initial.length);
  assert.equal(received, initial.length);
  fail = false;
  assert.equal(pipeline.replay().records.length, initial.length);
  detachFirst();
  detachSecond();
  const detachNew = pipeline.subscribe(secondListener);
  detachSecond(); // An old unsubscribe handle cannot remove a newer subscription.
  pipeline.run(new FixtureReplaySource([update]), range);
  assert.equal(received, initial.length + 1);
  detachNew();
});

test("a failed search rebuild does not publish new rows or permit stale indexed visibility", () => {
  class FaultyRepository extends InMemoryRepository<SearchIndexSnapshot> {
    fail = false;
    protected override persist(): void {
      if (this.fail) throw new Error("Synthetic index write interruption");
    }
  }
  const repository = new FaultyRepository(() => at);
  const searchStore = new MarketSearchStore(repository, indexId);
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
  const pipeline = new ProjectionPipelineFeed(new MemoryPipelineStore(), registry);
  const service = new MarketService({ pipeline, commitment: "confirmed", tools, listings, inputs, searchStore });
  pipeline.run(new FixtureReplaySource(initial), range);
  service.review("alpha", actor, at);
  const before = repository.history(indexId);
  repository.fail = true;
  assert.throws(() => pipeline.run(new FixtureReplaySource([update]), range), /subscriber update failed/);
  assert.deepEqual(repository.history(indexId), before);
  assert.equal(service.project("alpha")?.rankingInputs.recency.value, seconds + 2);
  assert.throws(() => service.search("alpha"), /snapshot unavailable/);
  repository.fail = false;
  pipeline.replay();
  assert.equal(service.search("alpha").results[0].rankingInputs.recency.value, seconds + 9);

  repository.fail = true;
  assert.throws(() => service.delist("alpha", "administrative", actor, at), /Synthetic index write interruption/);
  assert.equal(service.project("alpha")?.listing.value?.status, "delisted");
  assert.equal(searchStore.get()?.search("alpha").total, 1, "prior durable checkpoint remains readable for recovery only");
  assert.throws(() => service.discovery(), /snapshot unavailable/);
  repository.fail = false;
  pipeline.replay();
  assert.equal(service.discovery().total, 0);
  assert.equal(searchStore.get()?.search("").total, 0);
  service.close();
});

test("external listing changes cannot leak stale indexed hits; read-only fallback writes no revisions", () => {
  const repository = new InMemoryRepository<SearchIndexSnapshot>(() => at);
  const searchStore = new MarketSearchStore(repository, indexId);
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
  const pipeline = new ProjectionPipelineFeed(new MemoryPipelineStore(), registry);
  const service = new MarketService({ pipeline, commitment: "confirmed", tools, listings, inputs, searchStore });
  pipeline.run(new FixtureReplaySource(initial), range);
  listings.review({ projectId: "alpha", origin }, actor, at);
  const before = repository.history(indexId).length;
  assert.equal(service.discovery().total, 1);
  assert.equal(repository.history(indexId).length, before);
  pipeline.replay();
  assert.equal(repository.history(indexId).length, before + 1);
  assert.equal(searchStore.get()?.search("").total, 1);
  listings.delist("alpha", "administrative", actor, at);
  assert.equal(service.discovery().total, 0);
  assert.equal(repository.history(indexId).length, before + 1);
  service.close();
});
