import assert from "node:assert/strict";
import { test } from "node:test";
import { PROGRAM_LABELS, labelProgram, labelPrograms } from "../src/programs.js";

test("decoder-backed ids resolve to names", () => {
  assert.equal(labelProgram("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P").label, "pump.fun");
  assert.equal(labelProgram("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb").label, "Token-2022 program");
  assert.equal(labelProgram("LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj").known, true);
});

test("an unknown id stays unknown rather than becoming a guess", () => {
  const result = labelProgram("7JwTi9ambvCTYwZbNQEZA8hzpG3ymPWRZpAxgKPJ94ZG");
  assert.equal(result.known, false);
  assert.equal(result.label, null);
});

test("no duplicate ids and every entry carries a source", () => {
  const ids = PROGRAM_LABELS.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const entry of PROGRAM_LABELS) assert.ok(entry.source.length > 0, entry.id);
  assert.deepEqual(labelPrograms(["11111111111111111111111111111111"]), [{ id: "11111111111111111111111111111111", label: "system program", known: true }]);
});
