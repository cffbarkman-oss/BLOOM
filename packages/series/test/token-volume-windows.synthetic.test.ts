/**
 * Trading volume and the balance of buys and sells, through the public entry point of `@bark/series`.
 *
 * All trades are made up. No test opens a connection, waits, or reads the real clock.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { uncoveredMs } from "../src/coverage-summary.js";
import {
  TOKEN_VOLUME_WINDOWS, tokenVolumeWindows,
  type ObservedRange, type TokenVolumeFigures, type TokenVolumeInput, type TokenVolumeTrade, type TokenVolumeUpdate,
  type TokenVolumeView, type TokenVolumeWindow, type TokenVolumeWindowName,
} from "../src/index.js";

const NAMES: readonly TokenVolumeWindowName[] = ["5m", "1h", "24h"];
const SECOND = 1_000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** The feed has read to here, unless a test says otherwise. */
const END = Date.UTC(2026, 11, 30, 12);
const NOW = END + 2 * SECOND;
const MAX_AGE = 30 * SECOND;
const FULL: readonly ObservedRange[] = [{ startMs: END - 2 * DAY, endMs: END }];
const SOL = "mint-of-wrapped-sol", USDC = "mint-of-usdc";

/** A finalized buy of 5 raw units for 50, a minute before `END`. */
const trade = (id: string, more: Partial<TokenVolumeTrade> = {}): TokenVolumeTrade => ({
  kind: "trade", id, slot: 1_000, blockTime: (END - MINUTE) / SECOND, commitment: "finalized", side: "buy",
  baseSize: 5n, quoteSize: 50n, quoteMint: SOL, ...more,
});
/** Leaves fields out, as a decoder does that could not tell. */
const without = (from: TokenVolumeTrade, ...names: (keyof TokenVolumeTrade)[]): TokenVolumeTrade =>
  Object.fromEntries(Object.entries(from).filter(([name]) => !names.includes(name as keyof TokenVolumeTrade))) as unknown as TokenVolumeTrade;
const rollback = (slot: number): TokenVolumeUpdate => ({ kind: "rollback", slot });
const view = (updates: readonly TokenVolumeUpdate[], more: Partial<TokenVolumeInput> = {}): TokenVolumeView =>
  tokenVolumeWindows({ updates, covered: FULL, nowMs: NOW, maxAgeMs: MAX_AGE, ...more });

const figures = (exact: boolean, trades: number | null, base: bigint | null, quote: bigint | null): TokenVolumeFigures =>
  ({ exact, trades, base, quote });
const NONE = figures(true, 0, 0n, 0n);
const UNKNOWN = figures(false, null, null, null);
const statuses = ({ windows }: TokenVolumeView) => NAMES.map((name) => windows[name].status);
const groups = ({ total, buys, sells }: TokenVolumeWindow) => [total, buys, sells];

/** Whatever is not live must not pass for complete or show a zero. */
function assertNotLive(window: TokenVolumeWindow): void {
  assert.notEqual(window.status, "live");
  assert.equal(window.netBase, null);
  assert.equal(window.buyShareBps, null);
  for (const { exact, trades, base, quote } of groups(window)) {
    assert.equal(exact, false);
    for (const value of [trades, base, quote]) assert.ok(value === null || value > 0);
  }
}

test("a window holds its start and not its end", () => {
  // Each trade has its own decimal digit, so the sum tells which trades count.
  const at = (id: string, ms: number, baseSize: bigint) => trade(id, { blockTime: ms / SECOND, baseSize });
  const { windows } = view([
    at("at the end", END, 1n),
    at("a second before the end", END - SECOND, 10n),
    at("at the start of 5m", END - 5 * MINUTE, 100n),
    at("a second before 5m", END - 5 * MINUTE - SECOND, 1_000n),
    at("at the start of 1h", END - HOUR, 10_000n),
    at("a second before 1h", END - HOUR - SECOND, 100_000n),
    at("at the start of 24h", END - DAY, 1_000_000n),
    at("a second before 24h", END - DAY - SECOND, 10_000_000n),
  ]);
  assert.deepEqual(NAMES.map((name) => windows[name].total.base), [110n, 11_110n, 1_111_110n]);
  assert.deepEqual(NAMES.map((name) => windows[name].total.trades), [2, 4, 6]);
  for (const name of NAMES) {
    assert.equal(windows[name].endMs, END);
    assert.equal(windows[name].startMs, END - TOKEN_VOLUME_WINDOWS[name]);
    assert.equal(windows[name].status, "live");
  }
  assert.deepEqual(TOKEN_VOLUME_WINDOWS, { "5m": 5 * MINUTE, "1h": HOUR, "24h": DAY });
});

test("the total is buys and sells together, and the balance is their difference", () => {
  const { coveredToMs, windows } = view([
    trade("a", { baseSize: 7n, quoteSize: 70n }),
    trade("b", { baseSize: 2n, quoteSize: 21n, commitment: "confirmed" }),
    trade("c", { side: "sell", baseSize: 5n, quoteSize: 49n }),
    trade("d", { side: "sell", baseSize: 100n, quoteSize: 900n, blockTime: (END - 2 * HOUR) / SECOND, commitment: "processed" }),
  ]);
  assert.equal(coveredToMs, END);
  assert.deepEqual(windows["1h"], {
    startMs: END - HOUR, endMs: END, status: "live",
    total: figures(true, 3, 14n, 140n), buys: figures(true, 2, 9n, 91n), sells: figures(true, 1, 5n, 49n),
    // 9 of 14 is 6428.57 basis points.
    quoteMint: SOL, netBase: 4n, buyShareBps: 6_428,
    evidence: { missingMs: 0, disputedTrades: 0, unknownSideTrades: 0, unfinalizedTrades: 1 },
  });
  assert.equal(windows["24h"].netBase, -96n);
  assert.equal(windows["24h"].buyShareBps, 789);
  assert.equal(windows["24h"].evidence.unfinalizedTrades, 2);
});

test("volumes stay exact far above the safe integers", () => {
  const huge = 2n ** 64n - 1n;
  const { windows } = view([
    trade("a", { baseSize: huge, quoteSize: huge }), trade("b", { baseSize: huge, quoteSize: huge }),
    trade("c", { side: "sell", baseSize: 1n, quoteSize: 1n }),
  ]);
  assert.deepEqual(windows["5m"].total, figures(true, 3, 2n * huge + 1n, 2n * huge + 1n));
  assert.equal(windows["5m"].netBase, 2n * huge - 1n);
  assert.equal(windows["5m"].buyShareBps, 9_999, "a sale is never rounded away");
});

test("a trade counts once, however often it was delivered", () => {
  const sale = trade("sale", { side: "sell", baseSize: 3n, quoteSize: 30n });
  const once = view([trade("buy"), sale]);
  assert.equal(once.windows["5m"].total.base, 8n);
  const early = { slot: 990, blockTime: (END - 2 * MINUTE) / SECOND, baseSize: 999n };
  const repeats: Readonly<Record<string, readonly TokenVolumeUpdate[]>> = {
    "sent again": [trade("buy"), trade("buy"), sale, trade("buy"), sale],
    "in another order": [sale, trade("buy"), sale],
    "each commitment in turn": [trade("buy", { commitment: "processed" }), trade("buy", { commitment: "confirmed" }), trade("buy"), sale],
    "an old copy comes last": [trade("buy"), sale, trade("buy", { commitment: "processed" }), trade("buy", { commitment: "confirmed" })],
    "a weaker copy from another block": [trade("buy", { ...early, commitment: "processed" }), trade("buy"), sale],
    "a weaker copy from another block comes last": [trade("buy"), sale, trade("buy", { ...early, commitment: "confirmed" })],
  };
  for (const [what, updates] of Object.entries(repeats)) assert.deepEqual(view(updates), once, what);

  // Until one of two blocks is confirmed, the newer one stands for the trade.
  const newer = trade("buy", { commitment: "processed" }), older = trade("buy", { ...early, commitment: "processed" });
  for (const updates of [[older, newer], [newer, older]]) {
    assert.deepEqual(view(updates).windows["5m"].total, figures(true, 1, 5n, 50n));
  }
  // Two trades of one transaction have ids of their own.
  assert.equal(view([trade("tx:0"), trade("tx:1")]).windows["5m"].total.trades, 2);
});

test("a rolled-back trade does not count", () => {
  const seen = (id: string, slot: number, commitment: TokenVolumeTrade["commitment"], more: Partial<TokenVolumeTrade> = {}) =>
    trade(id, { slot, commitment, ...more });
  const counted = (updates: readonly TokenVolumeUpdate[]) => {
    const { total, status } = view(updates).windows["5m"];
    assert.equal(status, "live");
    return total.trades;
  };
  const stays = seen("stays", 100, "processed");
  for (const level of ["processed", "confirmed"] as const) {
    assert.deepEqual(view([stays, seen("goes", 101, level), rollback(100)]), view([stays]), level);
  }
  assert.deepEqual(view([seen("goes", 101, "processed"), rollback(100)]).windows["5m"].total, NONE);
  assert.equal(counted([seen("final", 101, "finalized"), rollback(100)]), 1, "finalized is final");
  assert.equal(counted([rollback(100), seen("new fork", 101, "processed")]), 1, "delivered after the rollback");
  assert.equal(counted([rollback(90), seen("goes", 101, "processed"), rollback(100), rollback(200)]), 0, "the lowest later slot decides");

  const gone = [seen("trade", 105, "processed"), rollback(100)];
  assert.equal(counted([...gone, seen("trade", 105, "processed")]), 0, "a late copy from the abandoned block");
  assert.equal(counted([seen("trade", 105, "confirmed"), rollback(100), seen("trade", 105, "processed")]), 0);
  assert.equal(counted([seen("trade", 105, "confirmed"), rollback(100), seen("trade", 105, "confirmed")]), 0);
  const twice = [seen("trade", 105, "processed"), seen("trade", 105, "confirmed"), rollback(100)];
  assert.equal(counted([...twice, seen("trade", 105, "confirmed")]), 0, "the strongest abandoned copy decides");
  assert.equal(counted([...gone, seen("trade", 105, "confirmed")]), 1, "the block was confirmed after all");
  assert.equal(counted([...gone, seen("trade", 105, "processed"), seen("trade", 105, "finalized")]), 1);
  assert.equal(counted([...gone, seen("trade", 107, "processed")]), 1, "it landed in another block");
  assert.equal(counted([...gone, seen("trade", 107, "processed"), rollback(106)]), 0, "and that one was abandoned too");
  // The abandoned block had other amounts, and nothing of them is left behind.
  const landed = view([seen("trade", 105, "confirmed", { baseSize: 900n }), rollback(100), seen("trade", 107, "processed")]);
  assert.deepEqual(landed.windows["5m"].total, figures(true, 1, 5n, 50n));
});

test("a fully covered window without trades is zero, and an uncovered one is unknown", () => {
  const quiet = view([]);
  for (const name of NAMES) {
    assert.deepEqual(quiet.windows[name], {
      startMs: END - TOKEN_VOLUME_WINDOWS[name], endMs: END, status: "live", total: NONE, buys: NONE, sells: NONE,
      quoteMint: null, netBase: 0n, buyShareBps: null,
      evidence: { missingMs: 0, disputedTrades: 0, unknownSideTrades: 0, unfinalizedTrades: 0 },
    });
  }

  const unwatched = view([], { covered: [] });
  assert.equal(unwatched.coveredToMs, null);
  for (const name of NAMES) {
    const window = unwatched.windows[name];
    assert.equal(window.status, "unknown");
    assert.equal(window.endMs, NOW);
    assert.deepEqual(groups(window), [UNKNOWN, UNKNOWN, UNKNOWN]);
    assert.equal(window.evidence.missingMs, TOKEN_VOLUME_WINDOWS[name]);
    assertNotLive(window);
  }

  // Both in one view: the feed stopped ten minutes ago.
  const { windows } = view([], { nowMs: END + 10 * MINUTE });
  assert.deepEqual(NAMES.map((name) => windows[name].status), ["unknown", "stale", "stale"]);
  for (const name of NAMES) assert.deepEqual(groups(windows[name]), [UNKNOWN, UNKNOWN, UNKNOWN]);
});

test("a feed that stopped is stale", () => {
  const updates = [trade("buy"), trade("sale", { side: "sell", blockTime: (END - 30 * MINUTE) / SECOND })];
  assert.deepEqual(statuses(view(updates, { nowMs: END + MAX_AGE })), ["live", "live", "live"], "at the limit");
  assert.deepEqual(statuses(view(updates, { nowMs: END + MAX_AGE + 1 })), ["stale", "stale", "stale"]);

  // Two minutes later, the windows have moved on with the clock, and those two minutes are missing.
  const later = END + 2 * MINUTE, { coveredToMs, windows } = view(updates, { nowMs: later });
  assert.equal(coveredToMs, END);
  assert.deepEqual(windows["5m"].total, figures(false, 1, 5n, 50n));
  assert.deepEqual(windows["5m"].sells, UNKNOWN, "no sale was seen, and that is not zero");
  assert.deepEqual(windows["1h"].sells, figures(false, 1, 5n, 50n));
  for (const name of NAMES) {
    assert.equal(windows[name].endMs, later);
    assert.equal(windows[name].evidence.missingMs, 2 * MINUTE);
    assertNotLive(windows[name]);
  }
  // Once the trade is over five minutes old, the shortest window does not show it any more.
  assert.deepEqual(view(updates, { nowMs: END + 6 * MINUTE }).windows["5m"].total, UNKNOWN);
});

test("a clock that is far behind the feed proves nothing", () => {
  assert.deepEqual(statuses(view([trade("buy")], { nowMs: END - MAX_AGE })), ["live", "live", "live"]);
  const { windows } = view([trade("buy")], { nowMs: END - MAX_AGE - 1 });
  for (const name of NAMES) {
    assert.equal(windows[name].status, "stale");
    assert.deepEqual(windows[name].total, figures(false, 1, 5n, 50n));
    assertNotLive(windows[name]);
  }
});

test("a window that was read only in part is partial, and its sums are lower bounds", () => {
  const late = view([trade("buy")], { covered: [{ startMs: END - 20 * MINUTE, endMs: END }] });
  assert.deepEqual(statuses(late), ["live", "partial", "partial"]);
  assert.deepEqual(late.windows["5m"].total, figures(true, 1, 5n, 50n));
  assert.deepEqual(late.windows["1h"].total, figures(false, 1, 5n, 50n));
  assert.equal(late.windows["1h"].evidence.missingMs, 40 * MINUTE);

  // One missing second is enough. What was seen inside a gap still counts.
  const gap = END - 10 * MINUTE;
  const covered = [{ startMs: gap + SECOND, endMs: END }, { startMs: END - 2 * DAY, endMs: gap }];
  const torn = view([trade("in the gap", { blockTime: gap / SECOND, side: "sell" })], { covered });
  assert.deepEqual(statuses(torn), ["live", "partial", "partial"]);
  assert.deepEqual(torn.windows["5m"].total, NONE);
  assert.equal(torn.windows["1h"].evidence.missingMs, SECOND);
  assert.deepEqual(groups(torn.windows["1h"]), [figures(false, 1, 5n, 50n), UNKNOWN, figures(false, 1, 5n, 50n)]);
  assert.deepEqual(groups(view([], { covered }).windows["1h"]), [UNKNOWN, UNKNOWN, UNKNOWN]);

  // Trades alone do not prove that there were no others.
  const unproven = view([trade("buy", { blockTime: (NOW - MINUTE) / SECOND })], { covered: [] });
  assert.deepEqual(statuses(unproven), ["partial", "partial", "partial"]);
  assert.deepEqual(unproven.windows["5m"].buys, figures(false, 1, 5n, 50n));

  for (const name of ["1h", "24h"] as const) for (const { windows } of [late, torn, unproven]) assertNotLive(windows[name]);
});

test("the covered time may overlap and come in any order", () => {
  const range = (from: number, to: number): ObservedRange => ({ startMs: from, endMs: to });
  assert.equal(uncoveredMs([], range(10, 30)), 20);
  assert.equal(uncoveredMs([range(0, 10), range(30, 40)], range(10, 30)), 20, "ranges that only touch it");
  assert.equal(uncoveredMs([range(0, 5), range(40, 50)], range(10, 30)), 20, "ranges far away");
  assert.equal(uncoveredMs([range(0, 40)], range(10, 30)), 0);
  assert.equal(uncoveredMs([range(20, 25), range(10, 20), range(12, 15), range(5, 11)], range(10, 30)), 5);
  assert.equal(uncoveredMs([range(28, 50), range(11, 13), range(12, 20)], range(10, 30)), 9);
  assert.equal(uncoveredMs([range(12, 14), range(11, 29)], range(10, 30)), 2);
  assert.equal(uncoveredMs([range(5, 20)], range(-10, 20)), 15);

  const parts = [range(END - HOUR, END), range(END - 3 * DAY, END - 20 * HOUR), range(END - 21 * HOUR, END - 30 * MINUTE)];
  const before = structuredClone(parts);
  assert.deepEqual(view([trade("buy")], { covered: parts }), view([trade("buy")]));
  assert.deepEqual(parts, before, "the input stays as it was");
});

test("copies that contradict each other are left out, and the window says so", () => {
  const contradictions: Readonly<Record<string, Partial<TokenVolumeTrade>>> = {
    amount: { baseSize: 6n }, "quote amount": { quoteSize: 51n }, "quote mint": { quoteMint: USDC },
    side: { side: "sell" }, block: { slot: 1_001 }, time: { blockTime: (END - 2 * MINUTE) / SECOND },
  };
  for (const [what, more] of Object.entries(contradictions)) {
    const one = trade("disputed"), other = trade("disputed", more), sale = trade("sale", { side: "sell", baseSize: 2n });
    for (const updates of [[one, other, sale], [other, one, sale, one]]) {
      const { windows } = view(updates);
      for (const name of NAMES) {
        const window = windows[name];
        assert.equal(window.status, "partial", what);
        assert.equal(window.evidence.disputedTrades, 1, what);
        assert.deepEqual(groups(window), [figures(false, 1, 2n, 50n), UNKNOWN, figures(false, 1, 2n, 50n)], what);
        assertNotLive(window);
      }
    }
  }

  // A stronger copy settles it.
  const [one, other] = [trade("t", { commitment: "confirmed" }), trade("t", { commitment: "confirmed", baseSize: 6n })];
  assert.deepEqual(view([one, trade("t"), other]), view([trade("t")]));

  // Only the windows that one of the copies falls into are in doubt.
  const old = trade("t", { blockTime: (END - 2 * HOUR) / SECOND });
  assert.deepEqual(statuses(view([old, { ...old, baseSize: 6n }])), ["live", "live", "partial"]);
  assert.deepEqual(statuses(view([old, trade("t")])), ["partial", "partial", "partial"]);
  const next = trade("t", { blockTime: END / SECOND });
  for (const updates of [[next, trade("t")], [trade("t"), next]]) {
    assert.deepEqual(statuses(view(updates)), ["partial", "partial", "partial"], "one copy lies after the end");
  }
});

test("a copy may know what another one does not", () => {
  const whole = trade("t", { side: "sell" }), bare = without(whole, "side", "quoteSize", "quoteMint");
  assert.deepEqual(view([bare, whole]), view([whole]));
  assert.deepEqual(view([whole, bare]), view([whole]));
  assert.deepEqual(view([without(whole, "side"), bare, without(whole, "quoteSize", "quoteMint")]), view([whole]));
});

test("a trade of unknown side counts in the total only, and leaves no balance", () => {
  const window = view([trade("buy"), without(trade("unclear", { baseSize: 9n, quoteSize: 90n }), "side")]).windows["5m"];
  assert.equal(window.status, "live");
  assert.deepEqual(groups(window), [figures(true, 2, 14n, 140n), figures(false, 1, 5n, 50n), UNKNOWN]);
  assert.equal(window.evidence.unknownSideTrades, 1);
  assert.equal(window.netBase, null);
  assert.equal(window.buyShareBps, null);
});

test("quote volume needs one known mint for all trades", () => {
  const buy = trade("buy"), other = trade("other");
  const unknowns = {
    "another mint": trade("other", { quoteMint: USDC }), "no mint": without(other, "quoteMint"),
    "the placeholder": trade("other", { quoteMint: "unknown" }), "no amount": without(other, "quoteSize"),
  };
  for (const [what, second] of Object.entries(unknowns)) {
    for (const updates of [[buy, second], [second, buy]]) {
      const { status, total, buys, sells, quoteMint } = view(updates).windows["5m"];
      assert.equal(status, "live", what);
      assert.deepEqual([total, buys, sells], [figures(true, 2, 10n, null), figures(true, 2, 10n, null), figures(true, 0, 0n, null)], what);
      assert.equal(quoteMint, null, what);
    }
  }
  const placeholder = trade("a", { quoteMint: "unknown" });
  assert.equal(view([placeholder, { ...placeholder, id: "b" }]).windows["5m"].total.quote, null, "two unknown mints are not the same");
  // A trade outside the window has no say in it.
  const old = trade("old", { quoteMint: USDC, blockTime: (END - 2 * HOUR) / SECOND });
  const { windows } = view([old, buy]);
  assert.deepEqual(NAMES.map((name) => windows[name].quoteMint), [SOL, SOL, null]);
});

test("malformed input is refused and never skipped", () => {
  const bad = (updates: unknown, more: object = {}) => () => view(updates as TokenVolumeUpdate[], more);
  const updates: readonly [unknown, RegExp][] = [
    [null, /update 1 must be an object/], ["trade", /update 1 must be an object/],
    [{ ...trade("t"), kind: "swap" }, /must be a trade or a rollback/],
    [{ kind: "rollback" }, /slot/], [rollback(-1), /slot/], [rollback(Number.NaN), /slot/],
    [trade(""), /needs an id/], [trade("t", { slot: 1.5 }), /slot/],
    [trade("t", { blockTime: 0 }), /blockTime/], [trade("t", { blockTime: Number.NaN }), /blockTime/],
    [trade("t", { blockTime: END }), /in the future/],
    [trade("t", { blockTime: (NOW + DAY) / SECOND + 1 }), /in the future/],
    [{ ...trade("t"), commitment: "rooted" }, /commitment/], [{ ...trade("t"), commitment: "toString" }, /commitment/],
    [without(trade("t"), "commitment"), /commitment/],
    [{ ...trade("t"), side: "BUY" }, /side/], [{ ...trade("t"), side: null }, /side/],
    [{ ...trade("t"), baseSize: 5 }, /baseSize must be a bigint/], [without(trade("t"), "baseSize"), /baseSize/],
    [trade("t", { baseSize: -1n }), /baseSize must not be negative/],
    [{ ...trade("t"), quoteSize: "50" }, /quoteSize must be a bigint/], [trade("t", { quoteSize: -1n }), /quoteSize/],
    [{ ...trade("t"), quoteMint: "" }, /quoteMint/], [{ ...trade("t"), quoteMint: 7 }, /quoteMint/],
  ];
  for (const [update, message] of updates) {
    assert.throws(bad([trade("fine"), update]), (error: unknown) => {
      assert.ok(error instanceof TypeError || error instanceof RangeError);
      assert.match(error.message, message);
      return error.message.includes("update 1 ");
    });
  }
  const sparse: unknown[] = [trade("fine")];
  sparse[2] = trade("t");
  assert.throws(bad(sparse), /updates 1 is a hole/);
  assert.throws(bad({ length: 0 }), /updates must be an array/);

  const ranges: readonly unknown[] = [
    null, {}, { startMs: 5, endMs: 5 }, { startMs: 6, endMs: 5 }, { startMs: -1, endMs: 5 }, { startMs: 0, endMs: 5.5 },
    { startMs: 0, endMs: Number.POSITIVE_INFINITY }, { startMs: "0", endMs: 5 },
  ];
  for (const range of ranges) assert.throws(bad([], { covered: [...FULL, range] }), /covered 1 must be/);
  assert.throws(bad([], { covered: undefined }), /covered must be an array/);
  for (const nowMs of [0, -1, 1.5, Number.NaN, undefined]) assert.throws(bad([], { nowMs }), /nowMs/);
  for (const maxAgeMs of [0, -1, Number.POSITIVE_INFINITY, undefined]) assert.throws(bad([], { maxAgeMs }), /maxAgeMs/);
  assert.throws(() => tokenVolumeWindows(null as unknown as TokenVolumeInput), /input must be an object/);
});

test("every field is read once, and an array only by position", () => {
  const reads: string[] = [];
  /** Answers with the value first, and with something else after that. */
  const once = <T extends object>(name: string, from: T): T => {
    const answers: object = {};
    for (const [field, value] of Object.entries(from)) {
      const what = name + "." + field;
      Object.defineProperty(answers, field, { get: () => reads.includes(what) ? "changed" : (reads.push(what), value) });
    }
    return answers as T;
  };
  const strange = <T>(from: readonly T[]): T[] => Object.assign([...from], {
    [Symbol.iterator]: () => { throw new Error("iterated"); }, map: () => [], filter: () => [], slice: () => [],
  });
  const updates = strange<TokenVolumeUpdate>([once("trade", trade("buy")), once("rollback", rollback(5))]);
  const covered = strange(FULL.map((range) => once("range", range)));
  const seen = tokenVolumeWindows(once("input", { updates, covered, nowMs: NOW, maxAgeMs: MAX_AGE }));
  assert.deepEqual(seen, view([trade("buy")]));
  assert.equal(reads.length, 9 + 2 + 2 + 4);
});

test("ids that name parts of an object are only ids", () => {
  const ids = ["__proto__", "constructor", "toString", "0"];
  const twice = [...ids, ...ids].map((id) => trade(id, { commitment: "processed" }));
  assert.equal(view(twice).windows["5m"].total.trades, ids.length);
  assert.deepEqual(view([...twice, rollback(1)]).windows["5m"].total, NONE);
  const plain: Readonly<Record<number, unknown>> = {};
  assert.equal(plain[1_000], undefined, "no slot was written to the prototype of all objects");
});

/** A small generator with a fixed start, so each run tests the same cases. */
function dice(seed: number): (sides: number) => number {
  let state = seed;
  return (sides) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fff_ffff;
    return (state >>> 8) % sides;
  };
}

test("random deliveries give the same answer as following the feed step by step", () => {
  const levels = ["processed", "confirmed", "finalized"] as const;
  let rolledBack = 0, disputes = 0;
  for (let seed = 1; seed <= 400; seed += 1) {
    const roll = dice(seed);
    const updates: TokenVolumeUpdate[] = Array.from({ length: 5 + roll(30) }, () => {
      if (roll(5) === 0) return rollback(100 + roll(20));
      const number = roll(6), slot = 100 + roll(20);
      // The amounts and the time follow from the block, as on a chain.
      return trade("t" + number, {
        slot, commitment: levels[roll(3)]!, side: number % 2 === 0 ? "buy" : "sell",
        blockTime: END / SECOND - (120 - slot) * 40, baseSize: BigInt(slot * 10 + number), quoteSize: BigInt(slot),
      });
    });

    // Follow the feed: hold every copy, and drop the abandoned ones at each rollback.
    let held: TokenVolumeTrade[] = [];
    const abandoned: TokenVolumeTrade[] = [];
    for (const update of updates) {
      if (update.kind === "trade") {
        held.push(update);
        continue;
      }
      const goes = (copy: TokenVolumeTrade) => copy.commitment !== "finalized" && copy.slot > update.slot;
      abandoned.push(...held.filter(goes));
      held = held.filter((copy) => !goes(copy));
    }
    const rank = (copy: TokenVolumeTrade) => levels.indexOf(copy.commitment);
    held = held.filter((copy) => !abandoned.some((other) =>
      other.id === copy.id && other.slot === copy.slot && rank(other) >= rank(copy)));
    rolledBack += abandoned.length;

    const counted: TokenVolumeTrade[] = [], disputed: TokenVolumeTrade[][] = [];
    for (const id of new Set(held.map((copy) => copy.id))) {
      const copies = held.filter((copy) => copy.id === id), best = Math.max(...copies.map(rank));
      const strongest = copies.filter((copy) => rank(copy) === best).sort((a, b) => b.slot - a.slot);
      if (best > 0 && strongest.some((copy) => copy.slot !== strongest[0]!.slot)) disputed.push(strongest);
      else counted.push(strongest[0]!);
    }
    disputes += disputed.length;

    const { windows } = view(updates);
    for (const name of NAMES) {
      const from = (END - TOKEN_VOLUME_WINDOWS[name]) / SECOND;
      const inside = (copy: TokenVolumeTrade) => copy.blockTime >= from && copy.blockTime < END / SECOND;
      const own = counted.filter(inside), sum = (side?: string) => own
        .filter((copy) => side === undefined || copy.side === side).reduce((total, copy) => total + copy.baseSize, 0n);
      const window = windows[name], doubts = disputed.filter((copies) => copies.some(inside)).length;
      const live = doubts === 0, shown = (value: bigint) => live || value > 0n ? value : null;
      const label = "seed " + seed + ", " + name;
      assert.equal(window.status, live ? "live" : "partial", label);
      assert.equal(window.evidence.disputedTrades, doubts, label);
      assert.deepEqual([window.total.base, window.buys.base, window.sells.base], [shown(sum()), shown(sum("buy")), shown(sum("sell"))], label);
      assert.equal(window.total.trades, live || own.length > 0 ? own.length : null, label);
      assert.equal(window.netBase, live ? sum("buy") - sum("sell") : null, label);
      assert.equal(window.evidence.unfinalizedTrades, own.filter((copy) => copy.commitment !== "finalized").length, label);
    }
  }
  assert.ok(rolledBack > 500 && disputes > 100, "the cases must contain rollbacks and disputes");
});
