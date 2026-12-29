import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_BAR_SLOTS } from "../src/bar-identity.js";
import { INTERVAL_SECONDS, type Interval } from "../src/candles.js";
import * as view from "../src/hyperliquid-perp-view.js";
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

const level = (price: string, size = "1.5", orders = 1): PerpBookLevel => ({ price, size, orders });
const book = (bids: unknown, asks: unknown, more: object = {}) =>
  ({ state: "observed", coin: "BTC", venueTimeMs: 1_800_000_000_123, bids, asks, ...more }) as PerpBookInput;
const mark = (price: unknown, more: object = {}) =>
  ({ state: "observed", coin: "BTC", price, receivedAtMs: 1_800_000_000_456, ...more }) as PerpMarkInput;
// The compiler rejects this object unless it holds every reason.
const REASONS = Object.keys({
  empty: 0, missing: 0, stale: 0, "clock-skew": 0, delisted: 0, "not-listed": 0,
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
    assert.throws(() => perpMarkView("BTC", mark(price)), /mark price must be/, label);
    for (const broken of [{ ...level("7.0"), price }, { ...level("7.0"), size: price }]) {
      assert.throws(() => perpBookView("BTC", book([broken], [])), /bid (?:price|size) must be/, label);
      assert.throws(() => perpBookView("BTC", book([], [broken])), /ask (?:price|size) must be/, label);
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
    assert.throws(() => perpMarkView(name, mark("1.0", { coin })), /perpetual coin name/);
    assert.throws(() => perpBookView(name, book([level("1.0")], [], { coin })), /perpetual coin name/);
  }
});

test("a mark keeps its price, and an unknown mark stays unknown", () => {
  assert.deepEqual(perpMarkView("BTC", mark("48358.0")),
    { status: "observed", price: "48358.0", receivedAtMs: 1_800_000_000_456 });
  for (const reason of REASONS) {
    // A price next to an unknown state must not leak into the view.
    const unknown = mark("48358.0", { state: "unknown", reason });
    assert.deepEqual(perpMarkView("BTC", unknown), { status: "unknown", reason });
  }
  for (const nothing of [null, undefined]) {
    assert.deepEqual(perpMarkView("BTC", nothing), { status: "unknown", reason: "missing" });
  }
});

test("an empty book is unknown", () => {
  assert.deepEqual(perpBookView("BTC", book([], [])), { status: "unknown", reason: "empty" });
  for (const reason of REASONS) {
    const unknown = book([level("48358.0")], [level("48369.0")], { state: "unknown", reason });
    assert.deepEqual(perpBookView("BTC", unknown), { status: "unknown", reason });
  }
  for (const nothing of [null, undefined]) {
    assert.deepEqual(perpBookView("BTC", nothing), { status: "unknown", reason: "missing" });
  }
});

test("a book keeps its levels, and an empty side stays empty", () => {
  const bids = [level("48358.0", "0.61932"), level("48344.5", "1.24061", 3), level("9999.9", "2.0")];
  const asks = [level("48369.0", "0.61976", 2), level("100000.0", "0.00001")];
  const status = "observed", venueTimeMs = 1_800_000_000_123;
  assert.deepEqual(perpBookView("BTC", book(bids, asks)), { status, venueTimeMs, bids, asks });
  assert.deepEqual(perpBookView("BTC", book(bids, [])), { status, venueTimeMs, bids, asks: [] });
  assert.deepEqual(perpBookView("BTC", book([], asks)), { status, venueTimeMs, bids: [], asks });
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
    assert.throws(() => perpBookView("BTC", book(bids, asks)), message, JSON.stringify([bids, asks]));
  }
  const close = book([level("0.10000000000000000001")], [level("0.10000000000000000002")]);
  assert.equal(perpBookView("BTC", close).status, "observed");
});

test("a mark or book with a wrong coin, state or time is refused", () => {
  const bids = [level("7.0")];
  for (const coin of ["ETH", "btc", undefined]) {
    assert.throws(() => perpMarkView("BTC", mark("7.0", { coin })), /mark is for another coin/);
    assert.throws(() => perpMarkView("BTC", mark("7.0", { coin, state: "unknown" })), /mark is for another coin/);
    assert.throws(() => perpBookView("BTC", book(bids, [], { coin })), /book is for another coin/);
  }
  for (const state of [undefined, "stale", "OBSERVED"]) {
    assert.throws(() => perpMarkView("BTC", mark("7.0", { state })), /mark has no known state/);
    assert.throws(() => perpBookView("BTC", book(bids, [], { state })), /book has no known state/);
  }
  for (const time of [undefined, null, 0, 1.5, "1800000000000", Number.NaN]) {
    assert.throws(() => perpMarkView("BTC", mark("7.0", { receivedAtMs: time })), /mark arrival time must be/);
    assert.throws(() => perpBookView("BTC", book(bids, [], { venueTimeMs: time })), /book time must be/);
  }
});

test("the module offers three views and no order control", () => {
  assert.deepEqual(Object.keys(view).sort(), ["perpBookView", "perpCandleSlots", "perpMarkView"]);
  // Anything the input carries beyond the shown fields is dropped, and only plain data comes out.
  const extra = { placeOrder: () => "sent", oid: 7, user: "someone" };
  const shown = [
    perpCandleSlots([candle(0, extra)], window(1)),
    perpMarkView("BTC", mark("7.0", extra)),
    perpBookView("BTC", book([{ ...level("7.0"), ...extra }], [], extra)),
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
  const first = perpBookView("BTC", input);
  assert.ok(first.status === "observed" && input.state === "observed");
  assert.notEqual(first.bids[0], input.bids[0]);
  first.bids.pop();
  assert.deepEqual(perpBookView("BTC", input), { ...first, bids: [level("7.0")] });
});
