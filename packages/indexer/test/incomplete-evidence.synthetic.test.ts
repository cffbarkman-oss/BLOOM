import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  indexTransactions,
  type DecodeOutcome,
  type DecodedTrade,
  type IndexerOptions,
  type RpcTransaction,
  type TradeDecoder,
} from "../src/indexer.js";

// Synthetic transactions. The last describe block runs the real pump.fun decoder on its recorded event.
const TRUNCATED = "Log truncated";
const NONE = { transactions: 0, truncatedLogs: 0, unreadable: 0, unpriceable: 0 };
const TRADE: DecodedTrade = { mint: "synthetic-mint", price: 2, baseSize: 10n, quoteSize: 20n };

function tx(signature: string, logMessages: string[] | null | undefined, overrides: Partial<RpcTransaction> = {}): RpcTransaction {
  return {
    signature,
    slot: 100,
    blockTime: 1_700_000_000,
    transaction: { message: { accountKeys: ["synthetic-mint"] } },
    meta: { err: null, logMessages },
    ...overrides,
  };
}

const run = (transactions: RpcTransaction[], decode: TradeDecoder, options: Partial<IndexerOptions> = {}) =>
  indexTransactions(transactions, { source: "pumpfun", decode, ...options });
const oneTrade: TradeDecoder = () => ({ trades: [TRADE] });
const reporting = (counts: Partial<DecodeOutcome>): TradeDecoder => () => ({ trades: [TRADE], ...counts });

describe("synthetic incomplete evidence: cut-off logs", () => {
  it("counts a cut-off log next to the trade still read", () => {
    const { events, stats, incomplete } = run([tx("cut", ["Program log: swap", TRUNCATED])], oneTrade);
    assert.equal(stats.indexed, 1);
    assert.equal(events.length, 1);
    assert.deepEqual(incomplete, { transactions: 1, truncatedLogs: 1, unreadable: 0, unpriceable: 0 });
  });

  it("matches only the runtime's whole line, never text a program printed", () => {
    for (const line of [
      "Program log: Log truncated", "Program data: Log truncated", "Program return: Log truncated",
      " Log truncated", "Log truncated ", "Log truncated\n", "log truncated", "Log truncated.", "Log", "",
    ]) {
      const { stats, incomplete } = run([tx("printed", [line])], oneTrade);
      assert.equal(stats.indexed, 1);
      assert.deepEqual(incomplete, NONE, JSON.stringify(line));
    }
  });

  it("finds the marker at any position and counts its transaction once", () => {
    for (const logs of [[TRUNCATED], [TRUNCATED, "after"], ["before", TRUNCATED, "after"], [TRUNCATED, TRUNCATED]]) {
      assert.deepEqual(run([tx("cut", logs)], oneTrade).incomplete, { ...NONE, transactions: 1, truncatedLogs: 1 });
    }
  });

  it("does not mistake absent or malformed logs for a cut-off log", () => {
    for (const logs of [undefined, null, [], TRUNCATED, { 0: TRUNCATED, length: 1 }, 7]) {
      assert.deepEqual(run([tx("logs", logs as string[])], oneTrade).incomplete, NONE);
    }
  });

  it("checks the log whatever shape the decoder returned", () => {
    const shapes: [TradeDecoder, number][] = [
      [() => [TRADE], 1], [() => [], 0], [() => null, 0], [() => ({ trades: [] }), 0],
    ];
    for (const [decode, indexed] of shapes) {
      const { stats, incomplete } = run([tx("cut", [TRUNCATED])], decode);
      assert.equal(stats.indexed, indexed);
      assert.equal(stats.unclassified, 1 - indexed);
      assert.deepEqual(incomplete, { ...NONE, transactions: 1, truncatedLogs: 1 });
      assert.deepEqual(run([tx("whole", ["Program log: swap"])], decode).incomplete, NONE);
    }
  });
});

describe("synthetic incomplete evidence: decoder counts", () => {
  it("adds the reported lines and events but only one transaction", () => {
    const { stats, incomplete } = run([tx("partial", [])], reporting({ unreadable: 2, unpriceable: 1 }));
    assert.equal(stats.indexed, 1);
    assert.deepEqual(incomplete, { transactions: 1, truncatedLogs: 0, unreadable: 2, unpriceable: 1 });
  });

  it("counts one transaction per cause and one for all three", () => {
    assert.deepEqual(run([tx("a", [])], reporting({ unreadable: 1 })).incomplete, { ...NONE, transactions: 1, unreadable: 1 });
    assert.deepEqual(run([tx("b", [])], reporting({ unpriceable: 1 })).incomplete, { ...NONE, transactions: 1, unpriceable: 1 });
    assert.deepEqual(run([tx("c", [TRUNCATED])], reporting({ unreadable: 3, unpriceable: 4 })).incomplete,
      { transactions: 1, truncatedLogs: 1, unreadable: 3, unpriceable: 4 });
  });

  it("counts a transaction with every trade lost as unclassified and incomplete", () => {
    const { events, stats, incomplete } = run([tx("lost", [])], () => ({ trades: [], reason: "unreadable", unreadable: 1 }));
    assert.deepEqual(events, []);
    assert.deepEqual(stats.unclassifiedReasons, { unreadable: 1 });
    assert.deepEqual(incomplete, { ...NONE, transactions: 1, unreadable: 1 });
  });

  it("treats anything but a positive whole number as zero", () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Infinity, -Infinity, 2 ** 53, "2", 2n, null, undefined, true, [2], {}]) {
      const value = bad as unknown as number;
      const label = `${typeof bad} ${String(bad)}`;
      assert.deepEqual(run([tx("bad", [])], reporting({ unreadable: value, unpriceable: value })).incomplete, NONE, label);
      // A bad count must not hide the other count or the cut-off log.
      assert.deepEqual(run([tx("bad", [TRUNCATED])], reporting({ unreadable: value, unpriceable: 2 })).incomplete,
        { transactions: 1, truncatedLogs: 1, unreadable: 0, unpriceable: 2 }, label);
      assert.deepEqual(run([tx("bad", [])], reporting({ unreadable: 2, unpriceable: value })).incomplete,
        { ...NONE, transactions: 1, unreadable: 2 }, label);
    }
  });

  it("sums a batch and starts every batch from zero", () => {
    const decode: TradeDecoder = (seen) => seen.signature === "partial"
      ? { trades: [TRADE], unreadable: 2, unpriceable: 1 }
      : seen.signature === "lost" ? { trades: [], unreadable: 5 } : [TRADE];
    const batch = [tx("whole", []), tx("partial", [TRUNCATED]), tx("cut", [TRUNCATED]), tx("lost", [])];
    const expected = { transactions: 3, truncatedLogs: 2, unreadable: 7, unpriceable: 1 };
    assert.deepEqual(run(batch, decode).incomplete, expected);
    assert.deepEqual(run([...batch].reverse(), decode).incomplete, expected);
    assert.deepEqual(run([tx("whole", [])], decode).incomplete, NONE);
    assert.deepEqual(run([], decode).incomplete, NONE);
  });
});

describe("synthetic incomplete evidence: which transactions count", () => {
  it("never counts a reverted transaction or one missing metadata or time", () => {
    const skipped = [
      tx("reverted", [], { meta: { err: { InstructionError: [0, "x"] }, logMessages: [TRUNCATED] } }),
      tx("no-meta", [], { meta: null }),
      tx("no-time", [TRUNCATED], { blockTime: null }),
    ];
    const { stats, incomplete } = run(skipped, () => assert.fail("a skipped transaction must not reach the decoder"));
    assert.equal(stats.failed, 1);
    assert.equal(stats.unclassified, 2);
    assert.deepEqual(incomplete, NONE);
  });

  it("still counts transactions that a venue pause withholds", () => {
    const pausedVenues: NonNullable<IndexerOptions["pausedVenues"]> = {};
    const drift: TradeDecoder = (seen) => seen.signature === "drift"
      ? { trades: [TRADE], extendedUnknown: { events: 1 } }
      : { trades: [TRADE], unreadable: 1 };
    const mainnet = { network: "mainnet" as const, pausedVenues };
    const first = run([tx("partial", [TRUNCATED]), tx("drift", [])], drift, mainnet);
    assert.equal(first.venue.state, "unavailable");
    assert.deepEqual(first.events, []);
    assert.equal(first.stats.indexed, 0);
    assert.deepEqual(first.incomplete, { transactions: 1, truncatedLogs: 1, unreadable: 1, unpriceable: 0 });
    // The next batch meets a venue that is already paused.
    const later = run([tx("partial", [])], drift, mainnet);
    assert.deepEqual(later.stats.unclassifiedReasons, { "venue-program-changed": 1 });
    assert.deepEqual(later.incomplete, { ...NONE, transactions: 1, unreadable: 1 });
  });

  it("leaves events, stats and venue exactly as they were", () => {
    const { incomplete, ...before } = run([tx("same", [TRUNCATED])], reporting({ unreadable: 2, unpriceable: 1 }));
    assert.equal(incomplete.transactions, 1);
    // Written out in full: this is what the indexer returned before it counted incomplete evidence.
    assert.deepEqual(before, {
      events: [{
        id: "same:pumpfun:trade:0", kind: "trade", source: "pumpfun", slot: 100, index: 0, blockTime: 1_700_000_000,
        signature: "same", mint: "synthetic-mint", pool: undefined, payload: { price: 2, baseSize: 10n, quoteSize: 20n },
      }],
      stats: {
        seen: 1, indexed: 1, failed: 0, unclassified: 0, unclassifiedReasons: {}, deduped: 0,
        versions: {}, unverifiedMint: 0, extendedUnknown: {},
      },
      venue: { state: "observed" },
    });
  });
});

describe("incomplete evidence from the real pump.fun decoder", () => {
  it("reports the trade lost beside a recorded one, which stats alone call indexed", async () => {
    const { decodePumpfunTransactionDetailed, PUMP_PROGRAM_ID, TRADE_CAPTURE } = await realDecoder();
    const event = Buffer.from(TRADE_CAPTURE.tradeEventHex, "hex");
    const program = PUMP_PROGRAM_ID.toBase58();
    const data = (bytes: Buffer) => "Program data: " + bytes.toString("base64");
    const whole = [`Program ${program} invoke [1]`, data(event), `Program ${program} success`];
    // 81 bytes is what the recorded sell's own cut line held.
    const partial = [`Program ${program} invoke [1]`, data(event), data(event.subarray(0, 81)), TRUNCATED];
    const decode: TradeDecoder = (seen) => {
      const { trades, unreadable, unpriceable } = decodePumpfunTransactionDetailed(seen);
      return { trades, unreadable, unpriceable };
    };
    const complete = run([tx("recorded", whole)], decode);
    const lossy = run([tx("recorded", partial)], decode);
    assert.equal(complete.stats.indexed, 1);
    assert.deepEqual(lossy.stats, complete.stats);
    assert.deepEqual(lossy.events, complete.events);
    assert.deepEqual(complete.incomplete, NONE);
    assert.deepEqual(lossy.incomplete, { transactions: 1, truncatedLogs: 1, unreadable: 1, unpriceable: 0 });
  });
});

/** The built decoder and its capture; the indexer does not depend on the package (as in indexer.test.ts). */
async function realDecoder() {
  const [decoder, programs, fixtures] = await Promise.all([
    import(new URL("../../../pumpfun/dist/src/decode-transaction.js", import.meta.url).href),
    import(new URL("../../../pumpfun/dist/src/programs.js", import.meta.url).href),
    import(new URL("../../../pumpfun/dist/test/fixtures.js", import.meta.url).href),
  ]) as [
    { decodePumpfunTransactionDetailed(seen: RpcTransaction): { trades: DecodedTrade[]; unreadable: number; unpriceable: number } },
    { PUMP_PROGRAM_ID: { toBase58(): string } },
    { TRADE_CAPTURE: { tradeEventHex: string } },
  ];
  return { ...decoder, ...programs, ...fixtures };
}
