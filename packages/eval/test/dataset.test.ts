import assert from "node:assert/strict";
import { test } from "node:test";
import { readStoredMints, joinDataset, renderJoin } from "../src/dataset.js";
import type { LabelRecord } from "../src/labelling.js";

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
