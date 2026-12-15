import assert from "node:assert/strict";
import { test } from "node:test";
import { indexTransactions, type RpcTransaction } from "../src/indexer.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function tx(overrides: Partial<RpcTransaction> = {}): RpcTransaction {
  return {
    signature: "sig-1",
    slot: 100,
    blockTime: 1_700_000_000,
    transaction: { message: { accountKeys: ["A", "B", "C"] } },
    meta: { err: null, logMessages: [] },
    ...overrides,
  };
}

const decode = (t: RpcTransaction) =>
  t.transaction.message.accountKeys.includes("B")
    ? [{ mint: MINT, price: 1.5, baseSize: 10n, quoteSize: 15n }]
    : null;

test("a transaction becomes one envelope per trade", () => {
  const { events, stats } = indexTransactions([tx()], { source: "pumpfun", decode });
  assert.equal(events.length, 1);
  assert.equal(events[0]?.id, "sig-1:pumpfun:trade:0");
  assert.equal(events[0]?.kind, "trade");
  assert.equal(events[0]?.slot, 100);
  assert.equal(events[0]?.blockTime, 1_700_000_000);
  assert.equal(events[0]?.mint, MINT);
  assert.equal(stats.indexed, 1);
});

test("a failed transaction is skipped, not indexed as a trade", () => {
  const { events, stats } = indexTransactions([tx({ meta: { err: { InstructionError: [0, "x"] } } })], {
    source: "pumpfun",
    decode,
  });
  assert.equal(events.length, 0);
  assert.equal(stats.failed, 1);
});

test("a transaction with no decode result is counted as unclassified", () => {
  let notified = 0;
  const { events, stats } = indexTransactions([tx({ transaction: { message: { accountKeys: ["A", "C"] } } })], {
    source: "pumpfun",
    decode,
    onUnclassified: () => {
      notified += 1;
    },
  });
  assert.equal(events.length, 0);
  assert.equal(stats.unclassified, 1);
  assert.equal(notified, 1);
});

test("a replay of the same batch is deduplicated", () => {
  const batch = [tx({ signature: "sig-a" }), tx({ signature: "sig-b", slot: 101 })];
  const first = indexTransactions(batch, { source: "pumpfun", decode });
  const replay = indexTransactions([...batch, ...batch], { source: "pumpfun", decode });
  assert.equal(first.events.length, 2);
  assert.equal(replay.events.length, 2);
  assert.equal(replay.stats.deduped, 2);
});

test("events are ordered by slot regardless of arrival order", () => {
  const { events } = indexTransactions(
    [tx({ signature: "late", slot: 200 }), tx({ signature: "early", slot: 100 })],
    { source: "pumpfun", decode },
  );
  assert.deepEqual(events.map((e) => e.signature), ["early", "late"]);
});

test("same-slot transactions keep their trades together in block order, not delivery order", () => {
  const first = { ...tx({ signature: "z" }), transactionIndex: 0 };
  const second = { ...tx({ signature: "a" }), transactionIndex: 4 };
  const options = {
    source: "pumpfun" as const,
    decode: () => [
      { mint: MINT, price: 1, baseSize: 1n, quoteSize: 1n },
      { mint: MINT, price: 2, baseSize: 1n, quoteSize: 2n },
    ],
  };
  for (const batch of [[first, second], [second, first]]) {
    const { events } = indexTransactions(batch, options);
    assert.deepEqual(events.map((e) => e.id), ["z:pumpfun:trade:0", "z:pumpfun:trade:1", "a:pumpfun:trade:0", "a:pumpfun:trade:1"]);
    assert.deepEqual(events.map((e) => e.index), [0, 1, 0, 1]);
    assert.deepEqual(events.map((e) => "transactionIndex" in e ? e.transactionIndex : undefined), [0, 0, 4, 4]);
  }
});

test("unavailable transaction positions are not invented from batch or trade ordinals", () => {
  const batch = [tx({ signature: "z" }), tx({ signature: "a" })];
  const options = {
    source: "pumpfun" as const,
    decode: () => [
      { mint: MINT, price: 1, baseSize: 1n, quoteSize: 1n },
      { mint: MINT, price: 2, baseSize: 1n, quoteSize: 2n },
    ],
  };
  const { events } = indexTransactions(batch, options);
  assert.deepEqual(events.map((e) => e.id), ["a:pumpfun:trade:0", "a:pumpfun:trade:1", "z:pumpfun:trade:0", "z:pumpfun:trade:1"]);
  assert.deepEqual(indexTransactions([...batch].reverse(), options).events, events);
  assert.ok(events.every((e) => !("transactionIndex" in e)));
});

test("a null block time is not indexed", () => {
  const { events, stats } = indexTransactions([tx({ blockTime: null })], { source: "pumpfun", decode });
  assert.equal(events.length, 0);
  assert.equal(stats.unclassified, 1);
});

test("a decoder can attribute a trade to a wallet and a side", () => {
  const { events } = indexTransactions([tx()], {
    source: "pumpfun",
    decode: () => [
      {
        mint: MINT,
        price: 1.5,
        baseSize: 10n,
        quoteSize: 15n,
        trader: "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK",
        side: "buy",
      },
    ],
  });
  const payload = events[0]?.payload as { trader?: string; side?: string };
  assert.equal(payload.trader, "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK");
  assert.equal(payload.side, "buy");
});

test("a mint present in the account keys is verified, absent is counted, never skipped", () => {
  const present = indexTransactions([tx({ transaction: { message: { accountKeys: [MINT, "B"] } } })], {
    source: "pumpfun",
    decode: () => [{ mint: MINT, price: 1, baseSize: 10n, quoteSize: 10n }],
  });
  assert.equal(present.stats.unverifiedMint, 0);
  assert.equal(present.stats.indexed, 1);

  // a PumpSwap-style trade names a pool, not a mint: it must still be indexed
  const absent = indexTransactions([tx({ transaction: { message: { accountKeys: ["POOL", "B"] } } })], {
    source: "pumpswap",
    decode: () => [{ mint: MINT, price: 1, baseSize: 10n, quoteSize: 10n }],
  });
  assert.equal(absent.stats.unverifiedMint, 1, "counted as a diagnostic");
  assert.equal(absent.stats.indexed, 1, "not discarded: the check is not precise enough to gate on");
});

test("a decoder that explains an empty result has the reason counted", () => {
  const { stats } = indexTransactions([tx(), tx({ signature: "b" })], {
    source: "pumpfun",
    decode: () => ({ trades: [], reason: "no-program-data" }),
  });
  assert.equal(stats.unclassified, 2);
  assert.deepEqual(stats.unclassifiedReasons, { "no-program-data": 2 });
});

test("a decoder that reports the wire format has it counted", () => {
  const txs = [1, 2, 3].map((n) => ({
    signature: "sig-" + n,
    slot: n,
    blockTime: 1_700_000_000 + n,
    transaction: { message: { accountKeys: ["A", "B"] } },
    meta: { err: null },
  }));

  const { stats } = indexTransactions(txs, {
    source: "pumpfun",
    decode: (tx) => ({
      trades: [{ mint: MINT, price: 1, baseSize: 10n, quoteSize: 10n }],
      // two v0s and one v1, the shape a mixed stream would have
      version: tx.signature === "sig-3" ? "1" : "0",
    }),
  });

  assert.deepEqual(stats.versions, { "0": 2, "1": 1 });
  assert.equal(stats.indexed, 3);
});

test("a decoder that returns a bare array records no version rather than assuming one", () => {
  const { stats } = indexTransactions([tx()], {
    source: "pumpfun",
    decode: () => [{ mint: MINT, price: 1, baseSize: 10n, quoteSize: 10n }],
  });
  assert.deepEqual(stats.versions, {}, "no version reported is not 'legacy'");
});

test("stats count everything the batch contained", () => {
  const { stats } = indexTransactions(
    [
      tx({ signature: "ok" }),
      tx({ signature: "bad", meta: { err: "boom" } }),
      tx({ signature: "unknown", transaction: { message: { accountKeys: ["Z"] } } }),
    ],
    { source: "pumpfun", decode },
  );
  // the fixture's account keys are ["A","B"], so the decoded mint is correctly counted as unverified
  assert.deepEqual(stats, {
    seen: 3,
    indexed: 1,
    failed: 1,
    unclassified: 1,
    unclassifiedReasons: { unreported: 1 },
    deduped: 0,
    versions: {},
    unverifiedMint: 1,
    extendedUnknown: {},
  });
});

test("AUD-072: missing transaction metadata is counted as unavailable, separately from reverts", () => {
  const missing = tx({ signature: "missing-meta", meta: null });
  const reverted = tx({ signature: "reverted", meta: { err: { InstructionError: [0, "x"] } } });
  const unclassified: string[] = [];
  const { events, stats } = indexTransactions([missing, reverted], {
    source: "pumpfun",
    decode: () => { assert.fail("neither an unavailable nor a reverted transaction should be decoded"); },
    onUnclassified: (transaction) => unclassified.push(transaction.signature),
  });
  assert.deepEqual(events, []);
  assert.equal(stats.failed, 1);
  assert.equal(stats.unclassified, 1);
  assert.deepEqual(stats.unclassifiedReasons, { "missing-metadata": 1 });
  assert.deepEqual(unclassified, ["missing-meta"]);
});
