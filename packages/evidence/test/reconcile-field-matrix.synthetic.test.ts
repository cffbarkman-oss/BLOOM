import assert from "node:assert/strict";
import test from "node:test";
import type { Evidence, EvidenceState, NonPredictionKind } from "../src/evidence.js";
import { reconcileField, type ReadingOrigin, type SourceReading } from "../src/reconcile.js";

// Synthetic readings only: no network, clock or environment.
//
// reconcile.synthetic.test.ts pins rules S-7 to S-9 by example and random draws.
// This file walks the small cases in full and compares each whole result, so a lost
// reading, a wrong origin or an extra summary field fails as well as a wrong value.
//
// Two documented rules are easy to misread:
// - An empty list is refused. It is not reported as an unknown field.
// - A provider that differs from an observed Bark read does not give sources-disagree.
//   Bark's value stays the summary and the provider is listed under disagreements (S-7).
const BASIS = "one synthetic account, one synthetic field";

type Reading = SourceReading<unknown>;
type Expected = Readonly<Record<string, unknown>>;

/** A plain, unfrozen reading: a write to caller data would succeed and be noticed. */
function read(origin: ReadingOrigin, source: string, state: EvidenceState, value: unknown,
  { basis = BASIS, kind = "fact" as NonPredictionKind, provenance = {} } = {}): Reading {
  return {
    origin, basis,
    evidence: {
      source, observedAt: 100, method: "synthetic.field", coverage: { examined: 1, total: 1 },
      confidence: null, modelCard: null, kind, state, value, ...provenance,
    } as Evidence<unknown>,
  };
}

const isObserved = (reading: Reading): boolean => reading.evidence.state === "observed";
const names = (list: readonly Reading[]): (string | null)[] => list.map(reading => reading.evidence.source);

/** The complete expected result of one basis. */
function basisOf(readings: readonly Reading[], state: EvidenceState, value: unknown, reason: string | null,
  sources: readonly Reading[], disagreements: readonly Reading[]): Expected {
  const { basis, evidence: { kind } } = readings[0]!;
  return { basis, kind, readings, state, value, reason, sources, disagreements };
}
const settled = (readings: readonly Reading[], value: unknown, sources: readonly Reading[], disagreements: readonly Reading[]): Expected =>
  basisOf(readings, "observed", value, null, sources, disagreements);
/** No value, no source, and every observed reading kept for display. */
const disputed = (readings: readonly Reading[]): Expected =>
  basisOf(readings, "unknown", null, "sources-disagree", [], readings.filter(isObserved));

// A cell is an origin (b = bark-read, p = provider) and what it read:
// A and B are two different values, ? is unknown and - is unavailable.
const CELLS = ["bA", "bB", "b?", "b-", "pA", "pB", "p?", "p-"] as const;
type Cell = typeof CELLS[number];

function fromCell(cell: Cell, source: string, a: unknown, b: unknown): Reading {
  const origin = cell.startsWith("b") ? "bark-read" : "provider";
  if (cell.endsWith("?")) return read(origin, source, "unknown", null);
  if (cell.endsWith("-")) return read(origin, source, "unavailable", null);
  return read(origin, source, "observed", cell.endsWith("A") ? a : b);
}

test("an empty list and a non-array are refused, never reported as an unknown field", () => {
  assert.throws(() => reconcileField([]), { name: "RangeError", message: "A field needs at least one reading to reconcile" });
  const good = read("provider", "synthetic-provider-a", "observed", 1n);
  const notArrays: unknown[] = [
    undefined, null, 0, "", good, { length: 0 }, { length: 1, 0: good }, new Set([good]), [good].values(), new Uint8Array(1),
  ];
  for (const input of notArrays) {
    assert.throws(() => reconcileField(input as Reading[]), { name: "TypeError", message: "Readings must be an array" });
  }
});

test("one reading is reported as it was read, for each origin, kind and state", () => {
  for (const origin of ["bark-read", "provider"] as const) {
    for (const kind of ["fact", "interpretation", "risk"] as const) {
      // False is a value here. A truthiness check would lose it.
      const observed = [read(origin, "synthetic-source", "observed", false, { kind })];
      assert.deepEqual(reconcileField(observed), { bases: [settled(observed, false, observed, [])] });
      for (const state of ["unknown", "unavailable"] as const) {
        const missing = [read(origin, "synthetic-source", state, null, { kind })];
        assert.deepEqual(reconcileField(missing), { bases: [basisOf(missing, state, null, null, [], [])] });
      }
    }
  }
});

// Row = first reading, column = second reading. Written out by hand from S-7 and S-8.
// A or B: observed with that value. The mark ! means the other value is listed as a disagreement.
// X: unknown with reason sources-disagree. ? and -: nothing was observed.
const PAIRS: Readonly<Record<Cell, readonly string[]>> = {
  //     bA    bB    b?   b-   pA    pB    p?   p-
  "bA": ["A",  "X",  "A", "A", "A",  "A!", "A", "A"],
  "bB": ["X",  "B",  "B", "B", "B!", "B",  "B", "B"],
  "b?": ["A",  "B",  "?", "?", "A",  "B",  "?", "?"],
  "b-": ["A",  "B",  "?", "-", "A",  "B",  "?", "-"],
  "pA": ["A",  "B!", "A", "A", "A",  "X",  "A", "A"],
  "pB": ["A!", "B",  "B", "B", "X",  "B",  "B", "B"],
  "p?": ["A",  "B",  "?", "?", "A",  "B",  "?", "?"],
  "p-": ["A",  "B",  "?", "-", "A",  "B",  "?", "-"],
};

/** Pairs that differ, however close they look. */
const DIFFERENT: readonly (readonly [unknown, unknown])[] = [
  [false, true],
  [0n, 1n],
  // One atomic unit apart, beyond what a float can tell apart.
  [9007199254740992n, 9007199254740993n],
  [{ legs: [{ amount: 2n ** 64n }] }, { legs: [{ amount: 2n ** 64n + 1n }] }],
  [9007199254740992, 9007199254740992n],
  ["1", 1n],
  // The same glyph, composed and decomposed.
  ["\u00e9", "e\u0301"],
  [["a", "b"], ["b", "a"]],
  [[], {}],
  [{ address: null }, {}],
  // Reading "__proto__" without an own-key check finds Object.prototype, which looks like {}.
  [JSON.parse('{"__proto__":{}}'), { a: {} }],
];

test("each pair of readings gives the outcome in the table, whatever the values are", () => {
  for (const [index, [a, b]] of DIFFERENT.entries()) {
    for (const first of CELLS) {
      for (const [column, second] of CELLS.entries()) {
        const readings = [fromCell(first, "synthetic-first", a, b), fromCell(second, "synthetic-second", a, b)];
        const holding = (mark: string) => readings.filter((_, i) => [first, second][i]!.endsWith(mark));
        const outcome = PAIRS[first][column]!;
        let expected: Expected;
        if (outcome === "X") expected = disputed(readings);
        else if (outcome === "?") expected = basisOf(readings, "unknown", null, null, [], []);
        else if (outcome === "-") expected = basisOf(readings, "unavailable", null, null, [], []);
        else {
          const [value, mine, other] = outcome.startsWith("A") ? [a, "A", "B"] as const : [b, "B", "A"] as const;
          expected = settled(readings, value, holding(mine), outcome.endsWith("!") ? holding(other) : []);
        }
        assert.deepEqual(reconcileField(readings), { bases: [expected] }, first + " then " + second + ", value pair " + index);
      }
    }
  }
});

test("a majority never settles a disagreement, wherever the lone reading stands", () => {
  for (const total of [3, 4, 5, 6]) {
    for (let lone = 0; lone < total; lone++) {
      const providers = Array.from({ length: total }, (_, i) =>
        read("provider", "synthetic-provider-" + i, "observed", i === lone ? "present" : "revoked"));
      assert.deepEqual(reconcileField(providers), { bases: [disputed(providers)] });

      // Bark's read sides with the lone provider. The majority stays visible as disagreement.
      const bark = read("bark-read", "synthetic-bark-read", "observed", "present");
      const withBark = [...providers, bark];
      const majority = providers.filter((_, i) => i !== lone);
      assert.deepEqual(reconcileField(withBark), { bases: [settled(withBark, "present", [providers[lone]!, bark], majority)] });

      // Bark reads that differ leave no value, even with most providers on one side.
      const torn = [...withBark, read("bark-read", "synthetic-bark-read", "observed", "revoked")];
      assert.deepEqual(reconcileField(torn), { bases: [disputed(torn)] });
    }
  }
});

test("only the origin field marks a Bark read, not a source name or evidence", () => {
  const impostor = read("provider", "bark-read", "observed", "present");
  const provider = read("provider", "synthetic-provider-a", "observed", "revoked");
  assert.deepEqual(reconcileField([impostor, provider]), { bases: [disputed([impostor, provider])] });

  // The same evidence under the other origin does settle it.
  const bark: Reading = { ...impostor, origin: "bark-read" };
  assert.deepEqual(reconcileField([bark, provider]), { bases: [settled([bark, provider], "present", [bark], [provider])] });

  // One evidence object under both origins stays two readings, each with its own origin.
  assert.equal(bark.evidence, impostor.evidence);
  const both = [impostor, bark];
  assert.deepEqual(reconcileField(both), { bases: [settled(both, "present", both, [])] });
});

test("provenance neither breaks an agreement nor settles a disagreement", () => {
  const strongest = {
    observedAt: 9_000, method: "synthetic.other", coverage: { examined: 50, total: 50 }, confidence: { basis: "source-reported", score: 1 },
  };
  const weakest = { source: null, observedAt: null, coverage: { examined: null, total: null } };
  const strong = read("provider", "synthetic-provider-a", "observed", "present", { provenance: strongest });
  const same = read("provider", "synthetic-provider-b", "observed", "present", { provenance: weakest });
  const other = read("provider", "synthetic-provider-b", "observed", "revoked", { provenance: weakest });
  for (const agreeing of [[strong, same], [same, strong]]) {
    assert.deepEqual(reconcileField(agreeing), { bases: [settled(agreeing, "present", agreeing, [])] });
  }
  for (const differing of [[strong, other], [other, strong]]) {
    assert.deepEqual(reconcileField(differing), { bases: [disputed(differing)] });
  }
});

function* arrangements(length: number): Generator<Cell[]> {
  if (length === 0) yield [];
  else for (const rest of arrangements(length - 1)) for (const cell of CELLS) yield [...rest, cell];
}

test("every order of up to four readings gives one outcome that hides nothing", () => {
  const byName = (list: readonly Reading[]) => [...list].sort((x, y) => names([x])[0]! < names([y])[0]! ? -1 : 1);
  const outcomes = new Map<string, unknown>();
  for (const length of [1, 2, 3, 4]) {
    for (const cells of arrangements(length)) {
      // Repeats of a cell are numbered, so two orders of the same cells hold the same readings.
      const readings = cells.map((cell, i) =>
        fromCell(cell, "synthetic " + cell + " " + cells.slice(0, i).filter(earlier => earlier === cell).length, 1n, 2n));
      const { bases: [basis] } = reconcileField(readings);
      assert.ok(basis !== undefined);
      // Order shows only in the lists, and there it is the input order.
      assert.deepEqual(basis.readings, readings);
      for (const list of [basis.sources, basis.disagreements]) {
        const listed = names(list);
        assert.deepEqual(listed, names(readings).filter(name => listed.includes(name)));
      }
      // Each observed reading is in exactly one list, by its value. A missing one is in neither.
      assert.deepEqual(byName([...basis.sources, ...basis.disagreements]), byName(readings.filter(isObserved)));
      assert.ok(basis.sources.every(reading => reading.evidence.value === basis.value));
      assert.ok(basis.disagreements.every(reading => reading.evidence.value !== basis.value));
      const outcome = {
        ...basis, readings: byName(basis.readings), sources: byName(basis.sources), disagreements: byName(basis.disagreements),
      };
      const key = [...cells].sort().join(" ");
      if (outcomes.has(key)) assert.deepEqual(outcome, outcomes.get(key), cells.join(" "));
      else outcomes.set(key, outcome);
    }
  }
  // Unordered selections of one to four from eight cells: 8 + 36 + 120 + 330.
  assert.equal(outcomes.size, 494);
});

/** Every way to mix the lists while each list keeps its own order. */
function* mixes(lists: readonly (readonly Reading[])[]): Generator<Reading[]> {
  if (lists.every(list => list.length === 0)) yield [];
  for (const [i, [head, ...tail]] of lists.entries()) {
    if (head === undefined) continue;
    for (const rest of mixes(lists.map((list, j) => i === j ? tail : list))) yield [head, ...rest];
  }
}

test("each basis is reduced alone, however the readings are mixed", () => {
  const top10 = { basis: "top 10 token accounts, share of mint supply" };
  const top20 = { basis: "top 20 token accounts, share of mint supply" };
  const owners = { basis: "top 10 owners, share of mint supply" };
  const split = [read("provider", "synthetic-provider-a", "observed", 3100n, top10), read("provider", "synthetic-provider-b", "observed", 2900n, top10)];
  const barkLed = [read("bark-read", "synthetic-bark-read", "observed", 3100n, top20), read("provider", "synthetic-provider-b", "observed", 2900n, top20)];
  const empty = [read("provider", "synthetic-provider-a", "unavailable", null, owners)];
  const expected = new Map<string, Expected>([
    [top10.basis, disputed(split)],
    [top20.basis, settled(barkLed, 3100n, [barkLed[0]!], [barkLed[1]!])],
    [owners.basis, basisOf(empty, "unavailable", null, null, [], [])],
  ]);
  let count = 0;
  for (const mixed of mixes([split, barkLed, empty])) {
    const order = [...new Set(mixed.map(reading => reading.basis))];
    assert.deepEqual(reconcileField(mixed), { bases: order.map(basis => expected.get(basis)) });
    count++;
  }
  // 5! / (2! 2! 1!)
  assert.equal(count, 30);
});

function objectsIn(value: unknown): object[] {
  return typeof value === "object" && value !== null ? [value, ...Object.values(value).flatMap(objectsIn)] : [];
}

test("caller data is neither changed nor frozen, also when the field is refused", () => {
  const input = [
    read("provider", "synthetic-provider-b", "observed", { b: [2n, { c: 1 }], a: 1 }),
    read("provider", "synthetic-provider-a", "unknown", null),
    read("bark-read", "synthetic-bark-read", "observed", { a: 1, b: [2n, { c: 2 }] }),
    read("provider", "synthetic-provider-c", "observed", 7n, { basis: "another synthetic basis" }),
  ];
  const refused = [...input, { ...input[0]!, origin: "other" } as unknown as Reading];
  for (const [list, run] of [
    [input, () => { reconcileField(input); }],
    [refused, () => { assert.throws(() => reconcileField(refused), /^TypeError: reading 4 origin/); }],
  ] as const) {
    const members = [...list];
    const before = structuredClone(list);
    run();
    assert.deepEqual(list, before);
    assert.ok(list.length === members.length && list.every((reading, i) => reading === members[i]));
    assert.ok(objectsIn(list).every(item => !Object.isFrozen(item)));
  }

  // Frozen input works too. A write to it would throw in strict mode.
  const frozen = structuredClone(input);
  objectsIn(frozen).forEach(item => Object.freeze(item));
  assert.deepEqual(reconcileField(frozen), reconcileField(input));
});

test("a malformed reading refuses the whole field and is named by position only", () => {
  const good = read("provider", "synthetic-provider-a", "observed", 1n);
  const elsewhere = read("bark-read", "synthetic-bark-read", "observed", 1n, { basis: "another synthetic basis" });
  const without = (target: object, key: string) => Object.fromEntries(Object.entries(target).filter(([name]) => name !== key));
  const patched = (patch: object) => ({ ...good, evidence: { ...good.evidence, ...patch } });
  const lacking = (key: string, patch: object = {}) => ({ ...good, evidence: without({ ...good.evidence, ...patch }, key) });

  const origin = "origin must be bark-read or provider";
  const cases: [unknown, string][] = [
    [without(good, "origin"), origin],
    // Under loose comparison, ["provider"] equals "provider".
    ...[undefined, null, "", "bark", "Bark-Read", " provider", ["provider"], 1, true, {}].map((value): [unknown, string] =>
      [{ ...good, origin: value }, origin]),
    // A missing value is refused in every state. It is not read as null.
    [lacking("value"), "is observed without a value"],
    [lacking("value", { state: "unknown" }), "is unknown but carries a value"],
    [lacking("value", { state: "unavailable" }), "is unavailable but carries a value"],
    [lacking("state"), "evidence state must be observed, unknown or unavailable"],
    [patched({ state: "Observed" }), "evidence state must be observed, unknown or unavailable"],
    [lacking("kind"), "evidence kind must be fact, interpretation or risk"],
    [patched({ kind: "Fact" }), "evidence kind must be fact, interpretation or risk"],
    // A prediction is refused even when it holds no value.
    [patched({ kind: "prediction", state: "unknown", value: null }), "is a prediction; predictions are not reconciled"],
    [patched({ kind: "prediction", state: "unavailable", value: null }), "is a prediction; predictions are not reconciled"],
    [without(good, "basis"), "basis must be neutral non-empty text"],
    [without(good, "evidence"), "evidence must be an object"],
    [{ ...good, evidence: [good.evidence] }, "evidence must be an object"],
    [{ ...good, evidence: "observed" }, "evidence must be an object"],
    [undefined, "must be an object"],
    ["provider", "must be an object"],
    [[good], "must be an object"],
  ];
  for (const [bad, message] of cases) {
    for (const at of [0, 1, 2]) {
      const list: unknown[] = [good, elsewhere];
      list.splice(at, 0, bad);
      // The full message is compared, so it cannot repeat what the reading held.
      assert.throws(() => reconcileField(list as Reading[]), { name: "TypeError", message: "reading " + at + " " + message });
    }
  }

  // Anything but finite plain data is refused, at any depth.
  for (const value of [new Date(0), Symbol("x"), { a: undefined }, { a: [Number.NaN] }, [1, , 2], [new Set([1])]]) {
    assert.throws(() => reconcileField([good, patched({ value }) as Reading]), TypeError);
  }
  // A reading without a value still has a kind. One basis holds one kind.
  assert.throws(() => reconcileField([good, read("provider", "synthetic-provider-b", "unknown", null, { kind: "risk" })]),
    { name: "TypeError", message: "reading 1 mixes evidence kinds on one basis" });
});
