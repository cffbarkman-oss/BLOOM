import assert from "node:assert/strict";
import test from "node:test";
import {
  ASTRA_SOL_CAPABILITIES, ASTRA_SOL_CONFORMANCE_CODES, ASTRA_SOL_MODEL_CARDS, ASTRA_SOL_STATUSES,
  auditAstraSolCapabilityCoverage, checkAstraSolConformance, createEvidenceBundle, DEFAULT_HISTORY_MAXIMUM,
  developerHistory, evidence, historyMaximum, mapAstraSolEvidence, MAX_HISTORY_MAXIMUM, parseAstraSolRequest,
  parseAstraSolResponse, researchGrade, UNKNOWN_PROVENANCE,
  type AstraSolRequest, type AstraSolResponse, type AstraSolStatus, type Evidence, type HistoryProjection,
  type HistoryScope, type HistoryTrack, type ProjectionObservation, type RecordedLifecycle,
} from "../src/index.js";
import { astraSolFixture, syntheticAstraSolResponse } from "./fixtures/astrasol-contract.synthetic.js";

// Synthetic envelopes only. No provider and no live AstraSol claim (Q09 open).
type Draft = Record<string, any>;

const subject = astraSolFixture.subject;
const request: AstraSolRequest = { version: "v1", capability: "risk", subject };
const CONTRACT_ERROR = { name: "TypeError", message: "Invalid synthetic AstraSol v1 contract" };

function draftOf(status: AstraSolStatus): Draft {
  return structuredClone(syntheticAstraSolResponse(request, status)) as Draft;
}
function edited(status: AstraSolStatus, edit: (draft: Draft) => void): Draft {
  const draft = draftOf(status);
  edit(draft);
  return draft;
}
function codesAt(response: unknown, cards?: unknown): string[] {
  return checkAstraSolConformance(response as AstraSolResponse, cards).issues
    .map(issue => `${issue.code}@${issue.path}`);
}
function accepts(response: unknown): boolean {
  try {
    parseAstraSolResponse(response, request);
    return true;
  } catch (error) {
    assert.ok(error instanceof TypeError);
    assert.equal(error.message, CONTRACT_ERROR.message);
    return false;
  }
}

test("request vocabulary is frozen and accepts only declared members", () => {
  assert.deepEqual([...ASTRA_SOL_CAPABILITIES],
    ["discovery", "smart-wallets", "social", "risk", "historical", "reasoning", "temporal", "regime"]);
  assert.deepEqual([...ASTRA_SOL_STATUSES], ["ok", "partial", "degraded", "stale", "error"]);
  assert.ok(Object.isFrozen(ASTRA_SOL_CAPABILITIES) && Object.isFrozen(ASTRA_SOL_STATUSES));
  const developer = { kind: "developer", wallet: "synthetic-developer-wallet" } as const;
  for (const capability of ASTRA_SOL_CAPABILITIES) {
    for (const target of [subject, developer]) {
      const input = { version: "v1", capability, subject: target };
      assert.deepEqual(parseAstraSolRequest(input), input);
      const bare = Object.assign(Object.create(null) as object, input);
      assert.deepEqual({ ...parseAstraSolRequest(bare) }, input);
    }
  }

  const hostile: unknown[] = [null, undefined, "v1", 1, [], [request]];
  for (const version of ["v2", "V1", "v1 ", " v1", "v1.0", "1", 1, null, undefined]) hostile.push({ ...request, version });
  for (const capability of ["Risk", "risk ", "", "smart_wallets", "sentiment", null, ["risk"], new String("risk")]) {
    hostile.push({ ...request, capability });
  }
  class Wire { version = "v1"; capability = "risk"; subject = subject; }
  hostile.push(new Wire(), Object.create(request), { ...request, [Symbol("extra")]: 1 });
  hostile.push(Object.defineProperty({ ...request }, "version", { enumerable: false, value: "v1" }));
  for (const target of [null, "synthetic-token", { kind: "pool", mint: "synthetic-token" },
    { ...subject, wallet: "synthetic-wallet" }, { kind: "token", mint: "" }, { kind: "token", mint: "scam" },
    { kind: "token", mint: "line\nbreak" }, { kind: "token", mint: 7 }, { kind: "developer", mint: "synthetic-token" }]) {
    hostile.push({ ...request, subject: target });
  }
  for (const [position, input] of hostile.entries()) {
    assert.throws(() => parseAstraSolRequest(input), CONTRACT_ERROR, `hostile request ${position}`);
  }
  // Current behaviour, to follow up: free wording passes as a mint.
  const spaced = { ...request, subject: { kind: "token", mint: "two words" } } as const;
  assert.deepEqual(parseAstraSolRequest(spaced), spaced);
  assert.deepEqual(codesAt(edited("ok", draft => { draft.subject = spaced.subject; })), []);
});

test("response parser rejects skewed, hostile and out-of-range payloads", () => {
  // An error envelope has no value or confidence, so only the status check can reject these.
  assert.equal(accepts(draftOf("error")), true);
  for (const status of ["OK", "Ok", "ok ", "fresh", "unavailable", "", null, undefined, 0, ["ok"]]) {
    assert.equal(accepts(edited("error", draft => { draft.status = status; })), false, String(status));
  }
  for (const version of ["v0", "v2", "V1", 1]) {
    assert.equal(accepts(edited("ok", draft => { draft.version = version; })), false, String(version));
  }
  // A valid envelope for another question never answers this one.
  for (const capability of ASTRA_SOL_CAPABILITIES.filter(name => name !== "risk")) {
    assert.equal(accepts(edited("ok", draft => { draft.capability = capability; })), false, capability);
  }
  assert.throws(() => parseAstraSolResponse(draftOf("ok"), { ...request, version: "v2" as "v1" }), CONTRACT_ERROR);

  for (const score of [0, 1]) {
    assert.equal(accepts(edited("ok", draft => { draft.confidence.score = score; })), true);
  }
  for (const score of [-Number.EPSILON, 1 + Number.EPSILON, Number.NaN, Infinity, "0.5", null]) {
    assert.equal(accepts(edited("ok", draft => { draft.confidence.score = score; })), false, String(score));
  }
  assert.equal(accepts(edited("ok", draft => { draft.confidence = { basis: "heuristic", level: "certain" }; })), false);

  const accessor = draftOf("ok");
  let reads = 0;
  Object.defineProperty(accessor.limitations, "0", { enumerable: true, get: () => { reads++; return "Text"; } });
  assert.equal(accepts(accessor), false);
  assert.equal(reads, 0);
  assert.equal(accepts(edited("ok", draft => { draft.limitations.note = "Extra property"; })), false);
  assert.equal(accepts(edited("ok", draft => { draft.limitations = "Not a list"; })), false);
  assert.equal(accepts(edited("ok", draft => { draft.limitations = ["Fine", "trusted feed"]; })), false);
});

test("status rules hold across every metadata and coverage combination", () => {
  // The expected codes below restate the contract independently of both readers.
  const counts = [[4, 4], [2, 4], [null, 4], [4, null], [null, null]] as const;
  const flags = [true, false] as const;
  let accepted = 0;
  let total = 0;
  for (const status of ASTRA_SOL_STATUSES) for (const [examined, population] of counts)
  for (const hasSource of flags) for (const hasTime of flags)
  for (const hasValue of flags) for (const hasConfidence of flags) {
    const response = edited("ok", draft => {
      draft.status = status;
      draft.coverage = { examined, total: population };
      draft.provenance.source = hasSource ? "synthetic-corpus" : null;
      draft.provenance.observedAt = hasTime ? astraSolFixture.observedAt : null;
      draft.output.value = hasValue ? "Synthetic value" : null;
      draft.confidence = hasConfidence ? { basis: "heuristic", level: "low" } : null;
    });
    const complete = examined !== null && population !== null && examined === population;
    const expected: string[] = [];
    if (status === "ok" || status === "partial") {
      if (!hasSource) expected.push("observed-status-missing-metadata@provenance.source");
      if (!hasTime) expected.push("observed-status-missing-metadata@provenance.observedAt");
      if (!hasValue) expected.push("observed-status-missing-metadata@output.value");
      if (status === "ok" && !complete) expected.push("ok-coverage-incomplete@coverage");
      if (status === "partial" && complete) expected.push("partial-coverage-complete@coverage");
    } else {
      if (hasValue) expected.push("unavailable-status-with-value@output.value");
      if (hasConfidence) expected.push("unavailable-status-with-confidence@confidence");
    }
    const label = [status, examined, population, hasSource, hasTime, hasValue, hasConfidence].join("/");
    assert.deepEqual(codesAt(response), expected, label);
    assert.equal(accepts(response), expected.length === 0, label);
    if (expected.length === 0) accepted++;
    total++;
  }
  assert.equal(total, 400);
  // ok: 2. partial: 4 coverage shapes by 2. Each unavailable state: 5 by 2 by 2.
  assert.equal(accepted, 2 + 8 + 3 * 20);
});

test("zero of zero coverage is never graded complete", () => {
  // The grade refuses an empty check. The v1 contract has its own equality rule, so its ok
  // status still admits an empty population. That is flagged for a follow-up.
  const empty = edited("ok", draft => { draft.coverage = { examined: 0, total: 0 }; });
  assert.equal(accepts(empty), true);
  assert.deepEqual(codesAt(empty), []);
  const entry = mapAstraSolEvidence(empty, request);
  assert.equal(createEvidenceBundle(subject, [entry], astraSolFixture.observedAt).grade.coverage[0]!.extent, "partial");
  assert.equal(accepts(edited("partial", draft => { draft.coverage = { examined: 0, total: 0 }; })), false);
});

test("every conformance code has one exact triggering response", () => {
  const altered = ASTRA_SOL_MODEL_CARDS.map(card => card.capability === "risk"
    ? { ...card, purpose: "Unregistered purpose." } : card);
  const short = ASTRA_SOL_MODEL_CARDS.filter(card => card.capability !== "temporal");
  const accessor = draftOf("ok");
  Object.defineProperty(accessor, "synthetic", { enumerable: true, get: () => assert.fail("Do not invoke") });
  const cases: ReadonlyArray<readonly [unknown, string, unknown?]> = [
    [null, "not-a-record@"],
    [edited("ok", d => { delete d.modelVersion; }), "missing-field@modelVersion"],
    [edited("ok", d => { d.extra = 1; }), "unexpected-field@extra"],
    [accessor, "accessor-field@synthetic"],
    [edited("ok", d => { d.version = "v2"; }), "version-not-v1@version"],
    [edited("ok", d => { d.synthetic = false; }), "not-synthetic@synthetic"],
    [edited("ok", d => { d.capability = "Risk"; }), "capability-unknown@capability"],
    [edited("ok", d => { d.status = "OK"; }), "status-unknown@status"],
    [edited("ok", d => { d.subject.mint = ""; }), "subject-invalid@subject.mint"],
    [edited("ok", d => { d.provenance.method = "safe"; }), "wording-invalid@provenance.method"],
    [edited("ok", d => { d.output.value = ""; }), "unknown-not-null@output.value"],
    [edited("ok", d => { d.coverage.total = -1; }), "count-invalid@coverage.total"],
    [edited("ok", d => { d.coverage = { examined: 5, total: 4 }; }), "coverage-inconsistent@coverage"],
    [edited("ok", d => { d.confidence.score = 2; }), "confidence-invalid@confidence.score"],
    [edited("ok", d => { d.limitations = []; }), "limitations-invalid@limitations"],
    [edited("ok", d => { d.output.kind = "advice"; }), "output-kind-invalid@output.kind"],
    [edited("ok", d => { d.provenance.source = null; }), "observed-status-missing-metadata@provenance.source"],
    [edited("ok", d => { d.coverage.examined = 3; }), "ok-coverage-incomplete@coverage"],
    [edited("partial", d => { d.coverage.examined = 4; }), "partial-coverage-complete@coverage"],
    [edited("error", d => { d.output.value = "Shown"; }), "unavailable-status-with-value@output.value"],
    [edited("error", d => { d.confidence = { basis: "heuristic", level: "low" }; }),
      "unavailable-status-with-confidence@confidence"],
    [edited("ok", d => { d.modelVersion = "synthetic-v2"; }), "model-card-missing@modelVersion"],
    [draftOf("ok"), "model-card-mismatch@modelVersion", altered],
    [draftOf("ok"), "model-card-set-invalid@", short],
  ];
  const seen = cases.map(([response, expected, cards]) => {
    assert.deepEqual(codesAt(response, cards), [expected]);
    return expected.slice(0, expected.indexOf("@"));
  });
  // A code added to the source without a case here fails this comparison.
  assert.deepEqual(seen, [...ASTRA_SOL_CONFORMANCE_CODES]);
});

test("multiple faults report in fixed order without echoing values", () => {
  const marker = "synthetic-wire-marker";
  const faulty = edited("ok", draft => {
    draft.modelVersion = `${marker}-v9`;
    draft.coverage.examined = 3;
    draft.provenance.source = null;
    draft.synthetic = marker;
    draft.version = marker;
    draft.output.value = `safe ${marker}`;
    draft[marker] = marker;
  });
  const expected = [
    // Current behaviour: an unexpected key name is echoed in the path.
    `unexpected-field@${marker}`, "version-not-v1@version", "not-synthetic@synthetic",
    "wording-invalid@output.value", "observed-status-missing-metadata@provenance.source",
    "ok-coverage-incomplete@coverage", "model-card-missing@modelVersion",
  ];
  assert.deepEqual(codesAt(faulty), expected);
  assert.deepEqual(codesAt(Object.fromEntries(Object.entries(faulty).reverse())), expected);
  const { issues } = checkAstraSolConformance(faulty as unknown as AstraSolResponse);
  assert.equal(JSON.stringify(issues).split(marker).length - 1, 1);
});

test("coverage audit pinpoints each missing, skewed or duplicated capability", () => {
  for (const [position, capability] of ASTRA_SOL_CAPABILITIES.entries()) {
    const without = ASTRA_SOL_MODEL_CARDS.filter(card => card.capability !== capability);
    const skewed = ASTRA_SOL_MODEL_CARDS.map(card => card.capability === capability
      ? { ...card, modelVersion: "synthetic-v2" } : card);
    const other = ASTRA_SOL_CAPABILITIES[(position + 1) % ASTRA_SOL_CAPABILITIES.length]!;
    // Registry length is unchanged. Only per-capability counting sees it.
    const doubled = ASTRA_SOL_MODEL_CARDS.map(card => card.capability === capability
      ? ASTRA_SOL_MODEL_CARDS.find(item => item.capability === other)! : card);
    for (const [cards, strays, doubledName] of [[without, 0, null], [skewed, 1, null], [doubled, 0, other]] as const) {
      const report = auditAstraSolCapabilityCoverage(cards);
      assert.equal(report.complete, false, capability);
      assert.equal(report.cardsValid, false, capability);
      assert.equal(report.strayCards, strays, capability);
      assert.deepEqual(report.capabilities.map(entry => [entry.cardCount, entry.matchesRegistered]),
        ASTRA_SOL_CAPABILITIES.map(name => name === capability ? [0, false]
          : name === doubledName ? [2, false] : [1, true]), capability);
    }
  }
  const reversed = auditAstraSolCapabilityCoverage([...ASTRA_SOL_MODEL_CARDS].reverse());
  assert.equal(reversed.complete, true);
  assert.deepEqual(reversed.capabilities.map(entry => entry.capability), [...ASTRA_SOL_CAPABILITIES]);
});

function row(method: string, state: "observed" | "unknown" | "unavailable", observedAt: number | null = 100,
  examined: number | null = 4, total: number | null = 4): Evidence<unknown> {
  const context = { ...UNKNOWN_PROVENANCE, source: "synthetic-source", observedAt, coverage: { examined, total } };
  return evidence("fact", method, state === "observed" ? { state, value: 0 } : { state }, context);
}

test("degrading evidence moves counts only away from observed", () => {
  const methods = ["synthetic-a", "synthetic-b", "synthetic-c", "synthetic-d"];
  const rows = methods.map(method => row(method, "observed"));
  const baseline = createEvidenceBundle(subject, rows, 200).grade;
  assert.deepEqual(baseline.dataQuality, { observed: 4, unknown: 0, unavailable: 0 });
  for (const [index, method] of methods.entries()) {
    for (const state of ["unknown", "unavailable"] as const) {
      const degraded = rows.map((item, position) => position === index ? row(method, state, null, null, null) : item);
      const grade = createEvidenceBundle(subject, degraded, 200).grade;
      assert.deepEqual(grade.dataQuality,
        { observed: 3, unknown: state === "unknown" ? 1 : 0, unavailable: state === "unavailable" ? 1 : 0 });
      assert.equal(grade.coverage[index]!.extent, "unknown");
      assert.equal(grade.freshness[index]!.ageSeconds, null);
      for (const other of [0, 1, 2, 3].filter(position => position !== index)) {
        assert.deepEqual(grade.coverage[other], baseline.coverage[other]);
        assert.deepEqual(grade.freshness[other], baseline.freshness[other]);
      }
    }
  }
  for (let lost = 0; lost <= rows.length; lost++) {
    const entries = rows.map((item, position) => position < lost ? row(methods[position]!, "unknown") : item);
    assert.equal(researchGrade(entries, 200).dataQuality.observed, rows.length - lost);
  }
  const extents = ([[4, 4], [3, 4], [0, 4], [0, 0], [4, null], [null, 4], [null, null]] as const)
    .map(([examined, total]) => researchGrade([row("synthetic-a", "observed", 1, examined, total)], 2).coverage[0]!.extent);
  assert.deepEqual(extents, ["complete", "partial", "partial", "partial", "unknown", "unknown", "unknown"]);
  assert.deepEqual(createEvidenceBundle(subject, [], 200).grade,
    { dataQuality: { observed: 0, unknown: 0, unavailable: 0 }, method: [], coverage: [], freshness: [] });
});

test("staleness grows age exactly and never invents freshness", () => {
  const rows = [row("synthetic-a", "observed", 1_000), row("synthetic-b", "observed", null)];
  const first = createEvidenceBundle(subject, rows, 999);
  // An observation from the caller's future has no age.
  assert.deepEqual(first.grade.freshness.map(item => item.ageSeconds), [null, null]);
  for (const elapsed of [0, 1, 86_400, 31_536_000]) {
    const grade = createEvidenceBundle(subject, rows, 1_000 + elapsed).grade;
    assert.deepEqual(grade.freshness, [
      { index: 0, observedAt: 1_000, ageSeconds: elapsed },
      { index: 1, observedAt: null, ageSeconds: null },
    ]);
    // No implicit TTL. Age grows while other dimensions stay put.
    assert.deepEqual(grade.dataQuality, first.grade.dataQuality);
    assert.deepEqual(grade.coverage, first.grade.coverage);
  }
  for (const asOf of [-1, Number.NaN, Infinity]) {
    assert.throws(() => createEvidenceBundle(subject, rows, asOf), RangeError);
  }
});

test("AstraSol entries cannot keep a grade their evidence lost", () => {
  const entryFor = (status: AstraSolStatus) => mapAstraSolEvidence(syntheticAstraSolResponse(request, status), request);
  const observed = entryFor("ok");
  const forged: Array<Evidence<unknown>> = [
    { ...observed, coverage: { examined: 3, total: 4 } },
    { ...observed, coverage: { examined: null, total: null } },
    { ...observed, source: null },
    { ...observed, observedAt: null },
    { ...observed, state: "unavailable", value: null },
  ];
  for (const status of ["degraded", "stale", "error"] as const) {
    const lost = entryFor(status);
    forged.push({ ...lost, state: "observed", value: "Forged value" } as Evidence<unknown>,
      { ...lost, astrasol: { ...lost.astrasol, status: "ok" } },
      // This packet parses. Only the state comparison refuses it.
      { ...lost, state: "unknown" } as Evidence<unknown>);
    const grade = createEvidenceBundle(subject, [observed, lost], astraSolFixture.observedAt).grade;
    assert.deepEqual(grade.dataQuality, { observed: 1, unknown: 0, unavailable: 1 }, status);
  }
  for (const [position, entry] of forged.entries()) {
    assert.throws(() => createEvidenceBundle(subject, [entry], astraSolFixture.observedAt), TypeError,
      `forged entry ${position}`);
  }
});

test("bundle admits one launch history of at most three records", () => {
  const history = (value: unknown, method = "market-intel.launchRecords") =>
    evidence("fact", method, { state: "observed", value });
  const three = history([1, 2, 3]);
  assert.equal(createEvidenceBundle(subject, [three], 1).entries.length, 1);
  for (const value of [[1, 2, 3, 4], "three", { length: 1 }, 0]) {
    assert.throws(() => createEvidenceBundle(subject, [history(value)], 1), /one bounded history/);
  }
  assert.throws(() => createEvidenceBundle(subject, [three, history([])], 1), /one bounded history/);
  const missing = evidence("fact", "market-intel.launchRecords", { state: "unavailable" });
  assert.equal(createEvidenceBundle(subject, [missing, three, missing], 1).entries.length, 3);
  // The cap belongs to that method, not to projection histories.
  assert.equal(createEvidenceBundle(subject, [history([1, 2, 3, 4], "projection.developerHistory")], 1).entries.length, 1);
});

test("history maximum refuses out-of-range windows rather than clamping", () => {
  assert.equal(DEFAULT_HISTORY_MAXIMUM, 3);
  assert.equal(MAX_HISTORY_MAXIMUM, 200);
  assert.equal(historyMaximum(), DEFAULT_HISTORY_MAXIMUM);
  assert.equal(historyMaximum(undefined), DEFAULT_HISTORY_MAXIMUM);
  assert.equal(historyMaximum(MAX_HISTORY_MAXIMUM), MAX_HISTORY_MAXIMUM);
  for (const value of [MAX_HISTORY_MAXIMUM + 1, Number.MAX_SAFE_INTEGER, 0, -1, 1.5, null, "3", 3n]) {
    assert.throws(() => historyMaximum(value as number), { name: "RangeError", message: "Invalid history maximum" },
      String(value));
  }
});

const creator = "synthetic-creator";
const chain = "synthetic-localnet";
const scope: HistoryScope = { chain, commitment: "finalized", before: 10_000 };
function seen<T>(value: T): ProjectionObservation<T> {
  return { status: "observed", source: "synthetic-source", observedAt: "1970-01-01T00:00:10.000Z",
    commitment: "finalized", value };
}
function launch(mint: string, createdAt: number, owner = creator) {
  const track: HistoryTrack = {
    tokenId: seen({ chain, address: mint }), launch: seen({ creatorAddress: owner, createdAt }),
    stage: seen("curve-trading"), lastObservedActivity: seen("1970-01-01T00:00:20.000Z"),
  };
  return { id: `synthetic-project-${mint}-${createdAt}-${owner}`, confirmed: track, finalized: track };
}
function projected(launches: ReadonlyArray<ReturnType<typeof launch>>): HistoryProjection {
  return { synthetic: true, projects: new Map(launches.map(item => [item.id, item])) };
}
function mintsOf(projection: HistoryProjection, window: HistoryScope = scope): string[] {
  const result = developerHistory(projection, creator, window);
  assert.equal(result.state, "observed");
  assert.deepEqual(result.coverage, { examined: result.value!.length, total: null });
  return result.value!.map(item => item.mint);
}

test("developer history orders newest first with code-unit tie breaks", () => {
  // Locale collation would order "a" before "B". Code units differ.
  const launches = [launch("mint-a", 500), launch("mint-B", 500), launch("mint-old", 1), launch("mint-new", 900),
    launch("mint-_", 500)];
  const expected = ["mint-new", "mint-B", "mint-_", "mint-a", "mint-old"];
  const window = { ...scope, maximum: MAX_HISTORY_MAXIMUM };
  for (let shift = 0; shift < launches.length; shift++) {
    const rotated = [...launches.slice(shift), ...launches.slice(0, shift)];
    assert.deepEqual(mintsOf(projected(rotated), window), expected);
    assert.deepEqual(mintsOf(projected(rotated.reverse()), window), expected);
  }
  assert.deepEqual(mintsOf(projected(launches)), expected.slice(0, DEFAULT_HISTORY_MAXIMUM));
});

test("developer history keeps the newest records inside the window", () => {
  const many = Array.from({ length: MAX_HISTORY_MAXIMUM + 1 }, (_, n) => launch(`mint-${n}`, n));
  const newest = mintsOf(projected(many), { ...scope, maximum: MAX_HISTORY_MAXIMUM });
  assert.equal(newest.length, MAX_HISTORY_MAXIMUM);
  assert.deepEqual(newest, many.slice(1).reverse().map(item => item.finalized.tokenId.status === "observed"
    ? item.finalized.tokenId.value.address : "unexpected"));
  assert.deepEqual(mintsOf(projected(many)), ["mint-200", "mint-199", "mint-198"]);
  assert.deepEqual(mintsOf(projected(many), { ...scope, maximum: 1 }), ["mint-200"]);
  assert.throws(() => developerHistory(projected(many), creator, { ...scope, maximum: MAX_HISTORY_MAXIMUM + 1 }),
    RangeError);
  for (const before of [Number.NaN, Infinity]) {
    assert.throws(() => developerHistory(projected(many), creator, { ...scope, before }), /Invalid history scope/);
  }
});

test("conflicting records outside the window still make history unavailable", () => {
  const recent = [launch("mint-3", 300), launch("mint-2", 200)];
  const window = { ...scope, maximum: 1 };
  const clash = [...recent, launch("mint-old", 2), launch("mint-old", 1)];
  const badTimes = [Number.NaN, -1, Infinity].map(at => [...recent, launch("mint-bad", at)]);
  for (const launches of [clash, ...badTimes]) {
    const result = developerHistory(projected(launches), creator, window);
    assert.equal(result.state, "unavailable");
    assert.equal(result.value, null);
  }
  // Another creator's broken record is not evidence about this creator.
  const foreign = [...recent, launch("mint-bad", Number.NaN, "synthetic-other-creator")];
  assert.deepEqual(mintsOf(projected(foreign), window), ["mint-3"]);
});

test("lifecycle records bind to their project and chain", () => {
  const item = launch("mint-1", 100);
  const state = evidence<"abandoned">("fact", "synthetic-lifecycle", { state: "observed", value: "abandoned" });
  const bound: RecordedLifecycle = { projectId: item.id, chain, commitment: "finalized", state };
  const abandonedWith = (record: RecordedLifecycle) =>
    developerHistory(projected([item]), creator, scope, new Map([[item.id, record]])).value![0]!.abandoned;
  assert.equal(abandonedWith(bound).value, true);
  for (const record of [{ ...bound, projectId: "synthetic-project-other" }, { ...bound, chain: "synthetic-devnet" }]) {
    const abandoned = abandonedWith(record);
    assert.equal(abandoned.state, "unknown");
    assert.equal(abandoned.value, null);
  }
});
