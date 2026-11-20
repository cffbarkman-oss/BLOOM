import assert from "node:assert/strict";
import { test } from "node:test";
import { programIdsFromParsedTransaction, walkSignatureHistory } from "../src/origin.js";

test("a walk stops when a short page proves the end", async () => {
  const pages = [
    Array.from({ length: 3 }, (_, i) => ({ signature: "s" + i })),
    [{ signature: "old1" }],
  ];
  const calls: Array<string | undefined> = [];
  const walk = await walkSignatureHistory(async (before) => { calls.push(before); return pages[calls.length - 1] ?? []; }, 5, 3);
  assert.deepEqual(calls, [undefined, "s2"]);
  assert.deepEqual(walk.signatures, ["s0", "s1", "s2", "old1"]);
  assert.equal(walk.reachedEnd, true);
  assert.equal(walk.pages, 2);
});

test("the page cap is a cap, and not reaching the end is reported", async () => {
  const walk = await walkSignatureHistory(async () => Array.from({ length: 2 }, (_, i) => ({ signature: "x" + i })), 2, 2);
  assert.equal(walk.pages, 2);
  assert.equal(walk.reachedEnd, false);
  assert.equal(walk.signatures.length, 4);
  await assert.rejects(() => walkSignatureHistory(async () => [], 0), /positive integer/);
});

test("program ids come from top-level and inner instructions, deduplicated", () => {
  const transaction = {
    transaction: { message: { instructions: [{ programId: "B" }, { programId: "A" }, {}] } },
    meta: { innerInstructions: [{ instructions: [{ programId: "A" }, { programId: "C" }] }] },
  };
  assert.deepEqual(programIdsFromParsedTransaction(transaction), ["A", "B", "C"]);
  assert.deepEqual(programIdsFromParsedTransaction({}), []);
});
