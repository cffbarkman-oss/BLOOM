import assert from "node:assert/strict";
import { test } from "node:test";
import { transactionPosition } from "@bark/stream";
import { indexTransactions, type RpcTransaction } from "../src/indexer.js";

test("AUD-016: unknown-position is distinct from the local occurrence ordinal and block position zero", () => {
  const row: RpcTransaction & { synthetic: true } = {
    synthetic: true,
    signature: "synthetic-position", slot: 10, blockTime: 1_700_000_000,
    transaction: { message: { accountKeys: ["synthetic-mint"] } }, meta: { err: null },
  };
  const options = { source: "pumpfun" as const, decode: () => [
    { mint: "synthetic-mint", price: 1, baseSize: 1n, quoteSize: 1n },
    { mint: "synthetic-mint", price: 2, baseSize: 1n, quoteSize: 2n },
  ] };
  for (const position of [undefined, 0, 3]) {
    const { events } = indexTransactions([{ ...row, transactionIndex: position }], options);
    assert.deepEqual(events.map(e => e.index), [0, 1]);
    assert.deepEqual(events.map(transactionPosition),
      [position ?? "unknown-position", position ?? "unknown-position"]);
    if (position === undefined) assert.ok(events.every(e => !("transactionIndex" in e)));
  }
});
