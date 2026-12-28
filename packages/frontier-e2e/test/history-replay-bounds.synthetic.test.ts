import test from "node:test";
import assert from "node:assert/strict";
import { balanceHistory, boundaries, checkHistory, importHistory, lane, serializeHistory } from "./history.synthetic.js";

const scope = { ...lane, project: "synthetic-bounds", path: "dbc-damm", column: "adapter" };
const idle = boundaries.map(stage => ({ ...scope, stage, balances: [], movements: [] }));

test("a complete snapshot cannot resume past the last boundary", () => {
  const wire = JSON.stringify(idle);
  assert.deepEqual(importHistory([], wire, scope), idle);
  assert.equal(balanceHistory([], scope, wire).coverage(), "complete");
  const extra = { ...scope, balances: [], movements: [] };
  for (const tail of [[extra], [extra, extra]]) {
    const forged = JSON.stringify([...idle, ...tail]);
    const error = { name: "AssertionError", message: /^unknown stage/ };
    assert.throws(() => importHistory([], forged, scope), error);
    assert.throws(() => balanceHistory([], scope, forged), error);
  }
});

test("an empty prefix still checks every genesis closing", () => {
  const genesis = [
    { account: "vault", asset: "quote", opening: 0n, closing: (1n << 100n) + 1n },
    { account: "holder", asset: "quote", opening: 0n, closing: 0n },
  ];
  assert.equal(serializeHistory(genesis, [], scope), "[]");
  for (const closing of [-1n, 0, 1.5, "0", false, null, undefined]) {
    const invalid = [genesis[0], { ...genesis[1], closing: closing as bigint }];
    const error = { name: "AssertionError", message: "invalid genesis closing" };
    assert.throws(() => checkHistory(invalid, [], scope, false), error);
    assert.throws(() => serializeHistory(invalid, [], scope), error);
    assert.throws(() => importHistory(invalid, "[]", scope), error);
    assert.throws(() => balanceHistory(invalid, scope, "[]"), error);
  }
});

test("every frame requires arrays even when both lists are empty", () => {
  // Empty strings iterate like empty arrays when no accounts exist.
  for (const [index, frame] of idle.entries()) {
    for (const field of ["movements", "balances"]) {
      for (const value of ["", "x", false, 0, null, {}, { length: 0 }, undefined]) {
        const frames = idle.slice();
        frames[index] = { ...frame, [field]: value };
        const wire = JSON.stringify(frames);
        const label = frame.stage + " " + field + " " + JSON.stringify(value);
        assert.throws(() => importHistory([], wire, scope), TypeError, label);
        assert.throws(() => balanceHistory([], scope, wire), TypeError, label);
      }
    }
  }
});
