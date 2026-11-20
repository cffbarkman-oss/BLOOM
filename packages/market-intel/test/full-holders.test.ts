import assert from "node:assert/strict";
import { test } from "node:test";
import { aggregateTokenAccounts } from "../src/full-holders.js";

const MINT = "MintA";

test("several accounts for one owner are summed into one holder", () => {
  const { holders, skipped } = aggregateTokenAccounts([
    { owner: "alice", mint: MINT, amount: 10n },
    { owner: "alice", mint: MINT, amount: 5n },
    { owner: "bob", mint: MINT, amount: 40n },
  ], MINT);
  assert.equal(skipped, 0);
  assert.deepEqual(holders, [{ owner: "bob", amount: 40n }, { owner: "alice", amount: 15n }]);
});

test("other mints and zero balances are skipped, not counted as holders", () => {
  const { holders, skipped } = aggregateTokenAccounts([
    { owner: "alice", mint: MINT, amount: 10n },
    { owner: "carol", mint: "OtherMint", amount: 99n },
    { owner: "dave", mint: MINT, amount: 0n },
  ], MINT);
  assert.equal(skipped, 2);
  assert.deepEqual(holders, [{ owner: "alice", amount: 10n }]);
});

test("an empty scan is an empty set, not an error", () => {
  assert.deepEqual(aggregateTokenAccounts([], MINT), { holders: [], skipped: 0 });
});
