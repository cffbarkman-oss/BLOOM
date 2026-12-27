// Synthetic fixtures only: every address, mint, label and source below is a made-up string, not chain data.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  labelsFromLaunches,
  labelsFromTrades,
  mergeEntityLabels,
  toArkhamRecords,
  validateLabel,
  type LabelRecord,
  type MergedEntityLabels,
  type TradeLike,
} from "../src/index.js";

const MINT = "M".repeat(32);
const CREATOR = "C".repeat(32);
const BUYER = "B".repeat(32);
const W1 = "W".repeat(32);
const W2 = "X".repeat(32);
const THIRTY_DAYS = 30 * 86_400;

function claim(overrides: Record<string, unknown> = {}): LabelRecord {
  const fields = { address: W1, label: "desk", kind: "exchange", source: "s-a", confidence: 0.5, observedAt: 10 };
  return { ...fields, ...overrides } as unknown as LabelRecord;
}

/** Index and error codes of every rejected row, in input order. */
function rejections(result: MergedEntityLabels): Array<[number, string[]]> {
  return result.rejected.map((row) => [row.index, row.errors.map((error) => error.code)]);
}

/** Every input row is accepted, a duplicate or rejected: the counts must add up. */
function assertCoverageAddsUp(result: MergedEntityLabels): void {
  const { coverage } = result;
  assert.equal(coverage.inputRows, coverage.acceptedRows + coverage.duplicateRows + coverage.rejectedRows);
  assert.equal(coverage.rejectedRows, result.rejected.length);
  assert.equal(coverage.addresses, result.entities.length);
  assert.equal(coverage.acceptedRows, result.entities.reduce((sum, entity) => sum + entity.considered.length, 0));
  assert.equal(coverage.status, result.rejected.length > 0 ? "partial" : "no-rejections");
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  const orders: T[][] = [];
  items.forEach((item, i) => {
    for (const rest of permutations([...items.slice(0, i), ...items.slice(i + 1)])) orders.push([item, ...rest]);
  });
  return orders;
}

// ---- normal ---------------------------------------------------------------------------------------

test("merges trade, launch and external labels into one entity per wallet", () => {
  const trades: TradeLike[] = [
    { id: "t-1", mint: MINT, trader: CREATOR, side: "buy", at: 100 },
    { id: "t-2", mint: MINT, trader: BUYER, side: "buy", at: 105 },
    { id: "t-3", mint: MINT, trader: BUYER, side: "sell", at: 110 },
  ];
  const fromTrades = labelsFromTrades(trades, { earlyBuyers: 2 });
  const fromLaunches = labelsFromLaunches([{ mint: MINT, symbol: "SYN", creator: CREATOR, observedAt: 90 }]);
  const external: LabelRecord[] = [
    { address: CREATOR, label: "Synthetic Fund One", kind: "fund", source: "arkham-import", confidence: 0.95, observedAt: 80, evidence: "arkham:synthetic-1" },
    { address: BUYER, label: "Synthetic Exchange", kind: "exchange", source: "arkham-import", confidence: 0.6, observedAt: 70 },
  ];

  const result = mergeEntityLabels([...fromTrades, ...fromLaunches, ...external]);

  const creatorClaim = { address: CREATOR, label: "creator of MMMMMM... (SYN)", kind: "creator", source: "launch-index", confidence: 1, observedAt: 90, evidence: "mint:" + MINT };
  const fundClaim = external[0]!;
  const creatorEarly = { address: CREATOR, label: "early buyer of MMMMMM... (rank 1)", kind: "behavior", source: "trade-rank", confidence: 0.9, observedAt: 100, evidence: "trade:t-1" };
  const exchangeClaim = external[1]!;
  const buyerEarly = { address: BUYER, label: "early buyer of MMMMMM... (rank 2)", kind: "behavior", source: "trade-rank", confidence: 0.5, observedAt: 105, evidence: "trade:t-2" };
  assert.deepEqual(result, {
    entities: [
      {
        address: BUYER,
        best: exchangeClaim,
        primaryTag: "exchange",
        conflicts: [],
        freshness: "unknown",
        considered: [exchangeClaim, buyerEarly],
        sources: ["arkham-import", "trade-rank"],
        arkham: {
          address: BUYER,
          labels: [
            { label: "Synthetic Exchange", tag: "exchange", confidence: 0.6, sources: ["arkham-import"] },
            { label: "early buyer of MMMMMM... (rank 2)", tag: "behavioral", confidence: 0.5, sources: ["trade-rank"] },
          ],
        },
      },
      {
        address: CREATOR,
        best: creatorClaim,
        primaryTag: "creator",
        conflicts: [],
        freshness: "unknown",
        considered: [creatorClaim, fundClaim, creatorEarly],
        sources: ["arkham-import", "launch-index", "trade-rank"],
        arkham: {
          address: CREATOR,
          labels: [
            { label: "creator of MMMMMM... (SYN)", tag: "creator", confidence: 1, sources: ["launch-index"] },
            { label: "Synthetic Fund One", tag: "fund", confidence: 0.95, sources: ["arkham-import"] },
            { label: "early buyer of MMMMMM... (rank 1)", tag: "behavioral", confidence: 0.9, sources: ["trade-rank"] },
          ],
        },
      },
    ],
    rejected: [],
    coverage: { status: "no-rejections", inputRows: 5, acceptedRows: 5, rejectedRows: 0, duplicateRows: 0, addresses: 2 },
  });
  assertCoverageAddsUp(result);
});

test("exact duplicates collapse to one claim and are counted", () => {
  const input = [
    claim(),
    claim(),
    claim({ evidence: "tx:1" }),
    claim(),
    claim({ observedAt: 11 }),
    claim({ source: "s-b", confidence: 0.7 }),
  ];
  const result = mergeEntityLabels(input);
  assert.deepEqual(result.coverage, {
    status: "no-rejections", inputRows: 6, acceptedRows: 4, rejectedRows: 0, duplicateRows: 2, addresses: 1,
  });
  const entity = result.entities[0]!;
  // A near-duplicate (other evidence, time or source) is a distinct claim and keeps its own provenance.
  assert.deepEqual(entity.considered, [
    claim({ source: "s-b", confidence: 0.7 }),
    claim({ observedAt: 11 }),
    claim(),
    claim({ evidence: "tx:1" }),
  ]);
  assert.deepEqual(entity.sources, ["s-a", "s-b"]);
  assert.deepEqual(entity.conflicts, [], "the same label text from two sources is agreement, not conflict");
  assert.deepEqual(entity.arkham.labels, [{ label: "desk", tag: "exchange", confidence: 0.7, sources: ["s-a", "s-b"] }]);
  assertCoverageAddsUp(result);
});

test("a negative-zero copy is a duplicate whatever the input order", () => {
  const negative = claim({ confidence: -0, observedAt: -0 });
  const positive = claim({ confidence: 0, observedAt: 0 });
  const first = mergeEntityLabels([negative, positive]);
  const second = mergeEntityLabels([positive, negative]);
  assert.equal(first.coverage.duplicateRows, 1);
  assert.equal(first.entities[0]!.considered.length, 1);
  const kept = first.entities[0]!.best;
  assert.ok(Object.is(kept.confidence, 0), "confidence -0 is stored as 0");
  assert.ok(Object.is(kept.observedAt, 0), "observedAt -0 is stored as 0");
  // deepStrictEqual compares numbers with Object.is, so a -0 kept in one order fails here.
  assert.deepEqual(second, first);
});

test("different kinds never conflict; same-kind rivals in the band do", () => {
  const fundOne = claim({ label: "Fund One", kind: "fund", source: "s-1", confidence: 0.8 });
  const fundTwo = claim({ label: "Fund Two", kind: "fund", source: "s-2", confidence: 0.7 });
  const fundThree = claim({ label: "Fund Three", kind: "fund", source: "s-3", confidence: 0.5 });
  const early = claim({ label: "early buyer", kind: "behavior", source: "s-4", confidence: 0.75 });
  const desk = claim({ label: "Desk", kind: "exchange", source: "s-5", confidence: 0.79 });
  const result = mergeEntityLabels([desk, early, fundThree, fundTwo, fundOne]);
  const entity = result.entities[0]!;
  assert.deepEqual(entity.best, fundOne);
  assert.equal(entity.primaryTag, "fund");
  // Fund Three sits 0.3 below the best, outside the 0.2 band. Desk and early buyer have other kinds.
  assert.deepEqual(entity.conflicts, [fundTwo]);
  assert.deepEqual(entity.considered, [fundOne, desk, early, fundTwo, fundThree]);
  assert.deepEqual(entity.arkham.labels.map((entry) => entry.tag), ["fund", "exchange", "behavioral", "fund", "fund"]);
  assertCoverageAddsUp(result);
});

test("primaryTag follows resolve precedence, not the Arkham list order", () => {
  const older = claim({ label: "alpha desk", kind: "exchange", source: "s-old", confidence: 0.8, observedAt: 10 });
  const newer = claim({ label: "zeta fund", kind: "fund", source: "s-new", confidence: 0.8, observedAt: 20 });
  for (const input of [[older, newer], [newer, older]]) {
    const entity = mergeEntityLabels(input).entities[0]!;
    // Confidence ties: resolve picks the newer claim. The Arkham list sorts by label text.
    assert.deepEqual(entity.best, newer);
    assert.equal(entity.primaryTag, "fund");
    assert.deepEqual(entity.arkham.labels.map((entry) => [entry.label, entry.tag]), [["alpha desk", "exchange"], ["zeta fund", "fund"]]);
  }
});

test("every label kind maps to its Arkham tag", () => {
  const expected: Array<[string, string, string]> = [
    ["A", "exchange", "exchange"],
    ["B", "creator", "creator"],
    ["C", "fund", "fund"],
    ["D", "bot", "bot"],
    ["E", "team", "team"],
    ["F", "personal", "person"],
    ["G", "contract", "contract"],
    ["H", "behavior", "behavioral"],
  ];
  const result = mergeEntityLabels(expected.map(([letter, kind]) => claim({ address: letter.repeat(32), kind })));
  assert.deepEqual(
    result.entities.map((entity) => [entity.address[0], entity.best.kind, entity.primaryTag, entity.arkham.labels[0]!.tag]),
    expected.map(([letter, kind, tag]) => [letter, kind, tag, tag]),
  );
  assertCoverageAddsUp(result);
});

// ---- failure and adversarial ----------------------------------------------------------------------

test("invalid records are rejected with their index and every reason", () => {
  const valid = claim();
  const input = [
    valid,
    claim({ confidence: Number.NaN }),
    claim({ confidence: 1.5, evidence: "tx:a" }),
    claim({ source: "" }),
    claim({ confidence: 0.95 }),
    claim({ address: "not base58!" }),
    null,
    claim({ kind: "toString" }),
    undefined,
    [valid],
    claim({ address: "bad", label: " ", source: "", confidence: 2 }),
  ] as unknown[];
  delete input[8];
  assert.equal(Object.hasOwn(input, 8), false, "index 8 is a hole");

  const result = mergeEntityLabels(input as LabelRecord[]);
  assert.deepEqual(rejections(result), [
    [1, ["confidence-out-of-range"]],
    [2, ["confidence-out-of-range"]],
    [3, ["empty-source"]],
    [4, ["high-confidence-without-evidence"]],
    [5, ["invalid-address"]],
    [6, ["invalid-schema"]],
    [7, ["invalid-schema"]],
    [8, ["invalid-schema"]],
    [9, ["invalid-schema"]],
    [10, ["invalid-address", "empty-label", "empty-source", "confidence-out-of-range", "high-confidence-without-evidence"]],
  ]);
  assert.equal(result.rejected[0]!.record, input[1], "the rejected value is the caller's own row");
  assert.equal(result.rejected[7]!.record, undefined);
  assert.equal(result.rejected[7]!.errors[0]!.message, "a hole in the list is not a label");
  // The NaN row named the same wallet. It reaches neither the ranking nor the export.
  assert.deepEqual(result.entities.map((entity) => entity.considered), [[valid]]);
  assert.deepEqual(result.coverage, {
    status: "partial", inputRows: 11, acceptedRows: 1, rejectedRows: 10, duplicateRows: 0, addresses: 1,
  });
  assertCoverageAddsUp(result);
});

test("padded label or source text is rejected, not a crash in the export", () => {
  const paddedLabel = claim({ label: " Synthetic Desk" });
  const paddedSource = claim({ source: "arkham-import " });
  const paddedBoth = claim({ label: "desk\t", source: "\ns-a" });
  // validateLabel alone lets padding through, and toArkhamRecords then throws on it.
  assert.deepEqual(validateLabel(paddedLabel), []);
  assert.throws(() => toArkhamRecords([paddedLabel]), RangeError);

  const result = mergeEntityLabels([paddedLabel, paddedSource, paddedBoth, claim()]);
  assert.deepEqual(rejections(result), [[0, ["padded-text"]], [1, ["padded-text"]], [2, ["padded-text", "padded-text"]]]);
  assert.deepEqual(result.rejected[2]!.errors.map((error) => error.message), [
    "label must not have leading or trailing whitespace",
    "source must not have leading or trailing whitespace",
  ]);
  assert.deepEqual(result.entities.map((entity) => entity.considered), [[claim()]]);
  assertCoverageAddsUp(result);
});

test("addresses come out in UTF-16 code-unit order, not locale order", () => {
  const letters = ["a", "Z", "1", "b", "A"];
  const result = mergeEntityLabels(letters.map((letter) => claim({ address: letter.repeat(32) })));
  // Code units order digits, then capitals, then lower case. A locale collation would interleave cases.
  assert.deepEqual(result.entities.map((entity) => entity.address[0]), ["1", "A", "Z", "a", "b"]);
  assert.deepEqual(result.entities.map((entity) => entity.arkham.address), result.entities.map((entity) => entity.address));
});

test("output is identical for every input order", () => {
  const input = [
    claim({ address: W1, label: "desk" }),
    claim({ address: W1, label: "fund x", kind: "fund", source: "s-b" }),
    claim({ address: W2, label: "desk two", source: "s-c", confidence: 0.6 }),
    claim({ address: W2 }),
    claim({ address: W2 }),
  ];
  const orders = permutations(input);
  assert.equal(orders.length, 120);
  const baseline = mergeEntityLabels(input);
  assert.equal(baseline.coverage.duplicateRows, 1);
  for (const order of orders) assert.deepEqual(mergeEntityLabels(order), baseline);
});

test("freshness is unknown without a clock and follows the TTL otherwise", () => {
  const input = [claim({ observedAt: 1_000 })];
  const freshness = (options?: { now?: number; ttlSeconds?: number }) =>
    mergeEntityLabels(input, options).entities[0]!.freshness;
  assert.equal(freshness(), "unknown", "no clock never reads as fresh");
  assert.equal(freshness({ ttlSeconds: 5 }), "unknown");
  assert.equal(freshness({ now: 1_000 + THIRTY_DAYS }), "fresh", "exactly at the default TTL");
  assert.equal(freshness({ now: 1_000 + THIRTY_DAYS + 1 }), "stale");
  assert.equal(freshness({ now: 1_005, ttlSeconds: 5 }), "fresh");
  assert.equal(freshness({ now: 1_006, ttlSeconds: 5 }), "stale");
  // The ranking itself does not depend on the clock.
  assert.deepEqual(mergeEntityLabels(input).entities[0]!.best, mergeEntityLabels(input, { now: 9_999_999 }).entities[0]!.best);
});

test("a clock rejects observations beyond the 60-second skew", () => {
  const atSkew = claim({ observedAt: 1_060 });
  const beyond = claim({ observedAt: 1_061, source: "s-b" });
  const result = mergeEntityLabels([atSkew, beyond], { now: 1_000 });
  assert.deepEqual(rejections(result), [[1, ["future-observation"]]]);
  assert.deepEqual(result.entities[0]!.considered, [atSkew]);
  assert.equal(mergeEntityLabels([atSkew, beyond]).coverage.acceptedRows, 2, "without a clock both are accepted");
  assertCoverageAddsUp(result);
});

test("each field is read once and the output shares nothing with the input", () => {
  let reads = 0;
  const shifting = {
    address: W1, label: "desk", kind: "exchange", source: "s-a", observedAt: 10,
    get confidence(): number {
      reads += 1;
      return reads === 1 ? 0.5 : Number.NaN;
    },
  };
  const shifted = mergeEntityLabels([shifting as LabelRecord]);
  assert.equal(reads, 1);
  assert.equal(shifted.entities[0]!.best.confidence, 0.5);
  assert.equal(shifted.entities[0]!.arkham.labels[0]!.confidence, 0.5);

  const plain = claim({ evidence: "tx:1" });
  const input = [plain];
  const result = mergeEntityLabels(input);
  const best = result.entities[0]!.best;
  assert.notEqual(best, plain);
  plain.label = "edited later";
  assert.equal(best.label, "desk");
  assert.deepEqual(input, [claim({ evidence: "tx:1", label: "edited later" })], "the input list keeps its row");
  assert.equal(Object.hasOwn(mergeEntityLabels([claim()]).entities[0]!.best, "evidence"), false, "absent evidence stays absent");
});

test("a getter that throws is a rejected record, not a crash", () => {
  const hostile = {
    address: W1, kind: "exchange", source: "s-a", confidence: 0.5, observedAt: 10,
    get label(): string {
      throw new Error("synthetic getter failure");
    },
  };
  const result = mergeEntityLabels([claim({ address: W2 }), hostile as unknown as LabelRecord]);
  assert.deepEqual(result.rejected.map((row) => [row.index, row.errors]), [
    [1, [{ code: "invalid-schema", message: "a field of the record could not be read" }]],
  ]);
  assert.deepEqual(result.entities.map((entity) => entity.address), [W2]);
  assertCoverageAddsUp(result);
});

test("bad arguments throw before any record is read", () => {
  let reads = 0;
  const watched = {
    address: W1, label: "desk", kind: "exchange", source: "s-a", observedAt: 10,
    get confidence(): number {
      reads += 1;
      return 0.5;
    },
  } as LabelRecord;
  const run = (records: unknown, options?: unknown) => () =>
    mergeEntityLabels(records as LabelRecord[], options as { now?: number });
  assert.throws(run("not a list"), { name: "TypeError", message: /records must be an array/ });
  assert.throws(run(null), { name: "TypeError", message: /records must be an array/ });
  assert.throws(run([watched], null), { name: "TypeError", message: /options must be an object/ });
  assert.throws(run([watched], { now: "5" }), { name: "TypeError", message: /now must be a number/ });
  assert.throws(run([watched], { now: Number.NaN }), { name: "RangeError", message: /now must be finite/ });
  assert.throws(run([watched], { now: Infinity }), { name: "RangeError", message: /now must be finite/ });
  assert.throws(run([watched], { ttlSeconds: "1" }), { name: "TypeError", message: /ttlSeconds must be a number/ });
  assert.throws(run([watched], { ttlSeconds: -1 }), { name: "RangeError", message: /ttlSeconds must be finite/ });
  assert.throws(run([watched], { ttlSeconds: Number.NaN }), { name: "RangeError", message: /ttlSeconds must be finite/ });
  assert.equal(reads, 0, "no record was read before the arguments were refused");
  assert.equal(mergeEntityLabels([watched], { now: 10, ttlSeconds: 0 }).entities[0]!.freshness, "fresh");
  assert.equal(reads, 1);
});

test("an empty list merges to nothing with full coverage", () => {
  assert.deepEqual(mergeEntityLabels([]), {
    entities: [],
    rejected: [],
    coverage: { status: "no-rejections", inputRows: 0, acceptedRows: 0, rejectedRows: 0, duplicateRows: 0, addresses: 0 },
  });
});
