import assert from "node:assert/strict";
import test from "node:test";
import {
  adaptBelieveMarket, adaptFlow, adaptHistoricalLabel, adaptLabel, adaptLabelProgress,
  adaptLabelResolution, adaptPageConcentration, adaptPageRisks, adaptTokenPage,
  createEvidenceBundle, renderPlain, serializeBundle, type Evidence, type Input,
} from "../src/index.js";
import { labelsTokenpageFixture as f } from "./fixtures/labels-tokenpage.synthetic.js";

function observed<T>(value: T): Input<T> {
  return { state: "observed", value };
}

function rawJSON(value: unknown): string {
  return JSON.stringify(value, (_, item: unknown) => typeof item === "bigint" ? item.toString() : item);
}

function assertNeutral(entries: readonly Evidence<unknown>[]): void {
  const bundle = createEvidenceBundle(f.subject, entries, f.asOf);
  for (const output of [rawJSON(entries), rawJSON(bundle), renderPlain(bundle), serializeBundle(bundle)]) {
    for (const term of f.forbidden) {
      assert.ok(!output.toLowerCase().includes(term), "forbidden term in output");
    }
  }
}

function assertObserved<T>(entry: Evidence<T>): asserts entry is Extract<Evidence<T>, { state: "observed" }> {
  assert.equal(entry.state, "observed");
}

test("each labels and tokenpage leaf adapter preserves three distinct states, coverage and model cards", () => {
  const leafCases: readonly [
    string,
    readonly Evidence<unknown>[],
  ][] = [
    ["labels.record", [adaptLabel({ state: "unknown" }, f.context), adaptLabel({ state: "unavailable" }, f.context), adaptLabel(observed(f.label), f.context)]],
    ["labels.resolve", [adaptLabelResolution({ state: "unknown" }, f.context), adaptLabelResolution({ state: "unavailable" }, f.context), adaptLabelResolution(observed(f.resolution), f.context)]],
    ["eval.historicalLabel", [adaptHistoricalLabel({ state: "unknown" }, f.context), adaptHistoricalLabel({ state: "unavailable" }, f.context), adaptHistoricalLabel(observed(f.historicalLabel), f.context)]],
    ["eval.labellingProgress", [adaptLabelProgress({ state: "unknown" }, f.context), adaptLabelProgress({ state: "unavailable" }, f.context), adaptLabelProgress(observed(f.labelProgress), f.context)]],
    ["tokenpage.flow", [adaptFlow({ state: "unknown" }, f.context), adaptFlow({ state: "unavailable" }, f.context), adaptFlow(observed(f.flow), f.context)]],
    ["tokenpage.concentration", [adaptPageConcentration({ state: "unknown" }, f.context), adaptPageConcentration({ state: "unavailable" }, f.context), adaptPageConcentration(observed(f.concentration), f.context)]],
    ["tokenpage.risks", [adaptPageRisks({ state: "unknown" }, f.context), adaptPageRisks({ state: "unavailable" }, f.context), adaptPageRisks(observed([f.risk]), f.context)]],
    ["tokenpage.believeMarket", [adaptBelieveMarket({ state: "unknown" }, f.context), adaptBelieveMarket({ state: "unavailable" }, f.context), adaptBelieveMarket(observed(f.believe), f.context)]],
  ];
  for (const [method, entries] of leafCases) {
    assert.deepEqual(entries.map(entry => entry.state), ["unknown", "unavailable", "observed"], method);
    assert.deepEqual(entries.slice(0, 2).map(entry => entry.value), [null, null]);
    assert.deepEqual(entries.slice(0, 2).map(entry => entry.confidence), [null, null]);
    assert.notEqual(entries[2]!.value, null);
    for (const entry of entries) {
      assert.equal(entry.method, method);
      assert.deepEqual(entry.coverage, f.context.coverage);
      assert.equal(entry.modelCard?.detector, method);
      assert.deepEqual(entry.modelCard?.labels, { total: 282, rug: 213, unclear: 47, survivor: 22 });
      assert.equal(entry.modelCard?.heldOutValidated, false);
      assert.equal(entry.modelCard?.calibrationReference, null);
    }
    assertNeutral(entries);
  }
});

test("wallet labels preserve attribution, reference and source-reported confidence as interpretation", () => {
  const entry = adaptLabel(observed(f.label), f.context);
  assertObserved(entry);
  assert.equal(entry.kind, "interpretation");
  assert.equal(entry.source, f.label.source);
  assert.equal(entry.observedAt, f.label.observedAt);
  assert.deepEqual(entry.confidence, { basis: "source-reported", score: f.label.confidence });
  assert.deepEqual(entry.value, {
    address: f.label.address, claim: f.label.label, category: f.label.kind, assertedBy: f.label.source,
    observedAt: f.label.observedAt, sourceConfidence: f.label.confidence, reference: f.label.evidence,
  });
  const withoutReference = adaptLabel(observed({ ...f.label, evidence: undefined, confidence: 0 }), f.context);
  assertObserved(withoutReference);
  assert.equal(withoutReference.value.reference, null);
  assert.deepEqual(withoutReference.confidence, { basis: "source-reported", score: 0 });
  const high = adaptLabel(observed({ ...f.label, confidence: 1 }), f.context);
  assert.equal(high.kind, "interpretation");
  assert.deepEqual(high.confidence, { basis: "source-reported", score: 1 });
  assertNeutral([entry, withoutReference, high]);
});

test("resolved label keeps competing claims, reported staleness and observation age", () => {
  const entry = adaptLabelResolution(observed(f.resolution), f.context);
  assertObserved(entry);
  assert.equal(entry.kind, "interpretation");
  assert.equal(entry.observedAt, f.label.observedAt);
  assert.equal(entry.source, f.label.source);
  assert.deepEqual(entry.confidence, { basis: "source-reported", score: f.label.confidence });
  assert.equal(entry.value.sourceMarkedStale, true);
  assert.equal(entry.value.selectedClaim.claim, f.label.label);
  assert.equal(entry.value.conflicts[0]?.claim, f.competing.label);
  assert.equal(entry.value.conflicts[0]?.sourceConfidence, f.competing.confidence);
  assert.deepEqual(entry.value.considered.map(claim => claim.assertedBy), [f.label.source, f.competing.source]);
  assert.match(renderPlain(createEvidenceBundle(f.subject, [entry], f.asOf)), /Age: 900 seconds/);
  assertNeutral([entry]);
});

test("empty label resolution, page risks and market summary do not claim favorable outcomes", () => {
  const entries = [
    adaptLabelResolution(observed({ ...f.resolution, best: null, conflicts: [], considered: [], stale: false })),
    adaptPageRisks(observed([])),
    adaptBelieveMarket(observed({ ...f.believe, marketSummary: null })),
  ];
  assert.deepEqual(entries.map(entry => entry.state), ["unknown", "unknown", "unknown"]);
  for (const entry of entries) {
    assert.equal(entry.value, null);
    assert.equal(entry.confidence, null);
  }
  assertNeutral(entries);
});

test("historical classification and labelling progress remain dated claims and dataset counts", () => {
  const history = adaptHistoricalLabel(observed(f.historicalLabel), f.context);
  const progress = adaptLabelProgress(observed(f.labelProgress), f.context);
  assertObserved(history);
  assertObserved(progress);
  assert.equal(history.kind, "interpretation");
  assert.equal(history.observedAt, 80);
  assert.equal(history.source, f.historicalLabel.verifier);
  assert.deepEqual(history.value, {
    mint: f.historicalLabel.mint, historicalCategory: "unclear", references: f.historicalLabel.evidence,
  });
  assert.equal(progress.kind, "fact");
  assert.deepEqual(progress.value, { labelled: 7, target: 10, remaining: 3, counts: { rug: 4, unclear: 2, survivor: 1 } });
  assertNeutral([history, progress]);
});

test("whole tokenpage requires field attestations and never infers observation time from composition", () => {
  const unknownPage = Object.values(adaptTokenPage({ state: "unknown" }));
  const unavailablePage = Object.values(adaptTokenPage({ state: "unavailable" }));
  const omittedFields = Object.values(adaptTokenPage(observed(f.page)));
  assert.deepEqual(unknownPage.map(entry => entry.state), ["unknown", "unknown", "unknown"]);
  assert.deepEqual(unavailablePage.map(entry => entry.state), ["unavailable", "unavailable", "unavailable"]);
  assert.deepEqual(omittedFields.map(entry => entry.state), ["unknown", "unknown", "unknown"]);
  for (const entry of [...unknownPage, ...unavailablePage, ...omittedFields]) {
    assert.equal(entry.value, null);
    assert.equal(entry.observedAt, null);
  }
  const mixed = adaptTokenPage(observed(f.page), {
    flow: { state: "observed", context: f.context },
    concentration: { state: "unavailable" },
    risks: { state: "unknown" },
  });
  assertObserved(mixed.flow);
  assert.equal(mixed.flow.observedAt, f.context.observedAt);
  assert.notEqual(mixed.flow.observedAt, f.page.generatedAt);
  assert.deepEqual(mixed.flow.coverage, f.context.coverage);
  assert.equal(mixed.concentration.state, "unavailable");
  assert.equal(mixed.risks.state, "unknown");
  const fullyAttested = adaptTokenPage(observed(f.page), {
    flow: { state: "observed", context: { ...f.context, observedAt: null } },
    concentration: { state: "observed", context: { ...f.context, observedAt: 150 } },
    risks: { state: "observed", context: { ...f.context, observedAt: 200 } },
  });
  assert.deepEqual(Object.values(fullyAttested).map(entry => entry.state), ["observed", "observed", "observed"]);
  assert.deepEqual(Object.values(fullyAttested).map(entry => entry.observedAt), [null, 150, 200]);
  const grade = createEvidenceBundle(f.subject, Object.values(fullyAttested), f.asOf).grade;
  assert.deepEqual(grade.freshness.map(entry => entry.ageSeconds), [null, 850, 800]);
  assertNeutral([...unknownPage, ...unavailablePage, ...omittedFields, ...Object.values(mixed), ...Object.values(fullyAttested)]);
});

test("explicit flow preserves bigint base units and page projection omits display-only verdicts", () => {
  const flow = adaptFlow(observed(f.flow), f.context);
  const concentration = adaptPageConcentration(observed(f.concentration), f.context);
  const risks = adaptPageRisks(observed([f.risk]), f.context);
  assertObserved(flow);
  assertObserved(concentration);
  assertObserved(risks);
  assert.deepEqual(flow.value, {
    lateBuyerNetLamports: -9007199254740993n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 1234,
  });
  assert.deepEqual(concentration.value, { holders: 12, top10Bps: 8000, hhi: 0.125 });
  assert.deepEqual(risks.value, [{ id: f.risk.id, severity: f.risk.severity, reference: f.risk.evidence }]);
  const entries = [flow, concentration, risks];
  const serialized = serializeBundle(createEvidenceBundle(f.subject, entries, f.asOf));
  assert.match(serialized, /"lateBuyerNetLamports":"-9007199254740993"/);
  assert.match(serialized, /"earlyBuyerNetLamports":"0"/);
  assert.doesNotMatch(serialized, /highestRisk|authenticity|totalLamports|sentence|generatedAt/);
  assertNeutral(entries);
});

test("backend market measurements distinguish explicit zero and null and exclude badge defaults", () => {
  const entry = adaptBelieveMarket(observed(f.believe), f.context);
  assertObserved(entry);
  assert.equal(entry.kind, "interpretation");
  assert.deepEqual(entry.value, { mint: f.believe.mint, market: f.believe.marketSummary });
  assert.doesNotMatch(rawJSON(entry), /verificationStatus|blockCreatorFees|coinHealth|ticker|mintedAt/);
  assertNeutral([entry]);
});

test("forbidden label text, sources, references and risk identifiers are omitted, never echoed", () => {
  for (const term of f.forbidden) {
    const entries = [
      adaptLabel(observed({ ...f.label, label: term })),
      adaptLabel(observed({ ...f.label, source: term })),
      adaptLabel(observed({ ...f.label, evidence: term })),
      adaptLabelResolution(observed({ ...f.resolution, conflicts: [{ ...f.competing, label: term }] })),
      adaptHistoricalLabel(observed({ ...f.historicalLabel, evidence: [term] })),
      adaptPageRisks(observed([{ ...f.risk, id: term }])),
      adaptPageRisks(observed([{ ...f.risk, evidence: term }])),
    ];
    for (const entry of entries) {
      assert.equal(entry.state, "unavailable");
      assert.equal(entry.value, null);
    }
    assert.equal(entries[1]!.source, null);
    assertNeutral(entries);
  }
});

test("tokenpage creator history summary is not exposed as a risk rating", () => {
  const entry = adaptPageRisks(observed([{ ...f.risk, id: "creator-history" }]), f.context);
  assert.equal(entry.state, "unknown");
  assertNeutral([entry]);
});
