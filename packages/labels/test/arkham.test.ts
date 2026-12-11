import assert from "node:assert/strict";
import { test } from "node:test";
import { KIND_TO_TAG, toArkhamRecords } from "../src/arkham.js";

const base = { kind: "behavior" as const, source: "detector", confidence: 0.6, observedAt: 1 };

test("every Bark kind has an Arkham tag", () => {
  assert.equal(Object.keys(KIND_TO_TAG).length, 8);
  assert.equal(KIND_TO_TAG.personal, "person");
  assert.equal(KIND_TO_TAG.behavior, "behavioral");
});

test("records group by address and merge duplicate label/tag pairs, keeping the strongest confidence and all sources", () => {
  const records = toArkhamRecords([
    { ...base, address: "A", label: "early buyer", source: "detector-1", confidence: 0.6 },
    { ...base, address: "A", label: "early buyer", source: "detector-2", confidence: 0.8 },
    { ...base, address: "B", label: "heavy seller", kind: "behavior", source: "manual", confidence: 0.9 },
    { ...base, address: "A", label: "Binance", kind: "exchange", source: "provider", confidence: 0.99 },
  ]);
  assert.deepEqual(records.map((record) => record.address), ["A", "B"]);
  const a = records[0]!;
  assert.equal(a.labels.length, 2);
  assert.equal(a.labels[0]!.label, "Binance");
  const early = a.labels.find((label) => label.label === "early buyer")!;
  assert.equal(early.confidence, 0.8);
  assert.deepEqual(early.sources, ["detector-1", "detector-2"]);
});

test("an unknown kind is refused rather than mapped to a guess", () => {
  assert.throws(() => toArkhamRecords([{ ...base, address: "A", label: "x", kind: "whale" as never }]), /no Arkham tag/);
});
