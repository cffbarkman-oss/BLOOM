/**
 * Synthetic hardening tests for resampleOhlcv: untyped options and sparse bar arrays.
 *
 * Every bar here is made up in the test. No network, no clock, no environment, no files.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  ResampleError,
  resampleOhlcv,
  type OhlcvBar,
  type ResampleErrorCode,
  type ResampleOptions,
  type ResampleResult,
} from "../src/resample.js";

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 11, 17, 12, 0, 0);
const OPTIONS: ResampleOptions = { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE };

/** A 1m bar whose fields encode its minute, so a mix-up is visible. */
function minuteBar(minute: number): OhlcvBar {
  const m = 100n * BigInt(minute + 1);
  return { startMs: T0 + minute * MINUTE, open: m + 5n, high: m + 9n, low: m + 1n, close: m + 4n, volume: BigInt(minute + 1) * 1_000n };
}

function dense(count: number): OhlcvBar[] {
  return Array.from({ length: count }, (_, minute) => minuteBar(minute));
}

/** Asserts a typed ResampleError (never a raw TypeError) with this code, position and message. */
function refuses(run: () => unknown, code: ResampleErrorCode, position: number | null, message?: RegExp): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof ResampleError, "expected a ResampleError, got " + String(error));
    assert.equal(error.name, "ResampleError");
    assert.equal(error.code, code);
    assert.equal(error.position, position);
    if (message !== undefined) assert.match(error.message, message);
    return true;
  });
}

function withOptions(options: unknown): ResampleOptions {
  return options as ResampleOptions;
}

function asBars(bars: unknown): OhlcvBar[] {
  return bars as OhlcvBar[];
}

/** Deterministic 32-bit LCG so the property check is reproducible offline. */
function lcg(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1_664_525) + 1_013_904_223) >>> 0;
    return x;
  };
}

function bucketsOf(result: ResampleResult) {
  assert.equal(result.status, "resampled");
  return result.status === "resampled" ? result.buckets : [];
}

describe("resampleOhlcv options guard", () => {
  test("null or undefined options are refused as invalid-interval", () => {
    refuses(() => resampleOhlcv([minuteBar(0)], withOptions(null)), "invalid-interval", null, /options must be an object/);
    refuses(() => resampleOhlcv([minuteBar(0)], withOptions(undefined)), "invalid-interval", null, /options must be an object/);
  });

  test("primitive options of every kind are refused as invalid-interval", () => {
    for (const options of [0, MINUTE, Number.NaN, "5m", "", true, false, 5n, Symbol("options")]) {
      refuses(() => resampleOhlcv([minuteBar(0)], withOptions(options)), "invalid-interval", null, /options must be an object/);
    }
  });

  test("a callable with interval fields is not an options object", () => {
    const callable = Object.assign(() => undefined, { baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE });
    refuses(() => resampleOhlcv([minuteBar(0)], withOptions(callable)), "invalid-interval", null, /options must be an object/);
  });

  test("the options check runs before the bars are looked at", () => {
    // Intervals are checked first, so bad options win over bad bars, sparse ones included.
    refuses(() => resampleOhlcv(asBars("bars"), withOptions(null)), "invalid-interval", null);
    refuses(() => resampleOhlcv(asBars(new Array(3)), withOptions(null)), "invalid-interval", null);
  });

  test("objects without usable intervals stay invalid-interval", () => {
    for (const options of [{}, [], Object.create(null), { baseIntervalMs: "60000", targetIntervalMs: "300000" }]) {
      refuses(() => resampleOhlcv([minuteBar(0)], withOptions(options)), "invalid-interval", null, /positive safe integers/);
    }
  });

  test("a null-prototype options object with valid intervals still resamples", () => {
    const options = Object.assign(Object.create(null) as Record<string, unknown>, OPTIONS);
    const buckets = bucketsOf(resampleOhlcv(dense(5), withOptions(options)));
    assert.equal(buckets.length, 1);
    assert.equal(buckets[0]?.kind, "bar");
  });
});

describe("resampleOhlcv sparse bar arrays", () => {
  test("a deleted bar in the middle is refused at its index", () => {
    const sparse = dense(3);
    delete sparse[1];
    assert.equal(sparse.length, 3);
    assert.equal(1 in sparse, false);
    refuses(() => resampleOhlcv(sparse, OPTIONS), "invalid-bar", 1, /bar 1 is a hole in a sparse array/);
  });

  test("a hole is refused with an explicit window as well", () => {
    const sparse = dense(3);
    delete sparse[2];
    const window = { startMs: T0, endMs: T0 + 10 * MINUTE };
    refuses(() => resampleOhlcv(sparse, { ...OPTIONS, window }), "invalid-bar", 2, /hole/);
  });

  test("an array made with new Array(n) is refused at position 0", () => {
    refuses(() => resampleOhlcv(asBars(new Array(2)), OPTIONS), "invalid-bar", 0, /bar 0 is a hole/);
    refuses(() => resampleOhlcv(asBars(new Array(1)), OPTIONS), "invalid-bar", 0, /bar 0 is a hole/);
  });

  test("trailing holes from a grown length are refused at the first", () => {
    const grown = dense(2);
    grown.length = 5;
    refuses(() => resampleOhlcv(grown, OPTIONS), "invalid-bar", 2, /bar 2 is a hole/);
  });

  test("an elided array literal is refused at the elided index", () => {
    const elided = [minuteBar(0), , minuteBar(2)];
    refuses(() => resampleOhlcv(asBars(elided), OPTIONS), "invalid-bar", 1, /hole/);
  });

  test("a huge sparse array is refused at its first hole without walking it", () => {
    const huge: OhlcvBar[] = [];
    huge[2 ** 32 - 2] = minuteBar(0);
    assert.equal(huge.length, 2 ** 32 - 1);
    refuses(() => resampleOhlcv(huge, OPTIONS), "invalid-bar", 0, /hole/);
    refuses(() => resampleOhlcv(asBars(new Array(2 ** 32 - 1)), OPTIONS), "invalid-bar", 0, /hole/);
  });

  test("an index inherited from the prototype is not a bar the caller sent", () => {
    const sparse = dense(3);
    delete sparse[1];
    Object.setPrototypeOf(sparse, Object.create(Array.prototype, { 1: { value: minuteBar(1), enumerable: true } }) as object);
    assert.ok(Array.isArray(sparse));
    assert.equal(1 in sparse, true, "the inherited index is visible to the in operator");
    refuses(() => resampleOhlcv(sparse, OPTIONS), "invalid-bar", 1, /hole/);
  });

  test("an explicit undefined element is a malformed bar, not a hole", () => {
    refuses(() => resampleOhlcv(asBars([minuteBar(0), undefined]), OPTIONS), "invalid-bar", 1, /bar 1 is not an object/);
  });

  test("problems are reported in index order, holes and malformed bars alike", () => {
    refuses(() => resampleOhlcv(asBars([, null]), OPTIONS), "invalid-bar", 0, /bar 0 is a hole/);
    refuses(() => resampleOhlcv(asBars([null, ,]), OPTIONS), "invalid-bar", 0, /bar 0 is not an object/);
    refuses(() => resampleOhlcv(asBars([minuteBar(0), { ...minuteBar(1), close: 1n }, , minuteBar(3)]), OPTIONS), "inconsistent-bar", 1);
  });

  test("a hole is refused before duplicate bars are looked for", () => {
    const sparse = [minuteBar(0), minuteBar(0), minuteBar(2)];
    delete sparse[2];
    // The duplicate pair sits before the hole in index order, but duplicates are found only after
    // every position is checked, so the hole is the first refusal.
    refuses(() => resampleOhlcv(sparse, OPTIONS), "invalid-bar", 2, /hole/);
  });

  test("the refused sparse input is left exactly as it was", () => {
    const sparse = dense(4);
    delete sparse[2];
    const before = { length: sparse.length, keys: Object.keys(sparse), values: sparse.slice() };
    refuses(() => resampleOhlcv(sparse, OPTIONS), "invalid-bar", 2);
    assert.equal(sparse.length, before.length);
    assert.deepEqual(Object.keys(sparse), before.keys);
    assert.deepEqual(sparse.slice(), before.values);
    assert.equal(2 in sparse, false);
  });

  test("seeded random holes are always refused at the lowest deleted index", () => {
    const next = lcg(0x5eed_2026);
    for (let round = 0; round < 200; round += 1) {
      const count = 1 + (next() % 40);
      const bars = dense(count);
      const deleted = new Set<number>();
      const holes = 1 + (next() % Math.min(count, 4));
      while (deleted.size < holes) deleted.add(next() % count);
      for (const index of deleted) delete bars[index];
      const first = Math.min(...deleted);
      refuses(() => resampleOhlcv(bars, OPTIONS), "invalid-bar", first, new RegExp("bar " + first + " is a hole"));
    }
  });
});

describe("resampleOhlcv dense arrays after the guard", () => {
  test("a dense out-of-order array resamples as before", () => {
    const shuffled = [minuteBar(7), minuteBar(0), minuteBar(4), minuteBar(5), minuteBar(1)];
    const buckets = bucketsOf(resampleOhlcv(shuffled, OPTIONS));
    assert.deepEqual(buckets, [
      { kind: "bar", startMs: T0, endMs: T0 + 5 * MINUTE, open: 105n, high: 509n, low: 101n, close: 504n, volume: 8_000n, sourceBars: 3, expectedSourceBars: 5, partial: false },
      { kind: "bar", startMs: T0 + 5 * MINUTE, endMs: T0 + 10 * MINUTE, open: 605n, high: 809n, low: 601n, close: 804n, volume: 14_000n, sourceBars: 2, expectedSourceBars: 5, partial: true },
    ]);
  });

  test("a frozen dense array with an extra named property resamples unchanged", () => {
    const bars = Object.freeze(Object.assign(dense(5), { note: "not an index" }));
    const buckets = bucketsOf(resampleOhlcv(bars, OPTIONS));
    assert.equal(buckets.length, 1);
    const only = buckets[0];
    assert.ok(only !== undefined && only.kind === "bar");
    assert.equal(only.sourceBars, 5);
    assert.equal(only.volume, 15_000n);
  });

  test("an empty dense array is still empty, not refused", () => {
    assert.deepEqual(resampleOhlcv([], OPTIONS), { status: "empty", baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE });
  });

  test("duplicate positions still name the caller's original indices", () => {
    refuses(() => resampleOhlcv([minuteBar(3), minuteBar(1), minuteBar(3)], OPTIONS), "duplicate-bar", 2, /bars 0 and 2 both start/);
  });
});
