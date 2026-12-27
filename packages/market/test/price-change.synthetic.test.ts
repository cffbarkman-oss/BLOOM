import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  DISPLAY_ONLY, MarketDataInputError, MarketDataSeries,
  type MarketInterval, type MarketObservation, type ObservedCandle,
} from "../src/candles.js";
import {
  MARKET_PRICE_CHANGE_WINDOW_SECONDS, marketPriceChange,
  type MarketCandleSource, type MarketPriceChangeRequest,
} from "../src/price-change.js";

const fixture = {
  synthetic: true, asset: { chain: "simulation", address: "synthetic-base" },
  quote: "synthetic-quote", otherQuote: "synthetic-quote-other",
} as const;
const H = 3_600, D = 86_400, AS_OF = 10 * D;
let nextSlot = 1;
const event = (blockTime: number, baseSize: bigint, quoteSize: bigint,
  override: Partial<MarketObservation> = {}): MarketObservation & { synthetic: true } => {
  const slot = nextSlot++;
  return { synthetic: true, id: "synthetic-event-" + slot, blockTime, slot,
    signature: "synthetic-signature-" + slot, source: "bark", transactionIndex: 0, index: 0,
    commitment: "finalized", baseSize, quoteSize, quoteMint: fixture.quote, ...override };
};
const seriesOf = (...events: MarketObservation[]) => {
  const series = new MarketDataSeries(fixture.asset);
  series.update(events);
  return series;
};
const request = (override: Partial<MarketPriceChangeRequest> = {}): MarketPriceChangeRequest =>
  ({ asset: fixture.asset, window: "24h", interval: "1h", asOf: AS_OF, ...override });
const rejects = (run: () => unknown, message: RegExp) =>
  assert.throws(run, (error: unknown) => error instanceof MarketDataInputError && message.test(error.message));

test("24h change compares the first open in the window with its last close", () => {
  const from = AS_OF - D;
  const series = seriesOf(
    event(from - 1, 1n, 100n),       // before the window: never the baseline
    event(from + 10, 2n, 4n),        // baseline open, price 2
    event(from + 20, 1n, 9n),
    event(AS_OF - 100, 1n, 1n),
    event(AS_OF - 10, 2n, 6n),       // current close, price 3
    event(AS_OF, 1n, 50n),           // at asOf: outside the half-open window
  );
  const result = marketPriceChange(series, request());
  const endpoint = (time: number, numerator: string, denominator: string) => ({
    time, until: time + H, status: "observed", priceStatus: "observed",
    price: { numerator, denominator }, quoteMint: fixture.quote, coverage: "partial",
    finality: "finalized", orderingUncertain: false,
  });
  assert.deepEqual(result, {
    asset: fixture.asset, window: "24h", interval: "1h", from, to: AS_OF,
    status: "observed", reason: null, change: { numerator: "1", denominator: "2" },
    baseline: endpoint(from, "4", "2"), current: endpoint(AS_OF - H, "6", "2"),
    quoteMint: fixture.quote, coverage: "partial", finality: "finalized", orderingUncertain: false,
    usd: "unavailable", disclosure: DISPLAY_ONLY,
  });
  assert.notEqual(result.asset, fixture.asset);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test("a one-candle window uses that candle's open and close", () => {
  const series = seriesOf(event(AS_OF - H + 5, 4n, 5n), event(AS_OF - 5, 1n, 1n));
  const hour = marketPriceChange(series, request({ window: "1h", interval: "1h" }));
  assert.equal(hour.status, "observed");
  assert.deepEqual(hour.change, { numerator: "-1", denominator: "5" });
  assert.equal(hour.baseline.time, hour.current.time);
  assert.deepEqual([hour.baseline.price, hour.current.price],
    [{ numerator: "5", denominator: "4" }, { numerator: "1", denominator: "1" }]);
  const daily = seriesOf(event(AS_OF - D + 1, 1n, 2n), event(AS_OF - 1, 1n, 7n));
  const day = marketPriceChange(daily, request({ interval: "1d" }));
  assert.deepEqual([day.from, day.baseline.time, day.current.until], [AS_OF - D, AS_OF - D, AS_OF]);
  assert.deepEqual(day.change, { numerator: "5", denominator: "2" });
});

test("24h at 1m resolution reads only the two endpoint buckets", () => {
  const calls: unknown[] = [];
  const series = seriesOf(event(AS_OF - D + 59, 1n, 1n), event(AS_OF - 60, 1n, 2n));
  const spy: MarketCandleSource = {
    candles: (interval, from, to) => { calls.push([interval, from, to]); return series.candles(interval, from, to); },
  };
  const result = marketPriceChange(spy, request({ interval: "1m" }));
  assert.deepEqual(result.change, { numerator: "1", denominator: "1" });
  assert.deepEqual(calls, [["1m", AS_OF - D, AS_OF - D + 60], ["1m", AS_OF - 60, AS_OF]]);
  calls.length = 0;
  marketPriceChange(spy, request({ window: "1h", interval: "1h" }));
  assert.deepEqual(calls, [["1h", AS_OF - H, AS_OF]]);
});

test("exact ratios survive beyond Number precision and at the witness bound", () => {
  const n = 9_007_199_254_740_992n;
  const near = seriesOf(event(AS_OF - D, n, n), event(AS_OF - 1, n, n + 1n));
  const tiny = marketPriceChange(near, request());
  assert.deepEqual(tiny.change, { numerator: "1", denominator: n.toString() });
  const big = 10n ** 127n;
  const wide = seriesOf(event(AS_OF - D, 3n, big), event(AS_OF - 1, 3n, big + 1n));
  assert.deepEqual(marketPriceChange(wide, request()).change, { numerator: "1", denominator: big.toString() });
  const max = 10n ** 128n - 1n;
  const bound = seriesOf(event(AS_OF - D, max, 1n), event(AS_OF - 1, 1n, max));
  assert.deepEqual(marketPriceChange(bound, request()).change,
    { numerator: (max * max - 1n).toString(), denominator: "1" });
});

test("an observed flat price is 0/1; an unknown change is null", () => {
  // Unreduced witnesses 4/2 and 2/1 still compare as equal prices.
  const flat = seriesOf(event(AS_OF - D, 2n, 4n), event(AS_OF - 1, 1n, 2n));
  const observed = marketPriceChange(flat, request());
  assert.equal(observed.status, "observed");
  assert.deepEqual(observed.change, { numerator: "0", denominator: "1" });
  const empty = marketPriceChange(new MarketDataSeries(fixture.asset), request());
  assert.equal(empty.status, "unknown");
  assert.equal(empty.reason, "no-baseline");
  assert.equal(empty.change, null);
  assert.equal(empty.quoteMint, null);
  assert.deepEqual([empty.coverage, empty.finality, empty.usd], ["unknown", "unknown", "unavailable"]);
});

test("rule 1: no baseline candle is unknown no-baseline, never 0%", () => {
  // A token first traded 30 minutes ago has no 24h baseline.
  const young = seriesOf(event(AS_OF - 1_800, 1n, 2n), event(AS_OF - 1, 1n, 2n));
  const result = marketPriceChange(young, request());
  assert.deepEqual([result.status, result.reason, result.change], ["unknown", "no-baseline", null]);
  assert.deepEqual(result.baseline, {
    time: AS_OF - D, until: AS_OF - D + H, status: "no-observations", priceStatus: "no-observations",
    price: null, quoteMint: null, coverage: "unknown", finality: "unknown", orderingUncertain: false,
  });
  assert.equal(result.current.status, "observed");
  assert.deepEqual([result.coverage, result.finality, result.quoteMint], ["unknown", "unknown", null]);
  // The boundary is half-open: one second before the window is not a baseline.
  const edge = AS_OF - D;
  assert.equal(marketPriceChange(seriesOf(event(edge - 1, 1n, 2n), event(AS_OF - 1, 1n, 2n)), request()).reason,
    "no-baseline");
  assert.equal(marketPriceChange(seriesOf(event(edge, 1n, 2n), event(AS_OF - 1, 1n, 2n)), request()).status,
    "observed");
});

test("no trade in the last bucket is unknown no-current, not a stale carry", () => {
  const stale = seriesOf(event(AS_OF - D + 1, 1n, 2n), event(AS_OF - D + 2, 1n, 2n));
  const result = marketPriceChange(stale, request());
  assert.deepEqual([result.status, result.reason, result.change], ["unknown", "no-current", null]);
  assert.deepEqual(result.baseline.price, { numerator: "2", denominator: "1" });
  assert.deepEqual([result.current.status, result.current.price], ["no-observations", null]);
});

test("rule 2: each non-observed price status is unavailable with its reason", () => {
  const cases: [string, MarketObservation[], "baseline" | "current"][] = [
    ["mixed-denomination", [event(AS_OF - D, 1n, 2n), event(AS_OF - D + 1, 1n, 2n, { quoteMint: fixture.otherQuote }),
      event(AS_OF - 1, 1n, 2n)], "baseline"],
    ["unknown-denomination", [event(AS_OF - D, 1n, 2n), event(AS_OF - 1, 1n, 2n, { quoteMint: undefined })], "current"],
    ["invalid-amount", [event(AS_OF - D, 1n, 2n), event(AS_OF - 1, 1n, 0n)], "current"],
    ["invalid-amount", [event(AS_OF - D, 0n, 2n), event(AS_OF - 1, 1n, 2n)], "baseline"],
  ];
  for (const [reason, events, side] of cases) {
    const result = marketPriceChange(seriesOf(...events), request());
    assert.deepEqual([result.status, result.reason, result.change, result.quoteMint],
      ["unavailable", reason, null, null], reason);
    assert.equal(result[side].priceStatus, reason);
    assert.equal(result[side].price, null);
    // Coverage and finality still come from the observed candles.
    assert.deepEqual([result.coverage, result.finality], ["partial", "finalized"]);
  }
});

test("unknown outranks unavailable when both endpoints fail", () => {
  const series = seriesOf(event(AS_OF - 1, 1n, 2n, { quoteMint: undefined }));
  const result = marketPriceChange(series, request());
  assert.deepEqual([result.status, result.reason], ["unknown", "no-baseline"]);
  assert.equal(result.current.priceStatus, "unknown-denomination");
  const reverse = marketPriceChange(seriesOf(event(AS_OF - D, 1n, 0n)), request());
  assert.deepEqual([reverse.status, reverse.reason, reverse.baseline.priceStatus],
    ["unknown", "no-current", "invalid-amount"]);
});

test("endpoints priced in different quote mints are unavailable", () => {
  const series = seriesOf(event(AS_OF - D, 1n, 2n), event(AS_OF - 1, 1n, 3n, { quoteMint: fixture.otherQuote }));
  const result = marketPriceChange(series, request());
  assert.deepEqual([result.status, result.reason, result.change], ["unavailable", "denomination-mismatch", null]);
  assert.deepEqual([result.baseline.quoteMint, result.current.quoteMint], [fixture.quote, fixture.otherQuote]);
});

test("ordering: an unnamed open is unavailable and uncertainty is inherited", () => {
  // Two trades share a slot with no transaction position: no first trade exists.
  const slot = 9_999;
  const unordered = seriesOf(
    event(AS_OF - D, 1n, 2n, { slot, transactionIndex: undefined }),
    event(AS_OF - D + 1, 1n, 3n, { slot, transactionIndex: undefined }),
    event(AS_OF - 1, 1n, 2n));
  const result = marketPriceChange(unordered, request());
  assert.deepEqual([result.status, result.reason, result.change], ["unavailable", "ordering-unknown", null]);
  assert.equal(result.baseline.priceStatus, "observed");
  assert.equal(result.orderingUncertain, true);
  // Block times that disagree with slot order still name a close, but flag it.
  const late = nextSlot + 10;
  const conflicting = seriesOf(event(AS_OF - D, 1n, 2n),
    event(AS_OF - 2, 1n, 3n, { slot: late + 1 }), event(AS_OF - 1, 1n, 4n, { slot: late }));
  const flagged = marketPriceChange(conflicting, request());
  assert.deepEqual([flagged.status, flagged.orderingUncertain, flagged.current.orderingUncertain],
    ["observed", true, true]);
  assert.deepEqual(flagged.change, { numerator: "1", denominator: "2" });
});

test("finality is the weaker of the two endpoint candles", () => {
  const mixed = seriesOf(event(AS_OF - D, 1n, 2n), event(AS_OF - 1, 1n, 2n, { commitment: "confirmed" }));
  const result = marketPriceChange(mixed, request());
  assert.deepEqual([result.status, result.finality, result.baseline.finality, result.current.finality],
    ["observed", "provisional", "finalized", "provisional"]);
  // A confirmed trade elsewhere in the endpoint bucket still makes that endpoint provisional.
  const inside = seriesOf(event(AS_OF - D, 1n, 2n), event(AS_OF - D + 5, 1n, 9n, { commitment: "confirmed" }),
    event(AS_OF - 1, 1n, 2n));
  assert.equal(marketPriceChange(inside, request()).finality, "provisional");
});

test("invalid requests fail closed", () => {
  const series = seriesOf(event(AS_OF - D, 1n, 2n), event(AS_OF - 1, 1n, 2n));
  const window = /invalid market price change window/;
  for (const bad of [
    { window: "4h" }, { window: "toString" }, { window: undefined },
    { window: "1h", interval: "4h" }, { window: "1h", interval: "1d" }, { interval: "2m" },
    { interval: "1m", asOf: AS_OF + 1 }, { asOf: D - H }, { asOf: -D }, { asOf: AS_OF + 0.5 },
    { asOf: Number.NaN }, { asOf: String(AS_OF) },
  ] as Record<string, unknown>[]) rejects(() => marketPriceChange(series, request(bad as never)), window);
  for (const asset of [{ chain: "simulation", address: "" }, { chain: " simulation", address: "x" },
    { chain: "simulation", address: "x".repeat(129) }, null]) {
    rejects(() => marketPriceChange(series, request({ asset: asset as never })), /invalid market asset/);
  }
  rejects(() => marketPriceChange(null as never, request()), /invalid market price change request/);
  rejects(() => marketPriceChange({} as never, request()), /invalid market price change request/);
  rejects(() => marketPriceChange(series, null as never), /invalid market price change request/);
  // The earliest allowed window starts at the Unix epoch.
  assert.equal(marketPriceChange(series, request({ asOf: D })).reason, "no-baseline");
});

const gapCandle = (time: number): ObservedCandle => ({
  time, open: null, high: null, low: null, close: null, volumeBase: null, volumeQuote: null, quoteMint: null,
  trades: 0, status: "no-observations", coverage: "unknown", finality: "unknown", orderingUncertain: false,
  priceStatus: "no-observations", priceRounding: "unavailable",
  priceRatios: { open: null, high: null, low: null, close: null },
});
const tradedCandle = (time: number, numerator = "2", denominator = "1"): ObservedCandle => {
  const ratio = { numerator, denominator };
  return { time, open: "2", high: "2", low: "2", close: "2", volumeBase: 1n, volumeQuote: 2n,
    quoteMint: fixture.quote, trades: 1, status: "observed", coverage: "partial", finality: "finalized",
    orderingUncertain: false, priceStatus: "observed", priceRounding: "exact",
    priceRatios: { open: ratio, high: ratio, low: ratio, close: ratio } };
};
const fakeSource = (edit: (candle: ObservedCandle) => unknown, rows?: unknown): MarketCandleSource => ({
  candles: (_interval: MarketInterval, from: number) => (rows ?? [edit(tradedCandle(from))]) as ObservedCandle[],
});

test("a candle source that breaks the series contract fails closed", () => {
  assert.equal(marketPriceChange(fakeSource(c => c), request()).status, "observed");
  const source = /invalid market candle source/;
  rejects(() => marketPriceChange(fakeSource(c => c, []), request()), source);
  rejects(() => marketPriceChange(fakeSource(c => c, {}), request()), source);
  rejects(() => marketPriceChange(fakeSource(c => c, [tradedCandle(AS_OF - D), tradedCandle(AS_OF - D)]), request()),
    source);
  rejects(() => marketPriceChange(fakeSource(c => ({ ...c, time: c.time + H })), request()), source);
  rejects(() => marketPriceChange(fakeSource(() => null), request()), source);
  const price = /invalid market candle price/;
  for (const bad of ["0", "-4", "04", "4.0", "1e3", "0x4", "", " 4", "1".repeat(129), 4, 4n, null, undefined]) {
    const open = fakeSource(c => ({ ...c, priceRatios: { ...c.priceRatios, open: { numerator: bad, denominator: "1" } } }));
    rejects(() => marketPriceChange(open, request()), price);
    const close = fakeSource(c => ({ ...c, priceRatios: { ...c.priceRatios, close: { numerator: "1", denominator: bad } } }));
    rejects(() => marketPriceChange(close, request()), price);
  }
  rejects(() => marketPriceChange(fakeSource(c => ({ ...c, priceRatios: { ...c.priceRatios, open: "2/1" } })), request()),
    price);
  rejects(() => marketPriceChange(fakeSource(c => ({ ...c, priceRatios: undefined })), request()),
    /invalid market candle/);
  // The largest witness the series can emit is accepted.
  const widest = "9".repeat(128);
  assert.deepEqual(marketPriceChange(fakeSource(c => tradedCandle(c.time, widest, widest)), request()).change,
    { numerator: "0", denominator: "1" });
});

test("internally inconsistent candles are refused instead of guessed", () => {
  const gapSource = (edit: (candle: ObservedCandle) => unknown): MarketCandleSource =>
    ({ candles: (_interval, from) => [edit(gapCandle(from))] as ObservedCandle[] });
  assert.equal(marketPriceChange(gapSource(c => c), request()).reason, "no-baseline");
  const ratio = { numerator: "2", denominator: "1" };
  for (const edit of [
    { priceRatios: { open: ratio, high: null, low: null, close: null } }, { coverage: "partial" },
    { finality: "finalized" }, { quoteMint: fixture.quote }, { orderingUncertain: true },
    { priceStatus: "observed" },
  ]) rejects(() => marketPriceChange(gapSource(c => ({ ...c, ...edit })), request()), /invalid market candle/);
  const empty = { open: null, high: null, low: null, close: null };
  for (const edit of [
    { coverage: "unknown" }, { finality: "unknown" }, { finality: "confirmed" }, { status: "pending" },
    { orderingUncertain: "no" }, { quoteMint: null }, { quoteMint: " padded" }, { priceStatus: "no-observations" },
    { priceStatus: "stale" }, { priceStatus: "mixed-denomination" },
    { priceStatus: "invalid-amount", quoteMint: "", priceRatios: empty },
  ]) rejects(() => marketPriceChange(fakeSource(c => ({ ...c, ...edit })), request()), /invalid market candle/);
  const unavailable = fakeSource(c => ({ ...c, priceStatus: "invalid-amount", priceRatios: empty }));
  assert.equal(marketPriceChange(unavailable, request()).reason, "invalid-amount");
});

test("property: the change ratio is exact, reduced and correctly signed", () => {
  const amount = fc.bigInt({ min: 1n, max: 10n ** 40n });
  fc.assert(fc.property(amount, amount, amount, amount, (b0, q0, b1, q1) => {
    const result = marketPriceChange(seriesOf(event(AS_OF - D, b0, q0), event(AS_OF - 1, b1, q1)), request());
    assert.equal(result.status, "observed");
    const numerator = BigInt(result.change!.numerator), denominator = BigInt(result.change!.denominator);
    assert.ok(denominator > 0n);
    // Check change * P0 = P1 - P0, cross-multiplied over the raw witnesses.
    assert.equal(numerator * q0 * b1, denominator * (q1 * b0 - q0 * b1));
    let [x, y] = [numerator < 0n ? -numerator : numerator, denominator];
    while (y !== 0n) [x, y] = [y, x % y];
    assert.equal(x, 1n);
    const direction = q1 * b0 - q0 * b1;
    assert.equal(numerator === 0n ? 0 : numerator > 0n ? 1 : -1, direction === 0n ? 0 : direction > 0n ? 1 : -1);
  }), { seed: 20_261_219, numRuns: 200 });
  fc.assert(fc.property(fc.integer({ min: 1, max: D - H }), amount, amount, (age, b, q) => {
    // Any token younger than the window has no 24h baseline.
    const result = marketPriceChange(seriesOf(event(AS_OF - age, b, q)), request());
    assert.deepEqual([result.status, result.reason, result.change], ["unknown", "no-baseline", null]);
  }), { seed: 20_261_219, numRuns: 100 });
});

test("window table pins the supported windows", () => {
  assert.deepEqual(MARKET_PRICE_CHANGE_WINDOW_SECONDS, { "1h": H, "24h": D });
  assert.ok(Object.isFrozen(MARKET_PRICE_CHANGE_WINDOW_SECONDS));
});
