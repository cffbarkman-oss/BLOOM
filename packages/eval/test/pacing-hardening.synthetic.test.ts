import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_PACING, RateBudget, acquire, pacingDelayMs, type PacingOptions } from "../src/pacing.js";

// Synthetic and offline: each clock and random source is a fixed function, and the waiting tests use mock timers.

/** setTimeout fires after 1 ms for any longer delay; see the Node timers documentation. */
const TIMER_MAX_MS = 2_147_483_647;

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Lets a test pass values that the TypeScript signature rules out, as a JavaScript caller could. */
const loose = (value: unknown) => value as PacingOptions;
const fixed = (value: unknown) => () => value as number;

const NON_FINITE = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
const NOT_NUMBERS: unknown[] = ["1200", "", undefined, null, 10n, {}, [], true];

describe("pacingDelayMs: options", () => {
  test("defaults give 1200 ms plus 0..400 ms of jitter, rounded to whole ms", () => {
    assert.equal(pacingDelayMs(DEFAULT_PACING, () => 0), 1200);
    assert.equal(pacingDelayMs(DEFAULT_PACING, () => 0.5), 1400);
    assert.equal(pacingDelayMs(DEFAULT_PACING, () => 1), 1600);
    assert.equal(pacingDelayMs({ baseMs: 1000, jitterMs: 1, maxPerMinute: 1 }, () => 0.5), 1001);
    assert.equal(pacingDelayMs({ baseMs: 0, jitterMs: 0, maxPerMinute: 1 }, () => 1), 0);
    const drawn = pacingDelayMs(DEFAULT_PACING);
    assert.ok(Number.isSafeInteger(drawn) && drawn >= 1200 && drawn <= 1600, `default Math.random gave ${drawn}`);
  });

  test("a NaN or infinite baseMs or jitterMs throws RangeError (main returned NaN or Infinity)", () => {
    for (const bad of NON_FINITE) {
      assert.throws(() => pacingDelayMs({ baseMs: bad, jitterMs: 100, maxPerMinute: 10 }, () => 0.5),
        { name: "RangeError", message: /baseMs must be a finite number/ }, `baseMs ${bad}`);
      assert.throws(() => pacingDelayMs({ baseMs: 100, jitterMs: bad, maxPerMinute: 10 }, () => 0.5),
        { name: "RangeError", message: /jitterMs must be a finite number/ }, `jitterMs ${bad}`);
    }
  });

  test("non-number delays throw RangeError instead of coercing (main read '1200' as a 20-minute delay)", () => {
    for (const bad of NOT_NUMBERS) {
      assert.throws(() => pacingDelayMs(loose({ baseMs: bad, jitterMs: 400, maxPerMinute: 20 }), () => 0.5),
        { name: "RangeError", message: /baseMs must be a finite number/ }, `baseMs ${String(bad)}`);
      assert.throws(() => pacingDelayMs(loose({ baseMs: 1200, jitterMs: bad, maxPerMinute: 20 }), () => 0.5),
        { name: "RangeError", message: /jitterMs must be a finite number/ }, `jitterMs ${String(bad)}`);
    }
  });

  test("negative delays throw RangeError; negative zero counts as zero", () => {
    assert.throws(() => pacingDelayMs({ baseMs: -1, jitterMs: 0, maxPerMinute: 1 }, () => 0),
      { name: "RangeError", message: /baseMs must not be negative/ });
    assert.throws(() => pacingDelayMs({ baseMs: 0, jitterMs: -Number.MIN_VALUE, maxPerMinute: 1 }, () => 0),
      { name: "RangeError", message: /jitterMs must not be negative/ });
    assert.equal(pacingDelayMs({ baseMs: -0, jitterMs: 10, maxPerMinute: 1 }, () => 1), 10);
  });

  test("options that are not an object throw TypeError (main returned NaN for a number)", () => {
    for (const bad of [null, undefined, 5, "options", true, 1n]) {
      assert.throws(() => pacingDelayMs(loose(bad), () => 0.5),
        { name: "TypeError", message: "options must be an object" }, `options ${String(bad)}`);
    }
  });

  test("the delay range stops at the setTimeout maximum of 2147483647 ms", () => {
    assert.equal(pacingDelayMs({ baseMs: TIMER_MAX_MS, jitterMs: 0, maxPerMinute: 1 }, () => 1), TIMER_MAX_MS);
    assert.equal(pacingDelayMs({ baseMs: TIMER_MAX_MS - 647, jitterMs: 647, maxPerMinute: 1 }, () => 1), TIMER_MAX_MS);
    const tooLong: Array<[number, number]> = [
      [TIMER_MAX_MS, 1],
      [0, TIMER_MAX_MS + 1],
      [Number.MAX_SAFE_INTEGER, 0],
      [Number.MAX_VALUE, Number.MAX_VALUE], // main: the sum overflowed to Infinity
    ];
    for (const [baseMs, jitterMs] of tooLong) {
      assert.throws(() => pacingDelayMs({ baseMs, jitterMs, maxPerMinute: 1 }, () => 1),
        { name: "RangeError", message: /must not exceed 2147483647 ms/ }, `${baseMs} + ${jitterMs}`);
    }
  });

  test("every option is read once, so a changing getter cannot slip past the check", () => {
    const reads = { baseMs: 0, jitterMs: 0 };
    const shifty = {
      get baseMs() { reads.baseMs += 1; return reads.baseMs === 1 ? 1000 : Number.NaN; },
      get jitterMs() { reads.jitterMs += 1; return reads.jitterMs === 1 ? 200 : -5_000; },
      maxPerMinute: 1,
    };
    assert.equal(pacingDelayMs(shifty, () => 0.5), 1100);
    assert.deepEqual(reads, { baseMs: 1, jitterMs: 1 });
  });
});

describe("pacingDelayMs: random source", () => {
  test("a random source that is not a function throws TypeError", () => {
    for (const bad of [null, 0.5, "random", {}]) {
      assert.throws(() => pacingDelayMs(DEFAULT_PACING, bad as () => number),
        { name: "TypeError", message: "random must be a function" }, `random ${String(bad)}`);
    }
  });

  test("a draw outside [0, 1] or not a finite number throws RangeError (main stretched the delay)", () => {
    const bad: unknown[] = [-Number.MIN_VALUE, -0.01, 1 + Number.EPSILON, 2, ...NON_FINITE, "0.5", undefined, null, 1n];
    for (const draw of bad) {
      assert.throws(() => pacingDelayMs(DEFAULT_PACING, fixed(draw)),
        { name: "RangeError", message: "random() must return a finite number in [0, 1]" }, `draw ${String(draw)}`);
    }
  });

  test("random() is called once per delay, and never when the options are refused", () => {
    let calls = 0;
    const counted = () => { calls += 1; return 0.25; };
    assert.equal(pacingDelayMs(DEFAULT_PACING, counted), 1300);
    assert.equal(calls, 1);
    const refused = [
      loose(null),
      { baseMs: Number.NaN, jitterMs: 0, maxPerMinute: 1 },
      { baseMs: 0, jitterMs: -1, maxPerMinute: 1 },
      { baseMs: TIMER_MAX_MS, jitterMs: 1, maxPerMinute: 1 },
    ];
    for (const options of refused) assert.throws(() => pacingDelayMs(options, counted));
    assert.equal(calls, 1);
  });

  test("edge draws keep each delay a safe integer between base and base plus jitter", () => {
    const draws = [0, Number.MIN_VALUE, Number.EPSILON, 0.5, 1 - Number.EPSILON, 1];
    const shapes: Array<[number, number]> = [[0, 0], [0, 1], [1200, 400], [0.4, 0.2], [TIMER_MAX_MS - 400, 400], [0, TIMER_MAX_MS]];
    for (const [baseMs, jitterMs] of shapes) {
      for (const draw of draws) {
        const delay = pacingDelayMs({ baseMs, jitterMs, maxPerMinute: 1 }, () => draw);
        assert.ok(Number.isSafeInteger(delay), `${baseMs}/${jitterMs}/${draw} gave ${delay}`);
        assert.ok(delay >= Math.round(baseMs) && delay <= Math.round(baseMs + jitterMs), `${baseMs}/${jitterMs}/${draw} gave ${delay}`);
        assert.ok(delay <= TIMER_MAX_MS);
      }
    }
  });
});

describe("RateBudget: construction", () => {
  test("accepts 1, 20 and Number.MAX_SAFE_INTEGER requests per minute", () => {
    for (const max of [1, 20, Number.MAX_SAFE_INTEGER]) assert.equal(new RateBudget(max).take(0), true);
  });

  test("rejects caps that are not safe integers of at least 1 with RangeError (main took 2^53)", () => {
    const bad: unknown[] = [0, -1, 1.5, ...NON_FINITE, Number.MAX_SAFE_INTEGER + 1, 2 ** 64, "3", undefined, null, 3n];
    for (const max of bad) {
      assert.throws(() => new RateBudget(max as number), { name: "RangeError", message: /positive integer/ }, `max ${String(max)}`);
    }
  });
});

describe("RateBudget: take(nowMs)", () => {
  const REFUSED_NOW: unknown[] = [...NON_FINITE, Number.MAX_SAFE_INTEGER + 1, -(2 ** 53), 2 ** 70, "5", undefined, null, 5n];

  test("a NaN, infinite, unsafe or non-number nowMs throws RangeError and records no stamp", () => {
    const budget = new RateBudget(1);
    for (const nowMs of REFUSED_NOW) {
      assert.throws(() => budget.take(nowMs as number), { name: "RangeError", message: /nowMs must be a finite number/ }, `nowMs ${String(nowMs)}`);
    }
    assert.equal(budget.take(0), true);
    assert.equal(budget.take(59_999), false);
    assert.equal(budget.take(60_000), true);
  });

  test("after a refused NaN or Infinity the window still refills (main kept the bad stamp forever)", () => {
    for (const poison of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const budget = new RateBudget(2);
      assert.throws(() => budget.take(poison), RangeError);
      assert.equal(budget.take(0), true);
      assert.equal(budget.take(1), true);
      assert.equal(budget.take(2), false);
      assert.equal(budget.take(60_001), true, `window did not refill after ${poison}`);
    }
  });

  test("an unsafe clock is refused rather than granting without limit (main granted 2^70 twice)", () => {
    const budget = new RateBudget(1);
    assert.throws(() => budget.take(2 ** 70), RangeError);
    assert.throws(() => budget.take(2 ** 70), RangeError);
    assert.equal(budget.take(5), true);
    assert.equal(budget.take(5), false);
  });

  test("the safe extremes and a fractional clock keep the exact 60 000 ms window", () => {
    const high = new RateBudget(1);
    assert.equal(high.take(Number.MAX_SAFE_INTEGER - 60_000), true);
    assert.equal(high.take(Number.MAX_SAFE_INTEGER - 1), false);
    assert.equal(high.take(Number.MAX_SAFE_INTEGER), true);
    const low = new RateBudget(1);
    assert.equal(low.take(-Number.MAX_SAFE_INTEGER), true);
    assert.equal(low.take(-Number.MAX_SAFE_INTEGER + 59_999), false);
    assert.equal(low.take(-Number.MAX_SAFE_INTEGER + 60_000), true);
    const fractional = new RateBudget(1);
    assert.equal(fractional.take(0.25), true);
    assert.equal(fractional.take(60_000.125), false);
    assert.equal(fractional.take(60_000.25), true);
  });
});

describe("acquire", () => {
  test("a clock reading NaN, Infinity or an unsafe value rejects at once and leaves the budget unused", async () => {
    for (const reading of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2 ** 60]) {
      const budget = new RateBudget(1);
      await assert.rejects(acquire(budget, () => reading), { name: "RangeError", message: /nowMs must be a finite number/ });
      assert.equal(budget.take(0), true, `budget was used by ${reading}`);
    }
  });

  test("a granted request is recorded at the clock reading", async () => {
    const budget = new RateBudget(1);
    await acquire(budget, () => 5);
    assert.equal(budget.take(5), false);
    assert.equal(budget.take(60_005), true);
  });

  test("a full budget waits 1 s per retry and grants once the window frees", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const budget = new RateBudget(1);
    assert.equal(budget.take(0), true);
    const readings = [30_000, 59_000, 60_000];
    let state: "pending" | "granted" | Error = "pending";
    const status = () => state; // read via a call so that the asserts below do not narrow its type
    void acquire(budget, () => readings.shift()!).then(() => { state = "granted"; }, (error: Error) => { state = error; });
    await settle();
    assert.equal(status(), "pending");
    t.mock.timers.tick(999);
    await settle();
    assert.deepEqual(readings, [59_000, 60_000]);
    t.mock.timers.tick(1);
    await settle();
    assert.equal(status(), "pending");
    t.mock.timers.tick(1_000);
    await settle();
    assert.equal(status(), "granted");
    assert.deepEqual(readings, []);
    assert.equal(budget.take(60_000), false);
  });

  test("a clock that turns NaN while waiting rejects instead of retrying forever (main looped)", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const budget = new RateBudget(1);
    assert.equal(budget.take(0), true);
    const readings = [30_000, Number.NaN];
    let state: "pending" | "granted" | Error = "pending";
    const status = () => state; // read via a call so that the asserts below do not narrow its type
    void acquire(budget, () => readings.shift()!).then(() => { state = "granted"; }, (error: Error) => { state = error; });
    await settle();
    assert.equal(status(), "pending");
    t.mock.timers.tick(1_000);
    await settle();
    assert.ok(status() instanceof RangeError, `acquire settled as ${String(status())}`);
    assert.equal(budget.take(60_000), true);
  });
});
