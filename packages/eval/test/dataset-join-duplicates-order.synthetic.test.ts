/**
 * Dataset join: refused store rows and list order (synthetic, offline).
 *
 * Every mint, label and store line is a fixture built in this file. A label whose mint the store
 * supplied only in refused rows is not a label without trades. Every list the join returns has one
 * order, the UTF-16 code units of the mint.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mulberry32Uint32, uniformBelow } from "../src/bootstrap.js";
import {
  auditJoinedDataset,
  joinDataset,
  readStoredMints,
  renderJoin,
  type DatasetJoin,
  type StoredMint,
  type StoredMints,
} from "../src/dataset.js";
import type { LabelRecord } from "../src/labelling.js";

function label(mint: string, verdict: LabelRecord["verdict"] = "rug"): LabelRecord {
  return { mint, verdict, verifier: "synthetic", labelledAt: "2026-12-28T00:00:00Z", notes: "synthetic", evidence: [] };
}

function seen(mint: string, trades = 1, lastTradeAt: number | null = 1): StoredMint {
  return { mint, trades, lastTradeAt };
}

function store(mints: StoredMint[], rejectedMints?: string[]): StoredMints {
  const base = { mints, malformed: rejectedMints?.length ?? 0, conflictingTrades: 0 };
  return rejectedMints === undefined ? base : { ...base, rejectedMints };
}

const jsonl = (...rows: unknown[]): string => rows.map((row) => typeof row === "string" ? row : JSON.stringify(row)).join("\n");
const trade = (mint: unknown, extra: Record<string, unknown> = {}) => ({ synthetic: true, kind: "trade", mint, blockTime: 10, ...extra });

/** Where each label went, by list. */
function lists(join: DatasetJoin) {
  return {
    rows: join.rows.map((row) => row.mint),
    without: join.labelsWithoutTrades,
    rejected: join.labelsWithRejectedTrades,
    backlog: join.unlabelledMints,
  };
}

/** Code unit order written out by hand, so the test does not trust the operator the source uses. */
function precedes(a: string, b: string): boolean {
  for (let at = 0; at < Math.min(a.length, b.length); at += 1) {
    if (a.charCodeAt(at) !== b.charCodeAt(at)) return a.charCodeAt(at) < b.charCodeAt(at);
  }
  return a.length < b.length;
}

function assertOrdered(mints: readonly string[], message: string): void {
  for (let at = 1; at < mints.length; at += 1) assert.ok(precedes(mints[at - 1]!, mints[at]!), message + ": " + mints.join(" "));
}

function shuffled<T>(values: readonly T[], next: () => number): T[] {
  const out = [...values];
  for (let at = out.length - 1; at > 0; at -= 1) {
    const other = uniformBelow(next, at + 1);
    [out[at], out[other]] = [out[other]!, out[at]!];
  }
  return out;
}

test("a label on a twice-stored mint is rejected data but an unknown mint has no trades", () => {
  const join = joinDataset(
    store([seen("dup"), seen("kept", 3, 7), seen("dup", 5)]),
    [label("dup"), label("absent"), label("kept", "survivor")],
  );
  assert.deepEqual(join, {
    rows: [{ mint: "kept", label: "survivor", trades: 3, lastTradeAt: 7 }],
    labelsWithoutTrades: ["absent"],
    labelsWithRejectedTrades: ["dup"],
    unlabelledMints: [],
    unclear: 0,
    malformedStoreLines: 2,
    conflictingTrades: 0,
    rejectedLabelRows: 0,
    labelImportDiagnostics: "not-provided",
  });
});

test("every malformed stored row keeps its label out of the labels without trades", () => {
  const flaws: Array<[string, unknown, unknown]> = [
    ["zero trades", 0, 1], ["negative trades", -1, 1], ["fractional trades", 1.5, 1], ["NaN trades", Number.NaN, 1],
    ["unsafe trades", Number.MAX_SAFE_INTEGER + 1, 1], ["text trades", "1", 1], ["missing trades", undefined, 1],
    ["zero time", 1, 0], ["negative time", 1, -1], ["NaN time", 1, Number.NaN], ["infinite time", 1, Number.POSITIVE_INFINITY],
    ["unrepresentable time", 1, 8.64e12 + 1], ["text time", 1, "1"], ["missing time", 1, undefined],
  ];
  for (const [name, trades, lastTradeAt] of flaws) {
    const join = joinDataset(store([{ mint: "bad", trades, lastTradeAt } as StoredMint]), [label("bad"), label("absent")]);
    assert.deepEqual(lists(join), { rows: [], without: ["absent"], rejected: ["bad"], backlog: [] }, name);
    assert.equal(join.malformedStoreLines, 1, name);
  }
});

test("a stored row without a usable mint vouches for no label", () => {
  const nameless = [null, undefined, {}, seen(""), seen(" absent"), seen("absent\n"), seen(7 as unknown as string)] as StoredMint[];
  const join = joinDataset(store(nameless), [label("absent"), label("undefined"), label("7")]);
  assert.deepEqual(lists(join), { rows: [], without: ["7", "absent", "undefined"], rejected: [], backlog: [] });
  assert.equal(join.malformedStoreLines, nameless.length);
});

test("one usable row still joins when another row of the same mint was refused", () => {
  const join = joinDataset(store([seen("a", 0), seen("a", 4, null)], ["a"]), [label("a")]);
  assert.deepEqual(lists(join), { rows: ["a"], without: [], rejected: [], backlog: [] });
  assert.deepEqual(join.rows, [{ mint: "a", label: "rug", trades: 4, lastTradeAt: null }]);
  assert.equal(join.malformedStoreLines, 2);
});

test("only a single decidable label is listed as rejected data", () => {
  const stored = store([seen("dup"), seen("dup")]);
  const unclear = joinDataset(stored, [label("dup", "unclear")]);
  assert.deepEqual([unclear.unclear, unclear.labelsWithRejectedTrades, unclear.labelsWithoutTrades], [1, [], []]);
  const twice = joinDataset(stored, [label("dup"), label("dup", "survivor")]);
  assert.deepEqual([twice.rejectedLabelRows, twice.labelsWithRejectedTrades, twice.labelsWithoutTrades], [2, [], []]);
  assert.deepEqual(lists(joinDataset(stored, [])), { rows: [], without: [], rejected: [], backlog: [] });
});

test("the reader names a mint that only refused trade lines mention", () => {
  const refused: Array<[string, Record<string, unknown>]> = [
    ["slot", { slot: -1 }], ["index", { index: 0.5 }], ["transaction index", { transactionIndex: "0" }],
    ["id", { id: "has space" }], ["signature", { signature: "" }], ["pool", { pool: 4 }], ["source", { source: "elsewhere" }],
    ["id against signature", { id: "other:0", signature: "sig", index: 0, source: "pumpfun" }],
    ["payload", { payload: [] }], ["amount", { payload: { quoteSize: "-1" } }],
    ["time", { blockTime: -1 }], ["payload time", { blockTime: null, payload: { timestamp: "10" } }],
  ];
  for (const [name, flaw] of refused) {
    const stored = readStoredMints(jsonl(trade("bad", flaw), trade("bad", flaw), trade("good")));
    assert.deepEqual(stored, {
      mints: [{ mint: "good", trades: 1, lastTradeAt: 10 }], malformed: 2, conflictingTrades: 0, rejectedMints: ["bad"],
    }, name);
    const join = joinDataset(stored, [label("good"), label("bad"), label("absent")]);
    assert.deepEqual(lists(join), { rows: ["good"], without: ["absent"], rejected: ["bad"], backlog: [] }, name);
  }
});

test("a mint seen only in a conflicting occurrence is rejected data and the first evidence stays", () => {
  const first = trade("A", { id: "sig:0", source: "pumpfun", signature: "sig", slot: 1, index: 0, payload: {} });
  const stored = readStoredMints(jsonl(first, first, { ...first, mint: "B" }, { ...first, blockTime: 11 }));
  assert.deepEqual(stored, {
    mints: [{ mint: "A", trades: 1, lastTradeAt: 10 }], malformed: 2, conflictingTrades: 2, rejectedMints: ["B"],
  });
  assert.deepEqual(
    lists(joinDataset(stored, [label("A"), label("B")])),
    { rows: ["A"], without: [], rejected: ["B"], backlog: [] },
  );
});

test("lines that are not trades of a mint leave its label without trades", () => {
  const stored = readStoredMints(jsonl(
    { ...trade("launched"), kind: "launch" }, { ...trade("mystery"), kind: "unknown" }, { ...trade("untyped"), kind: undefined },
    trade(undefined), trade(" padded"), "{\"kind\":\"trade\",\"mint\":\"cut", "null", "",
  ));
  assert.deepEqual(stored, { mints: [], malformed: 6, conflictingTrades: 0 });
  assert.equal(Object.hasOwn(stored, "rejectedMints"), false);
  const mints = ["cut", "launched", "mystery", "padded", "untyped"];
  assert.deepEqual(lists(joinDataset(stored, mints.map((mint) => label(mint)))), { rows: [], without: mints, rejected: [], backlog: [] });
});

test("a refused line does not reject a mint that has a usable trade before or after it", () => {
  const bad = trade("a", { slot: -1 });
  for (const text of [jsonl(bad, trade("a")), jsonl(trade("a"), bad)]) {
    assert.deepEqual(readStoredMints(text), { mints: [{ mint: "a", trades: 1, lastTradeAt: 10 }], malformed: 1, conflictingTrades: 0 });
  }
});

test("all lists share one code unit order for every input order", () => {
  const tails = ["Zz", "aA", "AA", "A", "z", "9", "_", "a", "\u00e9", "\u{1f436}", "\uff21"];
  const expected = ["9", "A", "AA", "Zz", "_", "a", "aA", "z", "\u00e9", "\u{1f436}", "\uff21"];
  const named = (prefix: string): string[] => expected.map((tail) => prefix + tail);
  const next = mulberry32Uint32(20261228);
  for (let round = 0; round < 50; round += 1) {
    const mints = shuffled(tails.flatMap((tail) => [
      seen("r" + tail), seen("b" + tail), seen("d" + tail), seen("d" + tail, 2),
    ]), next);
    const labels = shuffled(tails.flatMap((tail) => [label("r" + tail), label("w" + tail), label("d" + tail), label("x" + tail)]), next);
    const join = joinDataset(store(mints, shuffled(tails.map((tail) => "x" + tail), next)), labels);
    assert.deepEqual(
      lists(join),
      { rows: named("r"), without: named("w"), rejected: [...named("d"), ...named("x")], backlog: named("b") },
      "round " + round,
    );
    for (const [name, list] of Object.entries(lists(join))) assertOrdered(list, name);
  }
});

test("the reader orders its rejected mints by code unit too", () => {
  const lines = ["b", "C", "a", "B", "c", "A"].map((mint) => trade(mint, { slot: -1 }));
  assert.deepEqual(readStoredMints(jsonl(...lines)).rejectedMints, ["A", "B", "C", "a", "b", "c"]);
});

test("no list order depends on the locale of the machine", (t) => {
  const collate = t.mock.method(String.prototype, "localeCompare", () => { throw new Error("locale order used"); });
  const mints = ["b", "C", "a", "B"];
  const join = joinDataset(store(mints.map((mint) => seen(mint))), mints.map((mint) => label(mint)));
  assert.deepEqual(lists(join).rows, ["B", "C", "a", "b"]);
  assert.equal(collate.mock.callCount(), 0);
});

test("mints that sort alike under both rules keep their row order", () => {
  const next = mulberry32Uint32(7);
  const mints = Array.from({ length: 60 }, (_, at) => "mint" + String(at).padStart(3, "0"));
  assert.deepEqual([...mints].sort((a, b) => a.localeCompare(b)), mints);
  const join = joinDataset(store(shuffled(mints, next).map((mint) => seen(mint))), shuffled(mints, next).map((mint) => label(mint)));
  assert.deepEqual(lists(join).rows, mints);
});

test("the report names rejected data only when there is some and lists five mints", () => {
  const clean = renderJoin(joinDataset(store([seen("a")]), [label("a"), label("z")]), "events", "labels");
  assert.doesNotMatch(clean, /rejected data|rejected rows/);
  assert.match(clean, /labels w\/o data 1\n {2}unlabelled/);

  const mints = ["g", "f", "e", "d", "c", "b", "a"];
  const text = renderJoin(joinDataset(store([], mints), mints.map((mint) => label(mint))), "events", "labels");
  assert.match(text, /labels w\/o data 0\n {2}labels w\/ rejected data 7\n/);
  assert.match(text, /partial data/);
  assert.doesNotMatch(text, /the store never saw/);
  assert.ok(text.endsWith("rejected rows (duplicate, malformed or conflicting):\n    a\n    b\n    c\n    d\n    e\n    ... and 2 more"), text);
  const five = renderJoin(joinDataset(store([], mints.slice(2)), mints.slice(2).map((mint) => label(mint))), "events", "labels");
  assert.ok(five.endsWith("    a\n    b\n    c\n    d\n    e"), five);
  // A caller may name refused mints without counting their lines; the report still says partial.
  const uncounted = joinDataset({ mints: [], malformed: 0, conflictingTrades: 0, rejectedMints: ["a"] }, [label("a")]);
  assert.match(renderJoin(uncounted, "events", "labels"), /partial data/);
});

test("rejected data blocks readiness and is never the only sign of a refused row", () => {
  const stored = readStoredMints(jsonl(trade("kept"), trade("bad", { slot: -1 })));
  const join = joinDataset(stored, { records: [label("kept"), label("bad"), label("absent")], problems: [] });
  assert.deepEqual(auditJoinedDataset(join, 0).blockers.slice(0, 3), [
    "1 rejected store row(s)",
    "1 labels without observations",
    "1 labels with only rejected observations",
  ]);
  // The export command stops on malformedStoreLines, so each listed label must come with a counted row.
  const next = mulberry32Uint32(99);
  let listed = 0;
  for (let round = 0; round < 300; round += 1) {
    const text = jsonl(...Array.from({ length: uniformBelow(next, 8) }, () =>
      trade("m" + uniformBelow(next, 4), uniformBelow(next, 2) === 0 ? {} : { slot: -1 })));
    const joined = joinDataset(readStoredMints(text), ["m0", "m1", "m2", "m3"].map((mint) => label(mint)));
    listed += joined.labelsWithRejectedTrades.length;
    assert.ok(joined.malformedStoreLines >= joined.labelsWithRejectedTrades.length, text);
    assert.equal(joined.rows.length + joined.labelsWithoutTrades.length + joined.labelsWithRejectedTrades.length, 4, text);
  }
  assert.ok(listed > 100, "listed " + listed);
});

test("the join leaves its inputs as they were", () => {
  const stored = store([seen("dup"), seen("dup"), seen("B"), seen("a")], ["x", "X"]);
  const labels = [label("x"), label("dup"), label("a"), label("X"), label("absent")];
  for (const list of [stored.mints, stored.rejectedMints!, labels]) Object.freeze(list);
  const before = JSON.stringify([stored, labels]);
  assert.deepEqual(lists(joinDataset(stored, labels)), { rows: ["a"], without: ["absent"], rejected: ["X", "dup", "x"], backlog: ["B"] });
  assert.equal(JSON.stringify([stored, labels]), before);
});
