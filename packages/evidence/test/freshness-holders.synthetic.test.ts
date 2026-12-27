import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  DEFAULT_FRESHNESS_POLICY, evidence, EXCLUSION_CLASSES, freshness, holderDistribution, observationTime,
  parseFreshnessPolicy, withFreshness,
  type Evidence, type ExclusionClass, type FreshnessPolicy, type HolderDistributionSnapshot,
  type IntelCommitment, type ProjectionObservation,
} from "../src/index.js";

// Every address, time and amount below is synthetic.
const status = DEFAULT_FRESHNESS_POLICY.status;
const run = (seed: number) => ({ seed, numRuns: 200 });
const badPolicy = { name: "TypeError", message: "Invalid freshness policy" };
const badInputs = { name: "RangeError", message: "Invalid freshness inputs" };
const badCommitment = { name: "RangeError", message: "Mismatched holder denominator commitment" };
const notPlain = { name: "TypeError", message: "Evidence requires finite plain data" };

/** Every object reachable through plain records and arrays, the root included. */
function objects(value: unknown, seen = new Set<object>()): Set<object> {
  if (value === null || typeof value !== "object" || seen.has(value)) return seen;
  seen.add(value);
  for (const item of Object.values(value)) objects(item, seen);
  return seen;
}
function assertDetached(output: unknown, input: unknown): void {
  const supplied = objects(input);
  for (const item of objects(output)) {
    assert.ok(Object.isFrozen(item), "output is frozen at every depth");
    assert.equal(supplied.has(item), false, "output shares no object with the input");
  }
}

/** A hand-built, unfrozen row: `evidence()` freezes, which would hide a write to the input. */
function row<T>(method: string, observedAt: number | null, value: T): Evidence<T> {
  return {
    source: "synthetic-source", observedAt, method, coverage: { examined: null, total: null }, confidence: null,
    modelCard: null, kind: "fact", state: "observed", value,
  };
}

const iso = (seconds: number) => new Date(seconds * 1_000).toISOString();
function observation<T>(value: T, at = 100, commitment: IntelCommitment = "finalized"): ProjectionObservation<T> {
  return { status: "observed", source: "synthetic-projection", observedAt: iso(at), commitment, value };
}
function absent<T>(state: "unknown" | "unavailable", at: number | null = null,
  commitment: IntelCommitment = "finalized"): ProjectionObservation<T> {
  return { status: state, source: at === null ? null : "synthetic-projection", observedAt: at === null ? null : iso(at), commitment };
}
function snapshotOf(amounts: readonly bigint[], totalSupply: ProjectionObservation<bigint>) {
  return {
    snapshotReference: "synthetic-snapshot", truncated: false, coveredAccounts: amounts.length,
    accounts: amounts.map((amount, i) => ({ address: "synthetic-account-" + i, amount })),
    observedSupply: amounts.reduce((sum, amount) => sum + amount, 0n), totalSupply,
  } satisfies HolderDistributionSnapshot;
}
function observed<T>(entry: Evidence<T>): T {
  assert.equal(entry.state, "observed");
  return entry.value;
}

test("parseFreshnessPolicy rejects every malformed policy with one fixed TypeError", () => {
  class PolicyLike { status = status; freshnessSeconds = {}; }
  const roots: Array<[string, unknown]> = [
    ["null", null], ["undefined", undefined], ["text", "policy"], ["number", 1], ["boolean", true], ["function", () => 1],
    ["empty array", []], ["entry array", [status, {}]], ["empty record", {}],
    ["no limits", { status }], ["no status", { freshnessSeconds: {} }],
    ["extra field", { status, freshnessSeconds: {}, extra: true }],
    ["extra refused field", { status, freshnessSeconds: {}, "": true }],
    ["swapped field", { status, limits: {} }],
    ["other status", { status: "final", freshnessSeconds: {} }], ["status case", { status: status.toLowerCase(), freshnessSeconds: {} }],
    ["null status", { status: null, freshnessSeconds: {} }],
    ["class instance", new PolicyLike()],
    ["inherited fields beside two unrelated own fields",
      Object.assign(Object.create({ status, freshnessSeconds: { sample: 1 } }) as object, { first: 1, second: 2 })],
  ];
  for (const [name, value] of roots) assert.throws(() => parseFreshnessPolicy(value), badPolicy, name);

  const containers: Array<[string, unknown]> = [
    ["null", null], ["undefined", undefined], ["text", "sample"], ["number", 5], ["empty array", []], ["array", [5]],
    ["Date", new Date(0)], ["Map", new Map([["sample", 5]])], ["Set", new Set([5])], ["class instance", new PolicyLike()],
  ];
  for (const [name, freshnessSeconds] of containers) {
    assert.throws(() => parseFreshnessPolicy({ status, freshnessSeconds }), badPolicy, "limits: " + name);
  }

  const limits: unknown[] = [-1, -Number.MIN_VALUE, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1,
    "5", "", true, 5n, undefined, {}, [5], new Date(0), Symbol("sample"), () => 5];
  for (const limit of limits) {
    // A valid limit beside the bad one never rescues the policy, in either order.
    for (const freshnessSeconds of [{ valid: 5, sample: limit }, { sample: limit, valid: 5 }]) {
      assert.throws(() => parseFreshnessPolicy({ status, freshnessSeconds }), badPolicy, "limit: " + String(limit));
    }
  }

  // Method names are wording. A refused name fails like any other malformed policy.
  for (const method of ["", " ", "two\nlines", "nul\u0000byte", "a-scam-check"]) {
    assert.throws(() => parseFreshnessPolicy({ status, freshnessSeconds: { [method]: 5 } }), badPolicy, JSON.stringify(method));
  }
});

test("parseFreshnessPolicy reads each field once and returns only the limits it has checked", () => {
  // The first read is a valid limit and every later read is not.
  let reads = 0;
  const shifting = { status, freshnessSeconds: { get sample() { return reads++ === 0 ? 5 : -5; } } };
  assert.deepEqual(parseFreshnessPolicy(shifting), { status, freshnessSeconds: { sample: 5 } });
  assert.equal(reads, 1);

  let containers = 0;
  const swapping = { status, get freshnessSeconds() { return containers++ === 0 ? { sample: 5 } : { sample: -5 }; } };
  assert.deepEqual(parseFreshnessPolicy(swapping), { status, freshnessSeconds: { sample: 5 } });
  assert.equal(containers, 1);

  const failing = { status, get freshnessSeconds(): unknown { throw new Error("private detail"); } };
  assert.throws(() => parseFreshnessPolicy(failing), badPolicy);
});

test("parseFreshnessPolicy returns a frozen copy that later caller mutations cannot reach", () => {
  const raw = { status: status as string, freshnessSeconds: { kept: 30, none: null, zero: 0, most: Number.MAX_SAFE_INTEGER } as Record<string, number | null> };
  const expected = { status, freshnessSeconds: { kept: 30, none: null, zero: 0, most: Number.MAX_SAFE_INTEGER } };
  const parsed = parseFreshnessPolicy(raw);
  assert.deepEqual(parsed, expected);
  assertDetached(parsed, raw);

  raw.status = "final";
  raw.freshnessSeconds.kept = -1;
  raw.freshnessSeconds.added = 1;
  delete raw.freshnessSeconds.zero;
  raw.freshnessSeconds = {};
  assert.deepEqual(parsed, expected);
  assert.throws(() => { (parsed.freshnessSeconds as Record<string, number | null>).kept = 1; }, TypeError);

  // The input stays the caller's own: parsing does not freeze or rewrite it.
  const reusable = { status, freshnessSeconds: { kept: 30 } };
  parseFreshnessPolicy(reusable);
  assert.deepEqual(reusable, { status, freshnessSeconds: { kept: 30 } });
  assert.equal(Object.isFrozen(reusable) || Object.isFrozen(reusable.freshnessSeconds), false);
});

test("the default policy sets no limit, and names from Object.prototype never act as limits", () => {
  assert.deepEqual(DEFAULT_FRESHNESS_POLICY, { status: "PREFERRED planning values, not final", freshnessSeconds: {} });
  assertDetached(DEFAULT_FRESHNESS_POLICY, null);
  assert.deepEqual(parseFreshnessPolicy(DEFAULT_FRESHNESS_POLICY), DEFAULT_FRESHNESS_POLICY);

  for (const method of ["toString", "constructor", "__proto__", "synthetic-reading"]) {
    assert.deepEqual(withFreshness(row(method, 40, 1n), 100).freshness, { ageSeconds: 60, limitSeconds: null, state: "unknown" }, method);
    const policy = parseFreshnessPolicy(JSON.parse(`{"status":${JSON.stringify(status)},"freshnessSeconds":{"${method}":59}}`));
    assert.deepEqual(withFreshness(row(method, 40, 1n), 100, policy).freshness, { ageSeconds: 60, limitSeconds: 59, state: "stale" }, method);
  }
});

test("freshness rejects a negative, fractional-limit or non-finite clock and limit with one fixed RangeError", () => {
  // The guard comes first: a missing or future observation never hides a bad input.
  for (const observedAt of [null, 0, 5, 1_000]) {
    for (const asOf of [-1, -0.5, -Number.MIN_VALUE, NaN, Infinity, -Infinity]) {
      for (const limit of [null, 0, 5]) assert.throws(() => freshness(observedAt, asOf, limit), badInputs, `asOf ${asOf}`);
    }
    for (const limit of [-1, -0.5, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      for (const asOf of [null, 0, 10]) assert.throws(() => freshness(observedAt, asOf, limit), badInputs, `limit ${limit}`);
    }
  }
  assert.deepEqual(freshness(0, 0, 0), { ageSeconds: 0, limitSeconds: 0, state: "fresh" });
  // An unusable observation time is missing evidence, not a caller error: unknown, never fresh.
  for (const observedAt of [null, -1, -Number.MIN_VALUE, NaN, Infinity, -Infinity]) {
    assert.deepEqual(freshness(observedAt, 10, Number.MAX_SAFE_INTEGER),
      { ageSeconds: null, limitSeconds: Number.MAX_SAFE_INTEGER, state: "unknown" }, `observedAt ${observedAt}`);
  }
});

test("freshness gives the exact age and turns stale only past ageSeconds === limitSeconds", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 2 ** 40 }), fc.integer({ min: 0, max: 2 ** 40 }), (observedAt, limitSeconds) => {
    const at = (ageSeconds: number) => freshness(observedAt, observedAt + ageSeconds, limitSeconds);
    assert.deepEqual(at(limitSeconds), { ageSeconds: limitSeconds, limitSeconds, state: "fresh" });
    assert.deepEqual(at(limitSeconds + 1), { ageSeconds: limitSeconds + 1, limitSeconds, state: "stale" });
    if (limitSeconds > 0) assert.deepEqual(at(limitSeconds - 1), { ageSeconds: limitSeconds - 1, limitSeconds, state: "fresh" });
    // A future observation has no age, whatever the limit allows.
    assert.deepEqual(freshness(observedAt + 1, observedAt, limitSeconds), { ageSeconds: null, limitSeconds, state: "unknown" });
  }), run(251401));

  // Projection times carry milliseconds: the boundary holds there, one millisecond wide.
  const observedAt = observationTime("2026-12-24T10:00:00.123Z");
  assert.deepEqual(freshness(observedAt, observationTime("2026-12-24T10:00:30.123Z"), 30), { ageSeconds: 30, limitSeconds: 30, state: "fresh" });
  assert.equal(freshness(observedAt, observationTime("2026-12-24T10:00:30.124Z"), 30).state, "stale");
  assert.equal(freshness(observedAt, observationTime("2026-12-24T10:00:30.122Z"), 30).state, "fresh");

  assert.deepEqual(freshness(0, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
    { ageSeconds: Number.MAX_SAFE_INTEGER, limitSeconds: Number.MAX_SAFE_INTEGER, state: "fresh" });
  assert.deepEqual(freshness(0, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1),
    { ageSeconds: Number.MAX_SAFE_INTEGER, limitSeconds: Number.MAX_SAFE_INTEGER - 1, state: "stale" });
  // Without a limit the age is still reported. Without a read clock there is no age.
  assert.deepEqual(freshness(4, 10, null), { ageSeconds: 6, limitSeconds: null, state: "unknown" });
  assert.deepEqual(freshness(4, null, 10), { ageSeconds: null, limitSeconds: 10, state: "unknown" });
});

test("withFreshness ages each nested observation by its own time and limit without writing to the input graph", () => {
  const atLimit = row("synthetic-inner", 70, 1n);
  const pastLimit = row("synthetic-inner", 69, 2n);
  const future = row("synthetic-inner", 101, 3n);
  const noLimit = row("synthetic-unlisted", 0, 4n);
  const missing: Evidence<bigint> = { ...row("synthetic-inner", null, 0n), state: "unavailable", value: null };
  // Records that only resemble evidence keep their exact fields.
  const lookalikes = [
    { method: "synthetic-inner", state: "observed", observedAt: 70 },
    { kind: "fact", state: "observed", observedAt: 70 },
    { method: "synthetic-inner", kind: "fact", state: "pending", observedAt: 70 },
    { method: "synthetic-inner", kind: "fact", state: "observed", observedAt: "70" },
    { method: "synthetic-inner", kind: "fact", state: "observed" },
  ];
  const wrapped = row("synthetic-wrapper", 90, { deepest: atLimit });
  const input = row("synthetic-outer", 40, { rows: [atLimit, pastLimit, future], shared: atLimit, detail: { noLimit, missing, wrapped }, lookalikes });
  const policy = parseFreshnessPolicy({ status, freshnessSeconds: { "synthetic-outer": 60, "synthetic-inner": 30, "synthetic-wrapper": 9 } });
  const before = structuredClone(input);

  const fresh = { ...atLimit, freshness: { ageSeconds: 30, limitSeconds: 30, state: "fresh" } };
  const output = withFreshness(input, 100, policy);
  assert.deepEqual(output, {
    ...input,
    freshness: { ageSeconds: 60, limitSeconds: 60, state: "fresh" },
    value: {
      rows: [fresh, { ...pastLimit, freshness: { ageSeconds: 31, limitSeconds: 30, state: "stale" } },
        { ...future, freshness: { ageSeconds: null, limitSeconds: 30, state: "unknown" } }],
      shared: fresh,
      detail: {
        noLimit: { ...noLimit, freshness: { ageSeconds: 100, limitSeconds: null, state: "unknown" } },
        missing: { ...missing, freshness: { ageSeconds: null, limitSeconds: 30, state: "unknown" } },
        wrapped: { ...wrapped, value: { deepest: fresh }, freshness: { ageSeconds: 10, limitSeconds: 9, state: "stale" } },
      },
      lookalikes,
    },
  });
  assert.deepEqual(input, before);
  for (const item of objects(input)) assert.equal(Object.isFrozen(item), false, "the caller's graph is not frozen in place");
  assertDetached(output, input);

  // Reading again with a later clock replaces the old ages and leaves the first reading alone.
  const first = structuredClone(output);
  const later = withFreshness(output, 101, policy);
  assert.deepEqual(later, withFreshness(input, 101, policy));
  assert.deepEqual(later.freshness, { ageSeconds: 61, limitSeconds: 60, state: "stale" });
  assert.deepEqual(output, first);

  // Later edits to the input cannot reach a reading that was already returned.
  (atLimit as { value: bigint }).value = 999n;
  (input as unknown as { value: { rows: unknown[] } }).value.rows.length = 0;
  assert.deepEqual(output, first);
});

test("withFreshness refuses data it cannot copy exactly instead of publishing an observed empty record", () => {
  class Reading { amount = 1n; }
  const unsupported: Array<[string, unknown]> = [
    ["Map", new Map([["synthetic-account", 5n]])], ["Set", new Set([5n])], ["Date", new Date(0)],
    ["class instance", new Reading()], ["function", () => 1], ["undefined", undefined], ["NaN", NaN], ["Infinity", Infinity],
  ];
  for (const [name, value] of unsupported) {
    for (const nested of [value, { value }, [value], [row("synthetic-inner", 1, value)]]) {
      assert.throws(() => withFreshness(row("synthetic-outer", 1, nested), 10), notPlain, name);
    }
  }
  assert.throws(() => withFreshness(row("synthetic-outer", 1, new Array<number>(2)), 10), { name: "TypeError", message: "Evidence requires dense arrays" });
  // Null-prototype records are plain data: they are copied, and a nested row still gets its age.
  const bare = <T extends object>(fields: T): T => Object.assign(Object.create(null) as object, fields);
  const inner = row("synthetic-inner", 4, bare({ amount: 5n }));
  assert.deepEqual(withFreshness(row("synthetic-outer", 1, bare(inner)), 10).value,
    { ...inner, value: { amount: 5n }, freshness: { ageSeconds: 6, limitSeconds: null, state: "unknown" } });
});

test("withFreshness fails closed on an invalid read clock or an unparsed policy limit", () => {
  const entry = row("synthetic-outer", 1, 5n);
  for (const asOf of [-1, NaN, Infinity]) assert.throws(() => withFreshness(entry, asOf), badInputs);
  for (const limit of [-1, 0.5, NaN]) {
    const unparsed: FreshnessPolicy = { status, freshnessSeconds: { "synthetic-outer": limit } };
    assert.throws(() => withFreshness(entry, 10, unparsed), badInputs);
  }
});

test("EXCLUSION_CLASSES is the exact ordered class list, and each class fills its own group", () => {
  assert.deepEqual(EXCLUSION_CLASSES, ["curve", "pool", "burn", "team-vesting", "known-program-account"]);
  // Account i holds 10^i units and is excluded as class i. The last account stays unclassified.
  const amounts = [1n, 10n, 100n, 1_000n, 10_000n, 100_000n];
  const exclusions = new Map(EXCLUSION_CLASSES.map((value, i) => ["synthetic-account-" + i,
    evidence<ExclusionClass>("fact", "projection.holderExclusion", { state: "observed", value })]));
  const denominator = 2n ** 80n;
  const result = observed(holderDistribution(observation(snapshotOf(amounts, observation(denominator))), { exclusions }));
  assert.deepEqual(result.exclusions, [
    { classification: "curve", examined: 1, amount: 1n, share: { numerator: 1n, denominator } },
    { classification: "pool", examined: 1, amount: 10n, share: { numerator: 10n, denominator } },
    { classification: "burn", examined: 1, amount: 100n, share: { numerator: 100n, denominator } },
    { classification: "team-vesting", examined: 1, amount: 1_000n, share: { numerator: 1_000n, denominator } },
    { classification: "known-program-account", examined: 1, amount: 10_000n, share: { numerator: 10_000n, denominator } },
  ]);
  assert.equal(result.remainingObservedAmount, 100_000n);
  assert.deepEqual(result.remainingObservedShare, { numerator: 100_000n, denominator });

  // Every class is listed even when nothing was classified.
  const empty = observed(holderDistribution(observation(snapshotOf([], observation(5n)))));
  assert.deepEqual(empty.exclusions, EXCLUSION_CLASSES.map(classification =>
    ({ classification, examined: 0, amount: 0n, share: { numerator: 0n, denominator: 5n } })));
  for (const value of ["", "Curve", "exchange", "toString"]) {
    const invalid = new Map([["synthetic-account-0", { ...exclusions.get("synthetic-account-0")!, value } as Evidence<ExclusionClass>]]);
    assert.throws(() => holderDistribution(observation(snapshotOf([1n], observation(1n))), { exclusions: invalid }),
      { name: "RangeError", message: "Invalid holder exclusion class" }, value);
  }
});

test("holderDistribution rejects a total supply read at another commitment, whatever that supply says", () => {
  for (const [snapshotCommitment, supplyCommitment] of [["finalized", "confirmed"], ["confirmed", "finalized"]] as const) {
    const supplies = (commitment: IntelCommitment): Array<ProjectionObservation<bigint>> => [
      observation(10n, 100, commitment), observation(0n, 100, commitment),
      absent("unknown", null, commitment), absent("unavailable", 100, commitment),
    ];
    for (const supply of supplies(supplyCommitment)) {
      const amounts = supply.status === "observed" && supply.value === 0n ? [] : [4n, 6n];
      const snapshot = observation(snapshotOf(amounts, supply), 100, snapshotCommitment);
      assert.throws(() => holderDistribution(snapshot), badCommitment, supply.status);
      // Neither a known population nor a read clock changes the answer.
      assert.throws(() => holderDistribution(snapshot, { totalAccounts: amounts.length }, 200), badCommitment, supply.status);
    }
    // The same readings are accepted once both sides share one commitment.
    for (const supply of supplies(snapshotCommitment)) {
      const amounts = supply.status === "observed" && supply.value === 0n ? [] : [4n, 6n];
      const result = observed(holderDistribution(observation(snapshotOf(amounts, supply), 100, snapshotCommitment)));
      assert.equal(result.totalSupply.state, supply.status);
      assert.deepEqual(result.observedShare, supply.status === "observed" && supply.value === 10n ? { numerator: 10n, denominator: 10n } : null);
    }
  }
});

test("holderDistribution keeps unknown and unavailable snapshots distinct, valueless and honestly aged", () => {
  const policy = parseFreshnessPolicy({ status, freshnessSeconds: { "projection.holderDistribution": 30 } });
  for (const state of ["unknown", "unavailable"] as const) {
    for (const commitment of ["confirmed", "finalized"] as const) {
      const undated = holderDistribution(absent(state, null, commitment), { totalAccounts: 5, exclusions: new Map() }, 130, policy);
      assert.equal(undated.state, state);
      assert.equal(undated.value, null);
      assert.equal(undated.source, null);
      assert.equal(undated.observedAt, null);
      // A supplied population is not reported as if a missing snapshot had covered it.
      assert.deepEqual(undated.coverage, { examined: null, total: null });
      assert.deepEqual(undated.freshness, { ageSeconds: null, limitSeconds: 30, state: "unknown" });

      const dated = (asOf: number | null) => holderDistribution(absent(state, 100, commitment), {}, asOf, policy);
      assert.equal(dated(130).state, state);
      assert.equal(dated(130).value, null);
      assert.equal(dated(130).source, "synthetic-projection");
      assert.equal(dated(130).observedAt, 100);
      assert.deepEqual(dated(130).freshness, { ageSeconds: 30, limitSeconds: 30, state: "fresh" });
      assert.deepEqual(dated(131).freshness, { ageSeconds: 31, limitSeconds: 30, state: "stale" });
      assert.deepEqual(dated(null).freshness, { ageSeconds: null, limitSeconds: 30, state: "unknown" });
    }
    // A missing denominator leaves the measured amounts exact and defines no share at all.
    const result = observed(holderDistribution(observation(snapshotOf([7n, 5n], absent(state, 90))), {}, 130));
    assert.equal(result.totalSupply.state, state);
    assert.equal(result.totalSupply.value, null);
    assert.equal(result.totalSupply.observedAt, 90);
    assert.equal(result.observedSupply, 12n);
    assert.equal(result.remainingObservedAmount, 12n);
    const shares = [result.observedShare, result.remainingObservedShare,
      ...result.accounts.map(account => account.share), ...result.exclusions.map(group => group.share)];
    assert.equal(shares.length, 9);
    assert.ok(shares.every(share => share === null));
  }
});

test("holderDistribution returns a detached neutral copy and leaves the snapshot and exclusions as supplied", () => {
  // Letters inside a base58 address are not wording, so the row survives unchanged.
  const vanity = "1".repeat(39) + "safe";
  const snapshot = snapshotOf([3n, 2n ** 70n, 5n], observation(2n ** 71n, 80));
  const accounts: Array<{ address: string; owner?: string; amount: bigint }> = [...snapshot.accounts];
  accounts[1] = { ...accounts[1]!, address: vanity, owner: "synthetic-owner" };
  const input = observation({ ...snapshot, accounts }, 100);
  const exclusions = new Map([[vanity, row<ExclusionClass>("synthetic-classifier", 95, "pool")]]);
  const before = structuredClone({ input, exclusions });
  const policy = parseFreshnessPolicy({ status, freshnessSeconds: {
    "projection.holderDistribution": 20, "projection.holders.totalSupply": 39, "projection.holderExclusion": 25 } });

  const output = holderDistribution(input, { exclusions, totalAccounts: 3 }, 120, policy);
  const result = observed(output);
  assert.deepEqual(result.accounts.map(a => [a.address, a.owner, a.amount]),
    [[vanity, "synthetic-owner", 2n ** 70n], ["synthetic-account-2", null, 5n], ["synthetic-account-0", null, 3n]]);
  assert.deepEqual(result.accounts[0]!.share, { numerator: 2n ** 70n, denominator: 2n ** 71n });
  // The snapshot, its denominator and its classification were read at three different times.
  const age = (entry: unknown) => (entry as { freshness: unknown }).freshness;
  assert.deepEqual(output.freshness, { ageSeconds: 20, limitSeconds: 20, state: "fresh" });
  assert.deepEqual(age(result.totalSupply), { ageSeconds: 40, limitSeconds: 39, state: "stale" });
  assert.deepEqual(age(result.accounts[0]!.exclusion), { ageSeconds: 25, limitSeconds: 25, state: "fresh" });
  assert.deepEqual(age(result.accounts[1]!.exclusion), { ageSeconds: null, limitSeconds: 25, state: "unknown" });

  assert.deepEqual({ input, exclusions }, before);
  assertDetached(output, [input, ...exclusions.values()]);
  const first = structuredClone(output);
  accounts[1]!.amount = 0n;
  accounts.length = 0;
  exclusions.clear();
  assert.deepEqual(output, first);

  // Refused wording withholds the whole value without throwing or echoing it.
  const refused = holderDistribution(observation({ ...snapshotOf([1n], observation(1n)), snapshotReference: "a trusted snapshot" }), {}, 120);
  assert.equal(refused.state, "unavailable");
  assert.equal(refused.value, null);
  assert.equal(refused.observedAt, 100);
  assert.equal(refused.freshness.ageSeconds, 20);
  assert.doesNotMatch(JSON.stringify(refused), /trusted/);
});
