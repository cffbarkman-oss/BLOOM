import assert from "node:assert/strict";
import test from "node:test";
import { allocatePeriod } from "../src/f5-ledger.js";
import { f5PeriodVectors } from "../src/f5-vectors.synthetic.js";

test("F5 §4.5 independent empty period", () => {
  assert.deepEqual(
    allocatePeriod({ start: 0n, end: 86400n, opening: [], changes: [], earnings: [], splits: [], complete: true }),
    { accrued: { numerator: 0n, denominator: 1n }, weights: [], allocations: [], pending: [] },
  );
});

for (const vector of f5PeriodVectors) {
  test(`F5 independent period vector ${vector.id}`, () => {
    assert.deepEqual(allocatePeriod(vector.input), vector.expected);
  });
}
