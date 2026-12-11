import test from "node:test";
import assert from "node:assert/strict";
import {
  adaptDeveloperHistory, adaptWalletAttribution, coverage, createEvidenceBundle, evidence,
  isComplete, MODEL_CARDS, modelCardFor, renderPlain, serializeBundle, UNKNOWN_PROVENANCE,
  type Evidence,
} from "../src/index.js";
import { developerFixture as f } from "./fixtures/developer-bundle.synthetic.js";

function neutralOutputs(entries: readonly Evidence<unknown>[]): void {
  const bundle = createEvidenceBundle(f.subject, entries, f.asOf);
  const outputs = [
    ...entries.map(entry => JSON.stringify(entry, (_key, x) => typeof x === "bigint" ? x.toString() : x)),
    renderPlain(bundle), serializeBundle(bundle),
  ];
  for (const output of outputs) {
    for (const term of f.forbidden) assert.ok(!output.toLowerCase().includes(term), "forbidden term in output");
  }
}

test("developer history distinguishes unknown, unavailable and observed project facts", () => {
  const unknown = adaptDeveloperHistory({ state: "unknown" }, f.scope);
  const unavailable = adaptDeveloperHistory({ state: "unavailable" }, f.scope);
  const observed = adaptDeveloperHistory({ state: "observed", value: f.records }, f.scope, f.historyContext);
  assert.equal(unknown.state, "unknown");
  assert.equal(unavailable.state, "unavailable");
  assert.equal(unknown.value, null);
  assert.equal(unavailable.value, null);
  assert.equal(observed.state, "observed");
  for (const entry of [unknown, unavailable, observed]) {
    assert.equal(entry.kind, "fact");
    assert.deepEqual(entry.modelCard, modelCardFor("market-intel.launchRecords"));
  }
  assert.equal(observed.source, f.historyContext.source);
  assert.equal(observed.observedAt, f.historyContext.observedAt);
  assert.deepEqual(observed.coverage, { examined: 3, total: 5 });
  neutralOutputs([unknown, unavailable, observed]);
});

test("developer history shows only three most recent prior projects with direct outcome facts", () => {
  const entry = adaptDeveloperHistory({ state: "observed", value: f.records }, f.scope, f.historyContext);
  assert.equal(entry.state, "observed");
  if (entry.state !== "observed") assert.fail("expected observations");
  assert.deepEqual(entry.value.map(record => record.mint), ["synthetic-recent", "synthetic-second", "synthetic-third"]);
  assert.deepEqual(entry.value.map(record => record.createdAt), [900, 800, 700]);
  assert.equal(entry.value[0]?.peakMarketCap, 9_007_199_254_740_995n);
  assert.equal(entry.value[0]?.graduated, null);
  assert.equal(entry.value[0]?.liquidityUsd, null);
  assert.equal(entry.value[1]?.graduated, false);
  assert.equal(entry.value[1]?.liquidityUsd, 0);
  assert.equal(entry.value[1]?.currentMarketCap, 0n);
  assert.deepEqual(Object.keys(entry.value[0]!).sort(), [
    "createdAt", "currentMarketCap", "graduated", "liquidityUsd", "mint", "peakMarketCap",
  ].sort());
  assert.deepEqual(f.records.map(record => record.createdAt), [
    500_000, 1_000_000, 900_000, 950_000, 700_000, 2_100_000, 800_000, 600_000,
  ]);
  neutralOutputs([entry]);
});

test("empty prior history stays unknown, inconsistent coverage and duplicate projects are not counted as facts", () => {
  const noPrior = adaptDeveloperHistory({ state: "observed", value: [] }, f.scope);
  const duplicate = adaptDeveloperHistory({ state: "observed", value: [
    ...f.records, { ...f.records[2]!, currentMarketCap: 222n },
  ] }, f.scope, f.historyContext);
  const contradictoryTotal = adaptDeveloperHistory({ state: "observed", value: f.records }, f.scope, {
    ...f.historyContext, coverage: { examined: 2, total: 2 },
  });
  assert.equal(noPrior.state, "unknown");
  assert.equal(noPrior.value, null);
  assert.equal(duplicate.state, "unavailable");
  assert.equal(duplicate.value, null);
  assert.equal(contradictoryTotal.state, "observed");
  assert.deepEqual(contradictoryTotal.coverage, { examined: 3, total: null });
  assert.equal(isComplete(contradictoryTotal.coverage), false);
  neutralOutputs([noPrior, duplicate, contradictoryTotal]);
});

test("attribution is a separate claim with its own confidence and all evidence states", () => {
  const unknown = adaptWalletAttribution({ state: "unknown" }, f.attributionContext);
  const unavailable = adaptWalletAttribution({ state: "unavailable" }, f.attributionContext);
  const unconfident = adaptWalletAttribution({ state: "observed", value: f.claim }, f.historyContext);
  const observed = adaptWalletAttribution({ state: "observed", value: f.claim }, f.attributionContext);
  assert.equal(unknown.state, "unknown");
  assert.equal(unavailable.state, "unavailable");
  assert.equal(unconfident.state, "unknown");
  for (const entry of [unknown, unavailable, unconfident]) {
    assert.equal(entry.confidence, null);
    assert.equal(entry.value, null);
  }
  assert.equal(observed.state, "observed");
  assert.equal(observed.kind, "interpretation");
  assert.equal(observed.method, "developer.attributionClaim");
  assert.deepEqual(observed.value, {
    wallet: f.claim.wallet, personReference: f.claim.personReference, reference: f.claim.reference,
  });
  assert.deepEqual(observed.confidence, f.attributionContext.confidence);
  assert.deepEqual(observed.coverage, f.attributionContext.coverage);
  assert.equal(observed.source, f.attributionContext.source);
  assert.equal(observed.observedAt, f.attributionContext.observedAt);
  assert.deepEqual(observed.modelCard, modelCardFor("developer.attributionClaim"));
  neutralOutputs([unknown, unavailable, unconfident, observed]);
});

test("core evidence keeps absent states separate from observed zero or false", () => {
  const unknown = evidence("fact", "synthetic-reading", { state: "unknown" });
  const unavailable = evidence("fact", "synthetic-reading", { state: "unavailable" });
  const zero = evidence("fact", "synthetic-reading", { state: "observed", value: 0 });
  const negative = evidence("fact", "synthetic-reading", { state: "observed", value: false });
  for (const entry of [unknown, unavailable]) {
    assert.equal(entry.value, null);
    assert.equal(entry.observedAt, null);
    assert.deepEqual(entry.coverage, { examined: null, total: null });
  }
  assert.notEqual(unknown.state, unavailable.state);
  assert.equal(zero.state, "observed");
  assert.equal(zero.value, 0);
  assert.equal(negative.state, "observed");
  assert.equal(negative.value, false);
  neutralOutputs([unknown, unavailable, zero, negative]);
});

test("coverage preserves unknown denominators and rejects invalid counts", () => {
  assert.deepEqual(coverage(null, null), { examined: null, total: null });
  assert.equal(isComplete(coverage(4, null)), false);
  assert.equal(isComplete(coverage(4, 6)), false);
  assert.equal(isComplete(coverage(null, 6)), false);
  assert.equal(isComplete(coverage(4, 4)), true);
  for (const [examined, total] of [[-1, null], [1.2, 3], [4, 2], [null, -1], [Infinity, null]]) {
    assert.throws(() => coverage(examined, total), RangeError);
  }
});

test("research grade separates quality, method, coverage and freshness for each observation", () => {
  const history = adaptDeveloperHistory({ state: "observed", value: f.records }, f.scope, f.historyContext);
  const attribution = adaptWalletAttribution({ state: "observed", value: f.claim }, f.attributionContext);
  const missing = evidence("risk", "market-intel.assessRisk", { state: "unknown" });
  const failed = evidence("fact", "synthetic-reading", { state: "unavailable" }, {
    ...UNKNOWN_PROVENANCE, observedAt: f.asOf + 10,
  });
  const bundle = createEvidenceBundle(f.subject, [history, attribution, missing, failed], f.asOf);
  assert.deepEqual(bundle.subject, f.subject);
  assert.deepEqual(bundle.grade.dataQuality, { observed: 2, unknown: 1, unavailable: 1 });
  assert.deepEqual(bundle.grade.method, [
    { index: 0, method: "market-intel.launchRecords", source: f.historyContext.source },
    { index: 1, method: "developer.attributionClaim", source: f.attributionContext.source },
    { index: 2, method: "market-intel.assessRisk", source: null },
    { index: 3, method: "synthetic-reading", source: null },
  ]);
  assert.deepEqual(bundle.grade.coverage, [
    { index: 0, counts: { examined: 3, total: 5 }, extent: "partial" },
    { index: 1, counts: { examined: 1, total: 1 }, extent: "complete" },
    { index: 2, counts: { examined: null, total: null }, extent: "unknown" },
    { index: 3, counts: { examined: null, total: null }, extent: "unknown" },
  ]);
  assert.deepEqual(bundle.grade.freshness, [
    { index: 0, observedAt: 1_100, ageSeconds: 900 },
    { index: 1, observedAt: 1_500, ageSeconds: 500 },
    { index: 2, observedAt: null, ageSeconds: null },
    { index: 3, observedAt: 2_010, ageSeconds: null },
  ]);
  assert.deepEqual(Object.keys(bundle.grade).sort(), ["dataQuality", "method", "coverage", "freshness"].sort());
  assert.match(renderPlain(bundle), /Age: 900 seconds/);
  assert.match(renderPlain(bundle), /Coverage: 3 of 5 \(partial\)/);
  assert.match(serializeBundle(bundle), /"peakMarketCap":"9007199254740995"/);
  neutralOutputs([history, attribution, missing, failed]);
});

test("evidence and bundle hold immutable snapshots rather than caller-owned data", () => {
  const value = { synthetic: true, readings: [1n, 2n] };
  const counts = { examined: 1, total: 2 };
  const context = { ...UNKNOWN_PROVENANCE, coverage: counts };
  const entry = evidence("fact", "synthetic-reading", { state: "observed", value }, context);
  const entries = [entry];
  const subject: { kind: "developer"; wallet: string } = { ...f.subject };
  const bundle = createEvidenceBundle(subject, entries, f.asOf);
  value.readings.push(3n);
  counts.examined = 2;
  entries.length = 0;
  subject.wallet = "different-synthetic-wallet";
  assert.deepEqual(entry.value, { synthetic: true, readings: [1n, 2n] });
  assert.deepEqual(entry.coverage, { examined: 1, total: 2 });
  assert.deepEqual(bundle.subject, f.subject);
  assert.equal(bundle.entries.length, 1);
  assert.ok(Object.isFrozen(entry));
  assert.ok(Object.isFrozen(entry.value?.readings));
  assert.ok(Object.isFrozen(bundle.entries));
  assert.ok(Object.isFrozen(bundle.grade.coverage));
  neutralOutputs([entry]);
});

test("all catalogued model cards disclose the skew and absence of held-out validation", () => {
  for (const [method, card] of Object.entries(MODEL_CARDS)) {
    assert.equal(card.detector, method);
    assert.equal(card.heldOutValidated, false);
    assert.equal(card.calibrationReference, null);
    assert.deepEqual(card.labels, { total: 282, rug: 213, unclear: 47, survivor: 22 });
    assert.match(card.caveats.join(" "), /heavily skewed/);
    assert.match(card.caveats.join(" "), /Held-out validation has not been established/);
    const entry = evidence("interpretation", method, { state: "unknown" });
    assert.deepEqual(entry.modelCard, card);
    neutralOutputs([entry]);
  }
  assert.equal(modelCardFor("synthetic-unknown-method"), null);
});

test("unknown creation time and ambiguous multiple history windows cannot enlarge the history", () => {
  const invalidTime = adaptDeveloperHistory({ state: "observed", value: [
    ...f.records, { ...f.records[0]!, mint: "synthetic-invalid-time", createdAt: NaN },
  ] }, f.scope, f.historyContext);
  assert.equal(invalidTime.state, "unavailable");
  neutralOutputs([invalidTime]);
  const history = adaptDeveloperHistory({ state: "observed", value: f.records }, f.scope, f.historyContext);
  assert.equal(history.state, "observed");
  assert.throws(() => createEvidenceBundle(f.subject, [history, history], f.asOf), /one bounded history/);
  // Even a caller-created entry cannot bypass the cap or replace the method's card.
  const oversized = { ...history, value: [...history.value, history.value[0]!] };
  assert.throws(() => createEvidenceBundle(f.subject, [oversized], f.asOf), /one bounded history/);
  const bundle = createEvidenceBundle(f.subject, [{ ...history, modelCard: null }], f.asOf);
  assert.deepEqual(bundle.entries[0]?.modelCard, modelCardFor("market-intel.launchRecords"));
});
