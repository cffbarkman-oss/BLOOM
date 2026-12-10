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
