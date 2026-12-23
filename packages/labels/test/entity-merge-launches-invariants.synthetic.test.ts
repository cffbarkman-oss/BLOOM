// Invariants of mergeEntityLabels and labelsFromLaunches. Every fixture below is made up, never chain data.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  describe,
  labelsFromLaunches,
  mergeEntityLabels,
  resolve,
  validateLabel,
  type EntityMergeError,
  type LabelRecord,
  type LaunchRecord,
  type MergedEntity,
} from "../src/index.js";

const W1 = "W".repeat(32);
const W2 = "X".repeat(32);
const W3 = "Y".repeat(32);
const MINT = "M".repeat(32);
const SEED = 20261222;

function claim(overrides: Record<string, unknown> = {}): LabelRecord {
  const fields = { address: W1, label: "desk", kind: "exchange", source: "s-a", confidence: 0.5, observedAt: 10 };
  return { ...fields, ...overrides } as unknown as LabelRecord;
}

function launch(overrides: Record<string, unknown> = {}): LaunchRecord {
  return { mint: MINT, creator: W1, observedAt: 90, ...overrides } as unknown as LaunchRecord;
}

/** The claim `labelsFromLaunches` should derive, spelled out field by field. */
function creatorClaim(creator: string, mint: string, observedAt: number, label: string): LabelRecord {
  return { address: creator, label, kind: "creator", source: "launch-index", confidence: 1, observedAt, evidence: "mint:" + mint };
}

/** Freezes the list and each row, so any in-place write or sort throws. */
function frozen<T extends object>(rows: T[]): T[] {
  for (const row of rows) Object.freeze(row);
  Object.freeze(rows);
  return rows;
}

function onlyEntity(records: LabelRecord[], options?: { now?: number; ttlSeconds?: number }): MergedEntity {
  const { entities } = mergeEntityLabels(records, options);
  assert.equal(entities.length, 1);
  return entities[0]!;
}

// ---- generators -----------------------------------------------------------------------------------

/** Small value pools, so ties and exact repeats are common. A few choices are deliberately unusable. */
const rowArbitrary = fc.record({
  address: fc.constantFrom(W1, W1, W1, W1, W2, W2, W3, "short"),
  label: fc.constantFrom("desk", "desk", "desk", "Desk", "Desk", "fund", "fund", "desk "),
  kind: fc.constantFrom("exchange", "exchange", "exchange", "fund", "creator"),
  source: fc.constantFrom("s-a", "s-a", "s-b", "s-b", "S-c", ""),
  confidence: fc.constantFrom(0, 0.5, 0.6, 0.75, 0.95),
  observedAt: fc.constantFrom(1, 2),
  evidence: fc.constantFrom(undefined, "", "tx:1"),
}) as fc.Arbitrary<LabelRecord>;

const poolArbitrary = fc.array(rowArbitrary, { minLength: 4, maxLength: 12, size: "max" });

function drawsFrom(pool: LabelRecord[]): fc.Arbitrary<LabelRecord[]> {
  return fc.array(fc.constantFrom(...pool), { maxLength: 24, size: "max" });
}

/** The acceptance rule restated outside the merge: valid, with no padded label or source. */
function usable(row: LabelRecord): boolean {
  return validateLabel(row).length === 0 && row.label === row.label.trim() && row.source === row.source.trim();
}

/** All seven fields; absent evidence stays apart from empty evidence. */
function claimIdentity(row: LabelRecord): string {
  return JSON.stringify([row.address, row.label, row.kind, row.source, row.confidence, row.observedAt, row.evidence ?? null]);
}

// ---- mergeEntityLabels ----------------------------------------------------------------------------

test("each of the seven fields alone makes a claim distinct", () => {
  const base = claim({ evidence: "tx:1" });
  const variants: Array<[keyof LabelRecord, unknown]> = [
    ["address", W2],
    ["label", "Desk"],
    ["kind", "fund"],
    ["source", "s-b"],
    ["confidence", 0.6],
    ["observedAt", 11],
    ["evidence", "tx:2"],
    ["evidence", ""],
    ["evidence", undefined],
  ];
  for (const [field, value] of variants) {
    const variant = claim({ evidence: "tx:1", [field]: value });
    const result = mergeEntityLabels([base, variant]);
    assert.equal(result.coverage.acceptedRows, 2, "a different " + field + " is a second claim");
    assert.equal(result.coverage.duplicateRows, 0, field);
    assert.equal(result.coverage.addresses, field === "address" ? 2 : 1, field);
    const repeated = mergeEntityLabels([variant, { ...variant }]);
    assert.equal(repeated.coverage.acceptedRows, 1, field);
    assert.equal(repeated.coverage.duplicateRows, 1, field);
  }
});

test("extra caller fields or an explicit undefined evidence never split claims", () => {
  const tagged = { ...claim(), synthetic: true, note: "imported twice" } as LabelRecord;
  const explicit = claim({ evidence: undefined });
  const { coverage } = mergeEntityLabels([tagged, claim(), explicit]);
  assert.equal(coverage.acceptedRows, 1);
  assert.equal(coverage.duplicateRows, 2);
  // Each row alone, so no other copy can mask the row under test.
  for (const row of [tagged, explicit]) {
    const kept = onlyEntity([row]).considered[0]!;
    assert.deepEqual(Object.keys(kept).sort(), ["address", "confidence", "kind", "label", "observedAt", "source"]);
    assert.deepStrictEqual(kept, claim());
  }
});

test("claims rank by confidence, recency, source, label, kind and then evidence", () => {
  // Each neighbour pair is first separated one step further down the tie-break chain.
  const ranked = [
    claim({ confidence: 0.8, observedAt: 1, source: "z", label: "z", kind: "team" }),
    claim({ observedAt: 20, source: "z", label: "z", kind: "team" }),
    claim({ source: "A", label: "z", kind: "team" }),
    claim({ source: "a", label: "A", kind: "team" }),
    claim({ source: "a", label: "a", kind: "bot" }),
    claim({ source: "a", label: "a", kind: "team" }),
    claim({ source: "a", label: "a", kind: "team", evidence: "" }),
    claim({ source: "a", label: "a", kind: "team", evidence: "tx:1" }),
  ];
  const rotated = [...ranked.slice(3), ...ranked.slice(0, 3)];
  for (const input of [ranked, [...ranked].reverse(), rotated]) {
    const entity = onlyEntity(input);
    assert.deepEqual(entity.considered, ranked);
    assert.deepEqual(entity.best, ranked[0]);
    assert.equal(entity.primaryTag, "team");
  }
});

test("sources are listed once each in code-unit order", () => {
  const sources = ["zeta", "alpha", "Zeta", "Beta", "alpha", "zeta"];
  const entity = onlyEntity(sources.map((source, at) => claim({ source, observedAt: at })));
  assert.equal(entity.considered.length, sources.length);
  assert.deepEqual(entity.sources, ["Beta", "Zeta", "alpha", "zeta"]);
});

test("freshness follows the strongest claim of each wallet, not its newest", () => {
  const result = mergeEntityLabels([
    claim({ address: W1, label: "old strong", confidence: 0.8, observedAt: 100 }),
    claim({ address: W1, label: "new weak", confidence: 0.4, observedAt: 10_000 }),
    claim({ address: W2, label: "new strong", confidence: 0.8, observedAt: 10_000 }),
    claim({ address: W2, label: "old weak", confidence: 0.4, observedAt: 100 }),
  ], { now: 10_000, ttlSeconds: 1_000 });
  assert.deepEqual(result.entities.map((entity) => [entity.address, entity.best.label, entity.freshness]), [
    [W1, "old strong", "stale"],
    [W2, "new strong", "fresh"],
  ]);
});

test("a future-dated claim cannot refresh a stale wallet", () => {
  const old = claim({ label: "old desk", observedAt: 100 });
  const future = claim({ label: "future desk", confidence: 0.8, observedAt: 5_000 });
  const clocked = mergeEntityLabels([future, old], { now: 4_000, ttlSeconds: 1_000 });
  assert.deepEqual(clocked.rejected.map((row) => [row.index, row.errors.map((error) => error.code)]), [[0, ["future-observation"]]]);
  assert.deepEqual(clocked.entities[0]!.best, old);
  assert.equal(clocked.entities[0]!.freshness, "stale");
  // Without a clock that row outranks the old one and nothing reads fresh.
  const unclocked = onlyEntity([future, old], { ttlSeconds: 1_000 });
  assert.deepEqual(unclocked.best, future);
  assert.equal(unclocked.freshness, "unknown");
});

test("the conflict band is measured by floating-point subtraction", () => {
  // Current behaviour: docs/labels.md says "within 0.2", yet 0.8 - 0.6 is 0.20000000000000007.
  // So two pairs that are both 0.2 apart on paper disagree. Follow-up: compare integer basis points.
  const cases: Array<[number, number, number]> = [
    [0.5, 0.3, 1],
    [0.7, 0.5, 1],
    [1, 0.8, 1],
    [0.79, 0.6, 1],
    [0.8, 0.6, 0],
    [0.9, 0.7, 0],
    [0.81, 0.6, 0],
  ];
  for (const [strong, weak, conflicts] of cases) {
    const entity = onlyEntity([
      claim({ label: "rival", confidence: weak, evidence: "tx:2" }),
      claim({ label: "leader", confidence: strong, evidence: "tx:1" }),
    ]);
    assert.equal(entity.best.label, "leader");
    assert.equal(entity.conflicts.length, conflicts, strong + " against " + weak);
  }
});

test("coverage, order independence and provenance hold over generated rows", () => {
  const seen = { repeats: 0, refusals: 0, manyWallets: 0, conflicts: 0 };
  const batches = poolArbitrary.chain(drawsFrom).chain((rows) =>
    fc.tuple(fc.constant(rows), fc.shuffledSubarray(rows, { minLength: rows.length, maxLength: rows.length })));
  fc.assert(fc.property(batches, ([rows, reordered]) => {
    const result = mergeEntityLabels(rows);
    const good = rows.filter(usable);
    const identities = new Set(good.map(claimIdentity));
    const wallets = [...new Set(good.map((row) => row.address))].sort();
    assert.deepEqual(result.coverage, {
      status: good.length === rows.length ? "no-rejections" : "partial",
      inputRows: rows.length,
      acceptedRows: identities.size,
      rejectedRows: rows.length - good.length,
      duplicateRows: good.length - identities.size,
      addresses: wallets.length,
    });
    assert.deepEqual(result.rejected.map((row) => row.index), rows.flatMap((row, at) => (usable(row) ? [] : [at])));
    assert.deepEqual(result.entities.map((entity) => entity.address), wallets);
    const kept = result.entities.flatMap((entity) => entity.considered);
    assert.equal(kept.length, identities.size);
    assert.deepEqual(new Set(kept.map(claimIdentity)), identities);
    for (const entity of result.entities) {
      assert.deepEqual(entity.best, entity.considered[0]);
      assert.deepEqual(entity.sources, [...new Set(entity.considered.map((row) => row.source))].sort());
      assert.deepEqual([...new Set(entity.arkham.labels.flatMap((entry) => entry.sources))].sort(), entity.sources);
      assert.equal(entity.arkham.address, entity.address);
    }
    const other = mergeEntityLabels(reordered);
    assert.deepEqual(other.entities, result.entities);
    assert.deepEqual(other.coverage, result.coverage);

    if (good.length > identities.size) seen.repeats += 1;
    if (good.length < rows.length) seen.refusals += 1;
    if (wallets.length > 1) seen.manyWallets += 1;
    if (result.entities.some((entity) => entity.conflicts.length > 0)) seen.conflicts += 1;
  }), { seed: SEED, numRuns: 300 });
  // Guards against a generator drift that would leave the property vacuous.
  for (const [name, runs] of Object.entries(seen)) assert.ok(runs >= 20, name + " seen in " + runs + " runs");
});

test("merging in stages, or merging its own output again, changes nothing", () => {
  const claimsOf = (rows: LabelRecord[]) => mergeEntityLabels(rows).entities.flatMap((entity) => entity.considered);
  let sharedRuns = 0;
  const pairs = poolArbitrary.chain((pool) => fc.tuple(drawsFrom(pool), drawsFrom(pool)));
  fc.assert(fc.property(pairs, ([left, right]) => {
    const once = mergeEntityLabels([...left, ...right]);
    const staged = mergeEntityLabels([...claimsOf(left), ...claimsOf(right)]);
    assert.deepEqual(staged.entities, once.entities);
    assert.deepEqual(staged.rejected, []);

    const again = mergeEntityLabels(claimsOf(left));
    assert.deepEqual(again.entities, mergeEntityLabels(left).entities);
    assert.equal(again.coverage.duplicateRows, 0);
    assert.equal(again.coverage.inputRows, again.coverage.acceptedRows);
    if (staged.coverage.duplicateRows > 0) sharedRuns += 1;
  }), { seed: SEED, numRuns: 200 });
  assert.ok(sharedRuns >= 30, "claims shared by both stages in " + sharedRuns + " runs");
});

test("argument errors are built-in errors; row errors are code plus message", () => {
  // EntityMergeError is the shape of a row error. It is an interface, so it is never thrown.
  const [first] = mergeEntityLabels([claim({ source: "" })]).rejected[0]!.errors;
  const rowError: EntityMergeError = first!;
  assert.deepEqual(Object.keys(rowError).sort(), ["code", "message"]);
  assert.equal(rowError instanceof Error, false);

  const run = (records: unknown, options?: unknown) => () =>
    mergeEntityLabels(records as LabelRecord[], options as { now?: number });
  const typeErrors: Array<() => unknown> = [
    run({ length: 1, 0: claim() }),
    run(new Set([claim()])),
    run([], "now"),
    run([], 5),
    run([], () => 5),
    run([], { now: null }),
    run([], { ttlSeconds: null }),
  ];
  for (const attempt of typeErrors) assert.throws(attempt, (error: unknown) => (error as Error).constructor === TypeError);
  const rangeErrors: Array<() => unknown> = [run([], { now: -Infinity }), run([], { ttlSeconds: Infinity })];
  for (const attempt of rangeErrors) assert.throws(attempt, (error: unknown) => (error as Error).constructor === RangeError);

  // Current behaviour: an array passes the object check and reads as empty options.
  assert.deepEqual(mergeEntityLabels([claim()], [] as { now?: number }), mergeEntityLabels([claim()]));
});

test("frozen input merges unchanged, and edited output does not leak back", () => {
  const rows = [
    claim({ address: W2, confidence: -0, observedAt: -0 }),
    claim({ source: "s-b", evidence: "tx:1" }),
    claim(),
    claim(),
    claim({ confidence: 3 }),
  ];
  const snapshot = structuredClone(rows);
  const input = frozen(rows);
  const result = mergeEntityLabels(input);
  assert.deepStrictEqual(input, snapshot, "same order, same values, -0 included");
  const expected = structuredClone(result);
  for (const entity of result.entities) {
    for (const kept of entity.considered) {
      assert.equal(input.includes(kept), false);
      kept.label = "edited";
    }
    entity.sources.push("edited");
    entity.arkham.labels[0]!.sources.push("edited");
  }
  assert.deepStrictEqual(mergeEntityLabels(input), expected);
  assert.deepStrictEqual(input, snapshot);
});

// ---- labelsFromLaunches ---------------------------------------------------------------------------

test("each launch yields one exact creator claim, in input order", () => {
  const long = "Abcdefghij" + "k".repeat(22);
  const records = labelsFromLaunches([
    launch({ symbol: "SYN", creator: W3, observedAt: 30 }),
    launch({ mint: long, creator: W1, observedAt: 10 }),
    launch({ mint: "ab", symbol: undefined, creator: W2, observedAt: 20 }),
  ]);
  assert.deepStrictEqual(records, [
    creatorClaim(W3, MINT, 30, "creator of MMMMMM... (SYN)"),
    creatorClaim(W1, long, 10, "creator of Abcdef..."),
    creatorClaim(W2, "ab", 20, "creator of ab..."),
  ]);
  for (const record of records.slice(0, 2)) assert.deepEqual(validateLabel(record, 30), []);
});

test("an empty list gives a new list; repeats are not collapsed", () => {
  const none: LaunchRecord[] = [];
  const empty = labelsFromLaunches(none);
  assert.deepEqual(empty, []);
  assert.notStrictEqual(empty, none);

  const records = labelsFromLaunches([launch(), launch()]);
  assert.deepEqual(records, [creatorClaim(W1, MINT, 90, "creator of MMMMMM..."), creatorClaim(W1, MINT, 90, "creator of MMMMMM...")]);
  assert.notStrictEqual(records[0], records[1]);
  const { coverage } = mergeEntityLabels(records);
  assert.equal(coverage.acceptedRows, 1);
  assert.equal(coverage.duplicateRows, 1);
});

test("launches without a creator or mint are dropped and the rest keep their order", () => {
  const records = labelsFromLaunches([
    launch({ observedAt: 1 }),
    launch({ creator: "", observedAt: 2 }),
    launch({ creator: W2, observedAt: 3 }),
    launch({ mint: "", observedAt: 4 }),
    launch({ creator: "", mint: "", observedAt: 5 }),
    launch({ creator: W3, observedAt: 6 }),
  ]);
  assert.deepEqual(records.map((record) => [record.address, record.observedAt]), [[W1, 1], [W2, 3], [W3, 6]]);
});

test("mints sharing a six-character prefix stay separate claims behind one label", () => {
  const first = "MMMMMM" + "A".repeat(26);
  const second = "MMMMMM" + "B".repeat(26);
  const entity = onlyEntity(labelsFromLaunches([launch({ mint: second }), launch({ mint: first })]));
  assert.deepEqual(entity.considered.map((row) => row.evidence), ["mint:" + first, "mint:" + second]);
  assert.deepEqual(entity.conflicts, []);
  // The Arkham model has no evidence field, so its view folds the two into one entry.
  assert.deepEqual(entity.arkham.labels, [{ label: "creator of MMMMMM...", tag: "creator", confidence: 1, sources: ["launch-index"] }]);
});

test("one creator with several launches ranks the newest first and lists the others", () => {
  const records = labelsFromLaunches([
    launch({ mint: "P".repeat(32), observedAt: 10 }),
    launch({ mint: "Q".repeat(32), observedAt: 30 }),
    launch({ mint: "R".repeat(32), observedAt: 20 }),
  ]);
  const entity = onlyEntity(records);
  assert.deepEqual(entity.considered, [records[1], records[2], records[0]]);
  assert.equal(entity.primaryTag, "creator");
  // docs/labels.md: creator claims about different mints are reported as a conflict.
  assert.deepEqual(entity.conflicts, [records[2], records[0]]);
  assert.equal(describe(resolve(records, W1, 30)), "creator of QQQQQQ... (launch-index, 100%) - 2 conflicting");
});

test("untyped launch values pass through unchecked and the merge refuses them", () => {
  const records = labelsFromLaunches([
    launch({ creator: "   " }),
    launch({ creator: "not base58" }),
    launch({ creator: 5 }),
    launch({ observedAt: Number.NaN }),
    launch({ observedAt: -1 }),
    launch({ creator: W2 }),
  ]);
  assert.equal(records.length, 6);
  const result = mergeEntityLabels(records);
  assert.deepEqual(result.rejected.map((row) => [row.index, row.errors.map((error) => error.code)]), [
    [0, ["invalid-address"]],
    [1, ["invalid-address"]],
    [2, ["invalid-schema"]],
    [3, ["invalid-observation-time"]],
    [4, ["invalid-observation-time"]],
  ]);
  assert.deepEqual(result.entities.map((entity) => entity.address), [W2]);
});

test("a symbol is written into the label exactly as given", () => {
  // Current behaviour: a JSON null or an empty symbol is printed. Follow-up: treat both as absent.
  const records = labelsFromLaunches([launch({ symbol: null }), launch({ symbol: "" }), launch({ symbol: " SYN " })]);
  assert.deepEqual(records.map((record) => record.label), [
    "creator of MMMMMM... (null)",
    "creator of MMMMMM... ()",
    "creator of MMMMMM... ( SYN )",
  ]);
  assert.equal(mergeEntityLabels(records).coverage.acceptedRows, 3, "the merge accepts all three texts");
});

test("a missing launch or field throws and returns no partial list", () => {
  const attempts: unknown[] = [
    [launch(), null],
    [launch(), { mint: MINT, observedAt: 1 }],
    [launch(), { creator: W1, observedAt: 1 }],
    [launch({ mint: 7 })],
    new Array(1),
    null,
    {},
  ];
  for (const attempt of attempts) {
    assert.throws(() => labelsFromLaunches(attempt as LaunchRecord[]), TypeError);
  }
});

test("frozen launches stay unmodified and every call returns its own records", () => {
  const rows = [launch({ symbol: "SYN", observedAt: 20 }), launch({ creator: "", observedAt: 10 }), launch({ creator: W2 })];
  const snapshot = structuredClone(rows);
  const input = frozen(rows);
  const first = labelsFromLaunches(input);
  const expected = structuredClone(first);
  first[0]!.label = "edited";
  first[0]!.observedAt = 0;
  assert.deepStrictEqual(labelsFromLaunches(input), expected);
  assert.deepStrictEqual(input, snapshot);
});
