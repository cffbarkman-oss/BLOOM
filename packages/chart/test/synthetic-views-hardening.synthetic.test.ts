import assert from "node:assert/strict";
import { test } from "node:test";
import { INTERVAL_SECONDS, type Candle, type Interval } from "../src/candles.js";
import {
  checkTriggerSource,
  deriveHeikinAshi,
  observedSeries,
  syntheticBadge,
  type HeikinAshiParameters,
  type SyntheticBar,
  type SyntheticMethod,
  type SyntheticSeries,
} from "../src/synthetic-views.js";

// Synthetic inputs only: every candle below is made up, and nothing is read from a chain.

const bad = (value: unknown): never => value as never;

function candle(time: number, open: number, high: number, low: number, close: number): Candle {
  return { time, open, high, low, close, volumeBase: 10n, volumeQuote: 100n, trades: 1 };
}

function parameters(interval: Interval = "1m"): HeikinAshiParameters {
  return {
    interval,
    seed: "source-open-close-midpoint",
    gapPolicy: "reseed-after-gap",
    closeFormula: "ohlc-mean",
    openFormula: "previous-synthetic-open-close-midpoint",
  };
}

function series(candles: readonly Candle[]): SyntheticSeries {
  const result = deriveHeikinAshi(candles, "1m");
  if (result.status !== "available") throw new Error("expected an available synthetic series");
  return result.series;
}

function syntheticBar(): SyntheticBar {
  const bar = series([candle(60, 2, 4, 1, 3)]).bars[0];
  if (bar === undefined) throw new Error("expected one synthetic bar");
  return bar;
}

function observed(candles: unknown): unknown {
  return { kind: "observed", synthetic: false, candles };
}

/** A candle whose own fields are trade-shaped but whose prototype carries `synthetic: true`. */
function inheritsSynthetic(time: number): Candle {
  return Object.assign(Object.create({ synthetic: true }) as Candle, candle(time, 2, 4, 1, 3));
}

const PARAMETER_KEYS = ["interval", "seed", "gapPolicy", "closeFormula", "openFormula"] as const;

test("badge text stays exact for every interval deriveHeikinAshi emits", () => {
  for (const interval of Object.keys(INTERVAL_SECONDS) as Interval[]) {
    const expected = "Synthetic: Heikin Ashi (" + interval +
      ", seed source-open-close-midpoint, reseed-after-gap). Not traded prices. Not an order trigger.";
    assert.equal(syntheticBadge("heikin-ashi", parameters(interval)), expected);
    const time = INTERVAL_SECONDS[interval];
    const derived = deriveHeikinAshi([candle(time, 2, 4, 1, 3)], interval);
    assert.equal(derived.status, "available");
    if (derived.status === "available") {
      assert.deepEqual(derived.series.parameters, parameters(interval));
      assert.equal(derived.series.badge, expected);
    }
  }
  // a null-prototype or frozen object is still a plain parameters object
  const bare = Object.assign(Object.create(null) as HeikinAshiParameters, parameters("4h"));
  assert.match(syntheticBadge("heikin-ashi", bare), /^Synthetic: Heikin Ashi \(4h, /);
  assert.match(syntheticBadge("heikin-ashi", Object.freeze(parameters("1d"))), /^Synthetic: Heikin Ashi \(1d, /);
});

test("badge refuses an empty parameters object instead of printing undefined", () => {
  assert.throws(() => syntheticBadge("heikin-ashi", bad({})), {
    name: "TypeError",
    message: "synthetic parameter interval must be a string",
  });
});

test("badge refuses parameters that are not a plain object", () => {
  class Parameters {
    interval = "1m";
  }
  const cases: unknown[] = [
    undefined,
    null,
    "1m",
    42,
    true,
    [],
    [parameters()],
    new Parameters(),
    new Date(0),
    Object.create(parameters()),
    () => parameters(),
  ];
  for (const value of cases) {
    assert.throws(() => syntheticBadge("heikin-ashi", bad(value)), {
      name: "TypeError",
      message: "synthetic badge needs a plain parameters object",
    });
  }
});

test("badge refuses a missing or non-string parameter with a TypeError that names it", () => {
  const notStrings: unknown[] = [undefined, null, 1, 0n, true, {}, ["1m"], { toString: () => "1m" }];
  for (const key of PARAMETER_KEYS) {
    const missing: Record<string, unknown> = { ...parameters() };
    delete missing[key];
    const message = "synthetic parameter " + key + " must be a string";
    assert.throws(() => syntheticBadge("heikin-ashi", bad(missing)), { name: "TypeError", message });
    for (const value of notStrings) {
      assert.throws(() => syntheticBadge("heikin-ashi", bad({ ...parameters(), [key]: value })), { name: "TypeError", message });
    }
  }
});

test("badge refuses an unsupported parameter value with a RangeError naming it", () => {
  const unsupported: Record<(typeof PARAMETER_KEYS)[number], string[]> = {
    interval: ["7m", "1M", "", " 1m", "toString", "__proto__", "hasOwnProperty"],
    seed: ["source-open", "", "SOURCE-OPEN-CLOSE-MIDPOINT", "toString"],
    gapPolicy: ["average-across-gap", "", "constructor"],
    closeFormula: ["ohlc-midpoint", "hlc-mean", ""],
    openFormula: ["source-open-close-midpoint", "", "valueOf"],
  };
  for (const key of PARAMETER_KEYS) {
    for (const value of unsupported[key]) {
      assert.throws(() => syntheticBadge("heikin-ashi", bad({ ...parameters(), [key]: value })), {
        name: "RangeError",
        message: "unsupported synthetic parameter " + key,
      });
    }
  }
});

test("badge checks the method before the parameters and refuses non-string methods", () => {
  const method = (value: unknown): SyntheticMethod => value as SyntheticMethod;
  for (const name of ["renko", "Heikin Ashi", "", "toString", "__proto__", "constructor"]) {
    assert.throws(() => syntheticBadge(method(name), bad({})), { name: "RangeError", message: "unsupported synthetic method" });
  }
  // a String object or a value that stringifies to the method name is not the method name
  for (const value of [undefined, null, 1, new String("heikin-ashi"), { toString: () => "heikin-ashi" }, ["heikin-ashi"]]) {
    assert.throws(() => syntheticBadge(method(value), parameters()), { name: "TypeError", message: "unsupported synthetic method" });
  }
});

test("badge reads each parameter once and shows only checked values", () => {
  const reads: Record<string, number> = {};
  const flipping: Record<string, unknown> = {};
  for (const key of PARAMETER_KEYS) {
    const first = parameters()[key];
    reads[key] = 0;
    Object.defineProperty(flipping, key, {
      enumerable: true,
      get: () => {
        reads[key] = (reads[key] ?? 0) + 1;
        // the first read is valid, any later read would smuggle in another value
        return reads[key] === 1 ? first : "1d";
      },
    });
  }
  assert.match(syntheticBadge("heikin-ashi", bad(flipping)), /^Synthetic: Heikin Ashi \(1m, seed source-open-close-midpoint, /);
  assert.deepEqual(reads, { interval: 1, seed: 1, gapPolicy: 1, closeFormula: 1, openFormula: 1 });
});

test("badge ignores parameters inherited from a polluted Object.prototype", () => {
  const polluted = ["interval", "seed"] as const;
  for (const key of polluted) {
    Object.defineProperty(Object.prototype, key, { value: parameters()[key], configurable: true, writable: true });
  }
  try {
    const partial: Record<string, unknown> = { ...parameters() };
    delete partial["interval"];
    delete partial["seed"];
    assert.equal(partial["interval"], "1m", "the pollution is visible through a plain read");
    assert.throws(() => syntheticBadge("heikin-ashi", bad(partial)), {
      name: "TypeError",
      message: "synthetic parameter interval must be a string",
    });
  } finally {
    for (const key of polluted) delete (Object.prototype as Record<string, unknown>)[key];
  }
  assert.equal(Object.hasOwn(Object.prototype, "interval") || Object.hasOwn(Object.prototype, "seed"), false);
});

test("an inherited synthetic flag is refused as an order-trigger source", () => {
  const trade = candle(120, 3, 6, 2, 5);
  const fromBar = Object.create(syntheticBar()) as Candle;
  const deep = Object.assign(Object.create(Object.create({ synthetic: true })) as Candle, candle(60, 2, 4, 1, 3));
  const odd = Object.assign(Object.create({ synthetic: "yes" }) as Candle, candle(60, 2, 4, 1, 3));
  const unset = Object.assign(Object.create({ synthetic: undefined }) as Candle, candle(60, 2, 4, 1, 3));
  for (const bars of [[inheritsSynthetic(60)], [fromBar], [deep], [odd], [unset], [inheritsSynthetic(60), trade]]) {
    assert.deepEqual(checkTriggerSource(observed(bars)), {
      status: "refused",
      reason: "synthetic-series",
      detail: "series contains synthetic bars",
    });
  }
  // an inherited synthetic: false reads as false, like an own one
  const explicit = Object.assign(Object.create({ synthetic: false }) as Candle, candle(60, 2, 4, 1, 3));
  assert.equal(checkTriggerSource(observed([explicit, trade])).status, "accepted");
});

test("observedSeries and deriveHeikinAshi refuse an inherited synthetic flag", () => {
  const source = [inheritsSynthetic(60), candle(120, 3, 6, 2, 5)];
  assert.throws(() => observedSeries(source), { message: "synthetic bars cannot be marked as observed" });
  assert.throws(() => observedSeries([Object.create(syntheticBar()) as Candle]), /synthetic bars cannot be marked as observed/);
  assert.deepEqual(deriveHeikinAshi(source, "1m"), {
    status: "unavailable",
    reason: "invalid-source-candles",
    detail: "synthetic bars are not trade candles",
  });
});

test("series markers inherited through the prototype are refused as synthetic", () => {
  const candles = [candle(60, 2, 4, 1, 3)];
  const wrapped = [
    Object.create(series(candles)),
    Object.assign(Object.create({ synthetic: true }), { kind: "observed", candles }),
    Object.assign(Object.create({ orderTrigger: "refused" }), { kind: "observed", synthetic: false, candles }),
    Object.assign(Object.create({ kind: "synthetic" }), { synthetic: false, candles }),
  ];
  for (const value of wrapped) {
    assert.deepEqual(checkTriggerSource(value), {
      status: "refused",
      reason: "synthetic-series",
      detail: "synthetic prices were not traded",
    });
  }
});

test("a sparse candle array is refused as unknown-source and names its first hole", () => {
  const a = candle(60, 2, 4, 1, 3);
  const b = candle(180, 3, 6, 2, 5);
  const middle: Candle[] = [a, , b] as Candle[];
  const leading: Candle[] = [, a] as Candle[];
  const trailing: Candle[] = [a];
  trailing.length = 2;
  const empty: Candle[] = [];
  empty.length = 3;
  const cases: [Candle[], number][] = [[middle, 1], [leading, 0], [trailing, 1], [empty, 0]];
  for (const [candles, hole] of cases) {
    assert.deepEqual(checkTriggerSource(observed(candles)), {
      status: "refused",
      reason: "unknown-source",
      detail: "candles must not have holes (hole at " + hole + ")",
    });
  }
});

test("a sparse array is refused before any later bar is read", () => {
  const holder: Candle[] = [candle(60, 2, 4, 1, 3)];
  holder.length = 2;
  let reads = 0;
  Object.defineProperty(holder, 2, {
    enumerable: true,
    get: () => {
      reads += 1;
      return syntheticBar();
    },
  });
  // the shape is checked first; the synthetic bar after the hole is never read
  assert.deepEqual(checkTriggerSource(observed(holder)), {
    status: "refused",
    reason: "unknown-source",
    detail: "candles must not have holes (hole at 1)",
  });
  assert.equal(reads, 0);
});

test("a huge sparse length is refused without walking its holes", () => {
  const target: Candle[] = [candle(60, 2, 4, 1, 3)];
  target.length = 2 ** 32 - 1;
  const probed: string[] = [];
  const probe = (key: string | symbol): void => {
    if (typeof key !== "string" || !/^\d+$/.test(key)) return;
    probed.push(key);
    // a walk over every index would pass this bound long before the end of the array
    if (probed.length > 8) throw new Error("walked past the first hole");
  };
  const proxy = new Proxy(target, {
    has: (t, key) => (probe(key), Reflect.has(t, key)),
    get: (t, key, receiver) => (probe(key), Reflect.get(t, key, receiver)),
    getOwnPropertyDescriptor: (t, key) => (probe(key), Reflect.getOwnPropertyDescriptor(t, key)),
  });
  assert.deepEqual(checkTriggerSource(observed(proxy)), {
    status: "refused",
    reason: "unknown-source",
    detail: "candles must not have holes (hole at 1)",
  });
  assert.ok(probed.every((key) => key === "0" || key === "1"), probed.join(","));
  assert.throws(() => observedSeries(proxy), { name: "TypeError", message: "observed candles must not have holes (hole at 1)" });
});

test("observedSeries refuses sparse arrays and non-arrays with a TypeError", () => {
  const a = candle(60, 2, 4, 1, 3);
  assert.throws(() => observedSeries([a, , candle(180, 3, 6, 2, 5)] as Candle[]), {
    name: "TypeError",
    message: "observed candles must not have holes (hole at 1)",
  });
  for (const value of [{ length: 1, 0: a }, new Set([a]), "candles", undefined, null]) {
    assert.throws(() => observedSeries(bad(value)), { name: "TypeError", message: "observed candles must be an array" });
  }
});

test("deriveHeikinAshi reports a sparse source as invalid, not as empty", () => {
  const middle = [candle(60, 2, 4, 1, 3), , candle(180, 3, 6, 2, 5)] as Candle[];
  const holes: Candle[] = [];
  holes.length = 2;
  for (const [source, hole] of [[middle, 1], [holes, 0]] as [Candle[], number][]) {
    assert.deepEqual(deriveHeikinAshi(source, "1m"), {
      status: "unavailable",
      reason: "invalid-source-candles",
      detail: "source candles must not have holes (hole at " + hole + ")",
    });
  }
});

test("each candle is read once, so the checked bar is the returned bar", () => {
  const trade = candle(60, 2, 4, 1, 3);
  const bar = syntheticBar();
  let reads = 0;
  const flipping: Candle[] = [];
  Object.defineProperty(flipping, 0, {
    enumerable: true,
    configurable: true,
    get: () => {
      reads += 1;
      // a trade candle on the first read, a synthetic bar on every later read
      return reads === 1 ? trade : bar;
    },
  });
  let candleReads = 0;
  const wrapper = {
    kind: "observed",
    synthetic: false,
    get candles(): Candle[] {
      candleReads += 1;
      return flipping;
    },
  };
  const result = checkTriggerSource(wrapper);
  assert.deepEqual(result, { status: "accepted", candles: [trade] });
  if (result.status === "accepted") {
    assert.equal(result.candles[0], trade);
    assert.notEqual(result.candles, flipping);
  }
  assert.equal(reads, 1);
  assert.equal(candleReads, 1);

  reads = 0;
  const marked = observedSeries(flipping);
  assert.equal(marked.candles[0], trade);
  assert.notEqual(marked.candles, flipping);
  assert.equal(reads, 1);
});

test("dense observed candles are still accepted and copied", () => {
  const candles = [candle(60, 2, 4, 1, 3), { ...candle(120, 3, 6, 2, 5), synthetic: false }];
  const marked = observedSeries(candles);
  assert.deepEqual(marked, { kind: "observed", synthetic: false, candles });
  assert.notEqual(marked.candles, candles);
  const result = checkTriggerSource(marked);
  assert.deepEqual(result, { status: "accepted", candles });
  if (result.status === "accepted") assert.notEqual(result.candles, marked.candles);
  assert.equal(series(candles).sourceCandles, 2);
});
