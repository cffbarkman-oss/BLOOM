import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSeries, summarize, detectGaps, type Sample } from "../src/index.js";

const line = (at: string, value: number, extra = "") =>
  JSON.stringify({ at, spread: value }) + extra;

test("valid lines parse, malformed lines are counted", () => {
  const text = [line("2026-11-19T14:00:00Z", 1), "not json", '{"at":"bad"}', JSON.stringify({ at: "2026-11-19T14:00:05Z" }), line("2026-11-19T14:00:10Z", 2)].join(String.fromCharCode(10));
  const parsed = parseSeries(text, ["spread"]);
  assert.equal(parsed.samples.length, 2);
  assert.equal(parsed.malformed, 3);
});

test("samples are ordered by time, not by file order", () => {
  const parsed = parseSeries([line("2026-11-19T14:00:10Z", 3), line("2026-11-19T14:00:00Z", 1)].join(String.fromCharCode(10)), ["spread"]);
  assert.deepEqual(parsed.samples.map((sample) => sample.values.spread), [1, 3]);
});

test("summary reports median and range", () => {
  const parsed = parseSeries([line("2026-11-19T14:00:00Z", -7.6), line("2026-11-19T14:00:05Z", 15), line("2026-11-19T14:00:10Z", 5)].join(String.fromCharCode(10)), ["spread"]);
  const summary = summarize(parsed.samples, "spread");
  assert.equal(summary?.median, 5);
  assert.equal(summary?.min, -7.6);
  assert.equal(summary?.max, 15);
  assert.equal(summary?.spanSeconds, 10);
});

test("an empty series summarises to null, not zeros", () => {
  assert.equal(summarize([], "spread"), null);
});

test("a gap is only past twice the expected interval", () => {
  const parsed = parseSeries([
    line("2026-11-19T14:00:00Z", 1),
    line("2026-11-19T14:00:11Z", 2),
    line("2026-11-19T14:00:16Z", 3),
  ].join(String.fromCharCode(10)), ["spread"]);
  const gaps = detectGaps(parsed.samples, 5_000);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0]?.gapSeconds, 11);
});

test("a different metric is the same code", () => {
  const text = [JSON.stringify({ at: "2026-11-19T14:00:00Z", lagSeconds: 2 }), JSON.stringify({ at: "2026-11-19T14:00:05Z", lagSeconds: 4 })].join(String.fromCharCode(10));
  const parsed = parseSeries(text, ["lagSeconds"]);
  assert.equal(summarize(parsed.samples, "lagSeconds")?.median, 3);
});

test("AUD-079: accept only valid ISO timestamps with an explicit zone", () => {
  const invalid = ["2026-03-08T01:59:00", "2026-03-08", "2026-02-30T01:00:00Z", "March 8, 2026"];
  const zoned = ["2026-03-08T06:59:00Z", "2026-03-08T03:01:00-04:00"];
  const parsed = parseSeries([...invalid, ...zoned].map((at, i) => line(at, i)).join("\n"), ["spread"]);
  assert.equal(parsed.malformed, invalid.length);
  assert.deepEqual(parsed.samples.map((sample) => sample.at), zoned);
  assert.equal(summarize(parsed.samples, "spread")?.spanSeconds, 120);
  assert.deepEqual(detectGaps(parsed.samples, 50_000).map((gap) => gap.gapSeconds), [120]);
});

test("AUD-145: summary retains finite extreme and exact integer measurements", () => {
  const at = "2026-12-01T10:00:00Z";
  for (const value of [Number.MAX_VALUE, -Number.MAX_VALUE, Number.MAX_SAFE_INTEGER]) {
    const parsed = parseSeries(line(at, value), ["spread"]);
    assert.equal(parsed.malformed, 0);
    assert.deepEqual(summarize(parsed.samples, "spread"), {
      samples: 1, mean: value, min: value, max: value, median: value, spanSeconds: 0,
    });
  }
  for (const value of [Number.MAX_VALUE, -Number.MAX_VALUE]) {
    const samples = parseSeries([line(at, value), line(at, value)].join("\n"), ["spread"]).samples;
    assert.equal(summarize(samples, "spread")?.mean, value);
    assert.equal(summarize(samples, "spread")?.median, value);
  }
  const samples = parseSeries([line(at, 1.24), line(at, 1.28)].join("\n"), ["spread"]).samples;
  assert.deepEqual(summarize(samples, "spread"), {
    samples: 2, mean: 1.3, min: 1.2, max: 1.3, median: 1.3, spanSeconds: 0,
  });
});

const unusableIntervals = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -0, -1];

/** Every ordering of the given items, so an order-independence claim is checked exhaustively. */
function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));
}

test("detectGaps refuses an unusable interval instead of reporting no gaps", () => {
  const samples = parseSeries([line("2026-11-19T14:00:00Z", 1), line("2026-11-19T20:00:00Z", 2)].join("\n"), ["spread"]).samples;
  assert.equal(detectGaps(samples, 5_000).length, 1, "the six hour hole is a gap at a usable interval");
  for (const interval of [...unusableIntervals, "5000" as unknown as number, undefined as unknown as number]) {
    for (const input of [samples, []]) {
      assert.throws(() => detectGaps(input, interval), (error: unknown) =>
        error instanceof RangeError && /^expectedIntervalMs must be a finite number/.test(error.message), String(interval));
    }
  }
});

test("detectGaps keeps the exact boundary at twice a usable interval", () => {
  const samples = parseSeries([line("2026-11-19T14:00:00.000Z", 1), line("2026-11-19T14:00:01.000Z", 2)].join("\n"), ["spread"]).samples;
  assert.deepEqual(detectGaps(samples, 500), []);
  assert.deepEqual(detectGaps(samples, 499.5), [
    { afterAt: "2026-11-19T14:00:00.000Z", beforeAt: "2026-11-19T14:00:01.000Z", gapSeconds: 1 },
  ]);
  assert.equal(detectGaps(samples, Number.MIN_VALUE).length, 1);
  assert.deepEqual(detectGaps(samples, Number.MAX_VALUE), []);
});

test("summary is identical for every input order", () => {
  const samples: Sample[] = [
    { at: "2026-11-19T14:00:00Z", values: { spread: 4 } },
    // 14:30Z: the latest instant, although its text sorts first.
    { at: "2026-11-19T13:30:00-01:00", values: { spread: -2 } },
    { at: "2026-11-19T14:10:00Z", values: { spread: 9 } },
    { at: "2026-11-19T14:20:00Z", values: { spread: 1 } },
  ];
  const orders = permutations(samples);
  assert.equal(orders.length, 24);
  for (const order of orders) {
    const before = structuredClone(order);
    assert.deepEqual(summarize(order, "spread"), {
      samples: 4, mean: 3, min: -2, max: 9, median: 2.5, spanSeconds: 1_800,
    });
    assert.deepEqual(order, before, "the caller's samples are not reordered");
  }
});

test("summary span covers only the samples that were measured", () => {
  const at = (minute: string) => "2026-11-19T14:" + minute + ":00Z";
  const samples: Sample[] = [
    { at: at("00"), values: {} },
    { at: at("10"), values: { spread: 1 } },
    { at: at("12"), values: { spread: 3 } },
    { at: at("30"), values: { spread: Number.NaN } },
    { at: at("50"), values: { spread: Number.POSITIVE_INFINITY } },
  ];
  for (const order of permutations(samples)) {
    assert.deepEqual(summarize(order, "spread"), {
      samples: 2, mean: 2, min: 1, max: 3, median: 2, spanSeconds: 120,
    });
  }
  assert.equal(summarize([samples[0]!, samples[3]!, samples[4]!], "spread"), null);
});

test("summary refuses an invalid timestamp wherever it sits, measured or not", () => {
  const good: Sample[] = [
    { at: "2026-11-19T14:00:00Z", values: { spread: 1 } },
    { at: "2026-11-19T14:00:05Z", values: { spread: 2 } },
  ];
  assert.equal(summarize(good, "spread")?.spanSeconds, 5);
  const invalid: Sample[] = [{ at: "2026-11-19T14:00:03", values: { spread: 3 } }, { at: "not a time", values: {} }];
  for (const bad of invalid) {
    for (const order of permutations([...good, bad])) assert.equal(summarize(order, "spread"), null);
  }
});

test("parseSeries parses each timestamp once, even for a reversed file", (t) => {
  const count = 256;
  const base = Date.UTC(2026, 10, 19, 14);
  const lines = Array.from({ length: count }, (_, index) => line(new Date(base + index * 1_000).toISOString(), index));
  const text = lines.reverse().join("\n");
  const parse = t.mock.method(Date, "parse");
  const parsed = parseSeries(text, ["spread"]);
  assert.equal(parse.mock.callCount(), count);
  assert.equal(parsed.malformed, 0);
  assert.deepEqual(parsed.samples.map((sample) => sample.values.spread), Array.from({ length: count }, (_, index) => index));
});

test("parseSeries sorts only a file that is out of order", () => {
  const first = line("2026-11-19T14:00:00Z", 1);
  const tie = line("2026-11-19T15:00:00+01:00", 2);
  const later = line("2026-11-19T14:00:05Z", 3);
  // node:test cannot mock a method of Array.prototype, so the counter is installed by hand.
  const original = Array.prototype.sort;
  const run = (lines: string[]) => {
    let sorts = 0;
    Array.prototype.sort = function (this: unknown[], compare?: (a: unknown, b: unknown) => number) {
      sorts += 1;
      return original.call(this, compare);
    };
    try {
      const { samples } = parseSeries(lines.join("\n"), ["spread"]);
      return { spreads: samples.map((sample) => sample.values.spread), sorts };
    } finally {
      Array.prototype.sort = original;
    }
  };
  const results = [run([]), run([first]), run([first, tie, later]), run([tie, first, later]), run([later, tie, first]), run([later, first, tie])];
  assert.deepEqual(results, [
    { spreads: [], sorts: 0 },
    { spreads: [1], sorts: 0 },
    { spreads: [1, 2, 3], sorts: 0 },
    { spreads: [2, 1, 3], sorts: 0 },
    { spreads: [2, 1, 3], sorts: 1 },
    { spreads: [1, 2, 3], sorts: 1 },
  ], "equal instants keep their file order on both paths");
});

test("parseSeries keeps values with their own timestamp when rejected lines sit between them", () => {
  const text = [
    line("2026-11-19T14:00:20Z", 20),
    line("2026-11-19T14:00:99Z", 99),
    line("2026-11-19T14:00:00Z", 0),
    JSON.stringify({ at: "2026-11-19T13:00:00Z", spread: "1" }),
    "not json",
    line("2026-11-19T14:00:10Z", 10),
  ].join("\n");
  assert.deepEqual(parseSeries(text, ["spread"]), {
    malformed: 3,
    samples: [
      { at: "2026-11-19T14:00:00Z", values: { spread: 0 } },
      { at: "2026-11-19T14:00:10Z", values: { spread: 10 } },
      { at: "2026-11-19T14:00:20Z", values: { spread: 20 } },
    ],
  });
});
