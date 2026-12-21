import assert from "node:assert/strict";
import test from "node:test";
import {
  ASTRA_SOL_CAPABILITIES, ASTRA_SOL_STATUSES, parseAstraSolResponse,
  type AstraSolCapability, type AstraSolResponse, type AstraSolStatus,
} from "../src/astrasol-contract.js";
import {
  ASTRA_SOL_CONFORMANCE_CODES, auditAstraSolCapabilityCoverage, checkAstraSolConformance,
  type AstraSolConformanceIssue,
} from "../src/astrasol-conformance.js";
import { ASTRA_SOL_MODEL_CARDS, modelCardForAstraSol, type AstraSolModelCard } from "../src/astrasol-modelcard.js";
import { astraSolFixture, syntheticAstraSolResponse } from "./fixtures/astrasol-contract.synthetic.js";

// Synthetic envelopes only: no provider, no network, no live AstraSol claim (Q09 open).
type Draft = Record<string, any>;

function base(capability: AstraSolCapability, status: AstraSolStatus): AstraSolResponse {
  return syntheticAstraSolResponse({ version: "v1", capability, subject: astraSolFixture.subject }, status);
}
function variant(capability: AstraSolCapability, status: AstraSolStatus, edit: (draft: Draft) => void): AstraSolResponse {
  const draft = structuredClone(base(capability, status)) as Draft;
  edit(draft);
  return draft as unknown as AstraSolResponse;
}
function issues(response: unknown, cards?: unknown): readonly AstraSolConformanceIssue[] {
  return checkAstraSolConformance(response as AstraSolResponse, cards).issues;
}
function codesAt(response: unknown, cards?: unknown): string[] {
  return issues(response, cards).map(issue => `${issue.code}@${issue.path}`);
}
/** The contract parser is the reference: it either accepts the value or throws. */
function parserAccepts(response: Draft): boolean {
  try {
    parseAstraSolResponse(response, { version: "v1", capability: response.capability, subject: response.subject });
    return true;
  } catch {
    return false;
  }
}
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}
const UNAVAILABLE = ["degraded", "stale", "error"] as const;

test("coverage audit resolves one registered card per capability", () => {
  const report = auditAstraSolCapabilityCoverage();
  assert.equal(report.complete, true);
  assert.equal(report.cardsValid, true);
  assert.equal(report.strayCards, 0);
  assert.equal(report.modelVersion, "synthetic-v1");
  assert.deepEqual(report.capabilities.map(entry => entry.capability), [...ASTRA_SOL_CAPABILITIES]);
  assert.equal(report.capabilities.length, 8);
  for (const entry of report.capabilities) {
    assert.deepEqual({ ...entry }, { capability: entry.capability, resolved: true, cardCount: 1, matchesRegistered: true });
    assert.equal(modelCardForAstraSol(entry.capability, "synthetic-v1")?.capability, entry.capability);
  }
  assert.ok(Object.isFrozen(report) && Object.isFrozen(report.capabilities) && Object.isFrozen(report.capabilities[0]));
});

test("coverage audit flags missing, duplicate, stray and altered cards", () => {
  const withoutRegime = ASTRA_SOL_MODEL_CARDS.filter(card => card.capability !== "regime");
  const missing = auditAstraSolCapabilityCoverage(withoutRegime);
  assert.equal(missing.complete, false);
  assert.equal(missing.cardsValid, false);
  const regime = missing.capabilities.find(entry => entry.capability === "regime");
  assert.deepEqual({ ...regime }, { capability: "regime", resolved: true, cardCount: 0, matchesRegistered: false });
  assert.equal(missing.capabilities.filter(entry => entry.matchesRegistered).length, 7);

  const duplicate = auditAstraSolCapabilityCoverage([...ASTRA_SOL_MODEL_CARDS, ASTRA_SOL_MODEL_CARDS[0]]);
  assert.equal(duplicate.cardsValid, false);
  assert.equal(duplicate.capabilities[0].cardCount, 2);
  assert.equal(duplicate.capabilities[0].matchesRegistered, false);

  const stray = auditAstraSolCapabilityCoverage([...ASTRA_SOL_MODEL_CARDS, { ...ASTRA_SOL_MODEL_CARDS[1], modelVersion: "synthetic-v2" }]);
  assert.equal(stray.strayCards, 1);
  assert.equal(stray.complete, false);

  // The validator accepts any neutral purpose, so only the registry comparison catches this.
  const altered = ASTRA_SOL_MODEL_CARDS.map(card => card.capability === "risk"
    ? { ...card, purpose: "Exercise risk envelopes with an unregistered purpose." } : card);
  const report = auditAstraSolCapabilityCoverage(altered);
  assert.equal(report.cardsValid, true);
  assert.equal(report.complete, false);
  assert.deepEqual(report.capabilities.filter(entry => !entry.matchesRegistered).map(entry => entry.capability), ["risk"]);

  // An omitted set means the registered set; anything else that is not an array covers nothing.
  assert.equal(auditAstraSolCapabilityCoverage(undefined).complete, true);
  for (const notCards of [null, "cards", { length: 8 }]) {
    const empty = auditAstraSolCapabilityCoverage(notCards);
    assert.equal(empty.complete, false);
    assert.equal(empty.cardsValid, false);
    assert.ok(empty.capabilities.every(entry => entry.cardCount === 0 && !entry.matchesRegistered));
  }
});

test("every capability conforms in all five statuses", () => {
  assert.deepEqual([...ASTRA_SOL_STATUSES], ["ok", "partial", "degraded", "stale", "error"]);
  let checked = 0;
  for (const capability of ASTRA_SOL_CAPABILITIES) {
    for (const status of ASTRA_SOL_STATUSES) {
      const response = base(capability, status);
      const result = checkAstraSolConformance(response);
      assert.deepEqual(result.issues, [], `${capability}/${status}`);
      assert.equal(result.conforms, true);
      assert.equal(result.capability, capability);
      assert.equal(result.status, status);
      assert.equal(result.modelCard, modelCardForAstraSol(capability, "synthetic-v1"));
      assert.equal(parserAccepts(response as unknown as Draft), true);
      checked++;
    }
  }
  assert.equal(checked, 40);
});

test("checking never mutates the response or runs its getters", () => {
  const frozen = deepFreeze(variant("social", "error", draft => { draft.output.value = "Leaked value"; }));
  assert.deepEqual(codesAt(frozen), ["unavailable-status-with-value@output.value"]);

  const original = variant("temporal", "partial", draft => { draft.extra = 1; draft.coverage.examined = -1; });
  const snapshot = structuredClone(original);
  checkAstraSolConformance(original);
  assert.deepEqual(original, snapshot);

  let reads = 0;
  const accessor = structuredClone(base("historical", "ok")) as Draft;
  Object.defineProperty(accessor.provenance, "observedAt", { enumerable: true, get: () => { reads++; return 1; } });
  Object.defineProperty(accessor, "modelVersion", { enumerable: false, value: "synthetic-v1" });
  assert.deepEqual(codesAt(accessor), ["accessor-field@modelVersion", "accessor-field@provenance.observedAt"]);
  assert.equal(reads, 0);

  const result = checkAstraSolConformance(original);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.issues) && Object.isFrozen(result.issues[0]));
});

test("version must be v1 and the envelope must be synthetic", () => {
  for (const version of ["v2", "V1", "", null, 1]) {
    const response = variant("discovery", "ok", draft => { draft.version = version; });
    assert.deepEqual(codesAt(response), ["version-not-v1@version"]);
    assert.equal(parserAccepts(response as unknown as Draft), false);
  }
  for (const synthetic of [false, "true", 1, null]) {
    assert.deepEqual(codesAt(variant("risk", "stale", draft => { draft.synthetic = synthetic; })), ["not-synthetic@synthetic"]);
  }
});

test("statuses outside the five v1 states are rejected", () => {
  for (const status of ["OK", "fresh", "unknown", "", null, 0]) {
    const result = checkAstraSolConformance(variant("regime", "ok", draft => { draft.status = status; }));
    assert.deepEqual(result.issues.map(issue => issue.code), ["status-unknown"]);
    assert.equal(result.status, null);
    assert.equal(result.conforms, false);
  }
  const missing = variant("regime", "ok", draft => { delete draft.status; });
  assert.deepEqual(codesAt(missing), ["missing-field@status"]);
  assert.equal(checkAstraSolConformance(missing).status, null);
});

test("degraded, stale and error carry no value or confidence", () => {
  for (const capability of ASTRA_SOL_CAPABILITIES) {
    for (const status of UNAVAILABLE) {
      const withValue = variant(capability, status, draft => { draft.output.value = "Apparent observation"; });
      assert.deepEqual(codesAt(withValue), ["unavailable-status-with-value@output.value"], `${capability}/${status}`);
      const withConfidence = variant(capability, status, draft => { draft.confidence = { basis: "heuristic", level: "low" }; });
      assert.deepEqual(codesAt(withConfidence), ["unavailable-status-with-confidence@confidence"]);
      assert.equal(parserAccepts(withValue as unknown as Draft), false);
      assert.equal(parserAccepts(withConfidence as unknown as Draft), false);
    }
  }
  // Unknown provenance is allowed when nothing is observed.
  const unknown = variant("risk", "degraded", draft => { draft.provenance.source = null; draft.provenance.observedAt = null; });
  assert.equal(checkAstraSolConformance(unknown).conforms, true);
});

test("ok and partial need observed metadata and matching coverage", () => {
  for (const status of ["ok", "partial"] as const) {
    const unknown = variant("smart-wallets", status, draft => {
      draft.provenance.source = null;
      draft.provenance.observedAt = null;
      draft.output.value = null;
    });
    assert.deepEqual(codesAt(unknown), [
      "observed-status-missing-metadata@provenance.source",
      "observed-status-missing-metadata@provenance.observedAt",
      "observed-status-missing-metadata@output.value",
    ]);
  }
  assert.deepEqual(codesAt(variant("reasoning", "ok", draft => { draft.coverage = { examined: 3, total: 4 }; })),
    ["ok-coverage-incomplete@coverage"]);
  assert.deepEqual(codesAt(variant("reasoning", "ok", draft => { draft.coverage = { examined: null, total: null }; })),
    ["ok-coverage-incomplete@coverage"]);
  assert.deepEqual(codesAt(variant("reasoning", "ok", draft => { draft.coverage = { examined: 4, total: null }; })),
    ["ok-coverage-incomplete@coverage"]);
  assert.deepEqual(codesAt(variant("reasoning", "partial", draft => { draft.coverage = { examined: 4, total: 4 }; })),
    ["partial-coverage-complete@coverage"]);
  // Partial with unknown counts is honest: completeness is not claimed.
  assert.equal(checkAstraSolConformance(variant("reasoning", "partial", draft => {
    draft.coverage = { examined: null, total: 4 };
  })).conforms, true);
});

test("unknown metadata must be an explicit null", () => {
  const cases: Array<[(draft: Draft) => void, string]> = [
    [draft => { draft.provenance.source = undefined; }, "unknown-not-null@provenance.source"],
    [draft => { draft.provenance.source = ""; }, "unknown-not-null@provenance.source"],
    [draft => { draft.provenance.observedAt = undefined; }, "unknown-not-null@provenance.observedAt"],
    [draft => { draft.provenance.observedAt = " "; }, "unknown-not-null@provenance.observedAt"],
    [draft => { draft.confidence = undefined; }, "unknown-not-null@confidence"],
    [draft => { draft.coverage.examined = undefined; }, "unknown-not-null@coverage.examined"],
    [draft => { draft.coverage.total = ""; }, "unknown-not-null@coverage.total"],
    [draft => { draft.output.value = "   "; }, "unknown-not-null@output.value"],
    [draft => { delete draft.provenance.source; }, "missing-field@provenance.source"],
    [draft => { delete draft.confidence; }, "missing-field@confidence"],
    [draft => { delete draft.coverage.total; }, "missing-field@coverage.total"],
  ];
  for (const [edit, expected] of cases) {
    const response = variant("historical", "degraded", draft => {
      draft.provenance.source = "synthetic-corpus";
      draft.provenance.observedAt = 1_700_000_000;
      draft.coverage = { examined: 1, total: 2 };
      edit(draft);
    });
    assert.deepEqual(codesAt(response), [expected]);
    assert.equal(parserAccepts(response as unknown as Draft), false, expected);
  }
  for (const count of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "4"]) {
    assert.deepEqual(codesAt(variant("social", "ok", draft => { draft.provenance.observedAt = count; })),
      ["count-invalid@provenance.observedAt"]);
  }
  assert.deepEqual(codesAt(variant("social", "partial", draft => { draft.coverage = { examined: 5, total: 4 }; })),
    ["coverage-inconsistent@coverage"]);
});

test("a missing or mismatched model card fails conformance", () => {
  for (const modelVersion of ["synthetic-v2", "v1", "Synthetic-v1"]) {
    const result = checkAstraSolConformance(variant("discovery", "ok", draft => { draft.modelVersion = modelVersion; }));
    assert.deepEqual(result.issues, [{ code: "model-card-missing", path: "modelVersion" }]);
    assert.equal(result.modelCard, null);
    assert.equal(result.capability, "discovery");
  }
  const unknownCapability = checkAstraSolConformance(variant("discovery", "ok", draft => { draft.capability = "sentiment"; }));
  assert.deepEqual(unknownCapability.issues, [{ code: "capability-unknown", path: "capability" }]);
  assert.equal(unknownCapability.capability, null);
  assert.equal(unknownCapability.modelCard, null);

  const altered = ASTRA_SOL_MODEL_CARDS.map(card => card.capability === "risk"
    ? { ...card, knownFailureModes: ["Unregistered failure mode wording."] } : card);
  assert.deepEqual(codesAt(base("risk", "ok"), altered), ["model-card-mismatch@modelVersion"]);
  assert.equal(checkAstraSolConformance(base("discovery", "ok"), altered).conforms, true);

  const withoutTemporal: readonly AstraSolModelCard[] = ASTRA_SOL_MODEL_CARDS.filter(card => card.capability !== "temporal");
  assert.deepEqual(codesAt(base("temporal", "stale"), withoutTemporal),
    ["model-card-set-invalid@", "model-card-mismatch@modelVersion"]);
  assert.deepEqual(codesAt(base("social", "stale"), withoutTemporal), ["model-card-set-invalid@"]);
});

test("non-records, extra fields and missing fields are reported", () => {
  for (const value of [null, undefined, "response", 7, [], new Date(0), Object.create({ version: "v1" })]) {
    const result = checkAstraSolConformance(value as unknown as AstraSolResponse);
    assert.deepEqual(result.issues.map(issue => issue.code).includes("not-a-record"), true);
    assert.equal(result.conforms, false);
    assert.equal(result.capability, null);
  }
  const extra = variant("risk", "ok", draft => { draft.score = 0.9; draft.provenance.url = "x";
    (draft as Record<PropertyKey, unknown>)[Symbol("hidden")] = 1;
  });
  assert.deepEqual(codesAt(extra), [
    "unexpected-field@score", "unexpected-field@[symbol]", "unexpected-field@provenance.url",
  ]);
  const empty = codesAt({});
  assert.equal(empty.length, 11);
  assert.ok(empty.every(code => code.startsWith("missing-field@")));
  assert.deepEqual(codesAt(variant("risk", "ok", draft => { draft.output = null; })), ["not-a-record@output"]);
});

test("subject, confidence, limitations and wording follow the contract", () => {
  const developer = variant("smart-wallets", "partial", draft => { draft.subject = { kind: "developer", wallet: "synthetic-dev-1" }; });
  assert.equal(checkAstraSolConformance(developer).conforms, true);
  assert.deepEqual(codesAt(variant("risk", "ok", draft => { draft.subject = { kind: "pool", mint: "a" }; })), ["subject-invalid@subject"]);
  assert.deepEqual(codesAt(variant("risk", "ok", draft => { draft.subject.mint = "scam"; })), ["subject-invalid@subject.mint"]);
  assert.deepEqual(codesAt(variant("risk", "ok", draft => { draft.subject.mint = "line\nbreak"; })), ["subject-invalid@subject.mint"]);
  assert.deepEqual(codesAt(variant("risk", "ok", draft => { draft.subject.wallet = "x"; })), ["unexpected-field@subject.wallet"]);

  const heuristic = variant("regime", "ok", draft => { draft.confidence = { basis: "heuristic", level: "medium" }; });
  assert.equal(checkAstraSolConformance(heuristic).conforms, true);
  for (const confidence of [{ basis: "source-reported", score: 1.5 }, { basis: "source-reported", score: Number.NaN },
    { basis: "heuristic", level: "extreme" }]) {
    assert.deepEqual(codesAt(variant("regime", "ok", draft => { draft.confidence = confidence; })).map(code => code.split("@")[0]),
      ["confidence-invalid"]);
  }
  assert.deepEqual(codesAt(variant("regime", "ok", draft => { draft.confidence = { basis: "model", score: 1 }; })), ["confidence-invalid@confidence"]);
  assert.deepEqual(codesAt(variant("regime", "ok", draft => { draft.confidence.level = "low"; })), ["unexpected-field@confidence.level"]);

  assert.deepEqual(codesAt(variant("social", "ok", draft => { draft.limitations = []; })), ["limitations-invalid@limitations"]);
  assert.deepEqual(codesAt(variant("social", "ok", draft => { draft.limitations[1] = 3; })), ["limitations-invalid@limitations.1"]);
  assert.deepEqual(codesAt(variant("social", "ok", draft => { draft.limitations = [, "Second"]; })), ["limitations-invalid@limitations"]);
  assert.deepEqual(codesAt(variant("social", "ok", draft => { draft.output.kind = "advice"; })), ["output-kind-invalid@output.kind"]);
  // Listed terms are screened in wording; the output never vouches for a token.
  assert.deepEqual(codesAt(variant("social", "ok", draft => { draft.output.value = "This token is safe"; })), ["wording-invalid@output.value"]);
  assert.deepEqual(codesAt(variant("social", "ok", draft => { draft.provenance.method = ""; })), ["wording-invalid@provenance.method"]);
});

test("checker agrees with the contract parser on a mutation matrix", () => {
  const edits: Array<(draft: Draft) => void> = [
    () => {},
    draft => { draft.version = "v2"; },
    draft => { draft.synthetic = false; },
    draft => { draft.status = "fresh"; },
    draft => { draft.status = "ok"; },
    draft => { draft.status = "partial"; },
    draft => { draft.status = "stale"; },
    draft => { draft.status = "error"; },
    draft => { draft.provenance.source = null; },
    draft => { draft.provenance.source = ""; },
    draft => { draft.provenance.observedAt = null; },
    draft => { draft.provenance.observedAt = -5; },
    draft => { draft.confidence = null; },
    draft => { draft.confidence = { basis: "heuristic", level: "high" }; },
    draft => { draft.coverage = { examined: null, total: null }; },
    draft => { draft.coverage = { examined: 4, total: 4 }; },
    draft => { draft.coverage = { examined: 1, total: 4 }; },
    draft => { draft.coverage = { examined: 9, total: 4 }; },
    draft => { draft.output.value = null; },
    draft => { draft.output.value = "Synthetic value"; },
    draft => { draft.output.kind = "advice"; },
    draft => { draft.limitations = ["Trusted source"]; },
    draft => { draft.subject = { kind: "developer", wallet: "synthetic-dev-2" }; },
    draft => { draft.extra = true; },
    draft => { delete draft.output; },
  ];
  let accepted = 0;
  let rejected = 0;
  for (const capability of ASTRA_SOL_CAPABILITIES) {
    for (const status of ASTRA_SOL_STATUSES) {
      for (const [position, edit] of edits.entries()) {
        const response = variant(capability, status, edit) as unknown as Draft;
        const conforms = checkAstraSolConformance(response as unknown as AstraSolResponse).conforms;
        assert.equal(conforms, parserAccepts(response), `${capability}/${status}/edit ${position}`);
        if (conforms) accepted++; else rejected++;
      }
    }
  }
  // Both outcomes occur often, so agreement is not vacuous.
  assert.ok(accepted >= 300 && rejected >= 500, `${accepted}/${rejected}`);
});

test("issue codes are the declared closed vocabulary", () => {
  assert.equal(new Set(ASTRA_SOL_CONFORMANCE_CODES).size, ASTRA_SOL_CONFORMANCE_CODES.length);
  assert.ok(Object.isFrozen(ASTRA_SOL_CONFORMANCE_CODES));
  const seen = [
    ...issues(variant("risk", "ok", draft => { draft.version = "v0"; draft.status = "x"; draft.extra = 1; })),
    ...issues(variant("risk", "error", draft => { draft.output.value = "Shown"; draft.confidence = null; })),
  ];
  assert.ok(seen.length >= 4);
  for (const issue of seen) {
    assert.ok((ASTRA_SOL_CONFORMANCE_CODES as readonly string[]).includes(issue.code));
    assert.deepEqual(Object.keys(issue), ["code", "path"]);
  }
});
