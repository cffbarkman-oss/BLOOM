import assert from "node:assert/strict";
import test from "node:test";
import { compareLegs, decodeUnits } from "../src/f4-scalar.js";
import { f4ScalarVectors } from "../src/f4-scalar.synthetic.js";

for (const vector of f4ScalarVectors) {
  test(`F4 independent scalar and evidence vector ${vector.id}`, () => {
    assert.deepEqual(compareLegs(vector.input), vector.expected);
  });
}

test("F4 §5a V11 canonical integer string boundary", () => {
  const U = (1n << 64n) - 1n;
  for (const value of [0n, 1n, 9007199254740993n, U]) {
    assert.equal(decodeUnits(value.toString()), value);
  }
  for (const value of ["00", "+1", "-0", "1.0", "1e3", " 1", "", "-1", (U + 1n).toString(), 9007199254740992]) {
    assert.equal(decodeUnits(value), null);
  }
  assert.equal(U + U, 36893488147419103230n);
});
