import { test } from "node:test";
import assert from "node:assert/strict";
import { discover, FixtureReplaySource, projectEvents } from "@bark/projection";
import { discoveryRows, MarketService, type MarketTrade, type RouteQuotePreview, type VenueQuoteReport } from "../src/index.js";
import { at, context, event, fixture, quoteRequest, registry, seconds, tools } from "./fixtures/service.synthetic.js";

type DeepKeys<T> = T extends readonly (infer V)[] ? DeepKeys<V>
  : T extends object ? keyof T | DeepKeys<T[keyof T]> : never;
type NativeCurveFee = "creator" | "restrictedSupport" | "creatorBps" | "restrictedSupportBps";
type ForbiddenField = "safe" | "verified" | "trusted";
type AssertNever<T extends never> = T;
// Compile-time contract: fail the build if any creator or restricted-support
// fee share from @bark/quote or @bark/curve is added to these marketplace types.
type NoNativeShare = AssertNever<Extract<NativeCurveFee, DeepKeys<MarketTrade | RouteQuotePreview | VenueQuoteReport>>>;
type NoVerdictField = AssertNever<Extract<ForbiddenField, DeepKeys<MarketTrade | RouteQuotePreview | VenueQuoteReport>>>;

function assertFields(value: unknown, forbidden = ["safe", "verified", "trusted", "creator", "restrictedSupport", "creatorBps", "restrictedSupportBps"]) {
  if (typeof value !== "object" || value === null) return;
  for (const [key, child] of Object.entries(value)) {
    assert.ok(!forbidden.includes(key), "Unexpected response field: " + key);
    assertFields(child, forbidden);
  }
}
function evidenceShapes(value: unknown): number {
  if (typeof value !== "object" || value === null) return 0;
  let count = 0;
  if ("kind" in value && ["fact", "interpretation", "risk"].includes(String(value.kind)) && "state" in value) {
    assert.ok(["observed", "unknown", "unavailable"].includes(String(value.state)));
    assert.ok("coverage" in value);
    assert.ok("value" in value);
    if (value.state !== "observed") assert.equal(value.value, null);
    count += 1;
  }
  for (const child of Object.values(value)) count += evidenceShapes(child);
  return count;
}

test("real projection discovery pages are reused without truncating at the first 200", () => {
  const rows = Array.from({ length: 201 }, (_, i) => event("project-" + i, i + 1, { type: "stage", stage: "published" }));
  const projection = projectEvents(new FixtureReplaySource(rows), registry);
  const result = discoveryRows(projection, discover, "confirmed");
  assert.equal(result.length, 201);
  assert.equal(new Set(result.map(row => row.id)).size, 201);
});

test("market discovery lists only recorded admitted projects and no origin is inferred from a source name", () => {
  const { service } = fixture();
  assert.deepEqual(service.discovery().results, []);
  assert.equal(service.project("alpha")?.listing.state, "unknown");
  assert.equal(service.review("alpha", "fixture-admin", at)?.record.status, "listed");
  assert.equal(service.review("beta", "fixture-admin", at)?.record.status, "refused");
  assert.equal(service.review("gamma", "fixture-admin", at)?.record.status, "pending");
  assert.equal(service.project("gamma")?.listing.value?.originState, "unavailable");
  assert.equal(service.review("final-only", "fixture-admin", at)?.record.status, "pending");
  assert.equal(service.review("delta", "fixture-admin", at)?.record.status, "listed");
  assert.deepEqual(service.discovery("volume").results.map(r => r.id), ["alpha", "delta"]);
  assert.deepEqual(service.search("mint-alpha").results.map(r => r.id), ["alpha"]);
  assert.equal(service.search("mint-beta").results.some(r => r.id === "beta"), false);
  assert.equal(service.project("final-only")?.address.state, "unknown");
  assert.equal(service.project("unknown-project"), null);
});

test("delisting removes only discovery and search; project, chart, exact history and observations remain", async () => {
  const { service, repository, projection } = fixture();
  const beforeProjection = structuredClone(projection);
  service.review("alpha", "fixture-admin", at);
  const before = service.project("alpha")!;
  const after = service.delist("alpha", "owner-request", "fixture-admin", at)!;
  assert.equal(after.record.status, "delisted");
  assert.equal(after.history.length, 2);
  assert.deepEqual(service.discovery().results, []);
  assert.deepEqual(service.search("ALPHA").results, []);
  const page = service.project("alpha")!;
  assert.equal(page.listing.state === "observed" && page.listing.value.status, "delisted");
  assert.equal(page.listing.state === "observed" && page.listing.value.delistReason, "owner-request");
  assert.deepEqual(page.history, before.history);
  assert.deepEqual(page.chart, before.chart);
  assert.equal(page.chart.state === "observed" && page.chart.value.candles[0]?.quoteMint, "synthetic-quote");
  assert.equal(page.chart.state === "observed" && page.chart.value.candles[0]?.quoteDecimals, 6);
  assert.equal(page.history.state, "observed");
  assert.ok(page.history.state === "observed" && page.history.value[0]?.state === "observed");
  assert.equal(page.history.value[0].value.baseSize, 9007199254740993n);
  assert.equal(page.history.value[0].value.price.state, "unknown");
  assert.equal(service.holders("alpha")?.snapshot.state, "observed");
  assert.equal(service.evidence("alpha", seconds + 10)?.state, "observed");
  assert.equal((await service.quote("alpha", quoteRequest))?.preview?.state, "unknown");
  assert.deepEqual(projection, beforeProjection);
  assert.equal(repository.history("alpha").length, 2);
  assert.throws(() => service.review("alpha", "fixture-admin", at), { name: "ListingConflictError" });
});

test("all market service success views show observation states and coverage and omit approval and curve fee fields", async () => {
  const { service } = fixture();
  const reviewed = service.review("alpha", "fixture-admin", at)!;
  for (const response of [service.discovery(), service.search("alpha"), service.project("alpha"), service.project("delta"),
    service.holders("alpha"), service.holders("delta"), service.evidence("alpha", seconds), service.evidence("delta", seconds),
    await service.quote("alpha", quoteRequest)]) {
    assert.ok(response);
    assertFields(response);
    assert.ok(evidenceShapes(response) > 0, "Expected evidence on response");
  }
  assertFields(reviewed);
  assert.equal(reviewed.state, "observed");
  assert.equal(reviewed.coverage.total, null);
  assert.equal(service.project("alpha")?.priceUsd.state, "unavailable");
  assert.equal(service.project("alpha")?.liquidityUsd.state, "unknown");
  assert.equal(service.project("delta")?.history.state, "unknown");
  assert.equal(service.project("delta")?.chart.state, "unknown");
  assert.equal(service.holders("delta")?.holderCount.state, "unknown");
  assert.equal(service.evidence("delta", seconds)?.bundle?.entries[0]?.state, "unknown");
  const noAddress = await service.quote("final-only", quoteRequest);
  assert.equal(noAddress?.state, "unknown");
  assert.equal(noAddress?.preview, null);
});

test("quote selection is bound to the requested project token and provider sees only quote request fields", async () => {
  let calls = 0;
  const { service } = fixture({ async quote(request) {
    calls++;
    assert.deepEqual(request, quoteRequest);
    return { state: "observed", context, value: {
      request, quote: { inAmount: request.amount, outAmount: 4n },
      fees: { feeBps: 23, signatureFeeLamports: 7n }, expiry: { expiresAt: seconds + 20 },
    } };
  } });
  await assert.rejects(service.quote("beta", quoteRequest), { name: "MarketInputError" });
  await assert.rejects(service.quote("alpha", { ...quoteRequest, network: "devnet" }), { name: "MarketInputError" });
  assert.equal(calls, 0);
  const result = (await service.quote("alpha", quoteRequest))!;
  assertFields(result);
  assert.equal(result.state, "observed");
  assert.equal(result.preview?.fees.feeBps.value, 23);
  assert.equal(result.preview?.fees.signatureFeeLamports.value, 7n);
  assert.equal(result.preview?.fees.rentFeeLamports.state, "unknown");
  assert.equal(result.preview?.expiry.expiresAt.value, seconds + 20);
  assert.equal(calls, 1);
});

test("listing metadata is retained across service snapshots without adding a trading surface", () => {
  const { service, projection, listings, inputs } = fixture();
  service.review("alpha", "fixture-admin", at);
  service.delist("alpha", "administrative", "fixture-admin", at);
  const next = new MarketService({ projection, discover, commitment: "confirmed", tools, listings, inputs });
  assert.equal(next.project("alpha")?.listing.value?.status, "delisted");
  assert.equal(next.discovery().total, 0);
  assert.ok(next.project("alpha")?.history.value?.length);
});
