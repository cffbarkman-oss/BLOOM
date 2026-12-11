import assert from "node:assert/strict";
import test from "node:test";
import { replayHistory } from "../src/f5-ledger.js";
import { f5HistoryVectors } from "../src/f5-history.synthetic.js";

for (const vector of f5HistoryVectors) {
  test("F5 full history exact prefix " + vector.id, () => {
    assert.equal(vector.synthetic, true);
    assert.deepEqual(replayHistory(vector.input), vector.expected);
  });
}
