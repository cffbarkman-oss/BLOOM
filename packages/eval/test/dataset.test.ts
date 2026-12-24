import assert from "node:assert/strict";
import { test } from "node:test";
import { readStoredMints, joinDataset, renderJoin, auditDataset, auditJoinedDataset } from "../src/dataset.js";
import { parseLabels, type LabelRecord } from "../src/labelling.js";

const event = (mint: string, ts = 1) => JSON.stringify({ mint, kind: "trade", blockTime: ts, payload: {} });
const label = (mint: string, verdict: LabelRecord["verdict"]): LabelRecord => ({ mint, verdict, verifier: "cb", labelledAt: "2026-11-19T15:00:00Z", notes: "checked", evidence: [] });

test("store lines group into per-mint counts and skip lines without a mint", () => {
  const { mints, malformed } = readStoredMints([event("A", 1), event("A", 2), event("B", 3), JSON.stringify({ kind: "x" })].join(String.fromCharCode(10)));
  assert.equal(malformed, 1);
  assert.deepEqual(mints.find((entry) => entry.mint === "A"), { mint: "A", trades: 2, lastTradeAt: 2 });
});

test("a label without stored trades is not a data point", () => {
  const stored = readStoredMints([event("A"), event("B")].join(String.fromCharCode(10)));
  const join = joinDataset(stored, [label("A", "rug"), label("Z", "survivor")]);
  assert.equal(join.rows.length, 1);
  assert.deepEqual(join.labelsWithoutTrades, ["Z"]);
});

test("unclear labels are excluded and counted, never guessed into a class", () => {
  const stored = readStoredMints(event("A"));
  const join = joinDataset(stored, [label("A", "unclear")]);
  assert.equal(join.rows.length, 0);
  assert.equal(join.unclear, 1);
});

test("store mints without a label are listed as the backlog", () => {
  const stored = readStoredMints([event("A"), event("B")].join(String.fromCharCode(10)));
  const join = joinDataset(stored, [label("A", "rug")]);
  assert.deepEqual(join.unlabelledMints, ["B"]);
});

test("the report names what was dropped", () => {
  const stored = readStoredMints([event("A"), event("B")].join(String.fromCharCode(10)));
  const text = renderJoin(joinDataset(stored, [label("A", "rug"), label("Z", "rug")]), "events.jsonl", "labels.jsonl");
  assert.match(text, /rows\s+1 \(rug 1, survivor 0\)/);
  assert.match(text, /labels w\/o data 1/);
  assert.match(text, /a label naming a mint the store never saw is not a data point/);
});


test("the envelope blockTime is the timestamp, not the payload", () => {
  const stored = readStoredMints(JSON.stringify({ mint: "A", kind: "trade", blockTime: 1795094520, payload: { price: 1 } }));
  assert.equal(stored.mints[0]?.lastTradeAt, 1795094520);
});

test("non-trade envelopes neither count as trades nor update the last trade time", () => {
  const rows = [
    { kind: "launch", mint: "B", blockTime: 1 },
    { kind: "launch", mint: "A", blockTime: 2 },
    { kind: "trade", mint: "A", blockTime: 3 },
    { kind: "trade", mint: "A", blockTime: 4 },
    { kind: "liquidity", mint: "A", blockTime: 5 },
    { kind: "graduation", mint: "A", blockTime: 6 },
    { kind: "settlement", mint: "A", blockTime: 7 },
    { kind: "fee-claim", mint: "A", blockTime: 8 },
    { kind: "fee-claim", blockTime: 9 },
  ];
  const stored = readStoredMints(rows.map((row, i) => JSON.stringify({
    id: `fixture-${i}:0`, signature: `fixture-${i}`, source: "pumpfun", slot: i + 1, index: 0, payload: {}, ...row,
  })).join("\n"));
  assert.deepEqual(stored, { mints: [{ mint: "A", trades: 2, lastTradeAt: 4 }], malformed: 0, conflictingTrades: 0 });
  const join = joinDataset(stored, [label("A", "rug"), label("B", "survivor")]);
  assert.deepEqual(join.rows, [{ mint: "A", label: "rug", trades: 2, lastTradeAt: 4 }]);
  assert.deepEqual(join.labelsWithoutTrades, ["B"]);
});

test("replayed trade occurrences count once across legacy and qualified event ids", () => {
  const first = { id: "sig:0", kind: "trade", source: "pumpfun", signature: "sig", slot: 1, index: 0, mint: "A", blockTime: 10, payload: {} };
  const stored = readStoredMints([
    first,
    first,
    { ...first, id: "sig:pumpfun:trade:0", blockTime: 99 },
    { ...first, id: "sig:pumpswap:trade:0", source: "pumpswap" },
    { ...first, id: "sig:pumpfun:trade:1", index: 1 },
  ].map((row) => JSON.stringify(row)).join("\n"));
  assert.deepEqual(stored, { mints: [{ mint: "A", trades: 3, lastTradeAt: 10 }], malformed: 1, conflictingTrades: 1 });
});

test("unknown kinds cannot supply trades but lightweight trade records remain supported", () => {
  const trade = JSON.stringify({ kind: "trade", mint: "A", payload: { timestamp: 7 } });
  const stored = readStoredMints([
    JSON.stringify({ mint: "B", blockTime: 8 }),
    JSON.stringify({ kind: "unknown", mint: "A", blockTime: 9 }),
    trade,
    trade,
  ].join("\n"));
  assert.deepEqual(stored, { mints: [{ mint: "A", trades: 2, lastTradeAt: 7 }], malformed: 2, conflictingTrades: 0 });
});

test("AUD-148: unclear review is separate from fresh unlabelled backlog", () => {
  const stored = readStoredMints([event("A"), event("B"), event("C")].join("\n"));
  const join = joinDataset(stored, [label("A", "unclear"), label("C", "rug"), label("Z", "survivor")]);
  assert.deepEqual(join.rows.map((row) => row.mint), ["C"]);
  assert.equal(join.unclear, 1);
  assert.deepEqual(join.unlabelledMints, ["B"]);
  assert.deepEqual(join.labelsWithoutTrades, ["Z"]);
});

test("AUD-024: lightweight trade rows distinguish absent time from malformed identity or time", () => {
  const stored = readStoredMints([
    { kind: "trade", mint: "", blockTime: 1 },
    { kind: "trade", mint: "  ", blockTime: 1 },
    { kind: "trade", mint: " A", blockTime: 1 },
    { kind: "trade", mint: "A", blockTime: -1 },
    { kind: "trade", mint: "A", blockTime: "1", payload: { timestamp: 1 } },
    { kind: "trade", mint: "A", slot: -1, blockTime: 1 },
    { kind: "trade", mint: "A", transactionIndex: 1.5, blockTime: 1 },
    { kind: "trade", mint: "B" },
    { kind: "trade", mint: "C", payload: { timestamp: 7 } },
  ].map(row => JSON.stringify({ synthetic: true, ...row })).join("\n"));
  assert.equal(stored.malformed, 7);
  assert.deepEqual(stored.mints, [
    { mint: "B", trades: 1, lastTradeAt: null },
    { mint: "C", trades: 1, lastTradeAt: 7 },
  ]);
});

test("AUD-024: conflicting canonical occurrences report partial data and keep first evidence", () => {
  const trade = { synthetic: true, id: "sig:0", kind: "trade", source: "pumpfun", signature: "sig", slot: 1, index: 0, mint: "A", blockTime: 10, payload: {} };
  const stored = readStoredMints([trade, trade, { ...trade, id: "sig:pumpfun:trade:0", mint: "B" }].map(row => JSON.stringify(row)).join("\n"));
  assert.equal(stored.malformed, 1);
  assert.deepEqual(stored.mints, [{ mint: "A", trades: 1, lastTradeAt: 10 }]);
  assert.match(renderJoin(joinDataset(stored, [label("A", "rug")]), "synthetic.events", "synthetic.labels"), /conflicting.*1/i);
});

test("AUD-034: a directly supplied conflicting label does not create two benchmark units", () => {
  const joined = joinDataset(readStoredMints(event("A")), [label("A", "rug"), label("A", "survivor")]);
  assert.equal(joined.rows.length, 0);
  assert.match(renderJoin(joined, "synthetic.events", "synthetic.labels"), /rejected labels\s+2/);
});


test("AUD-134: rejected source labels keep a surviving dataset partial", () => {
  const records = Array.from({ length: 40 }, (_, i) => label("SyntheticMint" + String(i).padStart(20, "0"), i < 20 ? "rug" : "survivor"));
  const stored = readStoredMints(records.map(r => event(r.mint)).join("\n"));
  const parsed = parseLabels([...records.map(r => JSON.stringify({ ...r, synthetic: true })), "malformed"].join("\n"));
  const joined = joinDataset(stored, parsed);
  assert.equal(joined.rows.length, 40);
  assert.equal(joined.rejectedLabelRows, 1);
  assert.match(renderJoin(joined, "synthetic.events", "synthetic.labels"), /partial data/);
  assert.deepEqual(auditJoinedDataset(joined).blockers, ["1 rejected label row(s)"]);
});


test("AUD-024: full lightweight identity deduplicates and malformed exact amounts are not counted", () => {
  const trade = { synthetic: true, kind: "trade", source: "pumpfun", signature: "sig", slot: 1, index: 0, mint: "A", blockTime: 10, payload: { baseSize: "9007199254740993", quoteSize: "0" } };
  const data = [
    trade,
    { ...trade, id: "sig:pumpfun:trade:0" },
    { ...trade, signature: "other-a", payload: { quoteSize: 9007199254740992 } },
    { ...trade, signature: "other-b", payload: { quoteSize: "-1" } },
    { ...trade, signature: "other-c", payload: { quoteSize: "0x01" } },
  ];
  const stored = readStoredMints(data.map(row => JSON.stringify(row)).join("\n"));
  assert.deepEqual(stored, { mints: [{ mint: "A", trades: 1, lastTradeAt: 10 }], malformed: 3, conflictingTrades: 0 });
});

test("AUD-134: joining just records does not establish upstream import coverage", () => {
  const joined = joinDataset(readStoredMints(event("A")), [label("A", "rug")]);
  assert.match(renderJoin(joined, "synthetic.events", "synthetic.labels"), /upstream import count unavailable/);
  assert.ok(auditJoinedDataset(joined).blockers.includes("label import diagnostics unavailable"));
});

const twentyRows = () => Array.from({ length: 20 }, (_, i) => ({ mint: "synthetic-" + i, label: i < 10 ? "rug" : "survivor", trades: 1, lastTradeAt: 1 }));

test("BUG-13: a NaN minimum is refused instead of marking twenty rows ready", () => {
  assert.throws(() => auditDataset(twentyRows(), Number.NaN), { name: "RangeError", message: /minimum must be a non-negative safe integer/ });
  assert.deepEqual(auditDataset(twentyRows()).blockers, ["only 20 of 40 rows: label 20 more"]);
});

test("BUG-13: only a non-negative safe integer is accepted as the minimum", () => {
  const refused: unknown[] = [-1, 0.5, 20.5, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "40", "", null, true, 40n, {}, [40]];
  for (const minimum of refused) {
    assert.throws(() => auditDataset(twentyRows(), minimum as number), { name: "RangeError", message: /minimum must be/ }, `minimum ${String(minimum)}`);
  }
  for (const minimum of [0, 1, 20]) assert.deepEqual(auditDataset(twentyRows(), minimum).blockers, [], `minimum ${minimum}`);
  assert.deepEqual(auditDataset(twentyRows(), 21).blockers, ["only 20 of 21 rows: label 1 more"]);
  assert.match(auditDataset(twentyRows(), Number.MAX_SAFE_INTEGER).blockers.join(), /^only 20 of 9007199254740991 rows/);
});

test("BUG-13: a joined dataset audit refuses the same minimum", () => {
  const joined = joinDataset(readStoredMints(event("A")), [label("A", "rug")]);
  assert.throws(() => auditJoinedDataset(joined, Number.NaN), RangeError);
  assert.throws(() => auditJoinedDataset(joined, -1), RangeError);
  assert.ok(auditJoinedDataset(joined, 1).blockers.every((blocker) => !blocker.includes("of 1 rows")));
});
