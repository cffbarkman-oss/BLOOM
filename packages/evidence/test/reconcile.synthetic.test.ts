import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { coverage, evidence, type Evidence, type NonPredictionKind } from "../src/evidence.js";
import { reconcileField, type ReadingOrigin, type ReconciledBasis, type SourceReading } from "../src/reconcile.js";

// Synthetic readings only: no network, clock or environment.
const MINT_AUTHORITY = "one mint account, mint authority";
const TOP_20 = "top 20 token accounts, share of mint supply";
const TOP_10 = "top 10 token accounts, share of mint supply";

function seen<T>(origin: ReadingOrigin, basis: string, value: T, source: string, observedAt = 100,
  kind: NonPredictionKind = "fact"): SourceReading<T> {
  return {
    origin, basis,
    evidence: evidence(kind, "synthetic.field", { state: "observed", value }, {
      source, observedAt, coverage: coverage(1, 1), confidence: null,
    }),
  };
}

function missing(origin: ReadingOrigin, basis: string, state: "unknown" | "unavailable", source: string): SourceReading<never> {
  return { origin, basis, evidence: evidence("fact", "synthetic.field", { state }, {
    source, observedAt: 100, coverage: coverage(null, null), confidence: null,
  }) };
}

const names = (list: readonly SourceReading<unknown>[]): (string | null)[] => list.map(reading => reading.evidence.source);

function only<T>(bases: readonly ReconciledBasis<T>[]): ReconciledBasis<T> {
  assert.equal(bases.length, 1);
  const basis = bases[0];
  assert.ok(basis !== undefined);
  return basis;
}

/** Every number and bigint anywhere in a value, to prove no midpoint was made. */
function numbers(value: unknown): (number | bigint)[] {
  if (typeof value === "number" || typeof value === "bigint") return [value];
  if (Array.isArray(value)) return value.flatMap(numbers);
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(numbers);
  return [];
}

const REVOKED = { present: false } as const;
const PRESENT = { present: true, address: "synthetic-authority-a" } as const;

test("agreeing sources give observed with every agreeing source listed", () => {
  const field = reconcileField([
    seen("provider", MINT_AUTHORITY, REVOKED, "synthetic-provider-a", 100),
    seen("provider", MINT_AUTHORITY, REVOKED, "synthetic-provider-b", 300),
    seen("provider", MINT_AUTHORITY, REVOKED, "synthetic-provider-c", 200),
  ]);
  const basis = only(field.bases);
  assert.equal(basis.state, "observed");
  assert.deepEqual(basis.value, REVOKED);
  assert.equal(basis.reason, null);
  assert.equal(basis.basis, MINT_AUTHORITY);
  assert.equal(basis.kind, "fact");
  // Input order, not time order; each source keeps its own time.
  assert.deepEqual(names(basis.sources), ["synthetic-provider-a", "synthetic-provider-b", "synthetic-provider-c"]);
  assert.deepEqual(basis.sources.map(reading => reading.evidence.observedAt), [100, 300, 200]);
  assert.deepEqual(basis.disagreements, []);
  assert.deepEqual(names(basis.readings), names(basis.sources));
});

test("zero and false are observations that agree, never missing values", () => {
  for (const value of [0, 0n, false, [] as number[], { count: 0 }]) {
    const basis = only(reconcileField([
      seen("provider", "synthetic basis", value, "synthetic-provider-a"),
      seen("provider", "synthetic basis", value, "synthetic-provider-b"),
    ]).bases);
    assert.equal(basis.state, "observed", String(value));
    assert.deepEqual(basis.value, value);
    assert.equal(basis.sources.length, 2);
  }
});

test("agreement ignores record key order but never coerces types", () => {
  const agree = only(reconcileField([
    seen("provider", "synthetic basis", { a: 1, b: [2n, "x"] }, "synthetic-provider-a"),
    seen("provider", "synthetic basis", { b: [2n, "x"], a: 1 }, "synthetic-provider-b"),
  ]).bases);
  assert.equal(agree.state, "observed");
  assert.equal(agree.sources.length, 2);

  const pairs: [unknown, unknown][] = [
    [1, 1n], ["1", 1], [true, 1], [false, 0], ["0", 0], [[1, 2], [2, 1]], [[1], { 0: 1 }], [[1], [1, 1]],
    [{ a: 1 }, { a: 1, b: 2 }], [{ a: 1, b: 2 }, { a: 1, c: 2 }], [{ a: null }, { a: 0 }],
    ["SyntheticAddressA", "syntheticaddressa"], [0.30000000000000004, 0.3],
  ];
  // Both orders: equality must give one answer whichever reading comes first.
  for (const [left, right] of pairs.flatMap(([a, b]) => [[a, b], [b, a]])) {
    const basis = only(reconcileField([
      seen("provider", "synthetic basis", left, "synthetic-provider-a"),
      seen("provider", "synthetic basis", right, "synthetic-provider-b"),
    ]).bases);
    assert.equal(basis.state, "unknown", JSON.stringify([left, right], (_, v) => typeof v === "bigint" ? v + "n" : v));
    assert.equal(basis.reason, "sources-disagree");
  }
});

test("unknown and unavailable readings neither agree nor disagree", () => {
  const basis = only(reconcileField<unknown>([
    missing("provider", MINT_AUTHORITY, "unknown", "synthetic-provider-a"),
    seen("provider", MINT_AUTHORITY, PRESENT, "synthetic-provider-b"),
    missing("provider", MINT_AUTHORITY, "unavailable", "synthetic-provider-c"),
  ]).bases);
  assert.equal(basis.state, "observed");
  assert.deepEqual(basis.value, PRESENT);
  assert.deepEqual(names(basis.sources), ["synthetic-provider-b"]);
  assert.deepEqual(basis.disagreements, []);
  assert.deepEqual(names(basis.readings), ["synthetic-provider-a", "synthetic-provider-b", "synthetic-provider-c"]);
  assert.deepEqual(basis.readings.map(reading => reading.evidence.state), ["unknown", "observed", "unavailable"]);
});

test("sources that disagree without a Bark read give unknown sources-disagree with every reading kept", () => {
  const basis = only(reconcileField<unknown>([
    seen("provider", MINT_AUTHORITY, PRESENT, "synthetic-provider-a", 100),
    seen("provider", MINT_AUTHORITY, REVOKED, "synthetic-provider-b", 900),
    missing("provider", MINT_AUTHORITY, "unknown", "synthetic-provider-c"),
    seen("provider", MINT_AUTHORITY, PRESENT, "synthetic-provider-d", 500),
  ]).bases);
  assert.equal(basis.state, "unknown");
  assert.equal(basis.reason, "sources-disagree");
  // Neither the newer value nor the favourable "revoked" is picked.
  assert.equal(basis.value, null);
  assert.deepEqual(basis.sources, []);
  assert.deepEqual(names(basis.disagreements), ["synthetic-provider-a", "synthetic-provider-b", "synthetic-provider-d"]);
  assert.deepEqual(basis.disagreements.map(reading => reading.evidence.value), [PRESENT, REVOKED, PRESENT]);
  assert.deepEqual(basis.disagreements.map(reading => reading.evidence.observedAt), [100, 900, 500]);
  assert.deepEqual(names(basis.readings),
    ["synthetic-provider-a", "synthetic-provider-b", "synthetic-provider-c", "synthetic-provider-d"]);
});

test("a Bark read that observed nothing does not settle a disagreement", () => {
  const disputed = only(reconcileField<unknown>([
    missing("bark-read", MINT_AUTHORITY, "unavailable", "synthetic-bark-read"),
    seen("provider", MINT_AUTHORITY, PRESENT, "synthetic-provider-a"),
    seen("provider", MINT_AUTHORITY, REVOKED, "synthetic-provider-b"),
  ]).bases);
  assert.equal(disputed.state, "unknown");
  assert.equal(disputed.reason, "sources-disagree");
  assert.deepEqual(names(disputed.disagreements), ["synthetic-provider-a", "synthetic-provider-b"]);

  const agreed = only(reconcileField<unknown>([
    missing("bark-read", MINT_AUTHORITY, "unknown", "synthetic-bark-read"),
    seen("provider", MINT_AUTHORITY, REVOKED, "synthetic-provider-a"),
    seen("provider", MINT_AUTHORITY, REVOKED, "synthetic-provider-b"),
  ]).bases);
  assert.equal(agreed.state, "observed");
  assert.deepEqual(agreed.value, REVOKED);
  // Provider-only: the summary rests on providers, while the empty Bark read stays in view.
  assert.deepEqual(agreed.sources.map(reading => reading.origin), ["provider", "provider"]);
  assert.deepEqual(agreed.readings.map(reading => reading.origin), ["bark-read", "provider", "provider"]);
});

test("a Bark read wins and differing providers are listed as disagreements", () => {
  const newerAndConfident: SourceReading<unknown> = {
    origin: "provider", basis: MINT_AUTHORITY,
    evidence: evidence("fact", "synthetic.field", { state: "observed", value: PRESENT }, {
      source: "synthetic-provider-a", observedAt: 900, coverage: coverage(1, 1), confidence: { basis: "source-reported", score: 1 },
    }),
  };
  const basis = only(reconcileField<unknown>([
    newerAndConfident,
    seen("provider", MINT_AUTHORITY, REVOKED, "synthetic-provider-b", 50),
    seen("bark-read", MINT_AUTHORITY, REVOKED, "synthetic-bark-read", 100),
    seen("provider", MINT_AUTHORITY, { present: true, address: null }, "synthetic-provider-c", 800),
  ]).bases);
  assert.equal(basis.state, "observed");
  assert.deepEqual(basis.value, REVOKED);
  assert.equal(basis.reason, null);
  assert.deepEqual(names(basis.sources), ["synthetic-provider-b", "synthetic-bark-read"]);
  assert.deepEqual(names(basis.disagreements), ["synthetic-provider-a", "synthetic-provider-c"]);
  assert.deepEqual(basis.disagreements.map(reading => reading.evidence.value), [PRESENT, { present: true, address: null }]);
  assert.equal(basis.readings.length, 4);
});

test("two Bark reads that differ give sources-disagree, not the newer read", () => {
  const basis = only(reconcileField<unknown>([
    seen("bark-read", MINT_AUTHORITY, PRESENT, "synthetic-bark-read", 100),
    seen("bark-read", MINT_AUTHORITY, REVOKED, "synthetic-bark-read", 200),
    seen("provider", MINT_AUTHORITY, REVOKED, "synthetic-provider-a", 300),
  ]).bases);
  assert.equal(basis.state, "unknown");
  assert.equal(basis.reason, "sources-disagree");
  assert.equal(basis.value, null);
  assert.deepEqual(basis.disagreements.map(reading => reading.evidence.observedAt), [100, 200, 300]);

  const repeated = only(reconcileField([
    seen("bark-read", MINT_AUTHORITY, REVOKED, "synthetic-bark-read", 100),
    seen("bark-read", MINT_AUTHORITY, REVOKED, "synthetic-bark-read", 200),
  ]).bases);
  assert.equal(repeated.state, "observed");
  assert.equal(repeated.sources.length, 2);
});

test("different bases stand side by side and are never merged", () => {
  const field = reconcileField([
    seen("bark-read", TOP_20, { shareBps: 4200 }, "synthetic-bark-read"),
    seen("provider", TOP_10, { shareBps: 3100 }, "synthetic-provider-a"),
    seen("provider", TOP_10, { shareBps: 3100 }, "synthetic-provider-b"),
  ]);
  assert.deepEqual(field.bases.map(basis => basis.basis), [TOP_20, TOP_10]);
  assert.deepEqual(field.bases.map(basis => [basis.state, basis.value, basis.disagreements.length]),
    [["observed", { shareBps: 4200 }, 0], ["observed", { shareBps: 3100 }, 0]]);
  assert.deepEqual(field.bases.map(basis => names(basis.sources)),
    [["synthetic-bark-read"], ["synthetic-provider-a", "synthetic-provider-b"]]);

  // A Bark read on one basis never settles another basis.
  const split = reconcileField([
    seen("provider", TOP_10, { shareBps: 3100 }, "synthetic-provider-a"),
    seen("bark-read", TOP_20, { shareBps: 3100 }, "synthetic-bark-read"),
    seen("provider", TOP_10, { shareBps: 2900 }, "synthetic-provider-b"),
  ]);
  assert.deepEqual(split.bases.map(basis => [basis.basis, basis.state, basis.reason]),
    [[TOP_10, "unknown", "sources-disagree"], [TOP_20, "observed", null]]);
  assert.deepEqual(split.bases.map(basis => names(basis.readings)),
    [["synthetic-provider-a", "synthetic-provider-b"], ["synthetic-bark-read"]]);

  // Evidence kinds are bases too: risk and fact readings sit side by side.
  const kinds = reconcileField([
    seen("provider", "synthetic fact basis", 1, "synthetic-provider-a", 100, "fact"),
    seen("provider", "synthetic risk basis", 2, "synthetic-provider-b", 100, "risk"),
  ]);
  assert.deepEqual(kinds.bases.map(basis => [basis.kind, basis.value]), [["fact", 1], ["risk", 2]]);
});

test("never averages: differing numbers give no value and no midpoint anywhere", () => {
  for (const [low, high, midpoint] of [[3000, 5000, 4000], [3000n, 5000n, 4000n]] as const) {
    const field = reconcileField<number | bigint | { shareBps: number | bigint }>([
      seen("provider", TOP_10, low, "synthetic-provider-a", 100),
      seen("provider", TOP_10, high, "synthetic-provider-b", 200),
      seen("provider", TOP_20, { shareBps: low }, "synthetic-provider-a", 100),
      seen("provider", TOP_20, { shareBps: high }, "synthetic-provider-b", 200),
    ]);
    for (const basis of field.bases) {
      assert.equal(basis.state, "unknown");
      assert.equal(basis.value, null);
    }
    const seenNumbers = numbers(field.bases.map(basis => [basis.value, basis.sources, basis.disagreements]));
    assert.ok(!seenNumbers.includes(midpoint));
    for (const value of seenNumbers) {
      assert.ok([low, high, 1, 100, 200].includes(value as never), "unexpected number " + String(value));
    }
  }
});

test("nothing observed is unknown when a check ran, otherwise unavailable", () => {
  const unavailable = only(reconcileField([
    missing("bark-read", MINT_AUTHORITY, "unavailable", "synthetic-bark-read"),
    missing("provider", MINT_AUTHORITY, "unavailable", "synthetic-provider-a"),
  ]).bases);
  assert.deepEqual([unavailable.state, unavailable.value, unavailable.reason], ["unavailable", null, null]);
  assert.deepEqual([unavailable.sources, unavailable.disagreements], [[], []]);
  assert.equal(unavailable.readings.length, 2);

  for (const list of [
    [missing("provider", MINT_AUTHORITY, "unavailable", "synthetic-provider-a"), missing("provider", MINT_AUTHORITY, "unknown", "synthetic-provider-b")],
    [missing("bark-read", MINT_AUTHORITY, "unknown", "synthetic-bark-read")],
  ]) {
    const basis = only(reconcileField(list).bases);
    assert.deepEqual([basis.state, basis.value, basis.reason], ["unknown", null, null]);
    assert.deepEqual(basis.readings.map(reading => reading.evidence.state), list.map(reading => reading.evidence.state));
  }
});

test("malformed input fails closed instead of being dropped", () => {
  const good = seen("provider", "synthetic basis", 1, "synthetic-provider-a");
  const withEvidence = (patch: Record<string, unknown>) => ({ ...good, evidence: { ...good.evidence, ...patch } }) as never;
  const prediction = withEvidence({ kind: "prediction", horizonSeconds: 60, calibrationReference: "synthetic-calibration" });

  assert.throws(() => reconcileField([]), RangeError);
  assert.throws(() => reconcileField("not a list" as never), /must be an array/);
  assert.throws(() => reconcileField([good, , good] as never), /dense array/);
  assert.throws(() => reconcileField([null as never]), /reading 0 must be an object/);
  assert.throws(() => reconcileField([{ ...good, origin: "astrasol" } as never]), /origin must be bark-read or provider/);
  for (const basis of ["", "   ", "a safe holder set", "line\nbreak", 7]) {
    assert.throws(() => reconcileField([{ ...good, basis } as never]), /basis must be neutral/);
  }
  assert.throws(() => reconcileField([{ ...good, evidence: null } as never]), /evidence must be an object/);
  assert.throws(() => reconcileField([prediction]), /predictions are not reconciled/);
  assert.throws(() => reconcileField([withEvidence({ kind: "opinion" })]), /kind must be fact, interpretation or risk/);
  assert.throws(() => reconcileField([withEvidence({ value: null })]), /observed without a value/);
  assert.throws(() => reconcileField([withEvidence({ value: undefined })]), /observed without a value/);
  assert.throws(() => reconcileField([withEvidence({ state: "unknown", value: 0 })]), /unknown but carries a value/);
  assert.throws(() => reconcileField([withEvidence({ state: "unavailable", value: false })]), /unavailable but carries a value/);
  assert.throws(() => reconcileField([withEvidence({ state: "pending" })]), /state must be observed, unknown or unavailable/);
  for (const value of [new Map([[1, 2]]), () => 1, Number.NaN, Number.POSITIVE_INFINITY, "a clean token"]) {
    assert.throws(() => reconcileField([withEvidence({ value })]), TypeError);
  }
  // One basis holds one evidence kind; the error names the reading, never its value.
  assert.throws(() => reconcileField([good, seen("provider", "synthetic basis", 1, "synthetic-provider-b", 100, "risk")]),
    /reading 1 mixes evidence kinds on one basis/);
  // A bad reading anywhere refuses the whole field rather than dropping that reading.
  assert.throws(() => reconcileField([good, good, { ...good, origin: "other" } as never]), /reading 2 origin/);
});

test("the result is frozen and detached from caller-owned input", () => {
  const value = { holders: [{ count: 1 }] };
  const ownEvidence = {
    source: "synthetic-provider-a", observedAt: 100, method: "synthetic.field", coverage: { examined: 1, total: 1 },
    confidence: null, modelCard: null, kind: "fact", state: "observed", value,
  } as Evidence<typeof value>;
  const input = [{ origin: "provider" as const, basis: "synthetic basis", evidence: ownEvidence }];
  const basis = only(reconcileField(input).bases);
  value.holders[0]!.count = 2;
  input[0]!.basis = "changed basis";
  assert.deepEqual(basis.value, { holders: [{ count: 1 }] });
  assert.equal(basis.basis, "synthetic basis");
  assert.ok(Object.isFrozen(basis) && Object.isFrozen(basis.sources) && Object.isFrozen(basis.readings));
  assert.ok(Object.isFrozen(basis.value) && Object.isFrozen(basis.sources[0]?.evidence));
  assert.throws(() => { (basis.sources as SourceReading<unknown>[]).push(basis.sources[0]!); }, TypeError);
});

// Property: S-7 and S-8 restated independently, over small synthetic integer values.
const origins = fc.constantFrom<ReadingOrigin>("bark-read", "provider");
const reading = fc.record({
  origin: origins,
  state: fc.constantFrom("observed" as const, "unknown" as const, "unavailable" as const),
  value: fc.integer({ min: 0, max: 2 }),
  observedAt: fc.integer({ min: 0, max: 1_000_000 }),
  basis: fc.constantFrom(TOP_10, TOP_20),
});
const readingSets = fc.array(reading, { minLength: 1, maxLength: 8 });

type Drawn = { origin: ReadingOrigin; state: "observed" | "unknown" | "unavailable"; value: number; observedAt: number; basis: string };

function build(list: readonly Drawn[]): SourceReading<number>[] {
  return list.map((item, i) => ({
    origin: item.origin, basis: item.basis,
    evidence: evidence("fact", "synthetic.field", item.state === "observed" ? { state: "observed", value: item.value } : { state: item.state }, {
      source: "synthetic-source-" + i, observedAt: item.observedAt, coverage: coverage(1, 1), confidence: null,
    }),
  }));
}

/** Per basis: state, reason, value and each list's source names, sorted. */
function outcome(field: { bases: readonly ReconciledBasis<number>[] }): Map<string, unknown> {
  const sorted = (list: readonly SourceReading<number>[]) => names(list).sort();
  return new Map(field.bases.map(basis => [basis.basis, {
    state: basis.state, reason: basis.reason, value: basis.value,
    sources: sorted(basis.sources), disagreements: sorted(basis.disagreements), readings: sorted(basis.readings),
  }]));
}

test("an observed summary is always a value some source reported", () => {
  fc.assert(fc.property(readingSets, list => {
    const readings = build(list);
    const field = reconcileField(readings);
    for (const basis of field.bases) {
      const own = readings.filter(item => item.basis === basis.basis);
      const observed = own.filter(item => item.evidence.state === "observed").map(item => item.evidence.value as number);
      const bark = own.filter(item => item.origin === "bark-read" && item.evidence.state === "observed")
        .map(item => item.evidence.value as number);
      const deciding = bark.length > 0 ? bark : observed;
      assert.deepEqual(names(basis.readings), names(own));
      if (deciding.length === 0) {
        const state = own.some(item => item.evidence.state === "unknown") ? "unknown" : "unavailable";
        assert.deepEqual([basis.state, basis.reason, basis.value], [state, null, null]);
      } else if (new Set(deciding).size > 1) {
        assert.deepEqual([basis.state, basis.reason, basis.value], ["unknown", "sources-disagree", null]);
        assert.equal(basis.disagreements.length, observed.length);
      } else {
        assert.equal(basis.state, "observed");
        assert.equal(basis.value, deciding[0]);
        assert.ok(observed.includes(basis.value as number));
        assert.equal(basis.sources.length + basis.disagreements.length, observed.length);
        assert.ok(basis.sources.every(item => item.evidence.value === basis.value));
        assert.ok(basis.disagreements.every(item => item.evidence.value !== basis.value));
      }
    }
  }), { numRuns: 300, seed: 61037 });
});

test("the outcome does not depend on input order or observation times", () => {
  const shuffled = fc.tuple(readingSets, fc.infiniteStream(fc.integer({ min: 0, max: 1_000_000 })), fc.func(fc.integer()))
    .map(([list, times, rank]) => {
      const indexed = list.map((item, i) => ({ item, i, key: rank(i) }));
      return { list, again: indexed.sort((a, b) => a.key - b.key || a.i - b.i), times: [...times.take(list.length)] };
    });
  fc.assert(fc.property(shuffled, ({ list, again, times }) => {
    const first = reconcileField(build(list));
    // Same readings, same source names, new order and new observation times.
    const moved = build(list).map((item, i) => ({ item, i }));
    const permuted = again.map(({ i }, position) => {
      const original = moved[i]!.item;
      return {
        ...original,
        evidence: evidence("fact", "synthetic.field",
          original.evidence.state === "observed" ? { state: "observed", value: original.evidence.value } : { state: original.evidence.state }, {
            source: original.evidence.source, observedAt: times[position] ?? 0, coverage: coverage(1, 1), confidence: null,
          }),
      };
    });
    assert.deepEqual(outcome(reconcileField(permuted)), outcome(first));
  }), { numRuns: 300, seed: 61038 });
});
