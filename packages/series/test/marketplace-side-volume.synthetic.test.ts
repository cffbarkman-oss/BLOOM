/**
 * Buy and sell volume of marketplace trades by time window.
 *
 * All trades are made up. No test opens a connection, waits, or reads a clock.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  marketplaceSideVolume,
  type MarketplaceSideFigures, type MarketplaceSideTrade, type MarketplaceSideVolumeInput, type MarketplaceSideVolumeWindow,
} from "../src/marketplace-side-volume.js";
import type { ObservedRange } from "../src/coverage-summary.js";

const SECOND = 1_000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE;
const END = Date.UTC(2026, 11, 31, 12);
const range = (startMs: number, endMs: number): ObservedRange => ({ startMs, endMs });
const LAST_HOUR = range(END - HOUR, END);
const ALL_READ: readonly ObservedRange[] = [range(END - 48 * HOUR, END)];
const SOL = "mint-of-wrapped-sol", USDC = "mint-of-usdc";

/** A finalized buy for 50 raw units of SOL, a minute before `END`. */
const trade = (id: string, more: Partial<MarketplaceSideTrade> = {}): MarketplaceSideTrade => ({
  id, blockTime: (END - MINUTE) / SECOND, side: "buy", status: "finalized",
  quoteSize: 50n, quoteMint: SOL, disputed: false, simulated: false, ...more,
});
const windowsOf = (trades: readonly MarketplaceSideTrade[], more: Partial<MarketplaceSideVolumeInput> = {}) =>
  marketplaceSideVolume({ trades, covered: ALL_READ, windows: [LAST_HOUR], quoteMint: SOL, ...more }).windows;
const hourOf = (trades: readonly MarketplaceSideTrade[], more: Partial<MarketplaceSideVolumeInput> = {}): MarketplaceSideVolumeWindow =>
  windowsOf(trades, more)[0]!;
const figures = (exact: boolean, volume: bigint | null, knownTrades: number, unknownTrades = 0): MarketplaceSideFigures =>
  ({ exact, volume, knownTrades, unknownTrades });
const NONE = figures(true, 0n, 0);

/** Every way in which the volume of a trade with a known side can be unknown. */
const UNKNOWN_VOLUMES: Readonly<Record<string, Partial<MarketplaceSideTrade>>> = {
  "no amount": { quoteSize: null },
  "no quote token": { quoteMint: null },
  "the placeholder for a quote token": { quoteMint: "unknown" },
  "stale": { status: "stale" },
};
/** Every way in which its side can be unknown. */
const UNKNOWN_SIDES: Readonly<Record<string, Partial<MarketplaceSideTrade>>> = {
  "no side": { side: "unknown" },
  "neither side nor amount": { side: "unknown", quoteSize: null },
  "two observations disagree": { disputed: true },
  "two observations disagree, and one names another token": { disputed: true, quoteMint: USDC },
};

test("buys and sells in the window sum separately", () => {
  const view = marketplaceSideVolume({
    trades: [
      trade("a", { quoteSize: 70n }), trade("b", { side: "sell", quoteSize: 9n }),
      trade("c", { quoteSize: 3n }), trade("d", { side: "sell", quoteSize: 200n }), trade("e", { side: "sell", quoteSize: 0n }),
    ],
    covered: ALL_READ, windows: [LAST_HOUR], quoteMint: SOL,
  });
  assert.deepEqual(view, {
    quoteMint: SOL,
    windows: [{
      ...LAST_HOUR, buys: figures(true, 73n, 2), sells: figures(true, 209n, 3),
      unknownTrades: 0, otherQuoteTrades: 0, unfinalizedTrades: 0, simulatedTrades: 0, missingMs: 0,
    }],
  });
});

test("one side without trades is an exact zero, and the other side does not leak into it", () => {
  assert.deepEqual([hourOf([trade("a")]).buys, hourOf([trade("a")]).sells], [figures(true, 50n, 1), NONE]);
  const sold = hourOf([trade("a", { side: "sell" })]);
  assert.deepEqual([sold.buys, sold.sells], [NONE, figures(true, 50n, 1)]);
});

test("sums stay exact far above the safe integers", () => {
  const huge = 2n ** 64n - 1n;
  const { buys, sells } = hourOf([
    trade("a", { quoteSize: huge }), trade("b", { quoteSize: huge }), trade("c", { side: "sell", quoteSize: huge }), trade("d", { side: "sell", quoteSize: 1n }),
  ]);
  assert.equal(buys.volume, 36_893_488_147_419_103_230n);
  assert.equal(sells.volume, 18_446_744_073_709_551_616n);
});

test("unknown volume is counted as unknown and not added", () => {
  for (const [what, more] of Object.entries(UNKNOWN_VOLUMES)) {
    const known = [trade("buy"), trade("sale", { side: "sell", quoteSize: 8n })];
    for (const trades of [[...known, trade("unclear", more)], [trade("unclear", more), ...known]]) {
      const { buys, sells, unknownTrades } = hourOf(trades);
      assert.deepEqual(buys, figures(false, 50n, 1, 1), what);
      assert.deepEqual(sells, figures(true, 8n, 1), what + ": the other side stays exact");
      assert.equal(unknownTrades, 1, what);
    }
    const sale = hourOf([...known, trade("unclear", { ...more, side: "sell" })]);
    assert.deepEqual([sale.buys, sale.sells], [figures(true, 50n, 1), figures(false, 8n, 1, 1)], what);
  }
});

test("a trade of unknown side is in neither sum and leaves both open", () => {
  for (const [what, more] of Object.entries(UNKNOWN_SIDES)) {
    const window = hourOf([trade("buy"), trade("unclear", more), trade("sale", { side: "sell", quoteSize: 8n })]);
    assert.deepEqual([window.buys, window.sells], [figures(false, 50n, 1), figures(false, 8n, 1)], what);
    assert.equal(window.unknownTrades, 1, what);
    assert.equal(window.otherQuoteTrades, 0, what);
  }
});

test("a side with only unknown volume is null and never zero", () => {
  for (const [what, more] of Object.entries({ ...UNKNOWN_VOLUMES, ...UNKNOWN_SIDES })) {
    const { buys, unknownTrades } = hourOf([trade("one", more), trade("two", more)]);
    assert.deepEqual([buys.exact, buys.volume, buys.knownTrades, unknownTrades], [false, null, 0, 2], what);
  }
  // A known trade for nothing does not turn "unknown" into zero.
  assert.deepEqual(hourOf([trade("free", { quoteSize: 0n }), trade("unclear", { quoteSize: null })]).buys, figures(false, null, 1, 1));
});

test("the window counts every unknown trade once", () => {
  const { buys, sells, unknownTrades } = hourOf([
    trade("a", { quoteSize: null }), trade("b", { quoteSize: null }), trade("c", { side: "sell", status: "stale" }),
    trade("d", { side: "unknown" }), trade("e", { disputed: true, status: "stale" }), trade("f"),
  ]);
  assert.deepEqual([buys.unknownTrades, sells.unknownTrades, unknownTrades], [2, 1, 5]);
});

test("a trade outside the window is excluded", () => {
  const at = (id: string, ms: number, more: Partial<MarketplaceSideTrade> = {}) => trade(id, { blockTime: ms / SECOND, ...more });
  // Each trade has its own decimal digit, so the sum tells which trades count.
  const { buys, sells } = hourOf([
    at("a second before the start", END - HOUR - SECOND, { quoteSize: 1n }),
    at("at the start", END - HOUR, { quoteSize: 10n }),
    at("a second before the end", END - SECOND, { quoteSize: 100n }),
    at("at the end", END, { quoteSize: 1_000n }),
    at("a sale long before", END - 30 * HOUR, { side: "sell", quoteSize: 10_000n }),
  ]);
  assert.deepEqual([buys, sells], [figures(true, 110n, 2), NONE]);

  // None of the counts sees it either.
  const outside = [UNKNOWN_VOLUMES, UNKNOWN_SIDES, { other: { quoteMint: USDC }, open: { status: "processed" }, fake: { simulated: true } }]
    .flatMap((group) => Object.entries(group as Readonly<Record<string, Partial<MarketplaceSideTrade>>>));
  for (const [what, more] of outside) {
    assert.deepEqual(hourOf([trade("in"), at("before", END - HOUR - SECOND, more), at("after", END, more)]), hourOf([trade("in")]), what);
  }
});

test("each window is summed by itself, in input order", () => {
  const early = trade("early", { blockTime: (END - 2 * HOUR) / SECOND, quoteSize: 7n });
  const unclear = trade("unclear", { blockTime: (END - 2 * HOUR) / SECOND, side: "sell", quoteSize: null });
  const windows = [range(END - 3 * HOUR, END), LAST_HOUR, range(END - 3 * HOUR, END - HOUR), LAST_HOUR];
  const seen = windowsOf([early, trade("late"), unclear], { windows });
  assert.deepEqual(seen.map(({ startMs, endMs }) => range(startMs, endMs)), windows);
  assert.deepEqual(seen.map(({ buys }) => buys.volume), [57n, 50n, 7n, 50n]);
  assert.deepEqual(seen.map(({ sells }) => sells), [figures(false, null, 0, 1), NONE, figures(false, null, 0, 1), NONE]);
  assert.deepEqual(windowsOf([early], { windows: [] }), []);
});

test("a window that was not read in full gives lower bounds", () => {
  const trades = [trade("buy")];
  const gaps: readonly [string, readonly ObservedRange[], number][] = [
    ["nothing was read", [], HOUR],
    ["the feed began late", [range(END - 10 * MINUTE, END)], 50 * MINUTE],
    ["the feed stopped early", [range(END - 2 * HOUR, END - 1)], 1],
    ["a gap in the middle", [range(END - 20 * MINUTE, END), range(END - HOUR, END - 21 * MINUTE)], MINUTE],
  ];
  for (const [what, covered, missingMs] of gaps) {
    const window = hourOf(trades, { covered });
    assert.deepEqual([window.buys, window.sells], [figures(false, 50n, 1), figures(false, null, 0)], what);
    assert.equal(window.missingMs, missingMs, what);
  }
  // Only the window with the gap is in doubt.
  const covered = [range(END - HOUR, END)], windows = [LAST_HOUR, range(END - 2 * HOUR, END)];
  assert.deepEqual(windowsOf([], { covered, windows }).map(({ sells }) => sells), [NONE, figures(false, null, 0)]);
});

test("a rolled-back trade counts nowhere", () => {
  const undone: readonly Partial<MarketplaceSideTrade>[] = [
    {}, { quoteSize: null }, { side: "unknown" }, { disputed: true }, { quoteMint: USDC }, { simulated: true },
  ];
  for (const more of undone) {
    assert.deepEqual(hourOf([trade("buy"), trade("undone", { ...more, status: "rolled-back" })]), hourOf([trade("buy")]));
  }
});

test("another quote token is counted apart and never added", () => {
  const others = [trade("a", { quoteMint: USDC }), trade("b", { quoteMint: USDC, side: "sell", quoteSize: null }),
    trade("c", { quoteMint: USDC, side: "unknown" }), trade("d", { quoteMint: USDC, status: "stale" }), trade("e", { quoteMint: SOL.toUpperCase() })];
  const window = hourOf([trade("buy"), ...others]);
  assert.deepEqual([window.buys, window.sells], [figures(true, 50n, 1), NONE]);
  assert.deepEqual([window.unknownTrades, window.otherQuoteTrades], [0, 5]);
  assert.equal(hourOf([trade("buy"), ...others], { quoteMint: USDC }).buys.volume, 50n);
});

test("trades that can still be undone and made-up trades are disclosed", () => {
  const window = hourOf([
    trade("a", { status: "processed", simulated: true }), trade("b", { status: "confirmed", side: "sell" }), trade("c"),
    // Neither of these is in a sum.
    trade("d", { status: "processed", quoteSize: null, simulated: true }), trade("e", { status: "processed", side: "unknown", simulated: true }),
    trade("f", { status: "processed", quoteMint: USDC, simulated: true }),
  ]);
  assert.equal(window.buys.volume, 100n);
  assert.equal(window.unfinalizedTrades, 2);
  assert.equal(window.simulatedTrades, 3);
});

test("the order of the input does not matter, and nothing in it changes", () => {
  const trades = [trade("a", { quoteSize: 1n }), trade("b", { side: "sell", quoteSize: null }), trade("c", { side: "sell", quoteSize: 4n }), trade("d", { side: "unknown" })];
  const covered = [range(END - 30 * MINUTE, END), range(END - 2 * HOUR, END - 20 * MINUTE)];
  const before = structuredClone({ trades, covered });
  const seen = hourOf(trades, { covered });
  assert.equal(seen.missingMs, 0);
  assert.deepEqual(hourOf([...trades].reverse(), { covered: [...covered].reverse() }), seen);
  assert.deepEqual({ trades, covered }, before);
});

test("random trades agree with a count from the definition", () => {
  // A small generator with a fixed start, so each run tests the same cases.
  let state = 7;
  const roll = (sides: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fff_ffff;
    return (state >>> 8) % sides;
  };
  const pick = <T>(from: readonly T[]): T => from[roll(from.length)]!;
  let exact = 0, open = 0;
  for (let run = 0; run < 400; run += 1) {
    const trades = Array.from({ length: roll(8) }, (_, at) => trade("t" + at, {
      blockTime: END / SECOND - roll(20), side: pick(["buy", "buy", "sell", "sell", "unknown"]),
      status: pick(["processed", "confirmed", "finalized", "finalized", "stale", "rolled-back"]),
      quoteSize: pick([null, 0n, 1n, 2n ** 70n, 5n, 6n]), quoteMint: pick([SOL, SOL, SOL, USDC, null]), disputed: roll(8) === 0,
    }));
    const from = END - (1 + roll(20)) * SECOND, window = range(from, from + (1 + roll(10)) * SECOND);
    const seen = hourOf(trades, { windows: [window], covered: [range(0, 2 * END)] });
    const inside = trades.filter(({ blockTime, status }) =>
      status !== "rolled-back" && blockTime * SECOND >= window.startMs && blockTime * SECOND < window.endMs);
    const ours = inside.filter(({ disputed, quoteMint }) => disputed || quoteMint !== USDC);
    const unsided = ours.filter(({ disputed, side }) => disputed || side === "unknown");
    assert.equal(seen.otherQuoteTrades, inside.length - ours.length);
    for (const [name, side] of [["buys", "buy"], ["sells", "sell"]] as const) {
      const mine = ours.filter((one) => one.side === side && !unsided.includes(one));
      const sizes = mine.flatMap(({ status, quoteMint, quoteSize }) =>
        status === "stale" || quoteMint === null || quoteSize === null ? [] : [quoteSize]);
      const volume = sizes.reduce((total, size) => total + size, 0n), whole = unsided.length === 0 && sizes.length === mine.length;
      assert.deepEqual(seen[name], figures(whole, !whole && volume === 0n ? null : volume, sizes.length, mine.length - sizes.length));
      if (whole) exact += 1; else open += 1;
    }
    assert.equal(seen.unknownTrades, unsided.length + seen.buys.unknownTrades + seen.sells.unknownTrades);
  }
  assert.ok(exact > 100 && open > 100, "both kinds of answer were tested");
});

test("a repeated trade is refused, because it would count twice", () => {
  assert.throws(() => hourOf([trade("a"), trade("b"), trade("a", { side: "sell" })]), /^RangeError: trade 2 repeats the id/);
  // A copy that counts nowhere is refused as well: one of the two is wrong.
  assert.throws(() => hourOf([trade("a", { status: "rolled-back" }), trade("a")]), /trade 1 repeats the id/);
  const ids = ["__proto__", "constructor", "toString", "0"];
  assert.equal(hourOf(ids.map((id) => trade(id))).buys.knownTrades, ids.length, "names of object parts are only ids");
  for (const id of ids) assert.throws(() => hourOf([trade(id), trade(id)]), /trade 1 repeats the id/, id);
});

test("malformed input is refused and never skipped", () => {
  const without = (name: keyof MarketplaceSideTrade) => Object.fromEntries(Object.entries(trade("t")).filter(([field]) => field !== name));
  const malformed: readonly [unknown, RegExp][] = [
    [null, /must be an object/], ["trade", /must be an object/],
    [trade(""), /needs an id/], [{ ...trade("t"), id: 7 }, /needs an id/],
    [trade("t", { blockTime: 0 }), /blockTime/], [trade("t", { blockTime: 1.5 }), /blockTime/], [trade("t", { blockTime: Number.NaN }), /blockTime/],
    [trade("t", { blockTime: END }), /blockTime must be whole Unix seconds/], [without("blockTime"), /blockTime/],
    [{ ...trade("t"), side: "BUY" }, /side/], [{ ...trade("t"), side: null }, /side/], [without("side"), /side/],
    [{ ...trade("t"), status: "rooted" }, /status/], [{ ...trade("t"), status: "toString" }, /status/], [without("status"), /status/],
    [{ ...trade("t"), quoteSize: 50 }, /quoteSize must be a bigint/], [{ ...trade("t"), quoteSize: "50" }, /quoteSize must be a bigint/],
    [without("quoteSize"), /quoteSize/], [trade("t", { quoteSize: -1n }), /quoteSize must not be negative/],
    [trade("t", { quoteMint: "" }), /quoteMint/], [without("quoteMint"), /quoteMint/],
    [without("disputed"), /disputed/], [{ ...trade("t"), disputed: "false" }, /disputed/], [without("simulated"), /simulated/],
    // What counts nowhere is checked too.
    [{ ...trade("t", { status: "rolled-back" }), quoteSize: -1n }, /quoteSize/],
  ];
  for (const [one, message] of malformed) {
    assert.throws(() => hourOf([trade("fine"), one as MarketplaceSideTrade]), (error: unknown) => {
      assert.ok(error instanceof TypeError || error instanceof RangeError);
      assert.match(error.message, message);
      return error.message.startsWith("trade 1 ");
    });
  }

  const call = (more: object) => () => hourOf([], more);
  const sparse: unknown[] = [trade("fine")];
  sparse[2] = trade("t");
  assert.throws(call({ trades: sparse }), /trades 1 is a hole/);
  for (const name of ["trades", "covered", "windows"]) {
    for (const value of [undefined, null, { length: 0 }]) assert.throws(call({ [name]: value }), new RegExp(name + " must be an array"));
  }
  const ranges = [null, {}, range(5, 5), range(6, 5), range(-1, 5), range(0, 5.5), range(0, Number.POSITIVE_INFINITY), { startMs: "0", endMs: 5 }];
  for (const name of ["covered", "windows"]) {
    for (const value of ranges) assert.throws(call({ [name]: [LAST_HOUR, value] }), new RegExp(name + " 1 must be"));
  }
  for (const quoteMint of [undefined, null, "", "unknown", 7]) assert.throws(call({ quoteMint }), /quoteMint must name the token/);
  assert.throws(() => marketplaceSideVolume(null as unknown as MarketplaceSideVolumeInput), /input must be an object/);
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
    [Symbol.iterator]: () => { throw new Error("iterated"); }, map: () => [], flatMap: () => [], filter: () => [], slice: () => [],
  });
  const seen = marketplaceSideVolume(once("input", {
    trades: strange([once("trade", trade("buy"))]), covered: strange(ALL_READ.map((one) => once("covered", one))),
    windows: strange([once("window", LAST_HOUR)]), quoteMint: SOL,
  }));
  assert.deepEqual(seen.windows, windowsOf([trade("buy")]));
  assert.equal(reads.length, 4 + 8 + 2 + 2);
});
