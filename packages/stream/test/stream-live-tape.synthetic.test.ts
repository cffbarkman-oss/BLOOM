import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
// Only the public entry, because that is how a consumer gets the tape.
import {
  applyLiveTapeUpdate,
  compareEvents,
  createLiveTape,
  dedupe,
  eventId,
  orderEvents,
  tradeFactsFromEvent,
  type CommittedEvent,
  type EventEnvelope,
  type FailedTransaction,
  type LiveTape,
  type LiveTapeAwaited,
  type LiveTapePolicy,
  type LiveTapeRead,
  type LiveTapeRow,
  type LiveTapeSnapshot,
  type LiveTapeSubscription,
  type LiveTapeTradeRow,
  type StreamCommitment,
} from "../src/index.js";

const T0 = 1_790_000_000;
/** Above 2^53, where a float would lose the last unit. */
const HUGE = 9_007_199_254_740_993n;
const ROOMY: LiveTapePolicy = {
  network: "synthetic", maxTrades: 100, maxUnfinalizedSlots: 150, maxSubscribers: 10, maxQueuedUpdates: 100,
};

const tapeWith = (policy: Partial<LiveTapePolicy> = {}): LiveTape => createLiveTape({ ...ROOMY, ...policy });

interface TradeSpec {
  slot?: number;
  index?: number;
  at?: number;
  payload?: Record<string, unknown>;
  envelope?: Record<string, unknown>;
}

/** The envelope that indexTransactions emits, `pool: undefined` included. */
function trade(signature: string, spec: TradeSpec = {}): EventEnvelope {
  const { slot = 100, index = 0, at, payload, envelope } = spec;
  return {
    id: eventId(signature, index, "pumpfun", "trade"),
    kind: "trade",
    source: "pumpfun",
    slot,
    ...(at === undefined ? {} : { transactionIndex: at }),
    index,
    blockTime: T0 + slot,
    signature,
    mint: "mint-a",
    pool: undefined,
    payload: { price: 2, baseSize: 10n, quoteSize: 20n, quoteMint: "sol", side: "buy", trader: "wallet-a", ...payload },
    ...envelope,
  };
}

const seen = (event: EventEnvelope, commitment: StreamCommitment = "processed"): CommittedEvent => ({ event, commitment });
const failure = (signature: string, extra: Partial<FailedTransaction> = {}): FailedTransaction =>
  ({ signature, slot: 100, source: "pumpfun", commitment: "processed", ...extra });
const status = (signature: string, level: StreamCommitment, slot = 100, observedSlot = slot) =>
  ({ kind: "status" as const, signature, level, slot, observedSlot });
const clock = (observedSlot: number) => ({ kind: "clock" as const, observedSlot });

const rowsOf = (tape: LiveTape): readonly LiveTapeRow[] => tape.snapshot().rows;
/** "signature outcome commitment", newest first. */
const shown = (tape: LiveTape): string[] => rowsOf(tape).map((row) => [row.signature, row.outcome, row.commitment].join(" "));
const signatures = (tape: LiveTape): string[] => rowsOf(tape).map(({ signature }) => signature);

function onlyRow(tape: LiveTape): LiveTapeTradeRow {
  const rows = rowsOf(tape);
  assert.equal(rows.length, 1);
  const row = rows[0]!;
  if (row.outcome === "failed") throw new Error("expected a trade row");
  return row;
}

function subscribeTo(tape: LiveTape): LiveTapeSubscription {
  const result = tape.subscribe();
  if (result.status !== "subscribed") throw new Error("refused: " + result.reason);
  return result.subscription;
}

/** What a client page holds after this read. */
function follow(held: LiveTapeSnapshot | undefined, read: LiveTapeRead): LiveTapeSnapshot | undefined {
  if (read.status === "snapshot") return read.snapshot;
  if (read.status !== "updates") return held;
  return read.updates.reduce<LiveTapeSnapshot | undefined>((now, update) => now && applyLiveTapeUpdate(now, update), held);
}

describe("live tape: trades and failures", () => {
  test("recent buys and sells are listed newest first with exact amounts", () => {
    const tape = tapeWith({ network: "devnet" });
    assert.deepEqual(tape.snapshot(), { network: "devnet", revision: 0, limit: 100, rows: [] });
    assert.deepEqual(tape.observe(seen(trade("sig-a", { slot: 100, at: 4, payload: { baseSize: HUGE, quoteSize: HUGE + 2n } }))),
      { status: "applied", revision: 1 });
    tape.observe(seen(trade("sig-c", { slot: 101, at: 0, payload: { side: "sell" } }), "confirmed"));
    tape.observe(seen(trade("sig-b", { slot: 100, at: 9, payload: { side: undefined } })));
    assert.deepEqual(shown(tape), ["sig-c sell confirmed", "sig-b unknown-side processed", "sig-a buy processed"]);
    assert.deepEqual(rowsOf(tape)[2], {
      id: "sig-a:pumpfun:trade:0", signature: "sig-a", slot: 100, transactionIndex: 4, index: 0, source: "pumpfun",
      commitment: "processed", disputed: false, mint: "mint-a", trader: "wallet-a", outcome: "buy", blockTime: T0 + 100,
      price: 2, baseSize: HUGE, quoteSize: HUGE + 2n, quoteMint: "sol",
    });
    assert.equal(tape.snapshot(), tape.snapshot(), "one frozen snapshot is shared until the next change");
  });

  test("an unpriced trade keeps its size and never gets a price of zero", () => {
    const tape = tapeWith();
    tape.observe(seen(trade("sig-a", {
      payload: { price: null, baseSize: HUGE, quoteSize: undefined, quoteMint: "unknown", layout: "extended-unknown" },
    })));
    const row = onlyRow(tape);
    assert.equal(row.price, null);
    assert.equal(row.baseSize, HUGE);
    assert.equal("quoteSize" in row, false);
    assert.equal(row.layout, "extended-unknown");
  });

  test("a failed transaction has its own outcome and no amounts", () => {
    const tape = tapeWith();
    tape.observeFailure(failure("sig-f", { transactionIndex: 3, mint: "mint-a", trader: "wallet-b", blockTime: null }));
    assert.deepEqual(rowsOf(tape), [{
      id: "sig-f:failed", signature: "sig-f", slot: 100, transactionIndex: 3, index: 0, source: "pumpfun",
      commitment: "processed", disputed: false, mint: "mint-a", trader: "wallet-b", outcome: "failed", blockTime: null,
    }]);
    // It follows the same commitment rules, and a later copy may add the time that the first one lacked.
    tape.observeFailure(failure("sig-f", { commitment: "finalized", blockTime: T0 }));
    assert.deepEqual(rowsOf(tape).map(({ commitment, blockTime }) => [commitment, blockTime]), [["finalized", T0]]);
  });

  test("other event kinds pass through without a row", () => {
    const tape = tapeWith();
    const launch = { ...trade("sig-l"), id: eventId("sig-l", 0, "pumpfun", "launch"), kind: "launch" as const };
    assert.deepEqual(tape.observe(seen(launch)), { status: "ignored", reason: "not-a-trade" });
    assert.equal(tape.snapshot().revision, 0);
  });
});

describe("live tape: repeats and commitment", () => {
  test("a repeat is free, in the legacy id form too", () => {
    const tape = tapeWith();
    tape.observe(seen(trade("sig-a")));
    const before = tape.snapshot();
    assert.deepEqual(tape.observe(seen(trade("sig-a"))), { status: "unchanged" });
    assert.deepEqual(tape.observe(seen(trade("sig-a", { envelope: { id: eventId("sig-a", 0) } }))), { status: "unchanged" });
    assert.equal(tape.snapshot(), before);
  });

  test("every delivery order of the three levels ends finalized", () => {
    const orders: StreamCommitment[][] = [
      ["processed", "confirmed", "finalized"], ["processed", "finalized", "confirmed"], ["confirmed", "processed", "finalized"],
      ["confirmed", "finalized", "processed"], ["finalized", "processed", "confirmed"], ["finalized", "confirmed", "processed"],
    ];
    for (const order of orders) {
      const byTrade = tapeWith();
      for (const level of order) byTrade.observe(seen(trade("sig-a"), level));
      assert.deepEqual(shown(byTrade), ["sig-a buy finalized"], "trades: " + order.join(", "));
      const byStatus = tapeWith();
      byStatus.observe(seen(trade("sig-a")));
      for (const level of order) byStatus.notice(status("sig-a", level));
      assert.deepEqual(shown(byStatus), ["sig-a buy finalized"], "statuses: " + order.join(", "));
    }
  });

  test("a late processed update leaves a finalized trade as it is", () => {
    const tape = tapeWith();
    tape.observe(seen(trade("sig-a", { slot: 100 }), "finalized"));
    const before = tape.snapshot();
    assert.deepEqual(tape.observe(seen(trade("sig-a", { slot: 100 }))), { status: "unchanged" });
    assert.deepEqual(tape.notice(status("sig-a", "processed")), { status: "unchanged" });
    // From another block it is a dead fork's version, with that fork's amounts.
    assert.deepEqual(tape.observe(seen(trade("sig-a", { slot: 99, payload: { baseSize: 7n } }))),
      { status: "ignored", reason: "superseded" });
    assert.equal(tape.snapshot(), before);
  });

  test("trades of one transaction move together, and a late sibling joins at their level", () => {
    const tape = tapeWith();
    tape.observe(seen(trade("sig-a", { index: 0 })));
    tape.observe(seen(trade("sig-a", { index: 1, payload: { side: "sell" } }), "finalized"));
    assert.deepEqual(shown(tape), ["sig-a sell finalized", "sig-a buy finalized"]);
    assert.equal(tape.observe(seen(trade("sig-a", { index: 2 }))).status, "applied");
    assert.deepEqual(rowsOf(tape).map(({ index, commitment }) => [index, commitment]),
      [[2, "finalized"], [1, "finalized"], [0, "finalized"]]);
  });

  test("a copy fills in unknown fields and moves the row to its proven position", () => {
    const tape = tapeWith();
    tape.observe(seen(trade("sig-a", { payload: { side: undefined, trader: undefined, quoteDecimals: null } })));
    tape.observe(seen(trade("sig-b", { at: 7 })));
    assert.deepEqual(signatures(tape), ["sig-a", "sig-b"], "an unknown position sorts after the known ones");
    tape.observe(seen(trade("sig-a", { at: 2, payload: { side: "sell", quoteDecimals: 9 } }), "confirmed"));
    assert.deepEqual(shown(tape), ["sig-b buy processed", "sig-a sell confirmed"]);
    const row = rowsOf(tape)[1] as LiveTapeTradeRow;
    assert.deepEqual([row.transactionIndex, row.trader, row.quoteDecimals, row.disputed], [2, "wallet-a", 9, false]);
  });

  test("when copies from one block disagree, the first stays and the row says so", () => {
    const copies: [string, (tape: LiveTape) => unknown][] = [
      ["amount", (tape) => tape.observe(seen(trade("sig-a", { at: 1, payload: { baseSize: 11n } }), "finalized"))],
      ["position", (tape) => tape.observe(seen(trade("sig-a", { at: 2 }), "finalized"))],
      ["outcome", (tape) => tape.observeFailure(failure("sig-a", { transactionIndex: 1, commitment: "finalized" }))],
    ];
    for (const [name, deliver] of copies) {
      const tape = tapeWith();
      tape.observe(seen(trade("sig-a", { at: 1 })));
      deliver(tape);
      const row = onlyRow(tape);
      assert.deepEqual([row.baseSize, row.transactionIndex, row.commitment, row.disputed], [10n, 1, "finalized", true], name);
    }
  });

  test("a status for an unseen signature creates no row", () => {
    const tape = tapeWith();
    assert.deepEqual(tape.notice(status("sig-x", "finalized")), { status: "ignored", reason: "unknown-signature" });
    assert.equal(tape.counts().transactions, 0);
  });
});

describe("live tape: forks", () => {
  test("a rollback removes trades above its slot and keeps finalized ones", () => {
    const tape = tapeWith();
    tape.observe(seen(trade("sig-a", { slot: 100 })));
    tape.observe(seen(trade("sig-b", { slot: 101 }), "confirmed"));
    tape.observe(seen(trade("sig-c", { slot: 102, index: 0 })));
    tape.observe(seen(trade("sig-c", { slot: 102, index: 1 })));
    tape.observe(seen(trade("sig-d", { slot: 103 }), "finalized"));
    tape.observeFailure(failure("sig-e", { slot: 104 }));
    assert.deepEqual(tape.rollback({ slot: 100 }), {
      revision: 7,
      removed: ["sig-b:pumpfun:trade:0", "sig-c:pumpfun:trade:0", "sig-c:pumpfun:trade:1", "sig-e:failed"],
      finalizedAboveSlot: ["sig-d:pumpfun:trade:0"],
    });
    assert.deepEqual(shown(tape), ["sig-d buy finalized", "sig-a buy processed"]);
    assert.deepEqual(tape.rollback({ slot: 100 }), { revision: 7, removed: [], finalizedAboveSlot: ["sig-d:pumpfun:trade:0"] });
  });

  test("the replacement fork brings the transaction back with its new amounts", () => {
    const tape = tapeWith();
    tape.observe(seen(trade("sig-a", { slot: 101, payload: { baseSize: HUGE } })));
    tape.rollback({ slot: 100 });
    assert.deepEqual(rowsOf(tape), []);
    tape.observe(seen(trade("sig-a", { slot: 102, payload: { baseSize: HUGE - 1n } })));
    assert.deepEqual([onlyRow(tape).slot, onlyRow(tape).baseSize], [102, HUGE - 1n]);
  });

  test("a confirmation in another block replaces what the dead fork showed", () => {
    const tape = tapeWith();
    tape.observe(seen(trade("sig-a", { slot: 100, at: 5, index: 0 })));
    tape.observe(seen(trade("sig-a", { slot: 100, at: 5, index: 1 })));
    // Two processed blocks: nothing says yet which one is dead, so the first stays.
    assert.deepEqual(tape.observeFailure(failure("sig-a", { slot: 101 })), { status: "ignored", reason: "slot-conflict" });
    tape.observeFailure(failure("sig-a", { slot: 101, commitment: "confirmed" }));
    assert.deepEqual(rowsOf(tape).map(({ id, slot, transactionIndex, disputed }) => [id, slot, transactionIndex, disputed]),
      [["sig-a:failed", 101, undefined, false]]);
  });

  test("a status in another block withdraws amounts it does not prove", () => {
    const tape = tapeWith();
    const page = subscribeTo(tape);
    page.take();
    tape.observe(seen(trade("sig-a", { slot: 100, payload: { baseSize: 10n } })));
    assert.equal(tape.notice(status("sig-a", "confirmed", 101)).status, "applied");
    assert.deepEqual(rowsOf(tape), []);
    assert.deepEqual(tape.awaiting(), ["sig-a"]);
    const read = page.take();
    assert.deepEqual(read.status === "updates" && read.updates[1]!.changes,
      [{ type: "remove", id: "sig-a:pumpfun:trade:0", reason: "moved" }]);
    // The dead block's copy does not come back. The right block's copy does, at the level already proven.
    assert.deepEqual(tape.observe(seen(trade("sig-a", { slot: 100 }))), { status: "ignored", reason: "superseded" });
    tape.observe(seen(trade("sig-a", { slot: 101, payload: { baseSize: 12n } })));
    assert.deepEqual([onlyRow(tape).baseSize, onlyRow(tape).commitment], [12n, "confirmed"]);
    assert.deepEqual(tape.awaiting(), []);
  });

  test("a transaction that ran out of time is no longer awaited", () => {
    const tape = tapeWith({ maxUnfinalizedSlots: 5 });
    tape.notice(clock(100));
    tape.observe(seen(trade("sig-a", { slot: 100 })));
    tape.notice(status("sig-a", "confirmed", 101));
    assert.deepEqual(tape.awaiting(), ["sig-a"]);
    tape.notice(clock(106));
    assert.deepEqual([tape.awaiting(), tape.counts().overdue], [[], 1]);
  });

  test("a trade that is not finalized in time leaves until finality proves it", () => {
    const tape = tapeWith({ maxUnfinalizedSlots: 32 });
    tape.notice(clock(1_000));
    tape.observe(seen(trade("sig-a", { slot: 1_000 }), "confirmed"));
    tape.observe(seen(trade("sig-b", { slot: 1_000 }), "finalized"));
    assert.deepEqual(tape.notice(clock(1_032)), { status: "unchanged" });
    assert.equal(signatures(tape).length, 2);
    assert.equal(tape.notice(clock(1_033)).status, "applied");
    assert.deepEqual(signatures(tape), ["sig-b"]);
    assert.equal(tape.counts().overdue, 1);
    // Weaker evidence does not revive it. A sibling from the same block is still not lost.
    assert.deepEqual(tape.observe(seen(trade("sig-a", { slot: 1_001 }))), { status: "ignored", reason: "not-finalized" });
    assert.deepEqual(tape.observe(seen(trade("sig-a", { slot: 1_000, index: 1 }))), { status: "unchanged" });
    assert.equal(tape.notice(status("sig-a", "finalized", 1_000, 1_040)).status, "applied");
    assert.deepEqual(rowsOf(tape).map(({ signature, index }) => [signature, index]), [["sig-b", 0], ["sig-a", 1], ["sig-a", 0]]);
  });

  test("the first notice starts the clock and an older one never turns it back", () => {
    for (const first of [clock(5_000), status("sig-a", "confirmed", 100, 5_000)]) {
      const tape = tapeWith({ maxUnfinalizedSlots: 10 });
      tape.observe(seen(trade("sig-a", { slot: 100 })));
      tape.notice(first);
      assert.deepEqual(signatures(tape), ["sig-a"], "trades from before the clock are not expired at once");
      assert.deepEqual(tape.notice(clock(4_000)), { status: "unchanged" });
      tape.observe(seen(trade("sig-b", { slot: 101 })));
      tape.notice(clock(5_010));
      assert.deepEqual(signatures(tape), ["sig-b", "sig-a"], "both were first seen at slot 5000");
      tape.notice(clock(5_011));
      assert.deepEqual(signatures(tape), []);
    }
  });
});

describe("live tape: what a reader may count", () => {
  /** The changes of the updates that wait for this page, and what each says is awaited. */
  const news = (page: LiveTapeSubscription) => {
    const read = page.take();
    return read.status === "updates" ? read.updates.map(({ changes, awaiting }) => ({ changes, awaiting })) : read.status;
  };
  const marks = (tape: LiveTape) => rowsOf(tape).map((row) => [row.signature, row.commitment, "abandoned" in row ? row.abandoned : "proven"]);

  test("a late copy of a rolled-back transaction is marked until it is proven, and then it is sent again", () => {
    let time = 0;
    const tape = tapeWith({ now: () => time, wallNow: () => T0 * 1_000 + time });
    const page = subscribeTo(tape);
    tape.observe(seen(trade("sig-a", { slot: 100 })));
    tape.observe(seen(trade("sig-b", { slot: 102 })));
    tape.rollback({ slot: 100 });
    page.take();
    tape.observe(seen(trade("sig-b", { slot: 102 })));
    tape.observe(seen(trade("sig-b", { slot: 102, index: 1 })));
    // This one is from the same dead blocks. The tape had never held it.
    tape.observeFailure(failure("sig-c", { slot: 101 }));
    tape.observe(seen(trade("sig-d", { slot: 103 })));
    const marked = [["sig-d", "processed", "proven"], ["sig-b", "processed", true], ["sig-b", "processed", true],
      ["sig-c", "processed", true], ["sig-a", "processed", "proven"]];
    assert.deepEqual(marks(tape), marked);
    // Neither time nor a new slot is a proof, and neither is a repeat.
    time = 3_600_000;
    tape.notice(clock(110));
    tape.observe(seen(trade("sig-b", { slot: 102 })));
    assert.deepEqual(marks(tape), marked);
    page.take();
    tape.notice(status("sig-b", "confirmed", 102, 110));
    assert.deepEqual(marks(tape).slice(1, 3), [["sig-b", "confirmed", "proven"], ["sig-b", "confirmed", "proven"]]);
    const sent = news(page);
    assert.ok(Array.isArray(sent) && sent.length === 1);
    assert.deepEqual(sent[0]!.changes, rowsOf(tape).slice(1, 3).map((row) => ({ type: "set", row })));
    // A later block is a proof as well.
    tape.rollback({ slot: 102 });
    tape.observe(seen(trade("sig-d", { slot: 104 })));
    assert.deepEqual(marks(tape)[0], ["sig-d", "processed", "proven"]);
  });

  test("a confirmed trade that was rolled back needs finality, and so does one that was final elsewhere", () => {
    const tape = tapeWith();
    tape.observe(seen(trade("sig-a", { slot: 102 }), "confirmed"));
    tape.rollback({ slot: 100 });
    tape.observe(seen(trade("sig-a", { slot: 102 }), "confirmed"));
    assert.deepEqual(marks(tape), [["sig-a", "confirmed", true]]);
    tape.notice(status("sig-a", "finalized", 102));
    assert.deepEqual(marks(tape), [["sig-a", "finalized", "proven"]]);

    const full = tapeWith({ maxTrades: 1 });
    full.observe(seen(trade("sig-a", { slot: 100, at: 0 }), "finalized"));
    full.observe(seen(trade("sig-b", { slot: 101, at: 0 }), "finalized"));
    full.observe(seen(trade("sig-a", { slot: 102, at: 0 })));
    assert.deepEqual(marks(full), [["sig-a", "processed", true]]);
  });

  test("a reader learns what is awaited, since when, and when the wait is over", () => {
    const setUp = (policy: Partial<LiveTapePolicy> = {}) => {
      const tape = tapeWith({ maxUnfinalizedSlots: 5, ...policy });
      const page = subscribeTo(tape);
      tape.notice(clock(100));
      tape.observe(seen(trade("sig-a", { slot: 100, at: 1 })));
      tape.observe(seen(trade("sig-a", { slot: 100, at: 1, index: 1, envelope: { mint: "mint-b", blockTime: T0 + 99 } })));
      const first = page.take();
      if (first.status !== "snapshot") throw new Error("expected a snapshot");
      assert.equal("awaiting" in first.snapshot, false);
      tape.notice(status("sig-a", "confirmed", 101));
      return { tape, page, before: first.snapshot };
    };
    const entry: LiveTapeAwaited = { signature: "sig-a", slot: 101, oldSlot: 100, oldBlockTime: T0 + 99, mints: ["mint-a", "mint-b"] };
    const removed = [1, 0].map((index) => ({ type: "remove", id: "sig-a:pumpfun:trade:" + index, reason: "moved" }));
    const ends: [string, (tape: LiveTape) => unknown][] = [
      ["its trade", (tape) => tape.observe(seen(trade("sig-a", { slot: 101, at: 1 })))],
      ["its failure", (tape) => tape.observeFailure(failure("sig-a", { slot: 101 }))],
      ["a rollback", (tape) => tape.rollback({ slot: 100 })],
      ["newer trades", (tape) => tape.observe(seen(trade("sig-b", { slot: 105 })))],
      ["its time limit", (tape) => tape.notice(clock(106))],
    ];
    for (const [name, end] of ends) {
      const { tape, page, before } = setUp({ maxTrades: name === "newer trades" ? 2 : 100 });
      if (name === "newer trades") tape.observe(seen(trade("sig-c", { slot: 104 })));
      assert.deepEqual(tape.snapshot().awaiting, [entry], name);
      const held = follow(before, page.take())!;
      assert.deepEqual(held, tape.snapshot(), name);
      // Something else happens meanwhile. Each update repeats the whole list.
      tape.observe(seen(trade("sig-c", { slot: 104 }), "confirmed"));
      const next = page.take();
      assert.ok(next.status === "updates" && next.updates.every(({ awaiting }) => awaiting?.length === 1), name);
      const revision = tape.snapshot().revision;
      end(tape);
      assert.equal(tape.snapshot().revision, revision + 1, name + " is one update, also when no row changes");
      assert.equal("awaiting" in tape.snapshot(), false, name);
      const last = follow(follow(held, next), page.take());
      assert.deepEqual(last, tape.snapshot(), name);
    }
    const { page } = setUp();
    assert.deepEqual(news(page), [{ changes: removed, awaiting: [entry] }]);
  });

  test("what the old block did not tell stays unknown, and finality in a third block keeps the old time", () => {
    const tape = tapeWith({ maxUnfinalizedSlots: 5 });
    tape.notice(clock(100));
    tape.observeFailure(failure("sig-f", { mint: undefined } as object));
    tape.notice(status("sig-f", "confirmed", 101));
    assert.deepEqual(tape.snapshot().awaiting, [{ signature: "sig-f", slot: 101, oldSlot: 100, oldBlockTime: null, mints: null }]);
    assert.ok(Object.isFrozen(tape.snapshot().awaiting) && Object.isFrozen(tape.snapshot().awaiting![0]));

    const page = subscribeTo(tape);
    page.take();
    tape.observe(seen(trade("sig-a", { slot: 101 })));
    tape.notice(status("sig-a", "confirmed", 102));
    tape.notice(clock(110));
    assert.deepEqual([tape.awaiting(), "awaiting" in tape.snapshot()], [[], false], "both ran out of time");
    page.take();
    // It is final after all, in yet another block. No row changes, but the reader has to know.
    assert.equal(tape.notice(status("sig-a", "finalized", 103, 110)).status, "applied");
    const awaiting = [{ signature: "sig-a", slot: 103, oldSlot: 101, oldBlockTime: T0 + 101, mints: ["mint-a"] }];
    assert.deepEqual(news(page), [{ changes: [], awaiting }]);
    assert.deepEqual(tape.notice(status("sig-a", "finalized", 103, 111)), { status: "unchanged" });
  });

  test("a removal says where the trade really is when that block is too old for the tape", () => {
    for (const level of ["confirmed", "finalized"] as const) {
      const tape = tapeWith({ maxTrades: 2 });
      const page = subscribeTo(tape);
      tape.observe(seen(trade("sig-b", { slot: 100, at: 0 })));
      tape.observe(seen(trade("sig-c", { slot: 101, at: 0 })));
      tape.observe(seen(trade("sig-a", { slot: 102, at: 0 })));
      page.take();
      tape.notice(status("sig-a", level, 99, 102));
      assert.deepEqual(news(page), [{
        changes: [{ type: "remove", id: "sig-a:pumpfun:trade:0", reason: "evicted", slot: 99 }], awaiting: undefined,
      }], level);
      // A trade that only made room is still where it was.
      for (const slot of [103, 104]) tape.observe(seen(trade("sig-" + slot, { slot, at: 0 })));
      const sent = news(page);
      assert.ok(Array.isArray(sent));
      assert.deepEqual(sent.at(-1)!.changes[0], { type: "remove", id: "sig-c:pumpfun:trade:0", reason: "evicted" });
    }
  });
});

describe("live tape: bounds", () => {
  test("ten thousand trades leave the newest ones and nothing else", () => {
    const tape = tapeWith({ maxTrades: 50 });
    for (let n = 0; n < 10_000; n += 1) tape.observe(seen(trade("sig-" + n, { slot: 1_000 + n, at: 0 })));
    assert.deepEqual(signatures(tape), Array.from({ length: 50 }, (_, n) => "sig-" + (9_999 - n)));
    assert.deepEqual(tape.counts(),
      { rows: 50, transactions: 50, overdue: 0, subscribers: 0, queuedUpdates: 0, resyncs: 0 });
  });

  test("an evicted trade cannot come back as a processed one, even after a rollback", () => {
    const tape = tapeWith({ maxTrades: 2 });
    for (let n = 0; n < 5; n += 1) tape.observe(seen(trade("sig-" + n, { slot: 100 + n, at: 0 }), n < 2 ? "finalized" : "processed"));
    assert.deepEqual(signatures(tape), ["sig-4", "sig-3"]);
    const old = { status: "ignored", reason: "older-than-tape" };
    assert.deepEqual(tape.observe(seen(trade("sig-1", { slot: 101, at: 0 }))), old);
    assert.deepEqual(tape.observe(seen(trade("sig-2", { slot: 102, at: 0 }))), old);
    // The notice contradicts finality at 101. That trade stays closed, while the abandoned slot 102 opens again.
    tape.rollback({ slot: 99 });
    assert.deepEqual(signatures(tape), []);
    assert.deepEqual(tape.observe(seen(trade("sig-1", { slot: 101, at: 0 }))), old);
    assert.equal(tape.observe(seen(trade("sig-new", { slot: 102, at: 0 }))).status, "applied");
    assert.deepEqual(signatures(tape), ["sig-new"]);
  });

  test("an evicted finalized trade cannot come back through a copy without its position", () => {
    const old = { status: "ignored", reason: "older-than-tape" };
    const tape = tapeWith({ maxTrades: 2 });
    tape.observe(seen(trade("sig-z", { slot: 100, at: 5 }), "finalized"));
    tape.observe(seen(trade("sig-c", { slot: 100, at: 8 }), "finalized"));
    tape.observe(seen(trade("sig-y", { slot: 101, at: 0 }), "finalized"));
    const late = (): void => {
      assert.deepEqual(tape.observe(seen(trade("sig-z", { slot: 100, at: 5 }))), old);
      // An unknown position sorts after every known one, so the order alone does not show that this one left.
      assert.deepEqual(tape.observe(seen(trade("sig-z", { slot: 100 }))), old);
      assert.deepEqual(tape.observe(seen(trade("sig-z", { slot: 100 }), "confirmed")), old);
      assert.deepEqual(tape.observeFailure(failure("sig-z")), old);
    };
    late();
    assert.deepEqual(shown(tape), ["sig-y buy finalized", "sig-c buy finalized"]);
    // Neither rollback can undo what was final, also not the one that names the trade's own slot.
    for (const slot of [100, 99]) {
      tape.rollback({ slot });
      late();
    }
    assert.deepEqual(shown(tape), ["sig-y buy finalized", "sig-c buy finalized"]);
    // A newer slot is open to a trade without a position.
    assert.equal(tape.observe(seen(trade("sig-e", { slot: 101 }))).status, "applied");
    assert.deepEqual(shown(tape), ["sig-e buy processed", "sig-y buy finalized"]);
    // sig-y leaves first and then sig-e, which has no position and sorts below a copy of sig-y without one.
    tape.observe(seen(trade("sig-f", { slot: 102 })));
    tape.observe(seen(trade("sig-g", { slot: 102 })));
    assert.deepEqual(tape.observe(seen(trade("sig-y", { slot: 101 }))), old);
  });

  test("a trade without a position is refused only where it may have left before", () => {
    const tape = tapeWith({ maxTrades: 1 });
    // A feed that never knows positions: the signature orders the slot, and each newer one is taken.
    for (const signature of ["sig-a", "sig-b", "sig-c"]) {
      assert.equal(tape.observe(seen(trade(signature, { slot: 100 }))).status, "applied");
    }
    for (const [signature, at] of [["sig-d", 3], ["sig-e", 7], ["sig-f", 9]] as const) {
      assert.equal(tape.observe(seen(trade(signature, { slot: 101, at }))).status, "applied");
    }
    // This rollback abandons nothing at slot 101, so what left there stays closed.
    tape.rollback({ slot: 101 });
    assert.deepEqual(tape.observe(seen(trade("sig-d", { slot: 101 }))), { status: "ignored", reason: "older-than-tape" });
    assert.deepEqual(signatures(tape), ["sig-f"]);
  });

  test("a dead fork's copy does not bring an evicted finalized trade back at a lower level", () => {
    const deliveries: Array<(tape: LiveTape) => unknown> = [
      (tape) => tape.observe(seen(trade("sig-a", { slot: 100, at: 5 }), "confirmed")),
      (tape) => tape.observe(seen(trade("sig-a", { slot: 100 }), "confirmed")),
      (tape) => tape.notice(status("sig-a", "confirmed", 100)),
    ];
    for (const deliver of deliveries) {
      const tape = tapeWith({ maxTrades: 2 });
      const page = subscribeTo(tape);
      tape.observe(seen(trade("sig-a", { slot: 100, at: 5 }), "finalized"));
      tape.observe(seen(trade("sig-b", { slot: 100, at: 8 }), "finalized"));
      tape.observe(seen(trade("sig-c", { slot: 101, at: 0 }), "finalized"));
      tape.observe(seen(trade("sig-a", { slot: 102 })));
      assert.deepEqual(shown(tape), ["sig-a buy processed", "sig-c buy finalized"]);
      page.take();
      assert.deepEqual(deliver(tape), { status: "applied", revision: 5 });
      assert.deepEqual([shown(tape), tape.awaiting(), tape.counts().transactions], [["sig-c buy finalized"], [], 1]);
      const read = page.take();
      assert.deepEqual(read.status === "updates" && read.updates[0]!.changes,
        [{ type: "remove", id: "sig-a:pumpfun:trade:0", reason: "evicted" }]);
      assert.deepEqual(tape.observe(seen(trade("sig-a", { slot: 100 }))), { status: "ignored", reason: "older-than-tape" });
    }
  });

  test("a rollback reopens only the slots above it", () => {
    for (const position of [{ at: 0 }, {}]) {
      const tape = tapeWith({ maxTrades: 1 });
      for (const slot of [100, 101, 102]) tape.observe(seen(trade("sig-" + slot, { slot, at: 0 })));
      tape.rollback({ slot: 100 });
      assert.deepEqual(tape.observe(seen(trade("sig-late", { slot: 100, at: 999 }))), { status: "ignored", reason: "older-than-tape" });
      // With a position it sorts below the evicted trade of slot 101, which the rollback abandoned.
      assert.equal(tape.observe(seen(trade("sig-100b", { slot: 101, ...position }))).status, "applied");
      assert.deepEqual(signatures(tape), ["sig-100b"]);
    }
  });

  test("hidden and awaited transactions count against the bound", () => {
    const tape = tapeWith({ maxTrades: 3, maxUnfinalizedSlots: 1 });
    tape.notice(clock(100));
    for (let n = 0; n < 500; n += 1) {
      const slot = 100 + 3 * n;
      tape.observe(seen(trade("sig-" + n, { slot })));
      if (n % 2 === 0) tape.notice(status("sig-" + n, "confirmed", slot + 1, slot));
      if (n % 3 === 0) tape.notice(clock(slot + 2));
      assert.ok(tape.counts().transactions <= 3);
      assert.ok(tape.awaiting().length <= 3);
    }
  });

  test("one transaction is kept whole and cannot flush the tape with invented trades", () => {
    const tape = tapeWith({ maxTrades: 4 });
    tape.observe(seen(trade("sig-old", { slot: 99 })));
    for (let index = 0; index < 4; index += 1) tape.observe(seen(trade("sig-a", { index })));
    assert.deepEqual(rowsOf(tape).map(({ id }) => id), [3, 2, 1, 0].map((index) => "sig-a:pumpfun:trade:" + index));
    assert.equal(tape.observe(seen(trade("sig-a", { index: 4 }))).status, "refused");
    assert.equal(rowsOf(tape).length, 4);
    // One more trade above it takes the place of the whole transaction, never of half of it.
    tape.observe(seen(trade("sig-b", { slot: 101 })));
    assert.deepEqual(signatures(tape), ["sig-b"]);

    const wide = tapeWith({ maxTrades: 1_000 });
    wide.observe(seen(trade("sig-old", { slot: 99 })));
    for (let index = 0; index < 1_000; index += 1) wide.observe(seen(trade("sig-a", { index })));
    assert.equal(rowsOf(wide).length, 65);
    assert.equal(signatures(wide).at(-1), "sig-old");
  });

  test("several trades in one transaction count separately, and a refused one does not count", () => {
    const tape = tapeWith({ maxTrades: 66 });
    for (let index = 0; index < 64; index += 1) tape.observe(seen(trade("sig-a", { index })));
    for (let index = 64; index < 70; index += 1) assert.equal(tape.observe(seen(trade("sig-a", { index }))).status, "refused");
    tape.observe(seen(trade("sig-b", { slot: 101 })));
    tape.observe(seen(trade("sig-c", { slot: 102 })));
    assert.equal(tape.counts().rows, 66, "the tape is exactly full");
    tape.observe(seen(trade("sig-d", { slot: 103 })));
    assert.deepEqual(signatures(tape), ["sig-d", "sig-c", "sig-b"]);
  });

  test("the eviction total equals a full recount after each of 5,000 random trades, repeats, moves and rollbacks", () => {
    const LIMIT = 12;
    const levels: StreamCommitment[] = ["processed", "processed", "confirmed", "finalized"];
    const next = random(11);
    // No transaction runs out of time here, so each one shows its trades or is awaited, and can be counted.
    const tape = tapeWith({ maxTrades: LIMIT, maxUnfinalizedSlots: 1_000_000 });
    /** Places by signature: one for each trade, and one while the transaction is awaited. */
    const recount = (): Record<string, number> => {
      const places: Record<string, number> = {};
      for (const { signature } of rowsOf(tape)) places[signature] = (places[signature] ?? 0) + 1;
      for (const signature of tape.awaiting()) places[signature] = 1;
      return places;
    };
    const tally = { evictions: 0, exact: 0, repeats: 0, moves: 0, rollbacks: 0, awaited: 0, siblings: 0 };
    let tip = 100;
    let last: CommittedEvent | undefined;
    for (let step = 0; step < 5_000; step += 1) {
      const before = recount();
      const order = signatures(tape);
      const signature = "sig-" + Math.max(0, (step >> 2) - next(10));
      const slot = tip - next(3);
      const roll = next(20);
      let given: string | undefined = signature;
      if (roll < 12) {
        const known = next(2) === 0 ? { at: Number(signature.slice(4)) } : {};
        last = seen(trade(signature, { slot, index: next(3), ...known }), levels[next(4)]!);
        tape.observe(last);
      } else if (roll < 14 && last !== undefined) {
        given = last.event.signature;
        tape.observe(last);
        tally.repeats += 1;
      } else if (roll < 17) {
        if (tape.notice(status(signature, levels[next(4)]!, slot, tip)).status === "applied" && tape.awaiting().includes(signature)) {
          tally.moves += 1;
        }
      } else if (roll < 19) tape.notice(clock(tip += 1));
      else {
        given = undefined;
        tape.rollback({ slot: tip - 1 - next(3) });
        tally.rollbacks += 1;
      }

      const after = recount();
      const total = Object.values(after).reduce((sum, places) => sum + places, 0);
      assert.ok(total <= LIMIT, "step " + step + " holds " + total);
      tally.awaited += tape.awaiting().length;
      if (given !== undefined && (after[given] ?? 0) > (before[given] ?? 0) && before[given] !== undefined) tally.siblings += 1;
      // Only a full tape lets others go, the oldest first. The last to go was still one too many.
      const left = Object.keys(before).filter((each) => each !== given && after[each] === undefined);
      if (given === undefined || left.length === 0) continue;
      tally.evictions += 1;
      const newestLeft = order.find((each) => left.includes(each));
      if (newestLeft === undefined || left.some((each) => !order.includes(each)) || after[given] === undefined) continue;
      assert.ok(total + before[newestLeft]! > LIMIT, "step " + step + " let " + newestLeft + " go at " + total);
      if (before[newestLeft] === 1) tally.exact += 1;
    }
    for (const [name, count] of Object.entries(tally)) assert.ok(count > 40, name + " was hardly tested: " + count);
  });

  test("policies without real bounds or with mainnet are refused", () => {
    for (const name of ["maxTrades", "maxUnfinalizedSlots", "maxSubscribers", "maxQueuedUpdates"] as const) {
      for (const value of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "5", undefined]) {
        assert.throws(() => tapeWith({ [name]: value }), RangeError, name + " " + String(value));
      }
    }
    for (const network of ["mainnet", "mainnet-beta", "", undefined]) {
      assert.throws(() => createLiveTape({ ...ROOMY, network } as LiveTapePolicy), RangeError, String(network));
    }
  });
});

describe("live tape: malformed input", () => {
  test("bad observations are refused as results and change nothing", () => {
    const tape = tapeWith();
    tape.observe(seen(trade("sig-a")));
    const before = tape.snapshot();
    const long = "x".repeat(129);
    const throwing = Object.defineProperty({}, "price", { enumerable: true, get() { throw new Error("hostile getter"); } });
    const bad: [string, unknown][] = [
      ["nothing", undefined],
      ["no event", { commitment: "processed" }],
      ["a number as event", { event: 5, commitment: "processed" }],
      ["unknown commitment", { event: trade("sig-b"), commitment: "rooted" }],
      ["no commitment", { event: trade("sig-b") }],
      ["empty signature", seen(trade(""))],
      ["long signature", seen(trade(long))],
      ["foreign id", seen(trade("sig-b", { envelope: { id: "sig-c:pumpfun:trade:0" } }))],
      ["negative slot", seen(trade("sig-b", { slot: -1 }))],
      ["fractional position", seen(trade("sig-b", { at: 0.5 }))],
      ["no block time", seen(trade("sig-b", { envelope: { blockTime: null } }))],
      ["unknown source", seen(trade("sig-b", { envelope: { source: "elsewhere" } }))],
      ["long mint", seen(trade("sig-b", { envelope: { mint: long } }))],
      ["numeric pool", seen(trade("sig-b", { envelope: { pool: 5 } }))],
      ["no payload", seen(trade("sig-b", { envelope: { payload: null } }))],
      ["number amount", seen(trade("sig-b", { payload: { baseSize: 10 } }))],
      ["zero amount", seen(trade("sig-b", { payload: { baseSize: 0n } }))],
      ["zero price", seen(trade("sig-b", { payload: { price: 0 } }))],
      ["missing price", seen(trade("sig-b", { payload: { price: undefined } }))],
      ["priced without quote size", seen(trade("sig-b", { payload: { quoteSize: undefined } }))],
      ["unpriced without size", seen(trade("sig-b", { payload: { price: null, baseSize: undefined } }))],
      ["unknown side", seen(trade("sig-b", { payload: { side: "hold" } }))],
      ["long trader", seen(trade("sig-b", { payload: { trader: long } }))],
      ["long quote mint", seen(trade("sig-b", { payload: { quoteMint: long } }))],
      ["unknown layout flag", seen(trade("sig-b", { payload: { layout: "new" } }))],
      ["throwing getter", seen(trade("sig-b", { envelope: { payload: throwing } }))],
    ];
    for (const [name, observation] of bad) {
      assert.equal(tape.observe(observation as CommittedEvent).status, "refused", name);
    }
    const failures: Record<string, unknown>[] = [
      { signature: 5 }, { signature: long }, { slot: 1.5 }, { source: "elsewhere" }, { commitment: undefined },
      { transactionIndex: -1 }, { blockTime: 0 }, { blockTime: 1.5 }, { mint: 5 }, { trader: "" },
    ];
    for (const extra of failures) {
      assert.equal(tape.observeFailure({ ...failure("sig-b"), ...extra } as FailedTransaction).status, "refused", JSON.stringify(extra));
    }
    assert.equal(tape.observeFailure(null as never).status, "refused");
    const notices: unknown[] = [
      null, { kind: "other", observedSlot: 1 }, { kind: "clock" }, clock(-1), clock(Number.NaN),
      { ...status("sig-a", "confirmed"), level: "rooted" }, { ...status("sig-a", "confirmed"), level: Object.create(null) },
      { ...status("sig-a", "confirmed"), slot: "100" }, { ...status("", "confirmed") }, { ...status("sig-a", "confirmed"), signature: 5 },
    ];
    for (const notice of notices) assert.equal(tape.notice(notice as never).status, "refused");
    for (const notice of [null, {}, { slot: -1 }, { slot: "1" }]) assert.throws(() => tape.rollback(notice as never), RangeError);
    assert.equal(tape.snapshot(), before);
    assert.equal(tape.counts().transactions, 1);
  });

  test("names from Object.prototype are ordinary signatures", () => {
    const tape = tapeWith();
    for (const name of ["__proto__", "constructor", "toString"]) {
      assert.deepEqual(tape.notice(status(name, "finalized")), { status: "ignored", reason: "unknown-signature" });
      assert.equal(tape.observe(seen(trade(name))).status, "applied");
      assert.equal(tape.notice(status(name, "finalized")).status, "applied");
    }
    assert.deepEqual(rowsOf(tape).map(({ commitment }) => commitment), ["finalized", "finalized", "finalized"]);
  });

  test("a caller cannot change rows, or a trade it already delivered", () => {
    const tape = tapeWith();
    const event = trade("sig-a");
    tape.observe(seen(event));
    (event.payload as { baseSize: bigint }).baseSize = 1n;
    event.slot = 5;
    assert.deepEqual([onlyRow(tape).baseSize, onlyRow(tape).slot], [10n, 100]);
    const snapshot = tape.snapshot();
    assert.ok(Object.isFrozen(snapshot) && Object.isFrozen(snapshot.rows) && Object.isFrozen(snapshot.rows[0]));
  });
});

describe("live tape: subscribers", () => {
  test("the first read is a snapshot, and later reads update it", async () => {
    const tape = tapeWith();
    tape.observe(seen(trade("sig-a")));
    const page = subscribeTo(tape);
    tape.observe(seen(trade("sig-b", { slot: 101 })));
    await page.ready();
    const first = page.take();
    assert.deepEqual(first, { status: "snapshot", resync: false, snapshot: tape.snapshot() });
    assert.deepEqual(page.take(), { status: "idle" });

    let woken = false;
    const waiting = page.ready().then(() => { woken = true; });
    await Promise.resolve();
    assert.equal(woken, false, "nothing to read yet");
    tape.notice(status("sig-a", "confirmed"));
    tape.observe(seen(trade("sig-a"), "processed"));
    await waiting;
    const next = page.take();
    assert.equal(next.status === "updates" && next.updates.length, 1, "the late processed copy sends nothing");
    assert.deepEqual(follow(follow(undefined, first), next), tape.snapshot());
  });

  test("a slow subscriber keeps its place and gets one bounded snapshot with a resync flag set", async () => {
    const tape = tapeWith({ maxTrades: 5, maxSubscribers: 2, maxQueuedUpdates: 3 });
    const slow = subscribeTo(tape);
    const quick = subscribeTo(tape);
    slow.take();
    let page = follow(undefined, quick.take());
    for (let n = 0; n < 1_000; n += 1) {
      tape.observe(seen(trade("sig-" + n, { slot: 100 + n })));
      const read = quick.take();
      assert.equal(read.status, "updates");
      page = follow(page, read);
      assert.ok(tape.counts().queuedUpdates <= 3);
    }
    assert.deepEqual(page, tape.snapshot(), "the quick neighbour missed nothing");
    assert.equal(tape.counts().resyncs, 1);
    assert.deepEqual(tape.subscribe(), { status: "refused", reason: "full" });

    await slow.ready();
    const read = slow.take();
    assert.deepEqual(read, { status: "snapshot", resync: true, snapshot: tape.snapshot() });
    assert.equal(tape.snapshot().rows.length, 5);
    tape.observe(seen(trade("sig-last", { slot: 9_000 })));
    assert.deepEqual(follow(follow(undefined, read), slow.take()), tape.snapshot(), "updates go on from the snapshot");
  });

  test("a subscriber that never reads holds no queue", () => {
    const tape = tapeWith();
    subscribeTo(tape);
    for (let n = 0; n < 20; n += 1) tape.observe(seen(trade("sig-" + n)));
    assert.equal(tape.counts().queuedUpdates, 0);
    assert.equal(tape.counts().subscribers, 1);
  });

  test("leaving frees the place once and closing ends the rest", async () => {
    const tape = tapeWith({ maxSubscribers: 2 });
    const leaver = subscribeTo(tape);
    const unread = subscribeTo(tape);
    leaver.take();
    const wakes = leaver.ready();
    assert.equal(leaver.unsubscribe(), true);
    await wakes;
    tape.observe(seen(trade("sig-a")));
    assert.equal(tape.counts().queuedUpdates, 0, "nothing queues for a subscriber that left");
    assert.equal(leaver.unsubscribe(), false);
    assert.deepEqual(leaver.take(), { status: "ended", reason: "unsubscribed" });
    assert.equal(tape.counts().subscribers, 1);

    const waiter = subscribeTo(tape);
    waiter.take();
    const woken = waiter.ready();
    assert.equal(tape.close(), true);
    assert.equal(tape.close(), false);
    await woken;
    for (const page of [waiter, unread]) {
      await page.ready();
      assert.deepEqual(page.take(), { status: "ended", reason: "closed" });
      assert.equal(page.unsubscribe(), false);
    }
    assert.equal(tape.counts().subscribers, 0);
    assert.deepEqual(tape.subscribe(), { status: "refused", reason: "closed" });
    assert.equal(tape.observe(seen(trade("sig-b"))).status, "applied");
    assert.deepEqual(signatures(tape), ["sig-b", "sig-a"]);
  });

  test("an update applies only to the revision before it", () => {
    const tape = tapeWith();
    const page = subscribeTo(tape);
    const start = follow(undefined, page.take())!;
    tape.observe(seen(trade("sig-a")));
    tape.observe(seen(trade("sig-b")));
    const read = page.take();
    if (read.status !== "updates") throw new Error("expected updates");
    const [one, two] = read.updates;
    assert.equal(applyLiveTapeUpdate(start, two!), undefined, "an update is missing");
    const after = applyLiveTapeUpdate(start, one!)!;
    assert.equal(applyLiveTapeUpdate(after, one!), after, "a repeat changes nothing");
    assert.deepEqual(applyLiveTapeUpdate(after, two!), tape.snapshot());
    assert.deepEqual(start.rows, []);
  });
});

/** A deterministic generator (mulberry32), so every run sees the same traffic. */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

describe("live tape: random synthetic traffic", () => {
  test("finalized trades in any delivery order give the newest ones by the shared replay order too", () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const next = random(seed);
      const events = Array.from({ length: 120 }, (_, n) =>
        trade("sig-" + n, { slot: 100 + next(30), ...(next(4) === 0 ? {} : { at: n }), payload: { baseSize: HUGE + BigInt(n) } }));
      const delivered = [...events, ...events.filter(() => next(3) === 0)]
        .map((event) => ({ event, key: next(1_000_000) })).sort((a, b) => a.key - b.key).map(({ event }) => event);
      const tape = tapeWith({ maxTrades: 25 });
      for (const event of delivered) tape.observe(seen(event, "finalized"));
      const expected = orderEvents(dedupe(delivered)).slice(-25).reverse();
      assert.deepEqual(rowsOf(tape).map(({ id }) => id), expected.map(({ id }) => id), "seed " + seed);
      assert.deepEqual(rowsOf(tape).map((row) => (row as LiveTapeTradeRow).baseSize),
        expected.map(({ payload }) => (payload as { baseSize: bigint }).baseSize), "seed " + seed);
    }
  });

  test("forks, repeats, statuses and slow readers never break a tape rule", () => {
    const levels: StreamCommitment[] = ["processed", "processed", "confirmed", "finalized"];
    // What a transaction did depends on its block, so a row that mixes two forks is found at once.
    const amount = (n: number, slot: number, index: number): bigint => HUGE + BigInt(n * 1_000_000 + slot * 10 + index);
    const fails = (n: number, slot: number): boolean => (n + slot) % 5 === 0;
    const tally = { rollbacks: 0, resyncs: 0, finalized: 0, removed: 0, awaited: 0, abandoned: 0 };
    for (let seed = 1; seed <= 30; seed += 1) {
      const next = random(seed);
      const tape = tapeWith({ maxTrades: 12, maxUnfinalizedSlots: 20, maxQueuedUpdates: 4 });
      const page = subscribeTo(tape);
      let held = follow(undefined, page.take());
      const final: Record<string, true> = {};
      let before: readonly LiveTapeRow[] = [];
      let tip = 100;
      for (let step = 0; step < 400; step += 1) {
        const n = Math.max(0, (step >> 2) - next(12));
        const signature = "sig-" + n;
        const slot = tip - next(4);
        const roll = next(20);
        if (roll < 13) {
          const commitment = levels[next(4)]!;
          // Every transaction has one position in its block, and only some copies know it.
          const known = next(2) === 0;
          if (fails(n, slot)) tape.observeFailure(failure(signature, { slot, commitment, ...(known ? { transactionIndex: n } : {}) }));
          else {
            const index = next(2);
            const payload = { baseSize: amount(n, slot, index) };
            tape.observe(seen(trade(signature, { slot, index, payload, ...(known ? { at: n } : {}) }), commitment));
          }
        } else if (roll < 16) tape.notice(status(signature, levels[next(4)]!, slot, tip));
        else if (roll < 19) { tip += 1; tape.notice(clock(tip)); }
        else {
          const above = tip - 1 - next(4);
          const { removed } = tape.rollback({ slot: above });
          tally.rollbacks += 1;
          tally.removed += removed.length;
          assert.ok(rowsOf(tape).every((row) => row.commitment === "finalized" || row.slot <= above));
        }

        const rows = rowsOf(tape);
        assert.ok(rows.length <= 12 && tape.counts().transactions <= 12);
        tally.awaited += tape.awaiting().length;
        const { rolledBack } = tape.freshness(1, []);
        const { awaiting = [] } = tape.snapshot();
        assert.deepEqual(awaiting.map(({ signature: each }) => each).sort(), tape.awaiting().sort());
        for (const each of awaiting) assert.ok(each.slot !== each.oldSlot && each.oldSlot >= 97);
        for (const [at, row] of rows.entries()) {
          if (at > 0) assert.ok(compareEvents(rows[at - 1]!, row) > 0, "newest first, each row once");
          const number = Number(row.signature.slice(4));
          assert.equal(row.outcome === "failed", fails(number, row.slot));
          if (row.outcome !== "failed") assert.equal(row.baseSize, amount(number, row.slot, row.index));
          assert.equal(row.disputed, false);
          assert.equal(row.abandoned, rolledBack.includes(row.signature) ? true : undefined);
          if (row.abandoned) tally.abandoned += 1;
          // Once final in a block, final there for good, also after an eviction or a rollback that contradicts it.
          const place = row.id + "@" + row.slot;
          if (final[place] === true) assert.equal(row.commitment, "finalized", place);
          if (row.commitment === "finalized") final[place] = true;
          // While it stays on the tape, a finalized row is the same object from step to step.
          const earlier = before.find(({ id }) => id === row.id);
          if (earlier?.commitment === "finalized" && earlier.transactionIndex === row.transactionIndex) assert.equal(row, earlier);
        }
        before = rows;
        // The page reads only now and then, so it is sometimes too slow.
        if (next(4) === 0) {
          const read = page.take();
          held = follow(held, read);
          if (read.status === "snapshot") { assert.equal(read.resync, true); tally.resyncs += 1; }
          assert.deepEqual(held, tape.snapshot(), "seed " + seed + " step " + step);
        }
      }
      tally.finalized += Object.keys(final).length;
    }
    for (const [name, count] of Object.entries(tally)) assert.ok(count > 50, name + " was hardly tested: " + count);
  });
});

describe("trade facts", () => {
  test("each payload field is read once and no reference is kept", () => {
    const reads: Record<string, number> = {};
    const payload = new Proxy({ side: "sell", price: 0.5, baseSize: HUGE, quoteSize: 0n, quoteDecimals: null, trader: "wallet-a" }, {
      get(target, name: string) {
        reads[name] = (reads[name] ?? 0) + 1;
        return target[name as keyof typeof target];
      },
    });
    assert.deepEqual(tradeFactsFromEvent(trade("sig-a", { envelope: { payload } })),
      { side: "sell", price: 0.5, baseSize: HUGE, quoteSize: 0n, trader: "wallet-a" });
    assert.ok(Object.values(reads).every((count) => count === 1), JSON.stringify(reads));
  });

  test("anything that is not a trade is refused", () => {
    assert.throws(() => tradeFactsFromEvent(null as never), TypeError);
    assert.throws(() => tradeFactsFromEvent({ ...trade("sig-a"), kind: "launch" }), /not a trade/);
    assert.throws(() => tradeFactsFromEvent(trade("sig-a", { payload: { price: null, quoteSize: -1n } })), RangeError);
    assert.throws(() => tradeFactsFromEvent(trade("sig-a", { payload: { price: null }, envelope: { blockTime: 1.5 } })), RangeError);
  });
});

// Rows hold public trade data in process memory. Run from the repo root.
test("the tape allocates nothing that the privacy data map gate counts as storage", async () => {
  const gate = await import(pathToFileURL(join(process.cwd(), "scripts/privacy-data-map.mjs")).href) as {
    storageSignals: (path: string, source: string) => string[];
  };
  for (const path of ["packages/stream/src/stream-live-tape.ts", "packages/stream/src/trades.ts"]) {
    assert.deepEqual(gate.storageSignals(path, readFileSync(join(process.cwd(), path), "utf8")), [], path);
  }
});
