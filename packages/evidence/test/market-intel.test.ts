import test from "node:test";
import assert from "node:assert/strict";
import {
  adaptTokenRisk, adaptHolderSnapshot, adaptFullHolders, adaptConcentration, adaptBundles,
  adaptFundingClusters, adaptTradeMetrics, adaptLookalikes, adaptSentiment, adaptBeliefSplit, adaptOrigin,
  createEvidenceBundle, renderPlain, serializeBundle, isComplete,
  type Context, type Coverage, type Evidence, type Input, type NonPredictionKind, type Detector,
} from "../src/index.js";
import { marketFixture as f } from "./fixtures/market-intel.synthetic.js";
import { renderFixture } from "./fixtures/render.synthetic.js";

function assertNeutral(entry: Evidence<unknown>): void {
  const bundle = createEvidenceBundle(f.subject, [entry], f.asOf);
  for (const output of [
    JSON.stringify(entry, (_, value) => typeof value === "bigint" ? value.toString() : value),
    renderPlain(bundle), serializeBundle(bundle),
  ]) {
    for (const term of renderFixture.forbidden) {
      assert.ok(!output.toLowerCase().includes(term), "forbidden term in adapter output");
    }
  }
}

function assertPaths<T, R>(
  adapter: (input: Input<T>, context: Context) => Evidence<R>,
  value: T,
  kind: NonPredictionKind,
  method: Detector,
  context = f.context as Context,
  expectedCoverage: Coverage = context.coverage,
): Evidence<R> & { state: "observed" } {
  for (const state of ["unknown", "unavailable"] as const) {
    const result = adapter({ state }, context);
    assert.equal(result.kind, kind);
    assert.equal(result.state, state);
    assert.equal(result.value, null);
    assert.equal(result.confidence, null);
    assert.equal(result.source, context.source);
    assert.equal(result.observedAt, context.observedAt);
    assert.equal(result.method, method);
    assert.deepEqual(result.modelCard?.labels, { total: 282, rug: 213, unclear: 47, survivor: 22 });
    assertNeutral(result);
  }

  const observed = adapter({ state: "observed", value }, context);
  assert.equal(observed.state, "observed");
  assert.equal(observed.kind, kind);
  assert.equal(observed.source, context.source);
  assert.equal(observed.observedAt, context.observedAt);
  assert.equal(observed.method, method);
  assert.deepEqual(observed.coverage, expectedCoverage);
  assert.ok(observed.modelCard);
  assert.equal(observed.modelCard.detector, method);
  assert.deepEqual(observed.modelCard.labels, { total: 282, rug: 213, unclear: 47, survivor: 22 });
  assert.equal(observed.modelCard.heldOutValidated, false);
  assert.equal(observed.modelCard.calibrationReference, null);
  assertNeutral(observed);
  assert.match(renderPlain(createEvidenceBundle(f.subject, [observed], f.asOf)), /Age: 500 seconds/);
  return observed;
}

test("risk reports expose only named measured contributions, not aggregate verdicts", () => {
  const result = assertPaths(adaptTokenRisk, f.risk, "risk", "market-intel.assessRisk");
  assert.deepEqual(result.value, [{ id: "holder-concentration", severity: 0.5, weight: 0.25 }]);
  assert.deepEqual(result.confidence, f.context.confidence);
  const empty = adaptTokenRisk({ state: "observed", value: f.emptyRisk }, f.context);
  assert.equal(empty.state, "unknown");
  assert.equal(empty.value, null);
  assertNeutral(empty);
});

test("capped holder snapshot cannot claim complete coverage", () => {
  const context = { ...f.context, coverage: { examined: 20, total: 20 } };
  const result = assertPaths(adaptHolderSnapshot, f.snapshot, "fact", "market-intel.buildHolderSnapshot",
    context, { examined: 20, total: null });
  assert.equal(result.value.truncated, true);
  assert.equal(result.value.identity, f.snapshot.identity);
  assert.equal(result.value.totalSupply, null);
  assert.deepEqual(result.value.balances, f.snapshot.balances);
  assert.equal(isComplete(result.coverage), false);
  assert.notEqual(createEvidenceBundle(f.subject, [result], f.asOf).grade.coverage[0]?.extent, "complete");
  const partial = adaptHolderSnapshot({ state: "observed", value: f.snapshot }, {
    ...context, coverage: { examined: 20, total: 40 },
  });
  assert.deepEqual(partial.coverage, { examined: 20, total: 40 });
  assertNeutral(partial);
});

test("full holder scan with skips cannot claim completeness", () => {
  const result = assertPaths(adaptFullHolders, f.fullHolders, "fact", "market-intel.fullHolders",
    { ...f.context, coverage: { examined: 7, total: 7 } }, { examined: 7, total: null });
  assert.equal(result.value.skipped, 2);
  assert.equal(result.value.identity, "owner");
  assert.equal(result.value.totalSupply, null);
  assert.deepEqual(result.value.holders, f.fullHolders.holders);
  assert.equal(isComplete(result.coverage), false);
  assert.notEqual(createEvidenceBundle(f.subject, [result], f.asOf).grade.coverage[0]?.extent, "complete");
});

test("concentration preserves supplied denominator and truncation without equating supply to coverage", () => {
  const context = { ...f.context, coverage: { examined: 20, total: 20 } };
  const result = assertPaths(
    (input: Input<typeof f.concentration>, ctx) => adaptConcentration(input, ctx, f.snapshot),
    f.concentration, "interpretation", "market-intel.analyseConcentration",
    context, { examined: 20, total: null },
  );
  assert.equal(result.value.observedSupply, f.concentration.observedSupply);
  assert.equal(result.value.snapshotSupply, f.concentration.snapshotSupply);
  assert.equal(result.value.identity, "owner");
  assert.equal(result.value.denominatorSupply, f.concentration.totalSupply);
  assert.equal(result.value.truncated, true);
  assert.equal(isComplete(result.coverage), false);
  const unscoped = adaptConcentration({ state: "observed", value: f.concentration });
  assert.equal(unscoped.state, "observed");
  assert.equal(unscoped.value.truncated, null);
  assert.equal(isComplete(unscoped.coverage), false);
  assertNeutral(unscoped);
});

test("bundling observations retain the heuristic association reasons and base units", () => {
  const result = assertPaths(adaptBundles, f.bundles, "interpretation", "market-intel.detectBundles");
  assert.equal(result.value.bundles[0]?.heuristicConfidence, "medium");
  assert.equal(result.value.bundles[0]?.tokens, f.bundles.bundles[0]?.tokens);
  assert.deepEqual(result.value.bundles[0]?.reasons, ["same slot"]);
  assert.equal(result.value.bundledTokenShare, 0.5);
  assert.ok(!("score" in result.value));
});

test("funding cluster observations retain association rather than impute funding amounts", () => {
  const result = assertPaths(adaptFundingClusters, f.clusters, "interpretation", "market-intel.WalletClusterer");
  assert.deepEqual(result.value[0]?.wallets, f.clusters[0]?.wallets);
  assert.deepEqual(result.value[0]?.funders, f.clusters[0]?.funders);
  assert.ok(!("totalLamports" in result.value[0]!));
});

test("trade metrics preserve reported attribution without implying a holder census", () => {
  const result = assertPaths(adaptTradeMetrics, f.metrics, "interpretation", "market-intel.deriveTokenMetrics");
  assert.equal(result.value.trades, 4);
  assert.equal(result.value.reportedAttributed, 3);
  assert.equal(result.value.reportedUnattributed, 1);
  assert.equal(result.value.amountIncomplete, 1);
  assert.equal(result.value.orderUnknown, true);
  assert.ok(!("concentration" in result.value));
  assert.ok(!("volumeQuote" in result.value));
});

test("lookalike observations preserve detector similarity rather than an identity conclusion", () => {
  const result = assertPaths(adaptLookalikes, f.lookalikes, "interpretation", "market-intel.findLookalikes");
  assert.deepEqual(result.value, [{ candidateMint: "synthetic-comparison", similarityScore: 0.95, reasons: ["identical symbol"] }]);
});

test("sentiment observations preserve source confidence but no authors is unknown", () => {
  const result = assertPaths(adaptSentiment, f.sentiment, "interpretation", "market-intel.aggregateSentiment");
  assert.deepEqual(result.confidence, { basis: "source-reported", score: 0.6 });
  assert.equal(result.value.authors, 3);
  const empty = adaptSentiment({ state: "observed", value: f.emptySentiment }, f.context);
  assert.equal(empty.state, "unknown");
  assert.equal(empty.confidence, null);
  assert.equal(empty.value, null);
  assertNeutral(empty);
});

test("belief observations preserve counts and do not impute percentages for zero participants", () => {
  const result = assertPaths(adaptBeliefSplit, f.belief, "fact", "market-intel.beliefSplit");
  assert.deepEqual(result.value, { believers: 2, doubters: 3, total: 5, beliefPct: 40 });
  const empty = adaptBeliefSplit({ state: "observed", value: f.emptyBelief }, f.context);
  assert.equal(empty.state, "observed");
  assert.equal(empty.value.beliefPct, null);
  assertNeutral(empty);
});

test("origin observations mark capped signature walks and missing transaction programs", () => {
  const result = assertPaths(adaptOrigin, f.origin, "fact", "market-intel.findOriginPrograms");
  assert.equal(result.value.reachedEnd, false);
  assert.deepEqual(result.value.programs, ["synthetic-program"]);
  assert.equal(isComplete(result.coverage), false);
  const noPrograms = adaptOrigin({ state: "observed", value: { ...f.origin, programs: [] } }, f.context);
  assert.equal(noPrograms.state, "observed");
  assert.equal(noPrograms.value.programs, null);
  assertNeutral(noPrograms);
});
