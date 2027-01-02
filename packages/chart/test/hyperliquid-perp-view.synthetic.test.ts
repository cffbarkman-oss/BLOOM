import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_BAR_SLOTS } from "../src/bar-identity.js";
import { INTERVAL_SECONDS, type Interval } from "../src/candles.js";
import * as view from "../src/hyperliquid-perp-view.js";
import * as entry from "../src/index.js";
import {
  perpBookView,
  perpCandleSlots,
  perpMarkView,
  type PerpBookInput,
  type PerpBookLevel,
  type PerpMarkInput,
  type PerpUnknownReason,
} from "../src/hyperliquid-perp-view.js";

// Synthetic values in the shape of the public API. No test opens a connection or uses a clock itself.
const HOUR = 3_600;
const START = 1_800_000_000;
const at = (bucket: number): number => START + bucket * HOUR;

/** A `candleSnapshot` entry, with the venue's field names and in its field order. */
const candle = (bucket: number, more: object = {}) => ({
  t: at(bucket) * 1000, T: at(bucket + 1) * 1000 - 1, s: "BTC", i: "1h",
  o: "48291.0", c: "48305.0", h: "48308.5", l: "48290.0", v: "1.90341", n: 41, ...more,
});
/** What the venue sends for a quiet interval between two trades. */
const filler = (bucket: number, price = "48305.0") =>
  candle(bucket, { o: price, c: price, h: price, l: price, v: "0.0", n: 0 });
/** The window shows `count` buckets. The last one has just begun. */
const window = (count: number, more: object = {}) =>
  ({ coin: "BTC", interval: "1h" as Interval, from: START, asOf: at(count - 1), ...more });
const observed = {
  status: "observed", open: "48291.0", high: "48308.5", low: "48290.0", close: "48305.0", volume: "1.90341", trades: 41,
};

/** The clock of the caller, shortly after the mark and the book below. */
const NOW = 1_800_000_000_500;
const level = (price: string, size = "1.5", orders = 1): PerpBookLevel => ({ price, size, orders });
const book = (bids: unknown, asks: unknown, more: object = {}) =>
  ({ state: "observed", coin: "BTC", venueTimeMs: 1_800_000_000_123, bids, asks, ...more }) as PerpBookInput;
const mark = (price: unknown, more: object = {}) =>
  ({ state: "observed", coin: "BTC", price, receivedAtMs: 1_800_000_000_456, ...more }) as PerpMarkInput;
// The compiler rejects this object unless it holds every reason.
const REASONS = Object.keys({
  empty: 0, missing: 0, stale: 0, "clock-skew": 0, delisted: 0, "not-listed": 0,
  "not-followed": 0, "no-snapshot": 0, refused: 0,
} satisfies Record<PerpUnknownReason, 0>) as PerpUnknownReason[];

/** Not a plain decimal string above zero, though several convert to a number. */
const NOT_A_PRICE = [
  48291, 0, null, undefined, true, [], ["1.0"], {}, "", " ", "0", "0.0", "1e5", "-1.0", "+1.0", " 1.0", "1.0\n", "1.",
  ".5", ".", "01.0", "1,000.0", "0x10", "1.0.0", "NaN", "Infinity", "\u0661.0",
];

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(deepFreeze);
  return value;
}

test("a normal series keeps every digit of the venue", () => {
  const slots = perpCandleSlots([
    candle(0),
    candle(1, { o: "0.003750", c: "0.0037540", h: "0.0037541", l: "0.00375", v: "491.0", n: 1 }),
    candle(2, { o: "123456789012345678.10", c: "123456789012345678.10", h: "123456789012345678.10", l: "1", v: "2" }),
  ], window(3));
  assert.deepEqual(slots, [
    { time: at(0), bar: "closed", ...observed },
    {
      time: at(1), bar: "closed", status: "observed",
      open: "0.003750", high: "0.0037541", low: "0.00375", close: "0.0037540", volume: "491.0", trades: 1,
    },
    {
      time: at(2), bar: "forming", status: "observed", open: "123456789012345678.10", high: "123456789012345678.10",
      low: "1", close: "123456789012345678.10", volume: "2", trades: 41,
    },
  ]);
});

test("prices with different trailing zeros are equal", () => {
  for (const [low, high] of [["7.5", "7.50"], ["7.50", "7.5"], ["7", "7.00"], ["7.00", "7"]] as const) {
    const flat = candle(0, { o: high, h: high, l: low, c: low });
    assert.equal(perpCandleSlots([flat], window(1))[0]?.status, "observed", low + " " + high);
  }
});

test("a missing interval stays missing at the start, middle and end", () => {
  const slots = perpCandleSlots([candle(1), candle(3)], window(6));
  assert.deepEqual(slots, [
    { time: at(0), bar: "closed", status: "missing" },
    { time: at(1), bar: "closed", ...observed },
    { time: at(2), bar: "closed", status: "missing" },
    { time: at(3), bar: "closed", ...observed },
    { time: at(4), bar: "closed", status: "missing" },
    { time: at(5), bar: "forming", status: "missing" },
  ]);
});

test("the flat filler candle of the venue shows no trades and no price", () => {
  const slots = perpCandleSlots([candle(0), filler(1), filler(2)], window(4));
  assert.deepEqual(slots, [
    { time: at(0), bar: "closed", ...observed },
    { time: at(1), bar: "closed", status: "no-trades" },
    { time: at(2), bar: "closed", status: "no-trades" },
    { time: at(3), bar: "forming", status: "missing" },
  ]);
  // The carried price is not used, so its form is not checked either.
  assert.deepEqual(perpCandleSlots([filler(0, "0.0")], window(1)),
    [{ time: at(0), bar: "forming", status: "no-trades" }]);
});

test("every mix of traded, quiet and missing buckets keeps its place", () => {
  const kinds = ["observed", "no-trades", "missing"] as const;
  for (let mix = 0; mix < 3 ** 6; mix += 1) {
    const expected = [0, 1, 2, 3, 4, 5].map((bucket) => kinds[Math.floor(mix / 3 ** bucket) % 3]!);
    const sent = expected.flatMap((kind, bucket) => kind === "missing" ? []
      : [kind === "observed" ? candle(bucket, { n: bucket + 1 }) : filler(bucket)]);
    const slots = perpCandleSlots(sent, window(6));
    assert.deepEqual(slots.map(({ time, status }) => [time, status]),
      expected.map((kind, bucket) => [at(bucket), kind]));
    slots.forEach((slot, bucket) => {
      if (slot.status === "observed") assert.equal(slot.trades, bucket + 1);
      else assert.deepEqual(Object.keys(slot), ["time", "bar", "status"]);
    });
  }
});

test("without any candle every bucket is missing", () => {
  const missing = [
    { time: at(0), bar: "closed", status: "missing" },
    { time: at(1), bar: "forming", status: "missing" },
  ];
  for (const nothing of [[], null, undefined]) assert.deepEqual(perpCandleSlots(nothing, window(2)), missing);
});

test("a bar is forming until its bucket has ended", () => {
  const bars = (asOf: number) => perpCandleSlots([candle(0), candle(1)], window(2, { asOf })).map(({ bar }) => bar);
  assert.deepEqual(bars(at(1)), ["closed", "forming"]);
  assert.deepEqual(bars(at(2) - 1), ["closed", "forming"]);
  assert.deepEqual(bars(at(2)), ["closed", "closed", "forming"]);
});

test("a candle may open two seconds after the as-of time and no later", () => {
  assert.deepEqual(perpCandleSlots([candle(0), candle(1)], window(1, { asOf: at(1) - 2 })), [
    { time: at(0), bar: "forming", ...observed },
    { time: at(1), bar: "forming", ...observed },
  ]);
  assert.throws(() => perpCandleSlots([candle(0), candle(1)], window(1, { asOf: at(1) - 3 })), /after the as-of time/);
  // Milliseconds passed as seconds would make a window that runs far into the future.
  assert.throws(() => perpCandleSlots([candle(0)], window(1, { asOf: START * 1000 })), /exceeds 10000 slots/);
});

test("candles before the window are left out but still checked", () => {
  const more = { from: at(2) };
  assert.deepEqual(perpCandleSlots([candle(0), candle(1), candle(2)], window(3, more)),
    [{ time: at(2), bar: "forming", ...observed }]);
  assert.throws(() => perpCandleSlots([candle(0, { o: 1 }), candle(2)], window(3, more)),
    /candle open must be a plain decimal/);
});

test("all chart intervals work and hold the slot limit", () => {
  for (const interval of Object.keys(INTERVAL_SECONDS) as Interval[]) {
    const size = INTERVAL_SECONDS[interval];
    const from = START - START % size;
    const sent = candle(0, { i: interval, t: from * 1000, T: (from + size) * 1000 - 1 });
    const slots = perpCandleSlots([sent], { coin: "BTC", interval, from, asOf: from + (MAX_BAR_SLOTS - 1) * size });
    assert.equal(slots.length, MAX_BAR_SLOTS);
    assert.deepEqual(slots[0], { time: from, bar: "closed", ...observed });
    assert.deepEqual(slots.at(-1), { time: from + (MAX_BAR_SLOTS - 1) * size, bar: "forming", status: "missing" });
    assert.throws(() => perpCandleSlots([sent], { coin: "BTC", interval, from, asOf: from + MAX_BAR_SLOTS * size }),
      /exceeds 10000 slots/);
  }
});

test("a price that is not a plain decimal above zero is refused everywhere", () => {
  for (const price of NOT_A_PRICE) {
    const label = JSON.stringify(price) ?? "undefined";
    for (const field of ["o", "h", "l", "c"]) {
      assert.throws(() => perpCandleSlots([candle(0, { [field]: price })], window(1)),
        /candle \w+ must be/, field + label);
    }
    assert.throws(() => perpMarkView("BTC", mark(price), NOW), /mark price must be/, label);
    for (const broken of [{ ...level("7.0"), price }, { ...level("7.0"), size: price }]) {
      assert.throws(() => perpBookView("BTC", book([broken], []), NOW), /bid (?:price|size) must be/, label);
      assert.throws(() => perpBookView("BTC", book([], [broken]), NOW), /ask (?:price|size) must be/, label);
    }
  }
});

test("a candle that contradicts itself is refused", () => {
  const cases: [object, RegExp][] = [
    [{ s: "ETH" }, /another coin or interval/],
    [{ s: undefined }, /another coin or interval/],
    [{ i: "1d" }, /another coin or interval/],
    [{ t: at(0) * 1000 + 1 }, /one interval/],
    [{ t: at(0) * 1000 + 60_000, T: at(1) * 1000 + 59_999 }, /one interval/],
    [{ t: at(0) }, /one interval/],
    [{ T: at(1) * 1000 }, /one interval/],
    [{ t: String(at(0) * 1000) }, /open time must be a safe integer/],
    [{ t: -HOUR * 1000 }, /open time must be a safe integer/],
    [{ n: 1.5 }, /trade count must be a safe integer/],
    [{ n: -1 }, /trade count must be a safe integer/],
    [{ n: null }, /trade count must be a safe integer/],
    [{ n: 0 }, /volume contradicts/],
    [{ v: "0.0" }, /volume contradicts/],
    [{ v: 1.90341 }, /volume must be a plain decimal/],
    [{ v: "1e3" }, /volume must be a plain decimal/],
    [{ h: "48304.9" }, /outside its range/],
    [{ l: "48291.1" }, /outside its range/],
    // As floats, the high and the close would be equal here.
    [{ h: "48305.00000000000000001", c: "48305.00000000000000002" }, /outside its range/],
    // As text, "9" sorts after "48291.0".
    [{ h: "9.0", l: "8.0" }, /outside its range/],
  ];
  for (const [change, message] of cases) {
    assert.throws(() => perpCandleSlots([candle(0, change)], window(1)), message, JSON.stringify(change));
  }
  for (const entry of [null, undefined, 0, "candle", []]) {
    assert.throws(() => perpCandleSlots([entry], window(1)), /candle (?:must be an object|is for another)/);
  }
});

test("a series with a repeated or misplaced bucket is refused", () => {
  const a = candle(0), b = candle(1), c = candle(2);
  for (const sent of [[a, a], [b, a], [a, c, b], [a, filler(0)]]) {
    assert.throws(() => perpCandleSlots(sent, window(3)), /strictly increasing/);
  }
  for (const sent of [{}, "[]", 0, false, candle(0)]) {
    assert.throws(() => perpCandleSlots(sent, window(1)), /candles must be an array/);
  }
});

test("a window that does not fit the data is refused", () => {
  const cases: [object, RegExp][] = [
    [{ from: START - 1 }, /aligned to the 1h interval/],
    [{ from: -HOUR }, /window start must be a safe integer/],
    [{ from: Number.NaN }, /window start must be a safe integer/],
    [{ asOf: START - 1 }, /as-of time must be a safe integer/],
    [{ asOf: START + 0.5 }, /as-of time must be a safe integer/],
    [{ from: 0, asOf: Number.MAX_SAFE_INTEGER }, /exceeds 10000 slots/],
    // The venue also has these two, but no chart in this package does.
    [{ interval: "3m" }, /unsupported candle interval/],
    [{ interval: "1M" }, /unsupported candle interval/],
    [{ interval: "constructor" }, /unsupported candle interval/],
    [{ interval: undefined }, /unsupported candle interval/],
  ];
  for (const [change, message] of cases) {
    assert.throws(() => perpCandleSlots([], window(1, change)), message, JSON.stringify(change));
  }
});

test("a spot, outcome or builder market never passes as a perpetual", () => {
  for (const coin of ["PURR/USDC", "@107", "#10", "xyz:XYZ100", "", "BTC ", undefined, null, ["BTC"]]) {
    const name = coin as string;
    assert.throws(() => perpCandleSlots([candle(0, { s: coin })], window(1, { coin })), /perpetual coin name/);
    assert.throws(() => perpMarkView(name, mark("1.0", { coin }), NOW), /perpetual coin name/);
    assert.throws(() => perpBookView(name, book([level("1.0")], [], { coin }), NOW), /perpetual coin name/);
  }
});

test("a mark keeps its price, and an unknown mark stays unknown", () => {
  assert.deepEqual(perpMarkView("BTC", mark("48358.0"), NOW),
    { status: "observed", price: "48358.0", receivedAtMs: 1_800_000_000_456 });
  for (const reason of REASONS) {
    // A price next to an unknown state must not leak into the view.
    const unknown = mark("48358.0", { state: "unknown", reason });
    assert.deepEqual(perpMarkView("BTC", unknown, NOW), { status: "unknown", reason });
  }
  for (const nothing of [null, undefined]) {
    assert.deepEqual(perpMarkView("BTC", nothing, NOW), { status: "unknown", reason: "missing" });
  }
});

test("an empty book is unknown", () => {
  assert.deepEqual(perpBookView("BTC", book([], []), NOW), { status: "unknown", reason: "empty" });
  for (const reason of REASONS) {
    const unknown = book([level("48358.0")], [level("48369.0")], { state: "unknown", reason });
    assert.deepEqual(perpBookView("BTC", unknown, NOW), { status: "unknown", reason });
  }
  for (const nothing of [null, undefined]) {
    assert.deepEqual(perpBookView("BTC", nothing, NOW), { status: "unknown", reason: "missing" });
  }
});

test("a book keeps its levels, and an empty side stays empty", () => {
  const bids = [level("48358.0", "0.61932"), level("48344.5", "1.24061", 3), level("9999.9", "2.0")];
  const asks = [level("48369.0", "0.61976", 2), level("100000.0", "0.00001")];
  const status = "observed", venueTimeMs = 1_800_000_000_123;
  assert.deepEqual(perpBookView("BTC", book(bids, asks), NOW), { status, venueTimeMs, bids, asks });
  assert.deepEqual(perpBookView("BTC", book(bids, []), NOW), { status, venueTimeMs, bids, asks: [] });
  assert.deepEqual(perpBookView("BTC", book([], asks), NOW), { status, venueTimeMs, bids: [], asks });
});

test("a book that is out of order or crossed is refused", () => {
  const cases: [unknown, unknown, RegExp][] = [
    [[level("7.0"), level("7.5")], [], /bids must be ordered/],
    [[level("7.0"), level("7.00")], [], /bids must be ordered/],
    [[], [level("7.5"), level("7.0")], /asks must be ordered/],
    [[], [level("10.0"), level("9.0")], /asks must be ordered/],
    // As floats, these two prices would be equal, and the order would pass.
    [[level("0.10000000000000000001"), level("0.10000000000000000002")], [], /bids must be ordered/],
    [[level("7.0")], [level("7.0")], /crossed/],
    [[level("7.1")], [level("7.0")], /crossed/],
    [[level("7.5")], [level("7.50")], /crossed/],
    [[level("7.50")], [level("7.5")], /crossed/],
    [null, [], /bids must be an array/],
    [[], undefined, /asks must be an array/],
    [[null], [], /bid level must be an object/],
    [[], [["7.0", "1.0", 1]], /ask price must be/],
    [[{ ...level("7.0"), orders: 0 }], [], /bid order count must be/],
    [[{ ...level("7.0"), orders: "1" }], [], /bid order count must be/],
  ];
  for (const [bids, asks, message] of cases) {
    assert.throws(() => perpBookView("BTC", book(bids, asks), NOW), message, JSON.stringify([bids, asks]));
  }
  const close = book([level("0.10000000000000000001")], [level("0.10000000000000000002")]);
  assert.equal(perpBookView("BTC", close, NOW).status, "observed");
});

test("a mark or book with a wrong coin, state or time is refused", () => {
  const bids = [level("7.0")];
  for (const coin of ["ETH", "btc", undefined]) {
    assert.throws(() => perpMarkView("BTC", mark("7.0", { coin }), NOW), /mark is for another coin/);
    assert.throws(() => perpMarkView("BTC", mark("7.0", { coin, state: "unknown" }), NOW), /mark is for another coin/);
    assert.throws(() => perpBookView("BTC", book(bids, [], { coin }), NOW), /book is for another coin/);
  }
  for (const state of [undefined, "stale", "OBSERVED"]) {
    assert.throws(() => perpMarkView("BTC", mark("7.0", { state }), NOW), /mark has no known state/);
    assert.throws(() => perpBookView("BTC", book(bids, [], { state }), NOW), /book has no known state/);
  }
  for (const time of [undefined, null, 0, 1.5, "1800000000000", Number.NaN]) {
    assert.throws(() => perpMarkView("BTC", mark("7.0", { receivedAtMs: time }), NOW), /mark arrival time must be/);
    assert.throws(() => perpBookView("BTC", book(bids, [], { venueTimeMs: time }), NOW), /book time must be/);
  }
});

test("a mark and a book are current for exactly ten seconds", () => {
  const madeAt = 1_800_000_000_000, bids = [level("48358.0")], asks = [level("48369.0")];
  const views = (nowMs: number) => [
    perpMarkView("BTC", mark("48358.0", { receivedAtMs: madeAt }), nowMs),
    perpBookView("BTC", book(bids, asks, { venueTimeMs: madeAt }), nowMs),
  ];
  const current = [
    { status: "observed", price: "48358.0", receivedAtMs: madeAt },
    { status: "observed", venueTimeMs: madeAt, bids, asks },
  ];
  const unknown = (reason: string) => [{ status: "unknown", reason }, { status: "unknown", reason }];
  for (const age of [0, 1, 9_999, 10_000, -1, -1_999, -2_000]) {
    assert.deepEqual(views(madeAt + age), current, "age " + age);
  }
  // The whole result is compared. So it holds no price, size or time.
  for (const age of [10_001, 60_000, Number.MAX_SAFE_INTEGER - madeAt]) {
    assert.deepEqual(views(madeAt + age), unknown("stale"), "age " + age);
  }
  // The last clock is one in seconds, passed by mistake.
  for (const nowMs of [madeAt - 2_001, madeAt - 60_000, 1, madeAt / 1000]) {
    assert.deepEqual(views(nowMs), unknown("clock-skew"), "clock " + nowMs);
  }
});

test("an old or future book without levels does not claim that nobody quotes", () => {
  const reasonAt = (nowMs: number) => perpBookView("BTC", book([], [], { venueTimeMs: START * 1000 }), nowMs);
  assert.deepEqual(reasonAt(START * 1000 + 10_000), { status: "unknown", reason: "empty" });
  assert.deepEqual(reasonAt(START * 1000 + 10_001), { status: "unknown", reason: "stale" });
  assert.deepEqual(reasonAt(START * 1000 - 2_000), { status: "unknown", reason: "empty" });
  assert.deepEqual(reasonAt(START * 1000 - 2_001), { status: "unknown", reason: "clock-skew" });
});

test("a gap of the live client passes through as it is, at any clock", () => {
  // In the shape of `HyperliquidLiveGap`. The planted figures are fresh at NOW and must stay hidden.
  for (const reason of ["no-snapshot", "not-followed", "refused", "delisted", "not-listed"]) {
    for (const nowMs of [NOW, NOW + 60_000, NOW - 60_000]) {
      const gap = { state: "unknown", coin: "BTC", reason } as const;
      const expected = { status: "unknown", reason };
      assert.deepEqual(perpMarkView("BTC", gap as PerpMarkInput, nowMs), expected);
      assert.deepEqual(perpBookView("BTC", gap as PerpBookInput, nowMs), expected);
      assert.deepEqual(perpMarkView("BTC", mark("48358.0", gap), nowMs), expected);
      assert.deepEqual(perpBookView("BTC", book([level("48358.0")], [], gap), nowMs), expected);
    }
  }
});

test("an unknown reading without a known reason is refused", () => {
  for (const reason of [undefined, null, "", "observed", "live", "STALE", "constructor", 0, ["stale"], { reason: "stale" }]) {
    const gap = { state: "unknown", reason };
    assert.throws(() => perpMarkView("BTC", mark("7.0", gap), NOW), /mark is unknown without a known reason/);
    assert.throws(() => perpBookView("BTC", book([], [], gap), NOW), /book is unknown without a known reason/);
  }
});

test("a clock that gives no usable time is refused, whatever arrived", () => {
  const clocks = [undefined, null, 0, -1, 1.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, String(NOW), BigInt(NOW), new Date(NOW)];
  for (const clock of clocks) {
    const nowMs = clock as number;
    for (const input of [mark("7.0"), mark("7.0", { state: "unknown", reason: "delisted" }), null]) {
      assert.throws(() => perpMarkView("BTC", input, nowMs), /current time must be a safe integer/);
    }
    for (const input of [book([level("7.0")], []), book([], [], { state: "unknown", reason: "missing" }), null]) {
      assert.throws(() => perpBookView("BTC", input, nowMs), /current time must be a safe integer/);
    }
  }
});

test("broken data is refused even when it is also too old", () => {
  for (const nowMs of [NOW + 60_000, NOW - 60_000]) {
    assert.throws(() => perpMarkView("BTC", mark("1e5"), nowMs), /mark price must be/);
    assert.throws(() => perpMarkView("BTC", mark("7.0", { coin: "ETH" }), nowMs), /mark is for another coin/);
    assert.throws(() => perpBookView("BTC", book([level("7.5")], [level("7.0")]), nowMs), /crossed/);
    assert.throws(() => perpBookView("BTC", book([level("7.0"), level("7.5")], []), nowMs), /bids must be ordered/);
  }
});

test("each field is read once, so an answer cannot change under the check", () => {
  const reads: string[] = [];
  /** Gives the true value once, and then one that would be shown wrongly. */
  const shifty = <T extends object>(what: string, value: T, later: object): T => {
    const seen: Record<string, number> = {};
    return new Proxy(value, {
      get(target, key) {
        const name = String(key);
        seen[name] = (seen[name] ?? 0) + 1;
        reads.push(what + "." + name);
        return Reflect.get(seen[name] > 1 && Object.hasOwn(later, key) ? later : target, key) as unknown;
      },
    });
  };
  const old = { state: "observed", receivedAtMs: 1, venueTimeMs: 1, price: "9.0", size: "9.0", orders: 9 };
  assert.deepEqual(perpMarkView("BTC", shifty("mark", mark("7.0"), old), NOW),
    { status: "observed", price: "7.0", receivedAtMs: 1_800_000_000_456 });
  assert.deepEqual(perpMarkView("BTC", shifty("gap", mark("7.0", { state: "unknown", reason: "no-snapshot" }), old), NOW),
    { status: "unknown", reason: "no-snapshot" });
  assert.deepEqual(perpBookView("BTC", shifty("book", book([shifty("bid", level("7.0"), old)], []), old), NOW),
    { status: "observed", venueTimeMs: 1_800_000_000_123, bids: [level("7.0")], asks: [] });
  assert.ok(reads.includes("mark.receivedAtMs") && reads.includes("gap.reason") && reads.includes("bid.price"));
  assert.deepEqual(reads.filter((name, index) => reads.indexOf(name) !== index), []);
});

test("the levels come from the positions of a side, not from its own iterator", () => {
  const bids = [level("7.0"), level("6.5")];
  Object.defineProperty(bids, Symbol.iterator, { value: () => [level("9.0")].values() });
  const shown = perpBookView("BTC", book(bids, []), NOW);
  assert.ok(shown.status === "observed");
  assert.deepEqual([...shown.bids], [level("7.0"), level("6.5")]);
  const holed = [level("7.0"), level("6.5"), level("6.0")];
  delete holed[1];
  assert.throws(() => perpBookView("BTC", book(holed, []), NOW), /bid level must be an object/);
});

test("the package entry exports the views", () => {
  assert.equal(entry.perpMarkView, perpMarkView);
  assert.equal(entry.perpBookView, perpBookView);
  assert.equal(entry.perpCandleSlots, perpCandleSlots);
  // The types come along too. The compiler refuses these lines otherwise.
  const shown: entry.PerpMarkView = entry.perpMarkView("BTC", mark("7.0") satisfies entry.PerpMarkInput, NOW);
  const reason: entry.PerpUnknownReason = "no-snapshot";
  assert.equal(shown.status, "observed");
  assert.deepEqual(entry.perpBookView("BTC", { state: "unknown", coin: "BTC", reason }, NOW), { status: "unknown", reason });
});

test("the module offers three views and no order control", () => {
  assert.deepEqual(Object.keys(view).sort(), ["perpBookView", "perpCandleSlots", "perpMarkView"]);
  // Anything the input carries beyond the shown fields is dropped, and only plain data comes out.
  const extra = { placeOrder: () => "sent", oid: 7, user: "someone" };
  const shown = [
    perpCandleSlots([candle(0, extra)], window(1)),
    perpMarkView("BTC", mark("7.0", extra), NOW),
    perpBookView("BTC", book([{ ...level("7.0"), ...extra }], [], extra), NOW),
  ];
  assert.deepEqual(shown, [
    [{ time: at(0), bar: "forming", ...observed }],
    { status: "observed", price: "7.0", receivedAtMs: 1_800_000_000_456 },
    { status: "observed", venueTimeMs: 1_800_000_000_123, bids: [level("7.0")], asks: [] },
  ]);
});

test("inputs are not changed and the views share nothing with them", () => {
  const candles = deepFreeze([candle(0), filler(1)]);
  const input = deepFreeze(book([level("7.0")], [level("7.5")]));
  assert.deepEqual(perpCandleSlots(candles, deepFreeze(window(2))), perpCandleSlots(candles, window(2)));
  const first = perpBookView("BTC", input, NOW);
  assert.ok(first.status === "observed" && input.state === "observed");
  assert.notEqual(first.bids[0], input.bids[0]);
  first.bids.pop();
  assert.deepEqual(perpBookView("BTC", input, NOW), { ...first, bids: [level("7.0")] });
});
