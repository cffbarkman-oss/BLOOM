import test from "node:test";
import assert from "node:assert/strict";
import { createEvidenceBundle, evidence, renderPlain, serializeBundle, type Evidence } from "../src/index.js";
import { renderFixture as f } from "./fixtures/render.synthetic.js";

export function assertNeutral(output: string): void {
  for (const term of f.forbidden) assert.ok(!output.toLowerCase().includes(term), "forbidden term in output");
}

test("plain and serialized output display age, coverage, unknown and unavailable without a verdict", () => {
  const entries = [
    evidence("fact", "holder-count", { state: "observed", value: 9007199254740993n }, f.context),
    evidence("risk", "market-intel.assessRisk", { state: "unknown" }),
    evidence("interpretation", "labels.record", { state: "unavailable" }),
  ];
  const bundle = createEvidenceBundle(f.subject, entries, f.asOf);
  const plain = renderPlain(bundle);
  assert.match(plain, /Age: 900 seconds/);
  assert.match(plain, /Coverage: 20 of unknown/);
  assert.match(plain, /9007199254740993/);
  assert.match(plain, /unknown/);
  assert.match(plain, /unavailable/);
  assert.match(plain, /282 total; 213 rug; 47 unclear; 22 survivor/);
  assertNeutral(plain);
  assertNeutral(serializeBundle(bundle));
  for (const entry of entries) assertNeutral(JSON.stringify(entry, (_, x) => typeof x === "bigint" ? x.toString() : x));
});

test("forbidden source text or fields are not echoed in output", () => {
  for (const term of f.forbidden) {
    const entry = evidence("interpretation", "labels.record", {
      state: "observed", value: { claim: term },
    }, { ...f.context, source: term });
    assert.equal(entry.state, "unavailable");
    assert.equal(entry.value, null);
    assert.equal(entry.source, null);
    const bundle = createEvidenceBundle(f.subject, [entry], f.asOf);
    assertNeutral(serializeBundle(bundle));
    assertNeutral(renderPlain(bundle));
    const keyed = evidence("fact", "test", { state: "observed", value: { [term]: 1 } });
    assert.equal(keyed.state, "unavailable");
  }
});

test("prediction entries are omitted until calibration has been established", () => {
  const prediction: Evidence<number> = {
    ...f.context, kind: "prediction", state: "observed", method: "test-prediction",
    modelCard: null, value: 0.99, horizonSeconds: 300, calibrationReference: "unestablished",
  };
  const bundle = createEvidenceBundle(f.subject, [prediction], f.asOf);
  assert.deepEqual(bundle.entries, []);
  // Rendering a structurally supplied bundle must also omit the prediction.
  assert.doesNotMatch(renderPlain({ ...bundle, entries: [prediction] }), /0\.99|test-prediction/);
  assert.doesNotMatch(serializeBundle({ ...bundle, entries: [prediction] }), /0\.99|test-prediction/);
});
