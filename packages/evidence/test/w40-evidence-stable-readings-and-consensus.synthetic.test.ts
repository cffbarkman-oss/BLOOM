import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { mapAstraSolEvidence } from "../src/astrasol.js";
import { evidence, type Evidence, type EvidenceState, type NonPredictionKind } from "../src/evidence.js";
import { withFreshness, type FreshEvidence, type FreshnessPolicy } from "../src/freshness.js";
import {
  consensusSummary, reconcileField,
  type ConsensusBasis, type ConsensusReading, type ReadingOrigin, type ReconciledField, type SourceReading,
} from "../src/reconcile.js";
import { syntheticAstraSolResponse } from "./fixtures/astrasol-contract.synthetic.js";

// Synthetic readings only: no network, clock or environment.
//
// Strict deep equality uses Object.is: -0 and 0 differ in every check.
const BASIS = "one synthetic account, one synthetic field";
const METHOD = "synthetic.field";
const AS_OF = 1_000;
const LIMIT = 60;

type Reading = SourceReading<unknown>;
type Patch = Readonly<Record<string, unknown>>;

const limits = (freshnessSeconds: Readonly<Record<string, number | null>>): FreshnessPolicy =>
  ({ status: "PREFERRED planning values, not final", freshnessSeconds });
const POLICY = limits({ [METHOD]: LIMIT });

/** A plain, unfrozen reading: a write to caller data would succeed and show. */
function read(origin: ReadingOrigin, source: string | null, state: EvidenceState, value: unknown, patch: Patch = {}, basis = BASIS): Reading {
  return {
    origin, basis,
    evidence: {
      source, observedAt: AS_OF, method: METHOD, coverage: { examined: 1, total: 1 },
      confidence: null, modelCard: null, kind: "fact", state, value, ...patch,
    } as Evidence<unknown>,
  };
}
const provider = (source: string | null, value: unknown, patch: Patch = {}): Reading => read("provider", source, "observed", value, patch);
const bark = (value: unknown, patch: Patch = {}): Reading => read("bark-read", "synthetic-bark-read", "observed", value, patch);

const names = (list: readonly Reading[]): (string | null)[] => list.map(reading => reading.evidence.source);

function only<T>(bases: readonly T[]): T {
  assert.equal(bases.length, 1);
  return bases[0]!;
}
const summary = (readings: readonly Reading[], asOf: number | null = AS_OF, policy: FreshnessPolicy = POLICY): ConsensusBasis<unknown> =>
  only(consensusSummary(reconcileField(readings), asOf, policy).bases);

/** The expected summary entry of a reading, with its age written out by hand. */
const aged = (reading: Reading, ageSeconds: number | null, state: "fresh" | "stale" | "unknown", limitSeconds: number | null = LIMIT): Reading =>
  ({ ...reading, evidence: { ...reading.evidence, freshness: { ageSeconds, limitSeconds, state } } as FreshEvidence<unknown> });

function objectsIn(value: unknown): object[] {
  return typeof value === "object" && value !== null ? [value, ...Object.values(value).flatMap(objectsIn)] : [];
}

/** The same data behind getters. Each field answers once; every later read gives null and is counted. */
function answersOnce(value: unknown, path: string, reads: Map<string, number>): unknown {
  if (typeof value !== "object" || value === null) return value;
  const target: object = Array.isArray(value) ? [] : {};
  for (const [key, item] of Object.entries(value)) {
    const at = path + "." + key;
    const inner = answersOnce(item, at, reads);
    reads.set(at, 0);
    Object.defineProperty(target, key, { enumerable: true, configurable: true, get: () => {
      const count = reads.get(at)! + 1;
      reads.set(at, count);
      return count === 1 ? inner : null;
    } });
  }
  return target;
}

// Stable readings.

test("every caller field is read once and the first answer is the one returned", () => {
  const readings = [
    provider("synthetic-provider-a", { holders: [{ count: 1n }, { count: 2n }] },
      { confidence: { basis: "source-reported", score: 0.5 }, coverage: { examined: 2, total: 5 } }),
    read("provider", "synthetic-provider-b", "unknown", null),
    bark({ holders: [{ count: 1n }, { count: 2n }] }, { confidence: { basis: "heuristic", level: "low" } }),
  ];
  const reads = new Map<string, number>();
  const result = reconcileField(answersOnce(readings, "readings", reads) as Reading[]);
  assert.deepEqual(result, reconcileField(readings));
  assert.deepEqual(only(result.bases).readings, readings);
  // Three readings of three fields, their evidence, and the nested provenance and values.
  assert.ok(reads.has("readings.0.evidence.value.holders.1.count") && reads.has("readings.2.evidence.confidence.level"));
  assert.deepEqual([...reads].filter(([, count]) => count !== 1), []);
});

test("a field that validation would see but a copy would lose is refused", () => {
  const good = provider("synthetic-provider-a", 1n);
  const hidden = { ...good.evidence };
  Object.defineProperty(hidden, "value", { value: 1n, enumerable: false });
  assert.throws(() => reconcileField([{ ...good, evidence: hidden }]), { name: "TypeError", message: "reading 0 is observed without a value" });

  // Class instances and inherited records are never plain data.
  class Entry { constructor() { Object.assign(this, good.evidence); } }
  for (const instance of [new Entry(), Object.create(good.evidence), Object.assign(Object.create({}), good.evidence)]) {
    assert.throws(() => reconcileField([good, { ...good, evidence: instance as Evidence<unknown> }]),
      { name: "TypeError", message: "reading 1 evidence must be plain data" });
  }
  // A record without a prototype is plain data.
  const bare = Object.assign(Object.create(null), good.evidence) as Evidence<unknown>;
  assert.deepEqual(reconcileField([{ ...good, evidence: bare }]), reconcileField([good]));
});

test("a list that shrinks while it is read is refused, never cut short", () => {
  const readings = [provider("synthetic-provider-a", "present"), provider("synthetic-provider-b", "revoked")];
  const shrinking = { ...readings[0]!, get origin(): ReadingOrigin { readings.length = 1; return "provider"; } };
  readings[0] = shrinking;
  assert.throws(() => reconcileField(readings), { name: "TypeError", message: "Readings must be a dense array" });
});

test("malformed provenance refuses the field, and the message names only the broken rule", () => {
  const good = provider("synthetic-provider-a", 1n);
  const without = (key: string): Reading =>
    ({ ...good, evidence: Object.fromEntries(Object.entries(good.evidence).filter(([name]) => name !== key)) as Evidence<unknown> });
  const withPatch = (patch: Patch): Reading => provider("synthetic-provider-a", 1n, patch);

  const count = "evidence: Invalid coverage count";
  const time = "evidence: Invalid observation time";
  const claim = "evidence: Invalid confidence basis or level";
  const score = "evidence: Invalid source confidence";
  const cases: [Reading, string][] = [
    // An absent field is malformed, never read as "not established".
    [without("source"), "evidence source must be text or null"],
    [without("method"), "evidence method must be text"],
    [without("observedAt"), time],
    [without("coverage"), "evidence coverage must be an object"],
    [without("confidence"), "evidence confidence must be an object or null"],
    [withPatch({ source: 7 }), "evidence source must be text or null"],
    [withPatch({ source: ["synthetic-provider-a"] }), "evidence source must be text or null"],
    [withPatch({ method: null }), "evidence method must be text"],
    [withPatch({ observedAt: -1 }), time],
    [withPatch({ observedAt: "1000" }), time],
    [withPatch({ observedAt: 1000n }), time],
    [withPatch({ coverage: null }), "evidence coverage must be an object"],
    [withPatch({ coverage: [1, 1] }), "evidence coverage must be an object"],
    [withPatch({ coverage: { examined: 1 } }), count],
    [withPatch({ coverage: { examined: 1.5, total: 2 } }), count],
    [withPatch({ coverage: { examined: -1, total: 2 } }), count],
    [withPatch({ coverage: { examined: 1n, total: 2n } }), count],
    [withPatch({ coverage: { examined: 3, total: 2 } }), "evidence: Examined exceeds total"],
    [withPatch({ confidence: 0.9 }), "evidence confidence must be an object or null"],
    [withPatch({ confidence: {} }), claim],
    [withPatch({ confidence: { basis: "heuristic", level: "certain" } }), claim],
    [withPatch({ confidence: { basis: "source-reported", score: 1.01 } }), score],
    [withPatch({ confidence: { basis: "source-reported", score: "1" } }), score],
  ];
  for (const [bad, message] of cases) {
    for (const at of [0, 1]) {
      const list = [bark(1n)];
      list.splice(at, 0, bad);
      assert.throws(() => reconcileField(list), { name: "TypeError", message: "reading " + at + " " + message });
    }
  }
  // A reading without a value has provenance too.
  assert.throws(() => reconcileField([read("provider", "synthetic-provider-a", "unavailable", null, { observedAt: -1 })]),
    { message: "reading 0 " + time });
});

test("whatever evidence() builds is accepted unchanged, null provenance included", () => {
  const count = fc.option(fc.nat({ max: 50 }), { nil: null });
  const confidence = fc.option(fc.oneof(
    fc.record({ basis: fc.constant("source-reported" as const), score: fc.integer({ min: 0, max: 100 }).map(n => n / 100) }),
    fc.record({ basis: fc.constant("heuristic" as const), level: fc.constantFrom("low" as const, "medium" as const, "high" as const) }),
  ), { nil: null });
  const context = fc.record({
    source: fc.constantFrom(null, "synthetic-provider-a"), observedAt: fc.option(fc.nat({ max: 5_000 }), { nil: null }),
    coverage: fc.tuple(count, count).map(([a, b]) => a !== null && b !== null && a > b ? { examined: b, total: a } : { examined: a, total: b }),
    confidence,
  });
  const input = fc.oneof(
    fc.constantFrom({ state: "unknown" as const }, { state: "unavailable" as const }),
    fc.constantFrom<unknown>(false, 0, 0n, "", "present", [], { amount: 2n ** 64n }).map(value => ({ state: "observed" as const, value })),
  );
  const seen = new Set<string>();
  fc.assert(fc.property(fc.constantFrom<NonPredictionKind>("fact", "interpretation", "risk"), input, context, (kind, value, provenance) => {
    // The second method has a model card, and it travels with the reading.
    const entry = evidence(kind, provenance.observedAt === null ? METHOD : "market-intel.launchRecords", value, provenance);
    seen.add(entry.state);
    const readings: Reading[] = [{ origin: "provider", basis: BASIS, evidence: entry }];
    assert.deepEqual(only(reconcileField(readings).bases).readings, readings);
  }), { numRuns: 300, seed: 40291 });
  assert.deepEqual([...seen].sort(), ["observed", "unavailable", "unknown"]);
});

// The sign of zero.

test("negative zero is reported as zero in either input order, at any depth", () => {
  const pairs: [unknown, unknown, unknown][] = [
    [0, -0, 0],
    [{ shareBps: -0, legs: [1, -0] }, { shareBps: 0, legs: [1, 0] }, { shareBps: 0, legs: [1, 0] }],
    [[-0, [0]], [0, [-0]], [0, [0]]],
  ];
  for (const [a, b, plain] of pairs) {
    for (const [left, right] of [[a, b], [b, a], [a, a], [b, b]]) {
      const readings = [provider("synthetic-provider-a", left), provider("synthetic-provider-b", right)];
      const basis = only(reconcileField(readings).bases);
      assert.equal(basis.state, "observed");
      assert.deepEqual(basis.value, plain);
      assert.deepEqual(basis.sources.map(reading => reading.evidence.value), [plain, plain]);
      assert.deepEqual(basis.readings.map(reading => reading.evidence.value), [plain, plain]);
    }
  }
  // Provenance counts too, since an age would keep the sign.
  const odd = provider("synthetic-provider-a", 1, {
    observedAt: -0, coverage: { examined: -0, total: -0 }, confidence: { basis: "source-reported", score: -0 },
  });
  assert.deepEqual(only(reconcileField([odd]).bases).readings, [provider("synthetic-provider-a", 1, {
    observedAt: 0, coverage: { examined: 0, total: 0 }, confidence: { basis: "source-reported", score: 0 },
  })]);
  assert.ok(Object.is(odd.evidence.observedAt, -0), "the caller keeps what it supplied");
});

test("only the number -0 is rewritten, so missing stays missing and types stay apart", () => {
  const missing = [read("provider", "synthetic-provider-a", "unknown", null), read("bark-read", "synthetic-bark-read", "unavailable", null)];
  const unanswered = only(reconcileField(missing).bases);
  assert.deepEqual([unanswered.state, unanswered.value, unanswered.readings], ["unknown", null, missing]);

  // A missing reading beside a zero is not a second zero.
  const beside = only(reconcileField([provider("synthetic-provider-b", -0), ...missing]).bases);
  assert.deepEqual([beside.value, names(beside.sources)], [0, ["synthetic-provider-b"]]);
  assert.deepEqual(beside.readings.map(reading => reading.evidence.value), [0, null, null]);

  for (const kept of [{ address: null }, [null], 0n, false, "-0", "0", Number.MIN_VALUE, -Number.MIN_VALUE, -1]) {
    const pair = [provider("synthetic-provider-a", kept), provider("synthetic-provider-b", -0)];
    const basis = only(reconcileField(pair).bases);
    assert.equal(basis.reason, "sources-disagree");
    assert.deepEqual(basis.disagreements.map(reading => reading.evidence.value), [kept, 0]);
  }
});

// Consensus summary.

test("agreed: the value, its sources, and a mark on each stale or missing reading", () => {
  const readings = [
    provider("synthetic-provider-a", "revoked", { observedAt: 990 }),
    read("bark-read", "synthetic-bark-read", "unavailable", null, { observedAt: 995 }),
    provider("synthetic-provider-b", "revoked", { observedAt: 900 }),
    read("provider", "synthetic-provider-c", "unknown", null, { observedAt: 100 }),
    provider("synthetic-provider-d", "revoked", { observedAt: null }),
  ];
  assert.deepEqual(consensusSummary(reconcileField(readings), AS_OF, POLICY), { asOf: AS_OF, bases: [{
    basis: BASIS, kind: "fact", outcome: "agreed", state: "observed", value: "revoked", valueFreshness: "fresh",
    agreeing: [aged(readings[0]!, 10, "fresh"), aged(readings[2]!, 100, "stale"), aged(readings[4]!, null, "unknown")],
    conflicts: [],
    missing: [aged(readings[1]!, 5, "fresh"), aged(readings[3]!, 900, "stale")],
  }] });
});

test("sources-disagree: no value, and each conflicting value lists its own sources", () => {
  const readings = [
    provider("synthetic-provider-a", { present: true }, { observedAt: 100 }),
    provider("synthetic-provider-b", { present: false }),
    read("provider", "synthetic-provider-c", "unknown", null),
    provider("synthetic-provider-d", { present: true }),
    provider(null, { present: false, address: null }),
  ];
  // The lone stale value is not outvoted, and the unnamed source is not dropped.
  assert.deepEqual(summary(readings), {
    basis: BASIS, kind: "fact", outcome: "sources-disagree", state: "unknown", value: null, valueFreshness: null, agreeing: [],
    conflicts: [
      { value: { present: true }, readings: [aged(readings[0]!, 900, "stale"), aged(readings[3]!, 0, "fresh")] },
      { value: { present: false }, readings: [aged(readings[1]!, 0, "fresh")] },
      { value: { present: false, address: null }, readings: [aged(readings[4]!, 0, "fresh")] },
    ],
    missing: [aged(readings[2]!, 0, "fresh")],
  });

  // Two Bark reads that differ leave no value either. Both stay in view beside the provider.
  const torn = [bark("present"), bark("revoked"), provider("synthetic-provider-a", "revoked")];
  const basis = summary(torn);
  assert.deepEqual([basis.outcome, basis.value], ["sources-disagree", null]);
  assert.deepEqual(basis.conflicts.map(conflict => [conflict.value, conflict.readings.map(reading => reading.origin)]),
    [["present", ["bark-read"]], ["revoked", ["bark-read", "provider"]]]);
});

test("bark-read-disputed: Bark's own read stands and is never called agreed", () => {
  const readings = [
    provider("synthetic-provider-a", 3100n), provider("synthetic-provider-b", 2900n),
    bark(3000n, { observedAt: 500 }), provider("synthetic-provider-c", 3100n),
  ];
  assert.deepEqual(summary(readings), {
    basis: BASIS, kind: "fact", outcome: "bark-read-disputed", state: "observed", value: 3000n,
    // Fresh providers report otherwise, and only the old Bark read supports the value.
    valueFreshness: "stale",
    agreeing: [aged(readings[2]!, 500, "stale")],
    conflicts: [
      { value: 3100n, readings: [aged(readings[0]!, 0, "fresh"), aged(readings[3]!, 0, "fresh")] },
      { value: 2900n, readings: [aged(readings[1]!, 0, "fresh")] },
    ],
    missing: [],
  });
});

test("not-observed: nothing is claimed, and each reading stays unknown or unavailable", () => {
  const unknown = read("provider", "synthetic-provider-a", "unknown", null, { observedAt: 100 });
  const unavailable = read("bark-read", "synthetic-bark-read", "unavailable", null, { observedAt: null });
  for (const [readings, state] of [[[unavailable, unknown], "unknown"], [[unavailable], "unavailable"]] as const) {
    assert.deepEqual(summary(readings), {
      basis: BASIS, kind: "fact", outcome: "not-observed", state, value: null, valueFreshness: null, agreeing: [], conflicts: [],
      missing: readings.map(reading => reading === unknown ? aged(unknown, 900, "stale") : aged(unavailable, null, "unknown")),
    });
  }
});

test("fresh needs a limit, a read time and an observation time", () => {
  const at = (observedAt: number | null, asOf: number | null, policy: FreshnessPolicy | undefined, method = METHOD) => {
    const field = reconcileField([provider("synthetic-provider-a", 1, { observedAt, method })]);
    const basis = only((policy === undefined ? consensusSummary(field, asOf) : consensusSummary(field, asOf, policy)).bases);
    const { freshness } = basis.agreeing[0]!.evidence;
    // One source: the value is exactly as current as it is.
    assert.equal(basis.valueFreshness, freshness.state);
    return [freshness.state, freshness.ageSeconds, freshness.limitSeconds];
  };
  assert.deepEqual(at(AS_OF - LIMIT, AS_OF, POLICY), ["fresh", LIMIT, LIMIT]);
  assert.deepEqual(at(AS_OF - LIMIT - 1, AS_OF, POLICY), ["stale", LIMIT + 1, LIMIT]);
  assert.deepEqual(at(AS_OF, AS_OF, limits({ [METHOD]: 0 })), ["fresh", 0, 0]);
  assert.deepEqual(at(AS_OF + 1, AS_OF, POLICY), ["unknown", null, LIMIT], "a future time has no age");
  assert.deepEqual(at(null, AS_OF, POLICY), ["unknown", null, LIMIT]);
  assert.deepEqual(at(0, null, POLICY), ["unknown", null, LIMIT]);
  // No limit is approved yet, so the default policy only shows the age.
  assert.deepEqual(at(0, AS_OF, undefined), ["unknown", AS_OF, null]);
  assert.deepEqual(at(0, AS_OF, limits({ [METHOD]: null })), ["unknown", AS_OF, null]);
  assert.deepEqual(at(0, AS_OF, limits({ "synthetic.other": LIMIT })), ["unknown", AS_OF, null]);
  assert.deepEqual(at(0, AS_OF, POLICY, "toString"), ["unknown", AS_OF, null], "an inherited name is not a limit");
});

test("the value is stale only when every agreeing reading is stale", () => {
  const times = { fresh: AS_OF, stale: 0, unknown: null } as const;
  type Age = keyof typeof times;
  const table: [Age[], Age][] = [
    [["stale", "stale"], "stale"], [["stale", "unknown"], "unknown"], [["unknown", "unknown"], "unknown"],
    [["stale", "fresh"], "fresh"], [["unknown", "fresh"], "fresh"], [["stale", "unknown", "fresh"], "fresh"],
  ];
  for (const [ages, expected] of table) {
    for (const order of [ages, [...ages].reverse()]) {
      const agreeing = order.map((age, i) => provider("synthetic-provider-" + i, 5n, { observedAt: times[age] }));
      assert.equal(summary(agreeing).valueFreshness, expected, order.join(" "));
      // A fresh source that differs or has no value says nothing about this one.
      const withOthers = [bark(5n, { observedAt: times[order[0]!] }), ...agreeing, provider("synthetic-other", 6n),
        read("provider", "synthetic-provider-x", "unknown", null)];
      const basis = summary(withOthers);
      assert.deepEqual([basis.outcome, basis.valueFreshness], ["bark-read-disputed", expected], order.join(" "));
    }
  }
});

test("bases stay side by side, each explained alone", () => {
  const top10 = "top 10 token accounts, share of mint supply";
  const top20 = "top 20 token accounts, share of mint supply";
  const field = reconcileField([
    read("provider", "synthetic-provider-a", "observed", 31n, {}, top10),
    read("bark-read", "synthetic-bark-read", "observed", 42n, { kind: "risk" }, top20),
    read("provider", "synthetic-provider-b", "observed", 29n, {}, top10),
  ]);
  const { bases } = consensusSummary(field, AS_OF, POLICY);
  assert.deepEqual(bases.map(basis => [basis.basis, basis.kind, basis.outcome, basis.value]),
    [[top10, "fact", "sources-disagree", null], [top20, "risk", "agreed", 42n]]);
});

test("a field edited after reconciling cannot hide a conflict or claim a value", () => {
  const readings = [provider("synthetic-provider-a", "present"), provider("synthetic-provider-b", "revoked")];
  const honest = reconcileField(readings);
  const basis = only(honest.bases);
  const edited = { bases: [{ ...basis, state: "observed", value: "revoked", reason: null, sources: [basis.readings[1]!], disagreements: [] }] };
  assert.deepEqual(consensusSummary(edited as ReconciledField<unknown>, AS_OF, POLICY), consensusSummary(honest, AS_OF, POLICY));

  // The readings are checked as they were the first time.
  const broken = (patch: Patch) => ({ bases: [{ ...basis, ...patch }] }) as unknown as ReconciledField<unknown>;
  assert.throws(() => consensusSummary({ bases: [] }, AS_OF), { name: "RangeError", message: "A field needs at least one reading to reconcile" });
  assert.throws(() => consensusSummary(broken({ readings: [] }), AS_OF), RangeError);
  assert.throws(() => consensusSummary(broken({ readings: [readings[0], , readings[1]] }), AS_OF), /^TypeError: reading 1 must be an object$/);
  assert.throws(() => consensusSummary(broken({ readings: [readings[0], { ...readings[1]!, origin: "other" }] }), AS_OF), /reading 1 origin/);
  assert.throws(() => consensusSummary({ bases: [basis, , basis] } as unknown as ReconciledField<unknown>, AS_OF), TypeError);
});

test("a malformed read time or policy is refused, not read as no limit", () => {
  const field = reconcileField([provider("synthetic-provider-a", 1)]);
  for (const asOf of [Number.NaN, Number.POSITIVE_INFINITY, -1, undefined, "1000", 1000n]) {
    assert.throws(() => consensusSummary(field, asOf as number, POLICY), { name: "RangeError", message: "Invalid freshness inputs" });
  }
  for (const policy of [null, {}, { freshnessSeconds: { [METHOD]: LIMIT } }, limits({ [METHOD]: -1 }), limits({ [METHOD]: 1.5 })]) {
    assert.throws(() => consensusSummary(field, AS_OF, policy as FreshnessPolicy), { name: "TypeError", message: "Invalid freshness policy" });
  }
  // The limit that was checked is the limit that is used for every reading.
  const reads = new Map<string, number>();
  const two = reconcileField([provider("synthetic-provider-a", 1), provider("synthetic-provider-b", 1)]);
  const { agreeing } = only(consensusSummary(two, AS_OF, answersOnce(POLICY, "policy", reads) as FreshnessPolicy).bases);
  assert.deepEqual(agreeing.map(reading => reading.evidence.freshness.limitSeconds), [LIMIT, LIMIT]);
  assert.deepEqual([...reads.values()], [1, 1, 1]);
});

test("the summary is frozen and detached, and nothing supplied is changed or frozen", () => {
  const readings = [
    provider("synthetic-provider-a", { legs: [{ amount: 1n }, { share: -0 }] }),
    provider("synthetic-provider-b", { legs: [{ amount: 2n }, { share: 0 }] }),
    read("provider", "synthetic-provider-c", "unknown", null),
  ];
  // A hand-built field that shares the caller's own unfrozen objects.
  const field = { bases: [{ basis: BASIS, kind: "fact", readings }] } as unknown as ReconciledField<unknown>;
  const policy = limits({ [METHOD]: LIMIT });
  const before = structuredClone([field, policy]);
  const result = consensusSummary(field, AS_OF, policy);
  assert.deepEqual([field, policy], before);
  assert.ok(objectsIn([field, policy]).every(item => !Object.isFrozen(item)));
  assert.ok(objectsIn(result).every(item => Object.isFrozen(item)));

  const kept = structuredClone(result);
  (readings[0]!.evidence.value as { legs: { amount?: bigint }[] }).legs[0]!.amount = 9n;
  (readings[1]!.evidence.coverage as { examined: number }).examined = 0;
  readings.pop();
  assert.deepEqual(result, kept);
});

test("synthetic disclosures and earlier ages travel correctly into the summary", () => {
  const request = { version: "v1", capability: "reasoning", subject: { kind: "token", mint: "synthetic-mint" } } as const;
  const entry = mapAstraSolEvidence(syntheticAstraSolResponse(request, "ok"), request);
  assert.notEqual(entry.kind, "prediction");
  const basis = summary([{ origin: "provider", basis: BASIS, evidence: entry }]);
  const [reading] = [...basis.agreeing, ...basis.missing];
  assert.equal(reading?.evidence.astrasol?.synthetic, true);
  assert.deepEqual(reading?.evidence.astrasol, entry.astrasol);

  // An age from an earlier read time is replaced: fresh then, stale now.
  const early = provider("synthetic-provider-a", 1, { observedAt: 100 });
  const decorated: ConsensusReading<unknown> = { ...early, evidence: withFreshness(early.evidence, 110, POLICY) };
  assert.equal(decorated.evidence.freshness.state, "fresh");
  assert.deepEqual(summary([decorated]).agreeing, [aged(early, 900, "stale")]);
});

// Property: the outcomes restated over small synthetic values, both zeros included.
const drawn = fc.record({
  origin: fc.constantFrom<ReadingOrigin>("bark-read", "provider", "provider"),
  state: fc.constantFrom<EvidenceState>("observed", "observed", "observed", "unknown", "unavailable"),
  value: fc.constantFrom(0, -0, 1),
  observedAt: fc.constantFrom(null, 0, AS_OF - LIMIT - 1, AS_OF - LIMIT, AS_OF, AS_OF + 1),
});

test("each reading lands in one place, and time never moves it", () => {
  const seen = new Map<string, number>();
  fc.assert(fc.property(fc.array(drawn, { minLength: 1, maxLength: 7 }), list => {
    const readings = list.map((item, i) => read(item.origin, "synthetic-source-" + i, item.state,
      item.state === "observed" ? item.value : null, { observedAt: item.observedAt }));
    const basis = summary(readings);
    seen.set(basis.outcome, (seen.get(basis.outcome) ?? 0) + 1);

    // The expected value is 0 or 1, so a surviving sign fails here.
    const observed = list.filter(item => item.state === "observed").map(item => ({ ...item, value: item.value === 1 ? 1 : 0 }));
    const own = observed.filter(item => item.origin === "bark-read");
    const deciding = new Set((own.length > 0 ? own : observed).map(item => item.value));
    const [value] = deciding;
    const outcome = deciding.size === 0 ? "not-observed" : deciding.size > 1 ? "sources-disagree"
      : observed.some(item => item.value !== value) ? "bark-read-disputed" : "agreed";
    assert.equal(basis.outcome, outcome);
    assert.deepEqual(basis.value, deciding.size === 1 ? value : null);

    const placed = [...basis.agreeing, ...basis.conflicts.flatMap(conflict => conflict.readings), ...basis.missing];
    assert.deepEqual(names(placed).sort(), names(readings).sort());
    assert.ok(basis.agreeing.every(reading => Object.is(reading.evidence.value, value)));
    assert.ok(basis.missing.every(reading => reading.evidence.state !== "observed" && reading.evidence.value === null));
    for (const conflict of basis.conflicts) {
      assert.ok(conflict.readings.length > 0 && conflict.readings.every(reading => Object.is(reading.evidence.value, conflict.value)));
      assert.ok(basis.value === null || !Object.is(conflict.value, basis.value));
    }
    assert.equal(new Set(basis.conflicts.map(conflict => conflict.value)).size, basis.conflicts.length);
    for (const reading of placed) {
      const { observedAt, freshness } = reading.evidence;
      assert.equal(freshness.state, observedAt === null || observedAt > AS_OF ? "unknown" : observedAt < AS_OF - LIMIT ? "stale" : "fresh");
    }

    // Reversed input at one shared time gives the same outcome, value and groups.
    const moved = summary(readings.map(reading => ({ ...reading, evidence: { ...reading.evidence, observedAt: 1 } })).reverse());
    const groups = (from: ConsensusBasis<unknown>) =>
      [from.outcome, from.value, names(from.agreeing).sort(), names(from.missing).sort(),
        from.conflicts.map(conflict => [conflict.value, names(conflict.readings).sort()]).sort()];
    assert.deepEqual(groups(moved), groups(basis));
    // Summarizing is repeatable, and the field's own summary value never differs from it.
    const field = reconcileField(readings);
    assert.deepEqual(only(consensusSummary(field, AS_OF, POLICY).bases), basis);
    assert.deepEqual([only(field.bases).state, only(field.bases).value], [basis.state, basis.value]);
  }), { numRuns: 400, seed: 40292 });
  assert.deepEqual([...seen.keys()].sort(), ["agreed", "bark-read-disputed", "not-observed", "sources-disagree"]);
});
