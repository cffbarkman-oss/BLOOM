import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RpcSignatureInfo, RpcTransaction } from "@bark/solana";
import {
  fillLaunchGap,
  type LaunchGapOptions,
  type LaunchGapResult,
  type UnfilledReason,
} from "../src/launch-gap-fill.js";
import type { PumpCreate } from "../src/parse.js";
import { PumpLaunchWatcher } from "../src/watch.js";
import { LAUNCH_CAPTURE } from "./fixtures.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

// Synthetic, offline node. Only the CreateEvent bytes are captured; signatures and slots are invented.

const CREATE_DATA = "Program data: " + Buffer.from(LAUNCH_CAPTURE.createEventHex, "hex").toString("base64");
const LAUNCH_LOGS = syntheticPumpTrace.frame("Program log: Instruction: CreateV2", CREATE_DATA);
const TRADE_LOGS = syntheticPumpTrace.frame("Program log: Instruction: Sell");
const FAILURE = { InstructionError: [0, { Custom: 6000 }] };

interface Entry { signature: string; slot: number; err: unknown; logs: string[] | null }

const launch = (signature: string, slot: number): Entry => ({ signature, slot, err: null, logs: LAUNCH_LOGS });
const trade = (signature: string, slot: number): Entry => ({ signature, slot, err: null, logs: TRADE_LOGS });
const failed = (signature: string, slot: number): Entry => ({ signature, slot, err: FAILURE, logs: LAUNCH_LOGS });

const replyFor = ({ signature, slot, err, logs }: Entry): RpcTransaction => ({
  slot,
  meta: { err, fee: 5_000, logMessages: logs, preBalances: [], postBalances: [] },
  transaction: { message: { accountKeys: [], instructions: [] }, signatures: [signature] },
});

/** A node that serves `ledger` (newest first) as Solana does: `before` is exclusive and an unknown cursor lists nothing. */
class FakeNode {
  readonly pages: Array<{ before?: string; limit: number; minContextSlot: number }> = [];
  readonly asked: string[] = [];
  constructor(readonly ledger: readonly Entry[]) {}

  async signatures(page: { before?: string; limit: number; minContextSlot: number }): Promise<readonly RpcSignatureInfo[]> {
    this.pages.push(page);
    const cursor = this.ledger.findIndex((entry) => entry.signature === page.before);
    if (page.before !== undefined && cursor < 0) return [];
    return this.ledger.slice(cursor + 1, cursor + 1 + page.limit).map(({ signature, slot, err }) => ({ signature, slot, err }));
  }

  async transaction(signature: string): Promise<RpcTransaction | null> {
    this.asked.push(signature);
    const entry = this.ledger.find((candidate) => candidate.signature === signature);
    return entry === undefined ? null : replyFor(entry);
  }
}

/** The real watcher, with no socket. `delivered` holds "signature@slot" in delivery order. */
function watching(onLaunch: (launch: PumpCreate) => void = () => {}): { watcher: PumpLaunchWatcher; delivered: string[] } {
  const delivered: string[] = [];
  const watcher = new PumpLaunchWatcher({
    url: "ws://127.0.0.1:8900",
    onLaunch: (found) => {
      onLaunch(found);
      delivered.push(found.signature + "@" + found.slot);
    },
  });
  return { watcher, delivered };
}

const unfilled = (reason: UnfilledReason, unread: string[], launches = 0, range = RANGE): LaunchGapResult =>
  ({ status: "unfilled", reason, launches, unread, range });

const RANGE = { fromSlot: 100, toSlot: 110 };
/** Newest first. The gap is 100..110; "live" is newer than it and "old" is older. */
const LEDGER: readonly Entry[] = [
  trade("live", 111),
  launch("at-end", 110),
  launch("missed", 105),
  trade("sell", 104),
  failed("reverted", 103),
  launch("at-start", 100),
  trade("old", 99),
];

describe("launch gap fill: what is delivered", () => {
  it("delivers a missed launch once with its real slot, and both end slots too", async () => {
    const node = new FakeNode(LEDGER);
    const { watcher, delivered } = watching();
    assert.deepEqual(await fillLaunchGap({ reads: node, watcher, range: RANGE }), { status: "filled", examined: 4, launches: 3 });
    assert.deepEqual(delivered, ["at-start@100", "missed@105", "at-end@110"]);
    // Neither the newer nor the older entry is read: they prove the ends, nothing more.
    assert.deepEqual([...node.asked].sort(), ["at-end", "at-start", "missed", "sell"]);

    // The same fill again finds nothing new.
    assert.deepEqual(await fillLaunchGap({ reads: node, watcher, range: RANGE }), { status: "filled", examined: 4, launches: 0 });
    assert.equal(delivered.length, 3);
  });

  it("does not deliver a launch that the live feed already reported", async () => {
    const { watcher, delivered } = watching();
    assert.ok(watcher.handle("at-end", LAUNCH_LOGS, null, 110) !== null);
    const result = await fillLaunchGap({ reads: new FakeNode(LEDGER), watcher, range: RANGE });
    assert.deepEqual(result, { status: "filled", examined: 4, launches: 2 });
    assert.deepEqual(delivered, ["at-end@110", "at-start@100", "missed@105"]);
  });

  it("delivers oldest first when the reads finish in reverse", async () => {
    const node = new FakeNode([launch("d", 110), launch("c", 107), launch("b", 107), launch("a", 101), trade("old", 99)]);
    const settle: Array<() => void> = [];
    const finished: string[] = [];
    const reads: LaunchGapOptions["reads"] = {
      signatures: (page) => node.signatures(page),
      transaction: (signature) => new Promise((resolve) => {
        settle.push(() => {
          finished.push(signature);
          resolve(replyFor(node.ledger.find((entry) => entry.signature === signature)!));
        });
        if (settle.length === 4) for (const finish of settle.reverse()) finish();
      }),
    };
    const { watcher, delivered } = watching();
    assert.deepEqual(await fillLaunchGap({ reads, watcher, range: RANGE }), { status: "filled", examined: 4, launches: 4 });
    assert.deepEqual(finished, ["d", "c", "b", "a"]);
    assert.deepEqual(delivered, ["a@101", "b@107", "c@107", "d@110"]);
  });

  it("never reads a failed transaction", async () => {
    const node = new FakeNode([trade("live", 110), failed("f1", 105), { ...failed("f2", 104), err: "AccountInUse" }, trade("old", 99)]);
    const { watcher, delivered } = watching();
    assert.deepEqual(await fillLaunchGap({ reads: node, watcher, range: RANGE }), { status: "filled", examined: 1, launches: 0 });
    assert.deepEqual(node.asked, ["live"]);
    assert.deepEqual(delivered, []);
  });

  it("agrees with the ledger for every range, page size, lag and history cut", async () => {
    // Several entries share a slot, so page breaks fall inside slots as well as between them.
    const ledger = [
      trade("t9", 9), launch("l9", 9), launch("l7", 7), failed("f7", 7), launch("m7", 7), trade("t6", 6),
      launch("l4", 4), launch("m4", 4), failed("f3", 3), launch("l2", 2), trade("t1", 1),
    ];
    let proven = 0;
    let refused = 0;
    for (const head of [9, 7, 6, 4]) { // a node that lags by whole slots
      for (let oldest = ledger.length; oldest >= ledger.length - 3; oldest -= 1) { // and that pruned its history anywhere
        const seen = ledger.slice(0, oldest).filter((entry) => entry.slot <= head);
        for (let fromSlot = 1; fromSlot <= 9; fromSlot += 1) {
          for (let toSlot = fromSlot; toSlot <= 9; toSlot += 1) {
            for (const pageSize of [1, 2, 3, 5, 100]) {
              const { watcher, delivered } = watching();
              const label = JSON.stringify({ head, oldest, fromSlot, toSlot, pageSize });
              const result = await fillLaunchGap({
                reads: new FakeNode(seen), watcher, range: { fromSlot, toSlot }, limits: { pageSize, maxPages: 20 },
              });
              if (!seen.some((entry) => entry.slot >= toSlot)) {
                assert.equal(result.status === "unfilled" && result.reason, "node-behind", label);
                refused += 1;
              } else if (!seen.some((entry) => entry.slot < fromSlot)) {
                assert.equal(result.status === "unfilled" && result.reason, "history-ended", label);
                refused += 1;
              } else {
                const inside = ledger.filter((entry) => entry.err === null && entry.slot >= fromSlot && entry.slot <= toSlot);
                const expected = inside.filter((entry) => entry.logs === LAUNCH_LOGS).map((entry) => entry.signature + "@" + entry.slot);
                assert.deepEqual(result, { status: "filled", examined: inside.length, launches: expected.length }, label);
                assert.deepEqual(delivered, expected.reverse(), label);
                proven += 1;
              }
            }
          }
        }
      }
    }
    assert.deepEqual({ proven, refused }, { proven: 980, refused: 2_620 });
  });
});

describe("launch gap fill: a listing that proves too little", () => {
  it("reports node-behind before any transaction read", async () => {
    for (const ledger of [[launch("a", 109), trade("old", 99)], []]) {
      const node = new FakeNode(ledger);
      const { watcher, delivered } = watching();
      assert.deepEqual(await fillLaunchGap({ reads: node, watcher, range: RANGE }), unfilled("node-behind", []));
      assert.equal(node.pages.length, 1);
      assert.deepEqual([...node.asked, ...delivered], []);
    }
  });

  it("reports history-ended for a short page and an empty second page", async () => {
    // Neither view holds an entry below slot 100, so the start of the gap stays unproven.
    const view = [trade("live", 111), launch("b", 110), launch("a", 100)];
    for (const pageSize of [1000, 3]) {
      const node = new FakeNode(view);
      const { watcher, delivered } = watching();
      const result = await fillLaunchGap({ reads: node, watcher, range: RANGE, limits: { pageSize } });
      assert.deepEqual(result, unfilled("history-ended", ["a", "b"]));
      assert.deepEqual(node.pages, [
        { limit: pageSize, minContextSlot: 110 },
        { before: "a", limit: pageSize, minContextSlot: 110 },
      ]);
      assert.deepEqual([...node.asked, ...delivered], []);
    }
  });

  it("stops at the page cap, and one page more completes the whole proof", async () => {
    const node = new FakeNode(LEDGER);
    const { watcher } = watching();
    const capped = await fillLaunchGap({ reads: node, watcher, range: RANGE, limits: { pageSize: 2, maxPages: 3 } });
    assert.deepEqual(capped, unfilled("page-cap", ["at-start", "sell", "missed", "at-end"]));
    assert.equal(node.pages.length, 3);
    assert.deepEqual(node.asked, []);
    const enough = await fillLaunchGap({ reads: node, watcher, range: RANGE, limits: { pageSize: 2, maxPages: 4 } });
    assert.deepEqual(enough, { status: "filled", examined: 4, launches: 3 });
  });

  it("stops at the transaction cap before any transaction read, and allows the exact cap", async () => {
    const node = new FakeNode(LEDGER);
    const { watcher } = watching();
    const capped = await fillLaunchGap({ reads: node, watcher, range: RANGE, limits: { maxTransactions: 3 } });
    assert.deepEqual(capped, unfilled("transaction-cap", ["at-start", "sell", "missed", "at-end"]));
    assert.deepEqual(node.asked, []);
    const exact = await fillLaunchGap({ reads: node, watcher, range: RANGE, limits: { maxTransactions: 4 } });
    assert.equal(exact.status, "filled");
  });

  it("applies the documented defaults: 1000 rows, 5 pages, 500 transactions, 4 reads at once", async () => {
    const endless = Array.from({ length: 5_001 }, (_, at) => trade("s" + at, 110));
    const paging = new FakeNode(endless);
    const capped = await fillLaunchGap({ reads: paging, watcher: watching().watcher, range: RANGE });
    assert.equal(capped.status === "unfilled" && capped.reason, "page-cap");
    assert.deepEqual(paging.pages.map((page) => page.limit), [1000, 1000, 1000, 1000, 1000]);

    for (const [count, status] of [[500, "filled"], [501, "unfilled"]] as const) {
      const node = new FakeNode([...endless.slice(0, count), trade("old", 99)]);
      assert.equal((await fillLaunchGap({ reads: node, watcher: watching().watcher, range: RANGE })).status, status);
      assert.equal(node.asked.length, status === "filled" ? 500 : 0);
    }
  });

  it("reports read-failed for a rejected page and names what was listed before it", async () => {
    const node = new FakeNode(LEDGER);
    const reads: LaunchGapOptions["reads"] = {
      signatures: async (page) => {
        if (page.before !== undefined) throw new Error("synthetic outage");
        return node.signatures(page);
      },
      transaction: (signature) => node.transaction(signature),
    };
    const result = await fillLaunchGap({ reads, watcher: watching().watcher, range: RANGE, limits: { pageSize: 3 } });
    assert.deepEqual(result, unfilled("read-failed", ["missed", "at-end"]));
    assert.deepEqual(node.asked, []);
  });

  it("refuses unordered and malformed rows instead of skipping them", async () => {
    const good = { signature: "good", slot: 110, err: null };
    const old = { signature: "old", slot: 99, err: null };
    const pages: Array<[string, unknown]> = [
      ["not a list", { 0: good, length: 1 }],
      ["null page", null],
      ["rising slot", [good, { ...good, signature: "x", slot: 104 }, { ...good, signature: "y", slot: 105 }, old]],
      ["null row", [good, null, old]],
      ["malformed newest row", [{ ...good, slot: "110" }, old]],
      ["empty signature", [good, { ...good, signature: "" }, old]],
      ["numeric signature", [good, { ...good, signature: 7 }, old]],
      ["fractional slot", [good, { ...good, slot: 104.5 }, old]],
      ["negative slot", [good, { ...old, slot: -1 }]],
      ["missing slot", [good, { signature: "x", err: null }, old]],
      // Read as "failed", any of these would hide a launch behind a filled result.
      ["missing err", [good, { signature: "x", slot: 104 }, old]],
      ["inherited err", [good, Object.assign(Object.create({ err: null }), { signature: "x", slot: 104 }), old]],
      ["undefined err", [good, { ...good, signature: "x", slot: 104, err: undefined }, old]],
      ["false err", [good, { ...good, signature: "x", slot: 104, err: false }, old]],
    ];
    for (const [label, page] of pages) {
      const { watcher, delivered } = watching();
      const asked: string[] = [];
      const reads = {
        signatures: async () => page,
        transaction: async (signature: string) => { asked.push(signature); return replyFor(launch(signature, 110)); },
      } as unknown as LaunchGapOptions["reads"];
      const result = await fillLaunchGap({ reads, watcher, range: RANGE });
      assert.equal(result.status === "unfilled" && result.reason, "read-failed", label);
      assert.deepEqual([...asked, ...delivered], [], label);
    }
    // The same rows without a defect are accepted.
    const node = new FakeNode([trade("good", 110), trade("old", 99)]);
    assert.equal((await fillLaunchGap({ reads: node, watcher: watching().watcher, range: RANGE })).status, "filled");
  });

  it("counts a repeated cursor row once and never lets a failed twin hide success", async () => {
    const pages = [
      [trade("live", 110), launch("a", 105)],
      [launch("a", 105), failed("b", 104)],
      [launch("b", 104), trade("old", 99)],
    ];
    const asked: string[] = [];
    const reads: LaunchGapOptions["reads"] = {
      signatures: async () => pages.shift() ?? [],
      transaction: async (signature) => {
        asked.push(signature);
        return replyFor(signature === "live" ? trade("live", 110) : launch(signature, signature === "a" ? 105 : 104));
      },
    };
    const { watcher, delivered } = watching();
    assert.deepEqual(await fillLaunchGap({ reads, watcher, range: RANGE }), { status: "filled", examined: 3, launches: 2 });
    assert.deepEqual(asked, ["b", "a", "live"]);
    assert.deepEqual(delivered, ["b@104", "a@105"]);
  });
});

describe("launch gap fill: evidence and delivery", () => {
  /** Runs a fill that replaces only the reply for "missed". */
  async function withReply(reply: () => Promise<unknown>): Promise<{ result: LaunchGapResult; delivered: string[] }> {
    const node = new FakeNode(LEDGER);
    const { watcher, delivered } = watching();
    const reads = {
      signatures: (page: Parameters<FakeNode["signatures"]>[0]) => node.signatures(page),
      transaction: (signature: string) => signature === "missed" ? reply() : node.transaction(signature),
    } as LaunchGapOptions["reads"];
    return { result: await fillLaunchGap({ reads, watcher, range: RANGE }), delivered };
  }

  it("reports evidence-missing by signature for every reply that proves nothing", async () => {
    const good = replyFor(launch("missed", 105));
    const meta = good.meta!;
    const replies: Array<[string, () => Promise<unknown>]> = [
      ["null", async () => null],
      ["rejected", async () => { throw new Error("synthetic outage"); }],
      ["thrown before a promise exists", () => { throw new Error("synthetic outage"); }],
      ["no meta", async () => ({ ...good, meta: null })],
      ["null logs", async () => ({ ...good, meta: { ...meta, logMessages: null } })],
      ["absent logs", async () => ({ ...good, meta: { err: null } })],
      ["empty logs", async () => ({ ...good, meta: { ...meta, logMessages: [] } })],
      ["a line that is not text", async () => ({ ...good, meta: { ...meta, logMessages: [...LAUNCH_LOGS, 7] } })],
      ["failed after all", async () => ({ ...good, meta: { ...meta, err: FAILURE } })],
      ["unknown outcome", async () => ({ ...good, meta: { logMessages: LAUNCH_LOGS } })],
      ["another slot", async () => ({ ...good, slot: 106 })],
      ["another transaction", async () => replyFor(launch("stranger", 105))],
      ["no signatures", async () => ({ ...good, transaction: { message: good.transaction.message } })],
    ];
    for (const [label, reply] of replies) {
      const { result, delivered } = await withReply(reply);
      assert.deepEqual(result, unfilled("evidence-missing", ["missed"], 2), label);
      // One missing reply does not hold back the proven launches.
      assert.deepEqual(delivered, ["at-start@100", "at-end@110"], label);
    }
    const whole = await withReply(async () => good);
    assert.deepEqual(whole.result, { status: "filled", examined: 4, launches: 3 });
  });

  it("delivers what a truncated log holds but does not call the gap filled", async () => {
    const truncated = [...LAUNCH_LOGS.slice(0, -1), "Log truncated"];
    const { result, delivered } = await withReply(async () => replyFor({ ...launch("missed", 105), logs: truncated }));
    assert.deepEqual(result, unfilled("evidence-missing", ["missed"], 3));
    assert.deepEqual(delivered, ["at-start@100", "missed@105", "at-end@110"]);

    // The runtime's marker is a whole line. A program can print the words, but only behind its prefix.
    const printed = [...LAUNCH_LOGS, "Program log: Log truncated"];
    const complete = await withReply(async () => replyFor({ ...launch("missed", 105), logs: printed }));
    assert.equal(complete.result.status, "filled");
  });

  it("reports delivery-failed and still delivers later launches", async () => {
    const { watcher, delivered } = watching((found) => {
      if (found.signature === "missed") throw new Error("synthetic handler failure");
    });
    const reads = new FakeNode(LEDGER);
    assert.deepEqual(await fillLaunchGap({ reads, watcher, range: RANGE }), unfilled("delivery-failed", ["missed"], 2));
    assert.deepEqual(delivered, ["at-start@100", "at-end@110"]);

    // The watcher counts the failed launch as reported. So `unread` was the only notice, as documented.
    assert.deepEqual(await fillLaunchGap({ reads, watcher, range: RANGE }), { status: "filled", examined: 4, launches: 0 });
    assert.deepEqual(delivered, ["at-start@100", "at-end@110"]);
  });

  it("leaves an event that cannot be decoded to onError, as the live feed does", async () => {
    const cut = "Program data: " + Buffer.from(LAUNCH_CAPTURE.createEventHex.slice(0, 16), "hex").toString("base64");
    const node = new FakeNode(LEDGER.map((entry) => entry.signature === "missed" ? { ...entry, logs: syntheticPumpTrace.frame(cut) } : entry));
    const errors: string[] = [];
    let broken = false;
    const watcher = new PumpLaunchWatcher({
      url: "ws://127.0.0.1:8900",
      onLaunch: () => {},
      onError: (error) => {
        errors.push(error.message);
        if (broken) throw new Error("synthetic error handler failure");
      },
    });
    assert.deepEqual(await fillLaunchGap({ reads: node, watcher, range: RANGE }), { status: "filled", examined: 4, launches: 2 });
    assert.deepEqual(errors, ["incomplete pump event"]);

    // No launch was reported for it, so every later fill tries the signature again.
    broken = true;
    for (const count of [2, 3]) {
      assert.deepEqual(await fillLaunchGap({ reads: node, watcher, range: RANGE }), unfilled("delivery-failed", ["missed"]));
      assert.equal(errors.length, count);
    }
  });

  it("names both kinds of loss, oldest first, when delivery fails and evidence is missing", async () => {
    const { watcher } = watching((found) => {
      if (found.signature === "at-start") throw new Error("synthetic handler failure");
    });
    const ledger = LEDGER.map((entry) => entry.signature === "missed" ? { ...entry, logs: null } : entry);
    const result = await fillLaunchGap({ reads: new FakeNode(ledger), watcher, range: RANGE });
    assert.deepEqual(result, unfilled("delivery-failed", ["at-start", "missed"], 1));
  });

  it("covers a second drop when the oldest unfilled start is kept", async () => {
    const { watcher, delivered } = watching();
    const first = await fillLaunchGap({ reads: new FakeNode(LEDGER.slice(2)), watcher, range: RANGE });
    assert.deepEqual(first, unfilled("node-behind", []));
    assert.ok(first.status === "unfilled");

    const later = [trade("live-2", 121), launch("second-gap", 118), ...LEDGER];
    const range = { fromSlot: first.range.fromSlot, toSlot: 120 };
    assert.deepEqual(await fillLaunchGap({ reads: new FakeNode(later), watcher, range }), { status: "filled", examined: 6, launches: 4 });
    assert.deepEqual(delivered, ["at-start@100", "missed@105", "at-end@110", "second-gap@118"]);
  });
});

describe("launch gap fill: abort, concurrency and refused input", () => {
  it("reads nothing when the signal is already aborted", async () => {
    const node = new FakeNode(LEDGER);
    const result = await fillLaunchGap({ reads: node, watcher: watching().watcher, range: RANGE, signal: AbortSignal.abort() });
    assert.deepEqual(result, unfilled("aborted", []));
    assert.deepEqual([...node.pages, ...node.asked], []);
  });

  it("stops paging on abort, whether the open page resolves or rejects", async () => {
    for (const rejects of [false, true]) {
      const node = new FakeNode(LEDGER);
      const host = new AbortController();
      const reads: LaunchGapOptions["reads"] = {
        signatures: async (page) => {
          const rows = await node.signatures(page);
          if (node.pages.length === 2) {
            host.abort();
            if (rejects) throw new Error("synthetic cancelled request");
          }
          return rows;
        },
        transaction: (signature) => node.transaction(signature),
      };
      const result = await fillLaunchGap({ reads, watcher: watching().watcher, range: RANGE, limits: { pageSize: 2 }, signal: host.signal });
      assert.deepEqual(result, unfilled("aborted", rejects ? ["at-end"] : ["sell", "missed", "at-end"]));
      assert.equal(node.pages.length, 2);
      assert.deepEqual(node.asked, []);
    }
  });

  it("reports an abort on the closing page even when the range turned out empty", async () => {
    const host = new AbortController();
    const reads: LaunchGapOptions["reads"] = {
      signatures: async () => { host.abort(); return [trade("live", 111), trade("old", 99)]; },
      transaction: async () => null,
    };
    assert.deepEqual(await fillLaunchGap({ reads, watcher: watching().watcher, range: RANGE, signal: host.signal }), unfilled("aborted", []));
  });

  it("stops reading and delivers nothing when aborted during the reads", async () => {
    const node = new FakeNode(LEDGER);
    const host = new AbortController();
    const reads: LaunchGapOptions["reads"] = {
      signatures: (page) => node.signatures(page),
      transaction: (signature) => {
        if (node.asked.length === 1) host.abort();
        return node.transaction(signature);
      },
    };
    const { watcher, delivered } = watching();
    const result = await fillLaunchGap({ reads, watcher, range: RANGE, limits: { concurrency: 1 }, signal: host.signal });
    assert.deepEqual(result, unfilled("aborted", ["at-start", "sell", "missed", "at-end"]));
    assert.deepEqual(node.asked, ["at-start", "sell"]);
    assert.deepEqual(delivered, []);
  });

  it("stops delivering when a launch handler aborts, and names the rest", async () => {
    const host = new AbortController();
    const { watcher, delivered } = watching((found) => { if (found.signature === "missed") host.abort(); });
    const ledger = LEDGER.map((entry) => entry.signature === "at-start" ? { ...entry, logs: null } : entry);
    const result = await fillLaunchGap({ reads: new FakeNode(ledger), watcher, range: RANGE, signal: host.signal });
    assert.deepEqual(result, unfilled("aborted", ["at-start", "at-end"], 1));
    assert.deepEqual(delivered, ["missed@105"]);
  });

  it("keeps exactly the allowed number of reads open", async () => {
    const ledger = [...Array.from({ length: 12 }, (_, at) => trade("s" + at, 110)), trade("old", 99)];
    for (const [concurrency, expected] of [[1, 1], [3, 3], [undefined, 4], [50, 12]] as const) {
      const node = new FakeNode(ledger);
      let open = 0;
      let peak = 0;
      const reads: LaunchGapOptions["reads"] = {
        signatures: (page) => node.signatures(page),
        transaction: async (signature) => {
          open += 1;
          peak = Math.max(peak, open);
          const reply = await node.transaction(signature);
          open -= 1;
          return reply;
        },
      };
      const limits = concurrency === undefined ? {} : { concurrency };
      const result = await fillLaunchGap({ reads, watcher: watching().watcher, range: RANGE, limits });
      assert.deepEqual(result, { status: "filled", examined: 12, launches: 0 });
      assert.equal(peak, expected);
      assert.equal(new Set(node.asked).size, 12);
      assert.equal(node.asked.length, 12);
    }
  });

  it("is not moved by a host that changes its range object during the fill", async () => {
    const node = new FakeNode(LEDGER);
    const range = { ...RANGE };
    const reads: LaunchGapOptions["reads"] = {
      signatures: (page) => { range.fromSlot = 111; range.toSlot = 111; return node.signatures(page); },
      transaction: (signature) => node.transaction(signature),
    };
    const { watcher } = watching();
    assert.deepEqual(await fillLaunchGap({ reads, watcher, range }), { status: "filled", examined: 4, launches: 3 });
  });

  it("refuses slot 0, a missing cursor, a reversed range and unusable limits up front", async () => {
    const node = new FakeNode(LEDGER);
    const { watcher } = watching();
    const ranges: Array<[unknown, unknown]> = [
      [0, 110], [0, 0], [-1, 110], [null, 110], [undefined, 110], [100, null], [100.5, 110], ["100", 110],
      [Number.NaN, 110], [100, Number.POSITIVE_INFINITY], [111, 110], [100, 2 ** 53],
    ];
    for (const [fromSlot, toSlot] of ranges) {
      const range = { fromSlot, toSlot } as LaunchGapOptions["range"];
      await assert.rejects(fillLaunchGap({ reads: node, watcher, range }), /two observed slots/, String(fromSlot) + ".." + String(toSlot));
    }
    for (const name of ["pageSize", "maxPages", "maxTransactions", "concurrency"]) {
      for (const value of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "4", null]) {
        const limits = { [name]: value } as LaunchGapOptions["limits"];
        await assert.rejects(fillLaunchGap({ reads: node, watcher, range: RANGE, limits }), new RegExp("limit " + name + " must be"), name + " " + String(value));
      }
    }
    await assert.rejects(fillLaunchGap({ reads: node, watcher, range: RANGE, limits: { pageSize: 1001 } }), /must not exceed 1000/);
    assert.deepEqual([...node.pages, ...node.asked], []);

    // One single slot is a valid gap.
    const one = await fillLaunchGap({ reads: node, watcher, range: { fromSlot: 105, toSlot: 105 } });
    assert.deepEqual(one, { status: "filled", examined: 1, launches: 1 });
  });
});
