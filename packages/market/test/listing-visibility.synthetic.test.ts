import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "@bark/project";
import { discover, FixtureReplaySource, projectEvents } from "@bark/projection";
import { ListingWorkflow, MarketSearchIndex, MarketSearchStore, MarketService, type ListingRequest, type SearchIndexSnapshot } from "../src/index.js";
import { at, event, fixture, originReference, registry, tools } from "./fixtures/service.synthetic.js";

const asset = { chain: "solana-localnet", address: "mint-alpha" } as const;
const origin = { status: "observed", value: "bark-launched", evidence: originReference } as const;
const time = (offset: number) => new Date(Date.parse(at) + offset * 1000).toISOString();

test("market workflow removal immediately overrides a stale persisted search snapshot and legacy listing", () => {
  const { listings, projection, inputs } = fixture();
  const repo = new InMemoryRepository<ListingRequest>(() => at);
  const workflow = new ListingWorkflow(repo, {
    synthetic: true,
    assetOf: id => id === "alpha" ? { asset, origin } : null,
    legacyListing: id => listings.get(id), independentReviewer: () => false,
  });
  const request = { id: "synthetic-request", projectId: "alpha", asset, evidenceRefs: [originReference.id] };
  workflow.submit(request, "requester", time(1));
  const cache = new InMemoryRepository<SearchIndexSnapshot>(() => at);
  const searchStore = new MarketSearchStore(cache, "synthetic-workflow-market-cache");
  const options = { projection, discover, commitment: "confirmed" as const, tools, listings, inputs, workflow, searchStore };
  const submitted = new MarketService(options);
  assert.equal(submitted.discovery().total, 0, "pending workflow is not admitted");
  workflow.startReview(request.id, "reviewer", time(2));
  assert.equal(submitted.search(asset.address).total, 0);
  workflow.decide(request.id, "reviewer", time(3));
  listings.review({ projectId: "alpha", origin }, "legacy-direct-host", time(3));
  const service = new MarketService(options); // Persist the admitted view.
  assert.equal(service.search(asset.address).results[0]?.match, "exact-address");
  assert.equal(service.project("alpha")?.listing.value?.status, "listed");
  const cacheVersions = cache.history("synthetic-workflow-market-cache").length;
  assert.equal(searchStore.get()?.search("").total, 1);

  workflow.remove(request.id, "listing-policy", "remover", time(4));
  assert.equal(searchStore.get()?.search("").total, 1, "old checkpoint deliberately retained for recovery only");
  assert.equal(service.discovery().total, 0);
  assert.equal(service.search(asset.address).total, 0);
  assert.equal(service.search("alpha").total, 0);
  assert.equal(cache.history("synthetic-workflow-market-cache").length, cacheVersions, "GET does not rewrite stale cache");
  assert.equal(service.project("alpha")?.listing.value?.status, "delisted");
  assert.equal(service.project("alpha")?.listing.value?.delistReason, "listing-policy");
  assert.ok(service.project("alpha")?.history.value?.length, "project history is retained");
  assert.ok(service.project("alpha")?.listing.value?.history.every(entry => !("actorId" in entry)));
  assert.throws(() => service.review("alpha", "legacy-admin", time(5)), { name: "ListingConflictError" });
  assert.throws(() => service.delist("alpha", "administrative", "legacy-admin", time(5)), { name: "ListingConflictError" });
  listings.review({ projectId: "alpha", origin }, "legacy-direct-host", time(5));
  assert.equal(service.discovery().total, 0, "trusted legacy writes cannot restore managed visibility");

  workflow.appeal(request.id, { evidenceRefs: [originReference.id] }, "requester", time(6));
  assert.equal(service.discovery().total, 0);
  assert.equal(service.project("alpha")?.listing.value?.status, "delisted");
  const restarted = new MarketService(options);
  assert.equal(restarted.search(asset.address).total, 0);
  assert.equal(searchStore.get()?.search("").total, 0);
});

test("a replacement source cannot list the same managed asset under a different project", () => {
  const { listings, inputs } = fixture();
  const workflow = new ListingWorkflow(new InMemoryRepository<ListingRequest>(() => at), {
    synthetic: true,
    assetOf: id => id === "alpha" ? { asset, origin } : null,
    legacyListing: id => listings.get(id), independentReviewer: () => false,
  });
  const request = { id: "synthetic-request", projectId: "alpha", asset, evidenceRefs: [originReference.id] };
  workflow.submit(request, "requester", time(1));
  workflow.startReview(request.id, "reviewer", time(2));
  workflow.decide(request.id, "reviewer", time(3));
  workflow.remove(request.id, "administrative", "reviewer", time(4));
  // The existing projection rejects concurrent duplicate mint bindings. A
  // replacement source can still carry a different project for the same mint.
  const alias = "synthetic-alias";
  const projection = projectEvents(new FixtureReplaySource([
    { ...event(alias, 1, { type: "stage", stage: "published" }), mint: asset.address },
  ]), registry);
  listings.review({ projectId: alias, origin }, "legacy-admin", time(5));
  const service = new MarketService({ projection, discover, commitment: "confirmed", tools, listings, inputs, workflow });
  assert.equal(service.project(alias)?.address.value?.address, asset.address);
  assert.equal(service.discovery().total, 0);
  assert.equal(service.search(asset.address).total, 0);
  assert.equal(service.project(alias)?.listing.state, "unknown", "an alias cannot inherit a managed decision");
  assert.throws(() => service.review(alias, "legacy-admin", time(6)), { name: "ListingConflictError" });
});

test("unavailable listing workflow authority cannot return a prior market snapshot", () => {
  const { listings, projection, inputs } = fixture();
  listings.review({ projectId: "alpha", origin }, "legacy-admin", at);
  let unavailable = false;
  const workflow: Pick<ListingWorkflow, "lookup"> = {
    lookup() {
      if (unavailable) throw new Error("Synthetic listing store unavailable");
      return { managed: false, listing: null, visible: true };
    },
  };
  const cache = new MarketSearchStore(new InMemoryRepository<SearchIndexSnapshot>(() => at), "synthetic-workflow-cache");
  const service = new MarketService({ projection, discover, commitment: "confirmed", tools, listings, inputs, workflow, searchStore: cache });
  assert.equal(service.search("alpha").total, 1);
  unavailable = true;
  assert.throws(() => service.search("alpha"), /listing store unavailable/);
  assert.throws(() => service.discovery(), /listing store unavailable/);
  assert.throws(() => service.review("alpha", "legacy-admin", at), /listing store unavailable/);
  assert.equal(cache.get()?.search("alpha").total, 1, "cache remains available only for recovery");
});

test("non-test legacy listing effects and stale market publication refuse Q05, not factual project reads", () => {
  const prior = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const { listings, projection, inputs } = fixture();
    listings.review({ projectId: "alpha", origin }, "legacy-admin", at);
    const cache = new InMemoryRepository<SearchIndexSnapshot>(() => at);
    const searchStore = new MarketSearchStore(cache, "synthetic-q05-cache");
    const options = { projection, discover, commitment: "confirmed" as const, tools, listings, inputs, searchStore };
    const service = new MarketService(options);
    const project = service.project("alpha");
    const listing = listings.get("alpha");
    const cacheVersion = cache.history(searchStore.id).length;
    const snapshot = searchStore.get()!;
    const documents = snapshot.snapshot(searchStore.id).documents;
    assert.equal(service.discovery().total, 1);
    for (const profile of ["devnet", "localnet", "production", "unknown"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.throws(() => listings.review({ projectId: "alpha", origin }, "legacy-admin", at), { code: "compliance-pending" });
      assert.throws(() => listings.delist("alpha", "administrative", "legacy-admin", at), { code: "compliance-pending" });
      assert.throws(() => service.review("alpha", "legacy-admin", at), { code: "compliance-pending" });
      assert.throws(() => service.delist("alpha", "administrative", "legacy-admin", at), { code: "compliance-pending" });
      assert.deepEqual(listings.get("alpha"), listing);
      assert.deepEqual(service.project("alpha"), project);
      assert.throws(() => service.discovery(), { code: "compliance-pending" });
      assert.throws(() => service.search(asset.address), { code: "compliance-pending" });
      assert.throws(() => snapshot.search(""), { code: "compliance-pending" }, "retained local index must not publish stale results");
      assert.throws(() => new MarketSearchIndex(documents), { code: "compliance-pending" });
      assert.throws(() => snapshot.revise(new Set(["alpha"]), []), { code: "compliance-pending" });
      assert.throws(() => snapshot.revise(new Set(["missing"]), []), { code: "compliance-pending" });
      const current = new MarketService(options);
      assert.deepEqual(current.project("alpha"), project);
      assert.throws(() => current.discovery(), { code: "compliance-pending" });
      assert.throws(() => searchStore.get(), { code: "compliance-pending" });
      assert.throws(() => snapshot.snapshot(searchStore.id), { code: "compliance-pending" });
      assert.throws(() => searchStore.rebuild(documents), { code: "compliance-pending" });
      assert.equal(cache.history(searchStore.id).length, cacheVersion, "refusal did not mutate checkpoint");
    }
  } finally {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  }
});
