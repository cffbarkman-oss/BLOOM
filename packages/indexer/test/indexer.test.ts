import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { EventEnvelope } from "@bark/stream";
import { indexTransactions, type DecodedTrade, type RpcTransaction } from "../src/indexer.js";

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

test("the indexer omits invalid or unproven wallet amounts", () => {
  const trade = { mint: MINT, baseSize: 10n, quoteSize: 15n, price: 1.5 };
  const invalid = [undefined, null, 15, 15n, "", "0", "01", "-1", "+1", "1.5", "1e2", "1\n", "18446744073709551616"];
  const trades: DecodedTrade[] = [
    ...invalid.map(value => ({ ...trade, walletQuoteSize: value as string })),
    { ...trade, layout: "extended-unknown", walletQuoteSize: "16" },
    { ...trade, price: null, quoteMint: "unknown", walletQuoteSize: "16" },
  ];
  const { events } = indexTransactions([tx()], { source: "pumpfun", decode: () => trades });
  assert.equal(events.length, trades.length);
  for (const [index, event] of events.entries()) {
    assert.equal(Object.hasOwn(event.payload as object, "walletQuoteSize"), false, String(index));
    assert.equal((event.payload as { quoteSize: bigint }).quoteSize, 15n);
  }
});

test("synthetic wallet amounts survive storage and enrich legacy rows on replay", async t => {
  // Load the built store without introducing a runtime dependency cycle.
  const { FileEventStore } = await import(new URL("../../../runner/dist/src/store.js", import.meta.url).href) as {
    FileEventStore: new (path: string) => {
      append(events: EventEnvelope[]): { added: number; duplicates: number };
      all(): EventEnvelope[];
      historyStatus(): { conflicts: number };
    };
  };
  const dir = mkdtempSync(join(tmpdir(), "bark-wallet-quote-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  const payload = {
    price: 1, baseSize: 9_007_199_254_740_992n, quoteSize: 9_007_199_254_740_992n,
    quoteMint: "synthetic-quote", trader: "synthetic-wallet", side: "buy" as const,
  };
  const walletQuoteSize = "9007199254740993";
  const index = (signature: string, extra: { walletQuoteSize?: string }) =>
    indexTransactions([tx({ signature })], {
      source: "pumpfun", decode: () => [{ mint: MINT, ...payload, ...extra }],
    }).events;
  const legacy = index("synthetic-legacy", {});
  const fresh = index("synthetic-fresh", { walletQuoteSize });
  assert.deepEqual(new FileEventStore(path).append([...legacy, ...fresh]), { added: 2, duplicates: 0 });
  const store = new FileEventStore(path);
  const expected = { ...payload, walletQuoteSize };
  assert.deepEqual(store.all().map(row => row.payload), [payload, expected]);
  const replay = index("synthetic-legacy", { walletQuoteSize });
  assert.deepEqual(store.append(replay), { added: 0, duplicates: 1 });
  const journal = readFileSync(path, "utf8");
  assert.deepEqual(store.append([...legacy, ...replay]), { added: 0, duplicates: 2 });
  assert.equal(readFileSync(path, "utf8"), journal);
  const reopened = new FileEventStore(path);
  assert.deepEqual(reopened.all().map(row => [row.id, row.payload]), [
    ["synthetic-legacy:pumpfun:trade:0", expected], ["synthetic-fresh:pumpfun:trade:0", expected],
  ]);
  assert.equal(reopened.historyStatus().conflicts, 0);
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

// decoders-02: the indexer stores the pool the real decoders name, so exec-02's pool binding has
// something to match on indexed data. The decoders and their recorded 8 Nov captures are loaded
// from their own built packages (the indexer does not depend on them; the cli tests load pump.fun
// fixtures the same way). Transactions are synthetic reductions of the captures: the recorded events,
// framed under their program, with block times and account lists taken from the recordings.
describe("decoders-02: the indexer stores the pool the real decoders name", () => {
  test("a recorded PumpSwap sell is stored under the pool its swap event names", async () => {
    const { pumpswap, AMM_CAPTURE } = await realDecoders();
    const recorded = pumpswap.decodePool(AMM_CAPTURE.pool, Buffer.from(AMM_CAPTURE.poolHex, "hex"));
    const mints = { baseMint: recorded.baseMint.toBase58(), quoteMint: recorded.quoteMint.toBase58() };
    const { events, stats } = indexTransactions([{
      signature: AMM_CAPTURE.signature, slot: AMM_CAPTURE.slot, blockTime: AMM_CAPTURE.blockTime,
      transaction: { message: { accountKeys: [] } },
      meta: { err: null, logMessages: framed(pumpswap.PUMPSWAP_PROGRAM_ID.toBase58(), AMM_CAPTURE.sellEventHex) },
    }], {
      source: "pumpswap",
      decode: (tx) => pumpswap.decodePumpswapTransaction(tx, {
        mintsForPool: (pool) => pool === recorded.address.toBase58() ? mints : undefined,
      }).trades,
    });
    assert.equal(stats.indexed, 1);
    assert.equal(events.length, 1);
    assert.deepEqual([events[0]?.source, events[0]?.mint, events[0]?.pool], ["pumpswap", mints.baseMint, AMM_CAPTURE.pool]);
    assert.equal((events[0]?.payload as { quoteMint?: string }).quoteMint, mints.quoteMint);
    assert.equal((events[0]?.payload as { walletQuoteSize?: string }).walletQuoteSize, "8331276320");
  });

  test("a pump.fun trade is stored under its curve, or under no pool", async () => {
    const { pumpfun, LAUNCH_CAPTURE } = await realDecoders();
    const created = pumpfun.decodeCreateEvent(Buffer.from(LAUNCH_CAPTURE.createEventHex, "hex"));
    const [mint, curve, creator] = [created.mint.toBase58(), created.bondingCurve.toBase58(), created.user.toBase58()];
    const launch = (accountKeys: string[]): RpcTransaction => ({
      signature: LAUNCH_CAPTURE.signature, slot: LAUNCH_CAPTURE.slot, blockTime: LAUNCH_CAPTURE.blockTime,
      transaction: { message: { accountKeys } },
      meta: { err: null, logMessages: framed(pumpfun.PUMP_PROGRAM_ID.toBase58(), LAUNCH_CAPTURE.createEventHex, LAUNCH_CAPTURE.buyEventHex) },
    });
    const index = (tx: RpcTransaction) => indexTransactions([tx], { source: "pumpfun", decode: (seen) => pumpfun.decodePumpfunTransaction(seen) });
    const shown = index(launch([creator, mint, curve]));
    assert.equal(shown.events.length, 1);
    assert.deepEqual([shown.events[0]?.mint, shown.events[0]?.pool], [mint, curve]);
    assert.equal(shown.stats.unverifiedMint, 0);
    assert.equal((shown.events[0]?.payload as { walletQuoteSize?: string }).walletQuoteSize, "249484363");
    // the curve not in the account list: the trade is still indexed, with no pool rather than a guessed one
    const unshown = index(launch([creator, mint]));
    assert.equal(unshown.events.length, 1);
    assert.equal(unshown.events[0]?.pool, undefined);
    assert.deepEqual({ ...unshown.events[0], pool: curve }, shown.events[0]);
  });
});

function framed(program: string, ...hex: string[]): string[] {
  return [`Program ${program} invoke [1]`, ...hex.map((data) => "Program data: " + Buffer.from(data, "hex").toString("base64")), `Program ${program} success`];
}

interface Key { toBase58(): string }

/** The real decoders and recorded captures, from the built packages next to this one. */
async function realDecoders() {
  const [pumpfunTx, pumpfunEvents, pumpfunPrograms, pumpfunFixtures, pumpswapTx, pumpswapPool, pumpswapPrograms, pumpswapFixtures] = await Promise.all([
    import(new URL("../../../pumpfun/dist/src/decode-transaction.js", import.meta.url).href),
    import(new URL("../../../pumpfun/dist/src/events.js", import.meta.url).href),
    import(new URL("../../../pumpfun/dist/src/programs.js", import.meta.url).href),
    import(new URL("../../../pumpfun/dist/test/fixtures.js", import.meta.url).href),
    import(new URL("../../../pumpswap/dist/src/decode-transaction.js", import.meta.url).href),
    import(new URL("../../../pumpswap/dist/src/pool.js", import.meta.url).href),
    import(new URL("../../../pumpswap/dist/src/programs.js", import.meta.url).href),
    import(new URL("../../../pumpswap/dist/test/fixtures.js", import.meta.url).href),
  ]) as [
    { decodePumpfunTransaction(tx: RpcTransaction): DecodedTrade[] },
    { decodeCreateEvent(data: Uint8Array): { mint: Key; bondingCurve: Key; user: Key } },
    { PUMP_PROGRAM_ID: Key },
    { LAUNCH_CAPTURE: { signature: string; slot: number; blockTime: number; createEventHex: string; buyEventHex: string } },
    { decodePumpswapTransaction(tx: RpcTransaction, options: { mintsForPool(pool: string): { baseMint: string; quoteMint: string } | undefined }): { trades: DecodedTrade[] } },
    { decodePool(address: string, data: Uint8Array): { address: Key; baseMint: Key; quoteMint: Key } },
    { PUMPSWAP_PROGRAM_ID: Key },
    { AMM_CAPTURE: { signature: string; slot: number; blockTime: number; pool: string; poolHex: string; sellEventHex: string } },
  ];
  return {
    pumpfun: { ...pumpfunTx, ...pumpfunEvents, ...pumpfunPrograms },
    pumpswap: { ...pumpswapTx, ...pumpswapPool, ...pumpswapPrograms },
    LAUNCH_CAPTURE: pumpfunFixtures.LAUNCH_CAPTURE,
    AMM_CAPTURE: pumpswapFixtures.AMM_CAPTURE,
  };
}
