import assert from "node:assert/strict";
import { test } from "node:test";
import { buildEmbed, buildWatchlist, conditionalEvidence, R2_DEFAULT_FLAGS, R2_ROUTES } from "../src/index.js";

test("R2 routes are eleven private GETs with exact scope", () => {
  assert.equal(R2_ROUTES.length, 11);
  for (const route of R2_ROUTES) {
    assert.equal(route.auth, "key");
    assert.equal(route.method, "GET");
    assert.equal(route.r2Scope, route.path.includes("/listing-ops/") ? "admin" : "read");
    assert.equal(route.idempotencyRequired, undefined);
  }
  assert.deepEqual(R2_DEFAULT_FLAGS, { watchlistAlerts: false, embed: false });
});

test("conditional panels cannot turn missing facts into observed zeros", () => {
  const absent = conditionalEvidence(undefined, "fixture.name", String);
  assert.equal(absent.state, "unknown");
  assert.equal(absent.value, null);
  assert.equal(absent.confidence, null);
  const view = buildWatchlist("paper", "partial", null, "unknown");
  assert.equal(view.action, "blocked");
  assert.equal(view.data?.lists, null);
  assert.deepEqual(view.data?.delivery, { status: "frontier-pending", item: "F14" });
  const zero = conditionalEvidence({ state: "observed", value: 0, source: "fixture", observedAt: 0,
    confidence: null, coverage: { examined: 0, total: null }, method: "fixture.count", kind: "fact" },
    "fixture.count", String);
  assert.equal(zero.value, "0");
  assert.equal(zero.observedAt, "0");
  assert.deepEqual(zero.coverage, { examined: "0", total: null });
});

/** An observed synthetic source whose only varying field is its observation time. */
const observedAtTime = <T>(value: T, observedAt: number) => ({ state: "observed" as const, value, source: "fixture",
  observedAt, confidence: null, coverage: { examined: 1, total: 1 }, method: "fixture.time", kind: "fact" });

test("fractional observation times are floored to whole seconds, never dropped or rounded up", () => {
  for (const [observedAt, expected] of [
    [Date.parse("2026-12-28T10:20:30.123Z") / 1000, "1798453230"],
    [Date.parse("2026-12-28T10:20:30.999Z") / 1000, "1798453230"],
    [1798453230.5, "1798453230"], [1798453230, "1798453230"],
    [0.001, "0"], [0.999, "0"], [Number.MIN_VALUE, "0"], [0, "0"], [-0, "0"],
    [Number.MAX_SAFE_INTEGER, "9007199254740991"],
  ] as const) {
    assert.deepEqual(conditionalEvidence(observedAtTime("name", observedAt), "fixture.fallback", value => value), {
      state: "observed", value: "name", source: "fixture", observedAt: expected, confidence: null,
      coverage: { examined: "1", total: "1" }, method: "fixture.time", kind: "fact", modelCard: null,
    }, String(observedAt));
  }
});

test("unusable observation times stay unavailable and never reach the selector", () => {
  // Times in (-1, 0) separate Math.floor from Math.trunc: truncation would publish them as an observation at 0.
  const unusable: readonly unknown[] = [-0.001, -0.5, -0.999, -Number.MIN_VALUE, -1, -1.5, Number.NaN,
    Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2 ** 53, Number.MAX_VALUE,
    null, undefined, "", "1.5", "1798453230", true, 1n, [1.5], { valueOf: () => 1.5 }, new Date(1500), Symbol("time")];
  for (const observedAt of unusable) {
    const select = (): never => assert.fail("a source without a usable time must not be mapped");
    assert.deepEqual(conditionalEvidence(observedAtTime("name", observedAt as number), "fixture.fallback", select), {
      state: "unavailable", value: null, source: null, observedAt: null, confidence: null,
      coverage: { examined: null, total: null }, method: "fixture.fallback", kind: "fact", modelCard: null,
    }, `${typeof observedAt} ${String(observedAt)}`);
  }
});

test("watchlist and embed views carry facts observed at fractional times", () => {
  const time = 1798453230.123;
  const address = { chain: "simulation", address: "synthetic" };
  const identity = conditionalEvidence(observedAtTime(address, time), "fixture.address", value => value);
  const name = conditionalEvidence(observedAtTime("name", time), "fixture.name", value => value);
  const listingStatus = conditionalEvidence(observedAtTime("listed" as const, time), "fixture.listing", value => value);
  const watched = buildWatchlist("paper", "observed", [{ id: "list", coverage: "observed",
    projects: [{ projectId: "project", name, address: identity, listingStatus }] }], "observed").data?.lists?.[0]?.projects[0];
  for (const fact of [watched?.name, watched?.address, watched?.listingStatus]) {
    assert.equal(fact?.state, "observed");
    assert.equal(fact?.observedAt, "1798453230");
  }
  assert.equal(watched?.name.value, "name");

  const chart = conditionalEvidence(observedAtTime({ interval: "1m" as const, candles: [] }, time), "fixture.chart", value => value);
  const embedded = buildEmbed("partial", true, { identity, chart, chartCoverage: "partial" }).data?.observations;
  assert.deepEqual(embedded?.identity.value, address);
  assert.equal(embedded?.identity.observedAt, "1798453230");
  assert.equal(embedded?.chart.state, "observed");
  assert.equal(embedded?.chart.observedAt, "1798453230");
});

test("embed denied policy suppresses even supplied observations", () => {
  const identity = conditionalEvidence(undefined, "fixture.address", () => ({ chain: "simulation", address: "synthetic" }));
  const chart = conditionalEvidence(undefined, "fixture.chart", () => ({ interval: "1m" as const, candles: [] }));
  const view = buildEmbed("observed", false, { identity, chart, chartCoverage: "unknown" });
  assert.equal(view.state, "blocked");
  assert.equal(view.data?.observations, null);
  assert.equal(view.mode, "demo");
  assert.equal(view.action, "blocked");
});

test.todo("TODO(frontier: F14): approved alert rules and delivery");
test.todo("TODO(frontier: F14): approved public embed policy");
