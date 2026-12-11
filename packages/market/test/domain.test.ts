import test from "node:test";
import assert from "node:assert/strict";
import { InMemoryRepository, type CanonicalTokenId } from "@bark/project";
import { unknown, unavailable, type HolderFact } from "@bark/projection";
import type { Evidence } from "@bark/evidence";
import {
  barkOnlyAdmission, ListingService, ListingConflictError, MarketSearchIndex, MARKET_SORTS,
  holderView, evidenceView, RouteQuoteService, WatchlistStore,
  type AdmissionPolicy, type ListingRecord, type RouteQuoteRequest,
} from "../src/index.js";
import {
  synthetic as fixture, fact, missing, subject, searchDocuments, holderEvent, holderObservation, quoteObservation, tools,
} from "./fixtures/domain.synthetic.js";

function noForbiddenKeys(value: unknown, forbidden = ["safe", "verified", "trusted"]): void {
  if (Array.isArray(value)) value.forEach(item => noForbiddenKeys(item, forbidden));
  else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      assert.ok(!forbidden.includes(key), "forbidden response field " + key);
      noForbiddenKeys(item, forbidden);
    }
  }
}

function noMissingAsZero(entries: readonly Evidence<unknown>[], state: "unknown" | "unavailable"): void {
  for (const entry of entries) {
    assert.equal(entry.state, state);
    assert.equal(entry.value, null);
    assert.deepEqual(entry.coverage, { examined: null, total: null });
  }
}

test("admission requires an observed Bark launch origin; external origin is refused", () => {
  const admitted = barkOnlyAdmission.evaluate(subject({ status: "observed", value: "bark-launched", evidence: fixture.ref }));
  const refused = barkOnlyAdmission.evaluate(subject({ status: "observed", value: "external", evidence: fixture.ref }));
  assert.deepEqual(admitted, { state: "admitted", reason: "bark-origin-observed", evidenceReferences: [fixture.ref] });
  assert.deepEqual(refused, { state: "refused", reason: "external-origin-observed", evidenceReferences: [fixture.ref] });
  noForbiddenKeys(admitted);
  noForbiddenKeys(refused);
});

test("admission conservatively awaits origin when it is unknown or unavailable", () => {
  for (const origin of [{ status: "unknown" }, { status: "unavailable", reason: "fixture source absent" }] as const) {
    assert.deepEqual(barkOnlyAdmission.evaluate(subject(origin)), {
      state: "pending", reason: "origin-not-established", evidenceReferences: [],
    });
  }
});

test("owner-configured admission is injected rather than inferred from ticker or request", () => {
  const configured: AdmissionPolicy = {
    evaluate: input => input.origin.status === "observed"
      ? { state: "admitted", reason: "configured-policy", evidenceReferences: [input.origin.evidence] }
      : { state: "pending", reason: "origin-not-established", evidenceReferences: [] },
  };
  const origin = subject({ status: "observed", value: "external", evidence: fixture.ref });
  const repository = new InMemoryRepository<ListingRecord>(() => fixture.reviewAt);
  assert.equal(new ListingService(repository, configured).review(origin, fixture.actor, fixture.reviewAt).record.status, "listed");
  assert.equal(new ListingService(new InMemoryRepository(() => fixture.reviewAt))
    .review(origin, fixture.actor, fixture.reviewAt).record.status, "refused");
});

test("configured admission cannot omit evidence references when admitting", () => {
  const configured: AdmissionPolicy = { evaluate: () => ({ state: "admitted", reason: "configured-policy", evidenceReferences: [] }) };
  const repository = new InMemoryRepository<ListingRecord>(() => fixture.reviewAt);
  const service = new ListingService(repository, configured);
  assert.throws(() => service.review(subject({ status: "unknown" }), fixture.actor, fixture.reviewAt), /evidence references/);
  assert.equal(service.get(fixture.projectId), null);
  assert.deepEqual(repository.history(fixture.projectId), []);
});

test("listing revisions and delisting append an audit while retaining admission evidence", () => {
  const repository = new InMemoryRepository<ListingRecord>(() => fixture.reviewAt);
  const service = new ListingService(repository);
  const pending = service.review(subject({ status: "unknown" }), fixture.actor, fixture.reviewAt);
  const admitted = service.review(subject({ status: "observed", value: "bark-launched", evidence: fixture.ref }),
    fixture.actor, fixture.secondReviewAt);
  const delisted = service.delist(fixture.projectId, "owner-request", fixture.actor, fixture.delistedAt)!;
  assert.deepEqual(delisted.history, [pending.record, admitted.record, delisted.record]);
  assert.deepEqual(delisted.record.admission, admitted.record.admission);
  assert.deepEqual(delisted.record.audit, {
    action: "delist", actorId: fixture.actor, at: fixture.delistedAt, reason: "owner-request", status: "delisted",
  });
  assert.deepEqual(repository.history(fixture.projectId).map(record => record.version), [1, 2, 3]);
  assert.deepEqual(service.get(fixture.projectId), delisted);
  noForbiddenKeys(delisted);
});

test("delisting is terminal, preserves history, and does not synthesize missing records", () => {
  const repository = new InMemoryRepository<ListingRecord>(() => fixture.reviewAt);
  const service = new ListingService(repository);
  assert.equal(service.delist(fixture.projectId, "owner-request", fixture.actor, fixture.delistedAt), null);
  const input = subject({ status: "observed", value: "bark-launched", evidence: fixture.ref });
  service.review(input, fixture.actor, fixture.reviewAt);
  const history = service.delist(fixture.projectId, "listing-policy", fixture.actor, fixture.delistedAt);
  assert.throws(() => service.delist(fixture.projectId, "listing-policy", fixture.actor, fixture.delistedAt), ListingConflictError);
  assert.throws(() => service.review(input, fixture.actor, fixture.delistedAt), ListingConflictError);
  assert.deepEqual(service.get(fixture.projectId), history);
  assert.equal(repository.get(fixture.projectId)?.version, 2);
});

test("exact address wins over a higher-volume name prefix", () => {
  const result = new MarketSearchIndex(searchDocuments()).search("MintAlpha", "volume");
  assert.equal(result.results[0]?.id, "alpha-project");
  assert.equal(result.results[0]?.match, "exact-address");
  assert.equal(result.results[1]?.id, "bravo-project");
  assert.equal(result.results[1]?.match, "prefix");
  assert.deepEqual(result.rankingInputs, MARKET_SORTS);
  assert.deepEqual(result.ordering, ["exact-address", "selected-data-desc", "prefix", "approximate-prefix", "project-id-asc"]);
  noForbiddenKeys(result);
});

test("ranking is deterministic by each data sort; observed zeros precede missing values", () => {
  const index = new MarketSearchIndex(searchDocuments());
  const expected = {
    recency: ["alpha", "bravo", "charlie", "delta", "end"],
    volume: ["bravo", "charlie", "alpha", "delta", "end"],
    holders: ["charlie", "alpha", "bravo", "delta", "end"],
    graduationProgress: ["charlie", "bravo", "alpha", "delta", "end"],
  };
  for (const sort of MARKET_SORTS) {
    const result = index.search("", sort);
    assert.deepEqual(result.results.map(row => row.id), expected[sort].map(id => id + "-project"));
    assert.equal(result.results[3]?.rankingInputs[sort].state, "observed");
    assert.equal(result.results[3]?.rankingInputs[sort].value, 0);
    const last = result.results[4]!.rankingInputs[sort];
    assert.equal(last.state, sort === "volume" || sort === "graduationProgress" ? "unavailable" : "unknown");
    assert.equal(last.value, null);
    assert.deepEqual(last.coverage, { examined: null, total: null });
  }
});

test("search name, symbol, address and project id prefixes and one-edit typos", () => {
  const index = new MarketSearchIndex(searchDocuments());
  for (const [query, id, match] of [
    [" alpha ", "alpha-project", "prefix"],
    ["chv", "charlie-project", "prefix"],
    ["MintD", "delta-project", "prefix"],
    ["bravo-proj", "bravo-project", "prefix"],
    ["Alpa", "alpha-project", "approximate-prefix"],
    ["Aplha", "alpha-project", "approximate-prefix"],
    ["Alphxa", "alpha-project", "approximate-prefix"],
    ["Alxha", "alpha-project", "approximate-prefix"],
  ] as const) {
    assert.equal(index.search(query).results.find(row => row.id === id)?.match, match, query);
  }
  assert.notEqual(index.search("mintalpha").results.find(row => row.id === "alpha-project")?.match, "exact-address");
});

test("search ties use stable project ids independent of input order", () => {
  const docs = searchDocuments();
  const rows = [
    { ...docs[0]!, id: "z-project" },
    { ...docs[0]!, id: "a-project" },
    { ...docs[0]!, id: "m-project" },
  ];
  for (const sort of MARKET_SORTS) {
    const ordered = new MarketSearchIndex(rows).search("", sort);
    const reversed = new MarketSearchIndex([...rows].reverse()).search("", sort);
    assert.deepEqual(ordered, reversed);
    assert.deepEqual(ordered.results.map(row => row.id), ["a-project", "m-project", "z-project"]);
  }
});

test("search snapshots detach inputs and outputs and never include extraneous ranking data", () => {
  const rows = structuredClone(searchDocuments());
  const input = Object.assign(rows[0]!, { paidPlacement: 100_000 });
  const index = new MarketSearchIndex(rows);
  Object.assign(input, { id: "changed-project" });
  const result = index.search("");
  assert.equal(result.results[0]?.id, "alpha-project");
  assert.ok(!Object.hasOwn(result.results[0]!, "paidPlacement"));
  Object.assign(result.results[0]!, { id: "again" });
  assert.equal(index.search("").results[0]?.id, "alpha-project");
  assert.throws(() => new MarketSearchIndex([input, input]), /duplicate/);
});

test("holder view retains truncated token-account coverage and exact amounts, not owner count", () => {
  const view = holderView(tools, fixture.projectId, holderObservation());
  assert.equal(view.snapshot.state, "observed");
  assert.deepEqual(view.snapshot.coverage, { examined: 2, total: null });
  assert.equal(view.snapshot.value?.truncated, true);
  assert.equal(view.snapshot.value?.population, "token-accounts");
  assert.deepEqual(view.snapshot.value?.accounts.map(account => account.owner), ["SyntheticOwnerA", null]);
  assert.equal(view.snapshot.value?.accounts[0]?.amount, 9_007_199_254_740_993n);
  assert.equal(view.totalSupply.value, 9_007_199_254_741_010n);
  assert.deepEqual(view.supplyCoverage.value, {
    numerator: 9_007_199_254_741_000n, denominator: 9_007_199_254_741_010n,
  });
  assert.equal(view.snapshot.source, holderEvent.source);
  assert.equal(view.snapshot.observedAt, holderEvent.blockTime);
  noMissingAsZero([view.holderCount], "unknown");
  noForbiddenKeys(view);
});

test("unknown or unavailable holder snapshots have no fabricated count or balance", () => {
  const absent = holderView(tools, fixture.projectId, unknown<HolderFact>("confirmed"));
  noMissingAsZero([absent.snapshot, absent.supplyCoverage, absent.totalSupply, absent.holderCount], "unknown");
  const unavailableView = holderView(tools, fixture.projectId, unavailable<HolderFact>(holderEvent, "fixture source unavailable"));
  noMissingAsZero([unavailableView.snapshot, unavailableView.supplyCoverage, unavailableView.totalSupply], "unavailable");
  noMissingAsZero([unavailableView.holderCount], "unknown");
});

test("independent observed owner count including zero is not replaced by account count", () => {
  const count = fact(0);
  const view = holderView(tools, fixture.projectId, unknown<HolderFact>("confirmed"), count);
  assert.deepEqual(view.holderCount, count);
  assert.equal(view.holderCount.value, 0);
  assert.equal(view.snapshot.state, "unknown");
});

test("evidence view distinguishes missing token identity and absent entries from a good empty state", () => {
  for (const state of ["unknown", "unavailable"] as const) {
    const absent = evidenceView(tools, fixture.projectId, missing<CanonicalTokenId>(state), undefined, fixture.asOf);
    assert.deepEqual(absent, { projectId: fixture.projectId, state, coverage: { examined: null, total: null }, bundle: null });
  }
  const address = fact<CanonicalTokenId>({ chain: "simulation", address: "MintAlpha" });
  for (const entries of [undefined, []] as const) {
    const view = evidenceView(tools, fixture.projectId, address, entries, fixture.asOf);
    assert.equal(view.state, "unknown");
    assert.equal(view.bundle?.entries.length, 1);
    noMissingAsZero(view.bundle!.entries, "unknown");
    assert.deepEqual(view.bundle?.grade.dataQuality, { observed: 0, unknown: 1, unavailable: 0 });
    noForbiddenKeys(view);
  }
});

test("evidence view preserves per-observation coverage and data quality without pooled denominators", () => {
  const address = fact<CanonicalTokenId>({ chain: "simulation", address: "MintAlpha" });
  const entries = [fact(0), missing("unavailable"), missing()];
  const view = evidenceView(tools, fixture.projectId, address, entries, fixture.asOf);
  assert.equal(view.state, "observed");
  assert.deepEqual(view.coverage, { examined: null, total: null });
  assert.deepEqual(view.bundle?.entries, entries);
  assert.deepEqual(view.bundle?.grade.dataQuality, { observed: 1, unknown: 1, unavailable: 1 });
  assert.deepEqual(view.bundle?.grade.coverage.map(row => row.counts), [
    fixture.context.coverage, { examined: null, total: null }, { examined: null, total: null },
  ]);
  assert.equal(view.bundle?.grade.freshness[0]?.ageSeconds, 100);
  const unavailableView = evidenceView(tools, fixture.projectId, address, [missing("unavailable")], fixture.asOf);
  assert.equal(unavailableView.state, "unavailable");
  noForbiddenKeys(view);
  noForbiddenKeys(unavailableView);
});

test("route quote preserves venue fee and expiry observations without computing defaults", async () => {
  const report = quoteObservation();
  const inputs: RouteQuoteRequest[] = [];
  const service = new RouteQuoteService({ quote: async request => { inputs.push(request); return report; } }, tools);
  const preview = await service.preview(fixture.request);
  assert.deepEqual(inputs, [fixture.request]);
  assert.equal(preview.kind, "route-quote-preview");
  assert.equal(preview.state, "observed");
  assert.equal(preview.quote.inAmount.value, fixture.request.amount);
  assert.equal(preview.quote.outAmount.value, 876_543_210n);
  assert.equal(preview.quote.priceImpactPct.value, -0.01);
  assert.equal(preview.fees.feeBps.value, 0);
  assert.equal(preview.fees.feeMint.value, fixture.request.inputMint);
  assert.equal(preview.fees.signatureFeeLamports.value, 17n);
  assert.equal(preview.fees.prioritizationFeeLamports.value, 9_007_199_254_740_995n);
  assert.equal(preview.fees.rentFeeLamports.state, "unknown");
  assert.equal(preview.fees.rentFeeLamports.value, null);
  assert.equal(preview.expiry.expiresAt.value, fixture.context.observedAt - 1);
  assert.equal(preview.expiry.lastValidBlockHeight.value, 9_007_199_254_740_999n);
  assert.equal(preview.quote.swapUsdValue.state, "unknown");
  assert.equal(preview.quote.otherAmountThreshold.state, "unknown");
  assert.deepEqual(preview.fees.feeBps.coverage, fixture.context.coverage);
  assert.equal(preview.fees.feeBps.source, fixture.context.source);
  assert.equal(preview.expiry.expiresAt.observedAt, fixture.context.observedAt);
  assert.deepEqual(preview.coverage, { examined: null, total: null });
  noForbiddenKeys(preview, ["safe", "verified", "trusted", "transaction", "creator", "restrictedSupport",
    "creatorBps", "restrictedSupportBps", "totalLamportCost", "signature"]);
});

test("route preview without a provider or reported values remains unknown", async () => {
  const services = [
    new RouteQuoteService(undefined, tools),
    new RouteQuoteService({ quote: async () => ({ state: "unknown" }) }, tools),
  ];
  for (const service of services) {
    const preview = await service.preview(fixture.request);
    assert.equal(preview.state, "unknown");
    noMissingAsZero([...Object.values(preview.quote), ...Object.values(preview.fees), ...Object.values(preview.expiry)], "unknown");
    noForbiddenKeys(preview);
  }
});

test("route preview failures and mismatched request identities remain unavailable", async () => {
  const services = [
    new RouteQuoteService({ quote: async () => { throw new Error("fixture provider detail"); } }, tools),
    new RouteQuoteService({ quote: async () => ({
      state: "observed", context: fixture.context,
      value: { request: { ...fixture.request, outputMint: "DifferentMint" }, quote: { outAmount: 17n } },
    }) }, tools),
    new RouteQuoteService({ quote: async () => ({
      state: "observed", context: fixture.context,
      value: { request: fixture.request, quote: { inAmount: fixture.request.amount - 1n } },
    }) }, tools),
  ];
  for (const service of services) {
    const preview = await service.preview(fixture.request);
    assert.equal(preview.state, "unavailable");
    noMissingAsZero([...Object.values(preview.quote), ...Object.values(preview.fees), ...Object.values(preview.expiry)], "unavailable");
    noForbiddenKeys(preview);
  }
});

test("route preview rejects invalid input and networks before invoking any venue", async () => {
  let calls = 0;
  const service = new RouteQuoteService({ quote: async () => { calls++; return quoteObservation(); } }, tools);
  await assert.rejects(service.preview({ ...fixture.request, network: "mainnet" } as unknown as RouteQuoteRequest), /Invalid route preview request/);
  await assert.rejects(service.preview({ ...fixture.request, amount: 0n }), /Invalid route preview request/);
  await assert.rejects(service.preview({ ...fixture.request, outputMint: fixture.request.inputMint }), /Invalid route preview request/);
  assert.equal(calls, 0);
});

test("watchlists keep data-only references and detached snapshots without relisting a delisted project", () => {
  const repository = new InMemoryRepository<ListingRecord>(() => fixture.reviewAt);
  const listing = new ListingService(repository);
  listing.review(subject({ status: "observed", value: "bark-launched", evidence: fixture.ref }), fixture.actor, fixture.reviewAt);
  const delisted = listing.delist(fixture.projectId, "owner-request", fixture.actor, fixture.delistedAt);
  const watchlists = new WatchlistStore();
  assert.equal(watchlists.get("synthetic-list"), null);
  const ids = [fixture.projectId, "another-project", fixture.projectId];
  const saved = watchlists.set("synthetic-list", ids);
  assert.deepEqual(saved.projectIds, [fixture.projectId, "another-project"]);
  ids.push("new-project");
  Object.assign(saved, { projectIds: ["changed"] });
  assert.deepEqual(watchlists.get("synthetic-list")?.projectIds, [fixture.projectId, "another-project"]);
  watchlists.delete("synthetic-list");
  assert.equal(watchlists.get("synthetic-list"), null);
  assert.deepEqual(listing.get(fixture.projectId), delisted);
  noForbiddenKeys(saved);
});

test("invalid watchlist rows are rejected before changing the stored snapshot", () => {
  const store = new WatchlistStore();
  const id = "synthetic-list";
  const before = store.set(id, ["synthetic-project"]);
  const sparse = new Array<string>(2);
  sparse[1] = "synthetic-other";
  assert.throws(() => store.set(id, sparse), /Invalid watchlist/);
  assert.deepEqual(store.get(id), before);
  assert.throws(() => store.set(id, ["synthetic-other", 1] as unknown as string[]), /Invalid watchlist/);
  assert.deepEqual(store.get(id), before);
  const malformed = { 0: "synthetic-other", length: 1 } as unknown as string[];
  assert.throws(() => store.set(id, malformed), /Invalid watchlist/);
  assert.deepEqual(store.get(id), before);
});
