import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_OBSERVED_RATIO_DIGITS,
  OBSERVED_UNKNOWN_REASONS,
  observedStudySamples,
  observedVwapSamples,
  ratioToNearestNumber,
  type ObservedCandleLike,
  type ObservedPriceRatio,
  type ObservedStudySample,
  type ObservedUnknownReason,
  type ObservedVwapSample,
} from "../src/observed-samples.js";
import {
  computeStudy,
  MAX_STUDY_SAMPLES,
  SMA_FORMULA,
  STUDY_SOURCES,
  type StudySample,
  type StudySource,
} from "../src/studies.js";
import { vwap, VWAP_FORMULA, type VwapSample } from "../src/study-vwap.js";

// 2023-11-15 00:00:00 UTC, a bucket start of every interval.
const T = 1_700_006_400;
const MINUTE = 60;
const LOOSE = { requireFinality: false } as const;
const STRICT = { requireFinality: true } as const;

/*
 * Recorded output of `new MarketDataSeries(asset).candles("1m", T, T + 420)` from @bark/market at
 * main 495afa8e, after one update with these synthetic observations (all in one quote mint unless
 * noted; size is base, quote):
 *   minute 0: slots 100, 101, 102, finalized; sizes 2/5, 1/3, 4/8 (prices 2.5, 3, 2).
 *   minute 1: nothing observed.
 *   minute 2: slot 110 finalized 3/1, slot 111 confirmed 6/2. Both price 1/3; the bucket is provisional.
 *   minute 3: slots 120, 121, 122; slot 121 has the earlier block time, so ordering is uncertain.
 *             Sizes 10/7, 10/9, 10/8. Yet the market names open 0.7 and close 0.8.
 *   minute 4: two trades in slot 130 with no transaction index: uncertain, open and close unnamed.
 *   minute 5: two quote mints, so no comparable price.
 *   minute 6: nothing observed.
 * The decimal price text and the other fields are kept as recorded, though this module does not read them.
 */
const RECORDED = [
  {
    time: 1700006400, volumeBase: 7n, volumeQuote: 16n, quoteMint: "synthetic-quote-mint", trades: 3,
    status: "observed", coverage: "partial", finality: "finalized", orderingUncertain: false,
    priceStatus: "observed", open: "2.5", high: "3", low: "2", close: "2",
    priceRatios: {
      open: { numerator: "5", denominator: "2" }, high: { numerator: "3", denominator: "1" },
      low: { numerator: "8", denominator: "4" }, close: { numerator: "8", denominator: "4" },
    },
    priceRounding: "exact",
  },
  {
    time: 1700006460, open: null, high: null, low: null, close: null, volumeBase: null, volumeQuote: null,
    quoteMint: null, trades: 0, status: "no-observations", coverage: "unknown", finality: "unknown",
    orderingUncertain: false, priceStatus: "no-observations", priceRounding: "unavailable",
    priceRatios: { open: null, high: null, low: null, close: null },
  },
  {
    time: 1700006520, volumeBase: 9n, volumeQuote: 3n, quoteMint: "synthetic-quote-mint", trades: 2,
    status: "observed", coverage: "partial", finality: "provisional", orderingUncertain: false,
    priceStatus: "observed", open: "0.333333333333333333333333333333", high: "0.333333333333333333333333333333",
    low: "0.333333333333333333333333333333", close: "0.333333333333333333333333333333",
    priceRatios: {
      open: { numerator: "1", denominator: "3" }, high: { numerator: "2", denominator: "6" },
      low: { numerator: "1", denominator: "3" }, close: { numerator: "2", denominator: "6" },
    },
    priceRounding: "rounded",
  },
  {
    time: 1700006580, volumeBase: 30n, volumeQuote: 24n, quoteMint: "synthetic-quote-mint", trades: 3,
    status: "observed", coverage: "partial", finality: "finalized", orderingUncertain: true,
    priceStatus: "observed", open: "0.7", high: "0.9", low: "0.7", close: "0.8",
    priceRatios: {
      open: { numerator: "7", denominator: "10" }, high: { numerator: "9", denominator: "10" },
      low: { numerator: "7", denominator: "10" }, close: { numerator: "8", denominator: "10" },
    },
    priceRounding: "exact",
  },
  {
    time: 1700006640, volumeBase: 8n, volumeQuote: 4n, quoteMint: "synthetic-quote-mint", trades: 2,
    status: "observed", coverage: "partial", finality: "finalized", orderingUncertain: true,
    priceStatus: "observed", open: null, high: "0.75", low: "0.25", close: null,
    priceRatios: {
      open: null, high: { numerator: "3", denominator: "4" },
      low: { numerator: "1", denominator: "4" }, close: null,
    },
    priceRounding: "exact",
  },
  {
    time: 1700006700, volumeBase: 2n, volumeQuote: null, quoteMint: null, trades: 2, status: "observed",
    coverage: "partial", finality: "finalized", orderingUncertain: false, priceStatus: "mixed-denomination",
    open: null, high: null, low: null, close: null,
    priceRatios: { open: null, high: null, low: null, close: null },
    priceRounding: "unavailable",
  },
  {
    time: 1700006760, open: null, high: null, low: null, close: null, volumeBase: null, volumeQuote: null,
    quoteMint: null, trades: 0, status: "no-observations", coverage: "unknown", finality: "unknown",
    orderingUncertain: false, priceStatus: "no-observations", priceRounding: "unavailable",
    priceRatios: { open: null, high: null, low: null, close: null },
  },
] as const;

type Shown = number | ObservedUnknownReason;

function shown(samples: readonly ObservedStudySample[]): Shown[] {
  return samples.map((sample) => sample.value ?? sample.unknown);
}

function ratio(numerator: string | bigint, denominator: string | bigint = 1n): ObservedPriceRatio {
  return { numerator: String(numerator), denominator: String(denominator) };
}

type Prices = Record<StudySource, ObservedPriceRatio | null>;

function priced(time: number, prices: Prices, extra: Partial<ObservedCandleLike> = {}): ObservedCandleLike {
  return {
    time, status: "observed", finality: "finalized", orderingUncertain: false, priceStatus: "observed",
    volumeBase: 10n, priceRatios: prices, ...extra,
  };
}

/** A priced bucket whose four prices are all `numerator / denominator`. */
function flat(time: number, numerator: bigint, denominator = 1n, extra: Partial<ObservedCandleLike> = {}) {
  const price = ratio(numerator, denominator);
  return priced(time, { open: price, high: price, low: price, close: price }, extra);
}

function empty(time: number): ObservedCandleLike {
  return {
    time, status: "no-observations", finality: "unknown", orderingUncertain: false,
    priceStatus: "no-observations", volumeBase: null,
    priceRatios: { open: null, high: null, low: null, close: null },
  };
}

function deepFreeze<V>(value: V): V {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

// Exact binary64 oracle, written independently of the module under test.
function bitsOf(value: number): bigint {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  return view.getBigUint64(0);
}

function fromBits(bits: bigint): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, bits);
  return view.getFloat64(0);
}

/** value * 2^1074 as an exact bigint, for a nonnegative finite value. */
function units(value: number): bigint {
  const bits = bitsOf(value);
  const field = bits >> 52n;
  const fraction = bits & ((1n << 52n) - 1n);
  return field === 0n ? fraction : (fraction | (1n << 52n)) << (field - 1n);
}

/** Asserts `result` is the binary64 nearest to p/q. On a tie it must be the neighbour with an even last bit. */
function assertNearest(p: bigint, q: bigint, result: number): void {
  assert.ok(result > 0 && Number.isFinite(result), "result " + result + " is a positive finite number");
  const target = p << 1074n;
  const distance = (value: number) => {
    const gap = target - units(value) * q;
    return gap < 0n ? -gap : gap;
  };
  const bits = bitsOf(result);
  const own = distance(result);
  for (const neighbour of [fromBits(bits - 1n), fromBits(bits + 1n)]) {
    if (!Number.isFinite(neighbour)) continue;
    const other = distance(neighbour);
    assert.ok(own <= other, p + "/" + q + ": " + neighbour + " is nearer than " + result);
    if (own === other) assert.equal(bits % 2n, 0n, p + "/" + q + ": a tie goes to the even neighbour");
  }
}

/** Deterministic 64-bit generator (PCG multiplier), so the sweep is the same on every run. */
function generator(seed: bigint): (bitLength: number) => bigint {
  let state = seed;
  const step = () => (state = (state * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n));
  return (bitLength) => {
    let value = 0n;
    for (let have = 0; have < bitLength; have += 64) value = (value << 64n) | step();
    value &= (1n << BigInt(bitLength)) - 1n;
    return value | (1n << BigInt(bitLength - 1)); // exactly bitLength bits, so never zero
  };
}

test("recorded market candles: close becomes honest samples bucket by bucket", () => {
  const samples = observedStudySamples(RECORDED, "1m", "close", LOOSE);
  assert.deepEqual(samples.map((sample) => sample.time), RECORDED.map((candle) => candle.time));
  assert.deepEqual(shown(samples), [
    2, "no-observations", 1 / 3, "ordering-uncertain", "ordering-uncertain", "mixed-denomination", "no-observations",
  ]);
});

test("recorded market candles: high and low stay usable under ordering uncertainty", () => {
  assert.deepEqual(shown(observedStudySamples(RECORDED, "1m", "high", LOOSE)),
    [3, "no-observations", 1 / 3, 0.9, 0.75, "mixed-denomination", "no-observations"]);
  assert.deepEqual(shown(observedStudySamples(RECORDED, "1m", "low", LOOSE)),
    [2, "no-observations", 1 / 3, 0.7, 0.25, "mixed-denomination", "no-observations"]);
});

test("recorded market candles: an open the market named under uncertainty is not used", () => {
  // Minute 3 carries open 7/10 by slot order, but by block time the 9/10 trade came first.
  assert.deepEqual(RECORDED[3].priceRatios.open, { numerator: "7", denominator: "10" });
  assert.deepEqual(shown(observedStudySamples(RECORDED, "1m", "open", LOOSE)),
    [2.5, "no-observations", 1 / 3, "ordering-uncertain", "ordering-uncertain", "mixed-denomination",
      "no-observations"]);
});

test("recorded market candles: requireFinality turns the provisional bucket unknown", () => {
  assert.deepEqual(shown(observedStudySamples(RECORDED, "1m", "close", STRICT)),
    [2, "no-observations", "not-finalized", "ordering-uncertain", "ordering-uncertain", "mixed-denomination",
      "no-observations"]);
  assert.deepEqual(shown(observedStudySamples(RECORDED, "1m", "high", STRICT)),
    [3, "no-observations", "not-finalized", 0.9, 0.75, "mixed-denomination", "no-observations"]);
});

test("recorded market candles: exact prices match the market's decimal text", () => {
  for (const source of STUDY_SOURCES) {
    const samples = observedStudySamples(RECORDED, "1m", source, LOOSE);
    RECORDED.forEach((candle, index) => {
      const sample = samples[index] as ObservedStudySample;
      const text = candle[source];
      if (candle.priceRounding !== "exact" || sample.value === null || text === null) return;
      assert.equal(sample.value, Number(text), source + " at " + candle.time);
    });
  }
});

test("recorded market candles: VWAP samples are never no-trades", () => {
  const samples = observedVwapSamples(RECORDED, "1m", LOOSE);
  assert.deepEqual(samples, [
    { time: T, bar: { high: 3, low: 2, close: 2, volume: 7n }, unknown: null },
    { time: T + MINUTE, bar: null, unknown: "no-observations" },
    { time: T + 2 * MINUTE, bar: { high: 1 / 3, low: 1 / 3, close: 1 / 3, volume: 9n }, unknown: null },
    { time: T + 3 * MINUTE, bar: null, unknown: "ordering-uncertain" },
    { time: T + 4 * MINUTE, bar: null, unknown: "ordering-uncertain" },
    { time: T + 5 * MINUTE, bar: null, unknown: "mixed-denomination" },
    { time: T + 6 * MINUTE, bar: null, unknown: "no-observations" },
  ]);
  const typed: readonly VwapSample[] = samples;
  assert.ok(typed.every((sample) => sample.bar !== "no-trades"));
});

test("no-observations reaches VWAP as unknown-input, never as a quiet bucket", () => {
  const spec = { formula: VWAP_FORMULA, interval: "1m", warmUpBars: 0, significantDigits: 12 } as const;
  const window = RECORDED.slice(0, 3);
  const honest = vwap(observedVwapSamples(window, "1m", LOOSE), [T * 1000], spec);
  assert.deepEqual(honest.points.map((point) => point.status === "available" ? point.value : point.reason),
    [2.33333333333, "unknown-input", "unknown-input"]);
  // Read as "no-trades" instead, the same gap would let the line run across it. That is the lie rule 1 forbids.
  const guessed = observedVwapSamples(window, "1m", LOOSE).map((sample): VwapSample =>
    sample.unknown === "no-observations" ? { time: sample.time, bar: "no-trades" } : sample);
  assert.equal(vwap(guessed, [T * 1000], spec).points[1]?.status, "available");
});

test("observed samples feed a moving average without bridging unknown buckets", () => {
  const spec = { formula: SMA_FORMULA, period: 2, source: "high", significantDigits: 12 } as const;
  const points = (samples: readonly StudySample[]) => computeStudy(samples, spec).points
    .map((point) => point.status === "available" ? point.value : point.reason);
  assert.deepEqual(points(observedStudySamples(RECORDED, "1m", "high", LOOSE)),
    ["warm-up", "unknown-input", "warm-up", 0.616666666667, 0.825, "unknown-input", "unknown-input"]);
  assert.deepEqual(points(observedStudySamples(RECORDED, "1m", "high", STRICT)),
    ["warm-up", "unknown-input", "unknown-input", "warm-up", 0.825, "unknown-input", "unknown-input"]);
});

test("no-observations is unknown for every source and finality option", () => {
  const candles = [flat(T, 4n), empty(T + MINUTE), flat(T + 2 * MINUTE, 5n)];
  for (const source of STUDY_SOURCES) {
    for (const options of [LOOSE, STRICT]) {
      const samples = observedStudySamples(candles, "1m", source, options);
      assert.deepEqual(samples[1], { time: T + MINUTE, value: null, unknown: "no-observations" });
      assert.deepEqual(shown(samples), [4, "no-observations", 5]);
    }
  }
  assert.deepEqual(observedVwapSamples(candles, "1m", STRICT)[1],
    { time: T + MINUTE, bar: null, unknown: "no-observations" });
});

test("a no-observations bucket claiming a price, volume or finality is refused", () => {
  const contradictions: Partial<ObservedCandleLike>[] = [
    { priceRatios: { open: null, high: ratio(1n), low: null, close: null } },
    { volumeBase: 0n },
    { finality: "finalized" },
    { finality: "provisional" },
    { priceStatus: "observed" },
  ];
  for (const extra of contradictions) {
    assert.throws(() => observedStudySamples([{ ...empty(T), ...extra }], "1m", "close", LOOSE),
      /no-observations candle carries no price, volume or finality/, JSON.stringify(extra, (_, v) =>
        typeof v === "bigint" ? String(v) : v));
  }
  assert.throws(() => observedStudySamples([flat(T, 1n, 1n, { priceStatus: "no-observations" })], "1m", "close",
    LOOSE), /observed candle cannot have price status no-observations/);
});

test("ordering uncertainty nulls open and close but keeps high and low", () => {
  const candle = priced(T, { open: ratio(2n), high: ratio(5n), low: ratio(1n), close: ratio(3n) },
    { orderingUncertain: true });
  assert.deepEqual(STUDY_SOURCES.map((source) => shown(observedStudySamples([candle], "1m", source, LOOSE))[0]),
    ["ordering-uncertain", 5, 1, "ordering-uncertain"]);
  // A producer that leaves open and close out under uncertainty gets the same result.
  const unnamed = priced(T, { open: null, high: ratio(5n), low: ratio(1n), close: null }, { orderingUncertain: true });
  assert.deepEqual(STUDY_SOURCES.map((source) => shown(observedStudySamples([unnamed], "1m", source, LOOSE))[0]),
    ["ordering-uncertain", 5, 1, "ordering-uncertain"]);
  assert.deepEqual(observedVwapSamples([candle], "1m", LOOSE), [{ time: T, bar: null, unknown: "ordering-uncertain" }]);
});

test("the most lasting reason is reported first", () => {
  const uncertain = priced(T, { open: null, high: ratio(5n), low: ratio(1n), close: null },
    { orderingUncertain: true, finality: "provisional" });
  assert.deepEqual(shown(observedStudySamples([uncertain], "1m", "close", STRICT)), ["ordering-uncertain"]);
  assert.deepEqual(shown(observedStudySamples([uncertain], "1m", "high", STRICT)), ["not-finalized"]);
  const unpriced = { ...empty(T), status: "observed", finality: "provisional", priceStatus: "invalid-amount",
    volumeBase: 3n, orderingUncertain: true } as const;
  assert.deepEqual(shown(observedStudySamples([unpriced], "1m", "close", STRICT)), ["invalid-amount"]);
  assert.deepEqual(observedVwapSamples([flat(T, 2n, 1n, { volumeBase: null, finality: "provisional" })], "1m",
    STRICT), [{ time: T, bar: null, unknown: "volume-unknown" }]);
});

test("unpriced statuses pass through as the reason", () => {
  for (const priceStatus of ["unknown-denomination", "mixed-denomination", "invalid-amount"] as const) {
    const candle = { ...empty(T), status: "observed", finality: "finalized", priceStatus, volumeBase: 3n } as const;
    assert.deepEqual(shown(observedStudySamples([candle], "1m", "high", LOOSE)), [priceStatus]);
    assert.deepEqual(observedVwapSamples([candle], "1m", LOOSE), [{ time: T, bar: null, unknown: priceStatus }]);
    assert.throws(() => observedStudySamples([{ ...candle, priceRatios: { ...candle.priceRatios, low: ratio(1n) } }],
      "1m", "high", LOOSE), /unpriced candle \(.+\) carries no price/);
  }
});

test("requireFinality makes provisional and unknown finality unknown", () => {
  const candles = [
    flat(T, 2n),
    flat(T + MINUTE, 3n, 1n, { finality: "provisional" }),
    flat(T + 2 * MINUTE, 5n, 1n, { finality: "unknown" }),
  ];
  for (const source of STUDY_SOURCES) {
    assert.deepEqual(shown(observedStudySamples(candles, "1m", source, STRICT)), [2, "not-finalized", "not-finalized"]);
    assert.deepEqual(shown(observedStudySamples(candles, "1m", source, LOOSE)), [2, 3, 5]);
  }
  assert.deepEqual(observedVwapSamples(candles, "1m", STRICT).map((sample) => sample.unknown),
    [null, "not-finalized", "not-finalized"]);
  assert.deepEqual(observedVwapSamples(candles, "1m", LOOSE).map((sample) => sample.bar?.close), [2, 3, 5]);
});

test("requireFinality has no default and must be a boolean", () => {
  const candles = [flat(T, 1n)];
  for (const options of [undefined, null, {}, { requireFinality: "true" }, { requireFinality: 1 }]) {
    const loose = options as unknown as { requireFinality: boolean };
    assert.throws(() => observedStudySamples(candles, "1m", "close", loose), /requireFinality set to true or false/);
    assert.throws(() => observedVwapSamples(candles, "1m", loose), /requireFinality set to true or false/);
  }
});

test("ratio to float: exact binary fractions stay exact", () => {
  assert.equal(ratioToNearestNumber(5n, 2n), 2.5);
  assert.equal(ratioToNearestNumber(8n, 4n), 2);
  assert.equal(ratioToNearestNumber(3n, 4n), 0.75);
  assert.equal(ratioToNearestNumber(1n, 1n << 1074n), Number.MIN_VALUE);
  assert.equal(ratioToNearestNumber(1n << 1023n, 1n), 2 ** 1023);
  assert.equal(ratioToNearestNumber((1n << 53n) - 1n, 1n), Number.MAX_SAFE_INTEGER);
  const largest = ((1n << 53n) - 1n) << 971n;
  assert.equal(ratioToNearestNumber(largest, 1n), Number.MAX_VALUE);
});

test("ratio to float: ties go to the even neighbour", () => {
  const two53 = 1n << 53n;
  assert.equal(ratioToNearestNumber(two53 + 1n, 1n), 2 ** 53);
  assert.equal(ratioToNearestNumber(two53 + 3n, 1n), 2 ** 53 + 4);
  assert.equal(ratioToNearestNumber(two53 + 1n, two53), 1);
  assert.equal(ratioToNearestNumber(two53 + 3n, two53), 1 + 2 ** -51);
  // Subnormal ties: 1.5 and 2.5 times the smallest step.
  assert.equal(ratioToNearestNumber(3n, 1n << 1075n), 2 * Number.MIN_VALUE);
  assert.equal(ratioToNearestNumber(5n, 1n << 1075n), 2 * Number.MIN_VALUE);
  // Just above the tie rounds up, just below rounds down.
  assert.equal(ratioToNearestNumber((two53 + 1n) * 1000n + 1n, 1000n), 2 ** 53 + 2);
  assert.equal(ratioToNearestNumber((two53 + 3n) * 1000n - 1n, 1000n), 2 ** 53 + 2);
});

test("ratio to float: a recurring ratio is rounded once, from the exact value", () => {
  assert.equal(ratioToNearestNumber(1n, 3n), 1 / 3);
  assert.equal(ratioToNearestNumber(2n, 6n), 1 / 3);
  assert.equal(ratioToNearestNumber(7n, 10n), 0.7);
  // Just below the midpoint between 1 and the next binary64.
  const p = ((1n << 53n) + 1n) * 10n ** 40n - 1n;
  const q = (1n << 53n) * 10n ** 40n;
  assert.equal(ratioToNearestNumber(p, q), 1);
  assertNearest(p, q, 1);
  // The market prints this ratio rounded half-even to 30 decimals. That text lies above the midpoint.
  const text = "1.000000000000000111022302462516";
  const textValue = BigInt(text.replace(".", ""));
  const scale = 10n ** 30n;
  const textError = p * scale - q * textValue;
  assert.ok(2n * (textError < 0n ? -textError : textError) <= q, "the text is the ratio to within half a last place");
  const midpointUnits = units(1) + units(1 + 2 ** -52);
  assert.ok(p << 1075n < midpointUnits * q, "the exact ratio is below the midpoint");
  assert.ok(textValue << 1075n > midpointUnits * scale, "the printed text is above the midpoint");
});

test("ratio to float: large operands are not rounded before dividing", () => {
  const p = 3283205335142221663389080n;
  const q = 9131083403310906367594146n;
  const result = ratioToNearestNumber(p, q);
  assertNearest(p, q, result);
  assert.equal(result, 0.3595636125666906);
  // Converting each operand to a float first rounds twice and lands one unit off.
  assert.equal(Number(p) / Number(q), 0.35956361256669067);
  assert.notEqual(Number(p) / Number(q), result);
});

test("ratio to float: deterministic sweep against an exact oracle", () => {
  const draw = generator(0x2545f4914f6cdd1dn);
  for (let round = 0; round < 600; round += 1) {
    // Up to 426 bits, the size of a 128-digit market amount.
    const p = draw(1 + (round * 37) % 426);
    const q = draw(1 + (round * 53) % 426);
    const result = ratioToNearestNumber(p, q);
    assertNearest(p, q, result);
    // Round trip: the float, read back as an exact ratio, converts to itself.
    assert.equal(ratioToNearestNumber(units(result), 1n << 1074n), result);
  }
  for (let round = 0; round < 600; round += 1) {
    // Both operands exact in binary64, so IEEE division is the correctly rounded answer.
    const p = draw(1 + round % 53);
    const q = draw(1 + (round * 7) % 53);
    assert.equal(ratioToNearestNumber(p, q), Number(p) / Number(q), p + "/" + q);
  }
});

test("ratio to float: zero, negative, overflow and underflow are refused", () => {
  for (const [p, q] of [[0n, 1n], [1n, 0n], [-1n, 2n], [2n, -1n]] as const) {
    assert.throws(() => ratioToNearestNumber(p, q), /positive bigint numerator and denominator/);
  }
  assert.throws(() => ratioToNearestNumber(1 as unknown as bigint, 2n), /positive bigint/);
  assert.throws(() => ratioToNearestNumber(1n << 1024n, 1n), /above the largest binary64/);
  // Exactly halfway between the largest finite value and 2^1024: the even neighbour is 2^1024.
  assert.throws(() => ratioToNearestNumber((1n << 1024n) - (1n << 970n), 1n), /rounds above the largest binary64/);
  assert.equal(ratioToNearestNumber((1n << 1024n) - (1n << 970n) - 1n, 1n), Number.MAX_VALUE);
  // Half the smallest step ties to zero; a little more rounds up to it.
  assert.throws(() => ratioToNearestNumber(1n, 1n << 1075n), /rounds to zero/);
  assert.equal(ratioToNearestNumber((1n << 1075n) + 1n, 1n << 2150n), Number.MIN_VALUE);
  assert.throws(() => ratioToNearestNumber(1n, 10n ** 400n), /rounds to zero/);
});

test("price ratio strings are strict decimal integers within the digit bound", () => {
  const longest = "9".repeat(MAX_OBSERVED_RATIO_DIGITS);
  const ok = observedStudySamples([flat(T, BigInt(longest))], "1m", "close", LOOSE);
  assert.equal(ok[0]?.value, Number(BigInt(longest)));
  const tiny = observedStudySamples([flat(T, 1n, BigInt(longest))], "1m", "close", LOOSE);
  assertNearest(1n, BigInt(longest), tiny[0]?.value as number);
  const malformed = ["0", "01", "-1", "+1", "1.5", "1e3", " 1", "1 ", "0x10", "", longest + "9"];
  for (const bad of malformed) {
    for (const part of ["numerator", "denominator"] as const) {
      const price = { ...ratio(2n, 3n), [part]: bad };
      const candle = priced(T, { open: price, high: price, low: price, close: price });
      assert.throws(() => observedStudySamples([candle], "1m", "close", LOOSE),
        /positive decimal integer strings of at most 128 digits/, part + " " + JSON.stringify(bad));
    }
  }
  const numeric = { numerator: 2, denominator: "1" } as unknown as ObservedPriceRatio;
  assert.throws(() => observedStudySamples([priced(T, { open: numeric, high: numeric, low: numeric, close: numeric })],
    "1m", "close", LOOSE), /positive decimal integer strings/);
  const missing = { open: ratio(1n), high: ratio(1n), low: ratio(1n) } as unknown as Prices;
  assert.throws(() => observedStudySamples([priced(T, missing)], "1m", "close", LOOSE),
    /price ratio must be an object or null, close/);
});

test("a priced bucket must be internally consistent", () => {
  const range = (open: bigint, high: bigint, low: bigint, close: bigint) =>
    ({ open: ratio(open), high: ratio(high), low: ratio(low), close: ratio(close) });
  assert.throws(() => observedStudySamples([priced(T, range(2n, 1n, 3n, 2n))], "1m", "high", LOOSE),
    /high is below its low/);
  assert.throws(() => observedStudySamples([priced(T, range(5n, 4n, 1n, 2n))], "1m", "high", LOOSE),
    /open is outside its high-low range/);
  assert.throws(() => observedStudySamples([priced(T, range(2n, 4n, 2n, 1n))], "1m", "high", LOOSE),
    /close is outside its high-low range/);
  // Equal ratios in different terms are equal, not out of range.
  const equalTerms = { open: ratio(2n, 4n), high: ratio(1n, 2n), low: ratio(3n, 6n), close: ratio(4n, 8n) };
  assert.deepEqual(shown(observedStudySamples([priced(T, equalTerms)], "1m", "open", LOOSE)), [0.5]);
  assert.throws(() => observedStudySamples([priced(T, { ...range(2n, 3n, 1n, 2n), close: null })], "1m", "high",
    LOOSE), /certain ordering must carry its open and close/);
  assert.throws(() => observedStudySamples([priced(T, { ...range(2n, 3n, 1n, 2n), low: null },
    { orderingUncertain: true })], "1m", "high", LOOSE), /needs its high and low/);
});

test("buckets must be aligned and consecutive; a hole is refused", () => {
  assert.throws(() => observedStudySamples([flat(T + 1, 1n)], "1m", "close", LOOSE), /bucket start of the interval/);
  assert.throws(() => observedStudySamples([flat(T, 1n), flat(T + 2 * MINUTE, 1n)], "1m", "close", LOOSE),
    /consecutive buckets/);
  assert.throws(() => observedVwapSamples([flat(T, 1n), flat(T, 1n)], "1m", LOOSE), /consecutive buckets/);
  assert.throws(() => observedStudySamples([flat(T + MINUTE, 1n), flat(T, 1n)], "1m", "close", LOOSE),
    /consecutive buckets/);
  assert.throws(() => observedStudySamples([flat(T, 1n), flat(T + MINUTE, 1n)], "5m", "close", LOOSE),
    /bucket start of the interval/);
  for (const time of [-60, 60.5, Number.NaN, 2 ** 53 + 2 * 3600, "60"]) {
    const candle = { ...flat(0, 1n), time } as unknown as ObservedCandleLike;
    assert.throws(() => observedStudySamples([candle], "1h", "close", LOOSE), /bucket start of the interval/);
  }
  assert.deepEqual(observedStudySamples([], "1m", "close", LOOSE), []);
  assert.deepEqual(observedVwapSamples([], "1m", STRICT), []);
});

test("arguments outside the contract are refused", () => {
  const candles = [flat(T, 1n)];
  for (const interval of ["1s", "2m", "", undefined]) {
    assert.throws(() => observedStudySamples(candles, interval as "1m", "close", LOOSE), /unsupported candle interval/);
  }
  for (const source of ["volume", "Close", undefined]) {
    assert.throws(() => observedStudySamples(candles, "1m", source as StudySource, LOOSE),
      /study source must be one of/);
  }
  assert.throws(() => observedStudySamples({} as unknown as ObservedCandleLike[], "1m", "close", LOOSE),
    /must be an array/);
  assert.throws(() => observedStudySamples([null as unknown as ObservedCandleLike], "1m", "close", LOOSE),
    /must be an object/);
  const bad: [Record<string, unknown>, RegExp][] = [
    [{ status: "observed-ish" }, /status must be observed or no-observations/],
    [{ finality: "confirmed" }, /finality must be finalized, provisional or unknown/],
    [{ orderingUncertain: "false" }, /orderingUncertain must be a boolean/],
    [{ priceStatus: "stale" }, /priceStatus is not a known status/],
    [{ volumeBase: -1n }, /volumeBase must be a nonnegative bigint or null/],
    [{ volumeBase: 10 }, /volumeBase must be a nonnegative bigint or null/],
    [{ priceRatios: null }, /priceRatios must be an object/],
  ];
  for (const [extra, message] of bad) {
    const candle = { ...flat(T, 1n), ...extra } as unknown as ObservedCandleLike;
    assert.throws(() => observedStudySamples([candle], "1m", "close", LOOSE), message);
  }
});

test("the candle count is bounded like every study run", () => {
  const most = Array.from({ length: MAX_STUDY_SAMPLES }, (_, slot) => empty(T + slot * MINUTE));
  assert.equal(observedStudySamples(most, "1m", "close", STRICT).length, MAX_STUDY_SAMPLES);
  const over = [...most, empty(T + MAX_STUDY_SAMPLES * MINUTE)];
  assert.throws(() => observedStudySamples(over, "1m", "close", STRICT), /at most 10000 candles/);
  assert.throws(() => observedVwapSamples(over, "1m", STRICT), /at most 10000 candles/);
});

test("inputs are not modified and every reason is listed", () => {
  const frozen = deepFreeze(structuredClone(RECORDED));
  const reasons = new Set<ObservedUnknownReason>();
  for (const source of STUDY_SOURCES) {
    for (const options of [LOOSE, STRICT]) {
      for (const sample of observedStudySamples(frozen, "1m", source, options)) {
        if (sample.unknown !== null) reasons.add(sample.unknown);
      }
    }
  }
  const vwapSamples: ObservedVwapSample[] = observedVwapSamples(frozen, "1m", STRICT);
  for (const sample of vwapSamples) if (sample.unknown !== null) reasons.add(sample.unknown);
  assert.deepEqual(frozen, RECORDED);
  assert.ok(Object.isFrozen(OBSERVED_UNKNOWN_REASONS));
  for (const reason of reasons) assert.ok(OBSERVED_UNKNOWN_REASONS.includes(reason), reason);
});
