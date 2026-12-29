import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { boundQuoteAge } from "../src/crosschain-clock-offset.js";
import type {
  ClockSample, ClockSampleLimits, QuoteAgeBound, QuoteAgeEvidence,
} from "../src/crosschain-clock-offset.js";

// Synthetic times only: no provider, network, key or real clock.
/** 2026-12-28T00:00:00Z in Unix milliseconds: "now" on the local clock. */
const NOW = 1_798_416_000_000;
const LIMITS: ClockSampleLimits = { minSamples: 1, maxSampleAgeMs: 60_000 };

/**
 * One simulated request. The source runs `offset` ms ahead of the local clock. It reads its clock
 * `out` ms after the sending. The answer takes another `back` ms.
 */
const request = (sentAtMs: number, out: number, back: number, offset: number): ClockSample =>
  ({ sentAtMs, sourceAtMs: sentAtMs + out + offset, receivedAtMs: sentAtMs + out + back });

/** A quote that is truly `age` ms old at NOW. Its source runs `offset` ms ahead. */
const quote = (age: number, offset: number, samples: readonly ClockSample[]): QuoteAgeEvidence =>
  ({ samples, quoteSourceAtMs: NOW - age + offset, nowMs: NOW });

const unknown = (reason: string) => ({ status: "unknown", reason, worstCaseAgeMs: "unknown" });

function bounded(result: QuoteAgeBound): Extract<QuoteAgeBound, { readonly status: "bounded" }> {
  assert.equal(result.status, "bounded");
  return result as Extract<QuoteAgeBound, { readonly status: "bounded" }>;
}

function permutations<T>(items: readonly T[]): readonly (readonly T[])[] {
  return items.length === 0 ? [[]]
    : items.flatMap((item, at) => permutations(items.filter((_, index) => index !== at)).map(rest => [item, ...rest]));
}

/** Caller data that does not fit the types. */
const badSample = (value: unknown): ClockSample => value as ClockSample;
const badEvidence = (value: unknown): QuoteAgeEvidence => value as QuoteAgeEvidence;
const badLimits = (value: unknown): ClockSampleLimits => value as ClockSampleLimits;

describe("a clock that is off", () => {
  test("a source 400 ms fast cannot bring a quote of 800 ms under a 500 ms limit", () => {
    const evidence = quote(800, 400, [request(NOW - 300, 30, 50, 400), request(NOW - 150, 45, 20, 400)]);
    const apparentAge = NOW - (evidence.quoteSourceAtMs as number);
    assert.equal(apparentAge, 400, "without a correction the quote looks fresh enough");

    const result = bounded(boundQuoteAge(evidence, LIMITS));
    assert.ok(result.worstCaseAgeMs >= 800);
    assert.deepEqual(result,
      { status: "bounded", worstCaseAgeMs: 830, offsetMinMs: 380, offsetMaxMs: 430, samplesUsed: 2 });
  });

  test("a source 400 ms slow does not make a fresh quote look old", () => {
    const evidence = quote(200, -400, [request(NOW - 150, 30, 50, -400)]);
    assert.equal(NOW - (evidence.quoteSourceAtMs as number), 600, "without a correction the quote looks too old");
    assert.deepEqual(boundQuoteAge(evidence, LIMITS),
      { status: "bounded", worstCaseAgeMs: 230, offsetMinMs: -450, offsetMaxMs: -370, samplesUsed: 1 });
  });

  test("one sample gives exactly the offsets that its local times allow", () => {
    const sample = { sentAtMs: NOW - 100, sourceAtMs: NOW + 7, receivedAtMs: NOW - 10 };
    const { offsetMinMs, offsetMaxMs, worstCaseAgeMs } =
      bounded(boundQuoteAge({ samples: [sample], quoteSourceAtMs: NOW - 1_000, nowMs: NOW }, LIMITS));
    assert.equal(offsetMinMs, sample.sourceAtMs - sample.receivedAtMs);
    assert.equal(offsetMaxMs, sample.sourceAtMs - sample.sentAtMs);
    assert.equal(worstCaseAgeMs, 1_000 + 107);
  });

  test("each end of the overlap may come from another sample", () => {
    const quickOut = request(NOW - 900, 2, 80, 400);
    const quickBack = request(NOW - 500, 90, 3, 400);
    const ends = (samples: readonly ClockSample[]) => {
      const { offsetMinMs, offsetMaxMs } = bounded(boundQuoteAge(quote(800, 400, samples), LIMITS));
      return [offsetMinMs, offsetMaxMs];
    };
    assert.deepEqual(ends([quickOut]), [320, 402]);
    assert.deepEqual(ends([quickBack]), [397, 490]);
    assert.deepEqual(ends([quickOut, quickBack]), [397, 402]);
  });

  test("for any offset the bound exceeds the true age by the shortest outbound delay", () => {
    const DAY = 86_400_000;
    const delay = fc.integer({ min: 0, max: 2_000 });
    const offsets = fc.oneof(fc.integer({ min: -1_000, max: 1_000 }), fc.integer({ min: -400 * DAY, max: 400 * DAY }));
    fc.assert(fc.property(
      offsets, fc.nat(30_000), fc.array(fc.tuple(delay, delay, fc.nat(50_000)), { minLength: 1, maxLength: 6 }),
      (offset, trueAge, trips) => {
        const samples = trips.map(([out, back, idle]) => request(NOW - idle - out - back, out, back, offset));
        const result = bounded(boundQuoteAge(quote(trueAge, offset, samples), LIMITS));
        assert.ok(result.worstCaseAgeMs >= trueAge, "never below the true age");
        assert.ok(result.offsetMinMs <= offset && offset <= result.offsetMaxMs, "the true offset is inside");
        // Known from the simulation alone, so this also proves that the bound is not needlessly wide.
        assert.equal(result.worstCaseAgeMs, trueAge + Math.min(...trips.map(([out]) => out)));
        assert.equal(result.offsetMinMs, offset - Math.min(...trips.map(([, back]) => back)));
        assert.equal(result.samplesUsed, trips.length);
      },
    ), { seed: 1819, numRuns: 2_000 });
  });

  test("a source that reports whole seconds hides less than one second, as documented", () => {
    const wholeSeconds = (sourceAtMs: number) => Math.floor(sourceAtMs / 1_000) * 1_000;
    // Both source readings fall in the same second: the quote at its start and the sample at its end.
    const sample = request(NOW - 1, 0, 1, 0);
    const evidence = {
      samples: [{ ...sample, sourceAtMs: wholeSeconds(sample.sourceAtMs) }],
      quoteSourceAtMs: wholeSeconds(NOW - 1_000), nowMs: NOW,
    };
    assert.equal(bounded(boundQuoteAge(evidence, LIMITS)).worstCaseAgeMs, 1_000 - 999);
  });
});

describe("a clock that was set", () => {
  // Round trips of 30 + 50 ms and 45 + 20 ms around a step of the source clock.
  const before = request(NOW - 900, 30, 50, 400);
  const after = (step: number) => request(NOW - 300, 45, 20, 400 + step);

  test("a step that no single offset can explain is unknown, forward and back", () => {
    for (const step of [51, -96, 1_000, -1_000, 86_400_000, -86_400_000]) {
      for (const samples of [[before, after(step)], [after(step), before]]) {
        assert.deepEqual(boundQuoteAge(quote(100, 400 + step, samples), LIMITS), unknown("clock-step"), String(step));
      }
    }
  });

  test("the smallest visible step is one millisecond more than the two delays around it", () => {
    // Forward the delays are 30 out and 20 back. Backward they are 45 out and 50 back.
    for (const [hidden, visible] of [[50, 51], [-95, -96]] as const) {
      const { offsetMinMs, offsetMaxMs } =
        bounded(boundQuoteAge(quote(100, 400 + hidden, [before, after(hidden)]), LIMITS));
      assert.equal(offsetMinMs, offsetMaxMs, "the intervals share exactly one offset");
      assert.deepEqual(
        boundQuoteAge(quote(100, 400 + visible, [before, after(visible)]), LIMITS), unknown("clock-step"));
    }
  });

  test("a hidden step lowers the age by no more than the way back", () => {
    assert.equal(bounded(boundQuoteAge(quote(100, 450, [before, after(50)]), LIMITS)).worstCaseAgeMs, 100 - 20);
  });

  test("one contradicting sample is enough, however many agree", () => {
    const agreeing = [1, 2, 3, 4, 5].map(turn => request(NOW - turn * 200, 10, 10, 400));
    assert.equal(boundQuoteAge(quote(800, 400, agreeing), LIMITS).status, "bounded");
    assert.deepEqual(
      boundQuoteAge(quote(800, 400, [...agreeing, request(NOW - 100, 10, 10, 0)]), LIMITS), unknown("clock-step"));
  });

  test("a local clock that was set back shows as an answer before its request", () => {
    const good = request(NOW - 300, 30, 50, 400);
    const back = { sentAtMs: NOW - 100, sourceAtMs: NOW + 300, receivedAtMs: NOW - 101 };
    assert.deepEqual(boundQuoteAge(quote(800, 400, [back]), LIMITS), unknown("clock-step"));
    assert.deepEqual(boundQuoteAge(quote(800, 400, [good, back, good]), LIMITS), unknown("clock-step"));
    const instant = { ...back, receivedAtMs: back.sentAtMs };
    assert.equal(boundQuoteAge(quote(800, 400, [instant]), LIMITS).status, "bounded", "no delay at all is possible");
  });

  test("a local clock that was set back shows as an answer after the present", () => {
    const good = request(NOW - 300, 30, 50, 400);
    // The interval of the late sample contains the true offset, so only its arrival gives it away.
    const late = (receivedAtMs: number) => ({ sentAtMs: NOW - 100, sourceAtMs: NOW + 320, receivedAtMs });
    assert.equal(boundQuoteAge(quote(800, 400, [good, late(NOW)]), LIMITS).status, "bounded");
    assert.deepEqual(boundQuoteAge(quote(800, 400, [good, late(NOW + 1)]), LIMITS), unknown("clock-step"));
    // It says so even when the request itself is too old to be used.
    const lateAndOld = { ...late(NOW + 1), sentAtMs: NOW - 90_000 };
    assert.deepEqual(boundQuoteAge(quote(800, 400, [good, lateAndOld]), LIMITS), unknown("clock-step"));
  });

  test("a contradiction is named before a shortage", () => {
    const samples = [before, after(1_000)];
    assert.deepEqual(
      boundQuoteAge(quote(800, 400, samples), { minSamples: 3, maxSampleAgeMs: 60_000 }), unknown("clock-step"));
  });
});

describe("too little evidence", () => {
  const recent = (count: number) => Array.from({ length: count }, (_, turn) => request(NOW - 500 - turn, 10, 10, 400));

  test("the minimum itself is enough and one fewer is not", () => {
    const limits = { minSamples: 3, maxSampleAgeMs: 60_000 };
    assert.equal(bounded(boundQuoteAge(quote(800, 400, recent(3)), limits)).samplesUsed, 3);
    assert.deepEqual(boundQuoteAge(quote(800, 400, recent(2)), limits), unknown("too-few-samples"));
    assert.deepEqual(boundQuoteAge(quote(800, 400, []), LIMITS), unknown("too-few-samples"));
  });

  test("a sample may be exactly as old as the limit, counted from its sending", () => {
    const limits = { minSamples: 1, maxSampleAgeMs: 500 };
    assert.equal(boundQuoteAge(quote(800, 400, [request(NOW - 500, 10, 10, 400)]), limits).status, "bounded");
    // This one arrived 1 ms ago. The source may still have read its clock 501 ms ago.
    assert.deepEqual(
      boundQuoteAge(quote(800, 400, [request(NOW - 501, 10, 490, 400)]), limits), unknown("samples-too-old"));
  });

  test("the reason tells old samples from missing ones", () => {
    const limits = { minSamples: 2, maxSampleAgeMs: 1_000 };
    const old = request(NOW - 5_000, 10, 10, 400);
    assert.deepEqual(boundQuoteAge(quote(800, 400, [...recent(1), old]), limits), unknown("samples-too-old"));
    assert.deepEqual(boundQuoteAge(quote(800, 400, [old, old]), limits), unknown("samples-too-old"));
    assert.deepEqual(boundQuoteAge(quote(800, 400, [old]), limits), unknown("too-few-samples"));
  });

  test("an old sample neither narrows the offset nor contradicts recent ones, whatever it says", () => {
    const limits = { minSamples: 2, maxSampleAgeMs: 1_000 };
    const expected = boundQuoteAge(quote(800, 400, recent(2)), limits);
    assert.equal(expected.status, "bounded");
    for (const old of [request(NOW - 5_000, 0, 0, 400), request(NOW - 5_000, 10, 10, -90_000)]) {
      assert.deepEqual(boundQuoteAge(quote(800, 400, [...recent(2), old]), limits), expected);
    }
  });

  test("a quote after the present is unknown, and one from this very moment is 0 ms old", () => {
    // The greatest offset is 410, so a stamp of NOW + 410 may be from right now.
    const samples = [request(NOW - 100, 10, 10, 400)];
    assert.equal(bounded(boundQuoteAge({ samples, quoteSourceAtMs: NOW + 410, nowMs: NOW }, LIMITS)).worstCaseAgeMs, 0);
    assert.deepEqual(
      boundQuoteAge({ samples, quoteSourceAtMs: NOW + 411, nowMs: NOW }, LIMITS), unknown("quote-time-after-current"));
  });
});

describe("malformed evidence", () => {
  // The first two are Unix seconds and Unix microseconds.
  const noUnixMs: readonly unknown[] = [
    NOW / 1_000, NOW * 1_000, 0, -NOW, NOW + 0.5, NaN, Infinity, String(NOW), BigInt(NOW), "unknown", null, undefined,
  ];

  test("a time that is no Unix millisecond gives unknown and names the clock", () => {
    const good = quote(800, 400, [request(NOW - 300, 30, 50, 400)]);
    for (const value of noUnixMs) {
      assert.deepEqual(boundQuoteAge(badEvidence({ ...good, quoteSourceAtMs: value }), LIMITS),
        unknown("quote-time-unknown"), String(value));
      assert.deepEqual(boundQuoteAge(badEvidence({ ...good, nowMs: value }), LIMITS),
        unknown("current-time-unknown"), String(value));
    }
    const nothing: QuoteAgeEvidence = { samples: [], quoteSourceAtMs: "unknown", nowMs: "unknown" };
    assert.deepEqual(boundQuoteAge(nothing, LIMITS), unknown("quote-time-unknown"));
  });

  test("Unix milliseconds end with the year 9999 and start above all of its seconds", () => {
    const [first, last] = [253_402_300_800, 253_402_300_799_999];
    const at = (time: number) =>
      boundQuoteAge({ samples: [request(time, 0, 0, 0)], quoteSourceAtMs: time, nowMs: time }, LIMITS).status;
    assert.deepEqual([first - 1, first, last, last + 1].map(at), ["unknown", "bounded", "bounded", "unknown"]);
  });

  test("a sample with one bad time is left out and is not counted", () => {
    const good = request(NOW - 300, 30, 50, 400);
    const alone = boundQuoteAge(quote(800, 400, [good]), LIMITS);
    assert.equal(alone.status, "bounded");
    const broken = [undefined, null, "sample", NOW, {}, ...(["sentAtMs", "sourceAtMs", "receivedAtMs"] as const)
      .flatMap(name => noUnixMs.map(value => ({ ...good, [name]: value })))].map(badSample);
    assert.equal(broken.length, 5 + 3 * noUnixMs.length);
    for (const sample of broken) {
      assert.deepEqual(boundQuoteAge(quote(800, 400, [sample, good]), LIMITS), alone);
      assert.deepEqual(boundQuoteAge(quote(800, 400, [sample]), LIMITS), unknown("too-few-samples"));
      assert.deepEqual(boundQuoteAge(quote(800, 400, [sample, good]), { ...LIMITS, minSamples: 2 }),
        unknown("too-few-samples"));
    }
  });

  test("samples that are no array, and evidence that is no object, give unknown", () => {
    for (const samples of [undefined, null, "samples", 7, {}, { length: 1, 0: request(NOW - 300, 30, 50, 400) }]) {
      assert.deepEqual(
        boundQuoteAge(badEvidence({ samples, quoteSourceAtMs: NOW, nowMs: NOW }), LIMITS), unknown("too-few-samples"));
    }
    for (const evidence of [undefined, null, "unknown", 7]) {
      assert.deepEqual(boundQuoteAge(badEvidence(evidence), LIMITS), unknown("quote-time-unknown"));
    }
  });
});

describe("limits", () => {
  test("an invalid limit throws a RangeError that names it, with or without evidence", () => {
    const good = quote(800, 400, [request(NOW - 300, 30, 50, 400)]);
    for (const name of ["minSamples", "maxSampleAgeMs"] as const) {
      for (const value of [0, -1, 1.5, NaN, Infinity, -Infinity, 2 ** 53, "1", 1n, null, undefined]) {
        for (const evidence of [good, badEvidence(undefined)]) {
          assert.throws(() => boundQuoteAge(evidence, badLimits({ ...LIMITS, [name]: value })),
            (error: unknown) => error instanceof RangeError && error.message.includes(name),
            name + " " + String(value));
        }
      }
    }
  });

  test("there is no default for a missing limit", () => {
    const good = quote(800, 400, [request(NOW - 300, 30, 50, 400)]);
    for (const limits of [undefined, null, 7, {}, { minSamples: 1 }, { maxSampleAgeMs: 60_000 }]) {
      assert.throws(() => boundQuoteAge(good, badLimits(limits)), RangeError);
    }
  });
});

describe("the result depends on the arguments only", () => {
  test("every order of a mixed set gives the same bound", () => {
    const samples = [
      request(NOW - 900, 2, 80, 400), request(NOW - 500, 90, 3, 400), request(NOW - 90_000, 1, 1, 0),
      badSample({ sentAtMs: NOW }), request(NOW - 100, 20, 20, 400),
    ];
    const orders = permutations(samples);
    assert.equal(orders.length, 120);
    for (const order of orders) {
      assert.deepEqual(boundQuoteAge(quote(800, 400, order), LIMITS),
        { status: "bounded", worstCaseAgeMs: 802, offsetMinMs: 397, offsetMaxMs: 402, samplesUsed: 3 });
    }
  });

  test("shuffled samples give the same answer for every kind of outcome", () => {
    // Mostly sound samples, mixed with old, broken, late and contradicting ones.
    const recipe = fc.record({
      kind: fc.constantFrom("sound", "sound", "sound", "sound", "old", "old", "broken", "late", "stepped"),
      out: fc.nat(100), back: fc.nat(100), idle: fc.nat(10_000),
    }).map(({ kind, out, back, idle }): ClockSample => {
      const sent = NOW - idle - out - back;
      if (kind === "old") return request(sent - 60_001, out, back, 400);
      if (kind === "broken") return { ...request(sent, out, back, 400), sourceAtMs: NaN };
      if (kind === "late") return request(NOW - out - back + 1, out, back, 400);
      return request(sent, out, back, kind === "stepped" ? 5_000 : 400);
    });
    const seen: Record<string, number> = {};
    fc.assert(fc.property(
      fc.array(recipe, { maxLength: 5 }).chain(samples =>
        fc.tuple(fc.constant(samples), fc.shuffledSubarray(samples, { minLength: samples.length }))),
      ([samples, shuffled]) => {
        const limits = { minSamples: 2, maxSampleAgeMs: 60_000 };
        const result = boundQuoteAge(quote(800, 400, samples), limits);
        assert.deepEqual(boundQuoteAge(quote(800, 400, shuffled), limits), result);
        const outcome = result.status === "bounded" ? "bounded" : result.reason;
        seen[outcome] = (seen[outcome] ?? 0) + 1;
      },
    ), { seed: 1819, numRuns: 2_000 });
    assert.deepEqual(Object.keys(seen).sort(), ["bounded", "clock-step", "samples-too-old", "too-few-samples"]);
    assert.ok(Object.values(seen).every(count => count >= 50), JSON.stringify(seen));
  });

  test("no clock is read, frozen input is enough and the result is frozen", t => {
    const evidence = Object.freeze(quote(800, 400, Object.freeze([Object.freeze(request(NOW - 300, 30, 50, 400))])));
    const failing = () => { throw new Error("the module read a clock"); };
    t.mock.method(Date, "now", failing);
    t.mock.method(performance, "now", failing);
    const result = boundQuoteAge(evidence, Object.freeze({ ...LIMITS }));
    const refusal = boundQuoteAge({ ...evidence, nowMs: "unknown" }, LIMITS);
    t.mock.restoreAll();
    assert.equal(bounded(result).worstCaseAgeMs, 830);
    assert.deepEqual(refusal, unknown("current-time-unknown"));
    assert.ok(Object.isFrozen(result) && Object.isFrozen(refusal));
  });

  test("every field is read only once, so a getter cannot switch its answer later", () => {
    const reads: Record<string, number> = {};
    const counted = <T extends object>(target: T): T => new Proxy(target, {
      get(object, key, receiver) {
        reads[String(key)] = (reads[String(key)] ?? 0) + 1;
        return Reflect.get(object, key, receiver);
      },
    });
    const evidence = quote(800, 400, [counted(request(NOW - 300, 30, 50, 400))]);
    assert.equal(boundQuoteAge(counted(evidence), counted(LIMITS)).status, "bounded");
    assert.deepEqual(reads, {
      minSamples: 1, maxSampleAgeMs: 1, quoteSourceAtMs: 1, nowMs: 1, samples: 1,
      sentAtMs: 1, sourceAtMs: 1, receivedAtMs: 1,
    });
  });
});
