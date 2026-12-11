import assert from "node:assert/strict";
import { test } from "node:test";
import { readSignalCache, signalObservation } from "../src/signal-cache.js";

test("AUD-085 complete signal observations preserve measured zero", () => {
  const row = { synthetic: true, mint: "sample", owners: 0, share: 0 };
  assert.deepEqual(signalObservation(row), { mint: "sample", owners: 0, share: 0 });
  assert.deepEqual(signalObservation({ ...row, owners: 200, share: 0.25 }),
    { mint: "sample", owners: 200, share: 0.25 });
  for (const incomplete of [
    { mint: "sample", missing: true },
    { mint: "sample", share: 0.25 },
    { mint: "sample", owners: 20 },
    { ...row, share: NaN },
    { ...row, owners: 1.5 },
    { ...row, mint: "" },
  ]) assert.equal(signalObservation(incomplete), null);
});

test("AUD-085 latest unavailable cache observations are excluded from the matrix", () => {
  const rows = [
    { synthetic: true, mint: "observed", owners: 0, share: 0 },
    { synthetic: true, mint: "unavailable", owners: 30, share: 0.5 },
    { synthetic: true, mint: "unavailable", missing: true },
    { synthetic: true, mint: "partial", share: 0.25 },
  ];
  assert.deepEqual([...readSignalCache(rows.map((row) => JSON.stringify(row)).join("\n"))],
    [["observed", { mint: "observed", owners: 0, share: 0 }]]);
});
