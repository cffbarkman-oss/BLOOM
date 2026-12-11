import assert from "node:assert/strict";
import { test } from "node:test";
import { measureOrder, phasesInOrder, type Moment } from "../src/spans.js";
import { breaches, percentile, summarize } from "../src/percentiles.js";

function moments(): Moment[] {
  return [
    { phase: "requested", at: 1_000 },
    { phase: "quoted", at: 1_120 },
    { phase: "signed", at: 3_000 },
    { phase: "submitted", at: 3_050 },
    { phase: "confirmed", at: 3_900 },
  ];
}

test("each interval is measured between the right pair of moments", () => {
  const timing = measureOrder(moments());
  assert.equal(timing.quoteMs, 120);
  assert.equal(timing.signMs, 1_880);
  assert.equal(timing.submitMs, 50);
  assert.equal(timing.confirmMs, 850);
  assert.equal(timing.totalMs, 2_900);
  assert.equal(timing.settled, true);
});

test("an unsigned order reports null for the phases it never reached", () => {
  const timing = measureOrder([
    { phase: "requested", at: 1_000 },
    { phase: "quoted", at: 1_100 },
  ]);
  assert.equal(timing.quoteMs, 100);
  assert.equal(timing.signMs, null);
  assert.equal(timing.confirmMs, null);
  assert.equal(timing.settled, false);
});

test("out-of-order moments are refused rather than averaged over", () => {
  assert.throws(
    () =>
      measureOrder([
        { phase: "requested", at: 2_000 },
        { phase: "quoted", at: 1_000 },
      ]),
    /out of order/,
  );
  assert.throws(() => measureOrder([]), /at least one moment/);
});

test("phases must be a legal prefix of the lifecycle", () => {
  assert.equal(phasesInOrder(moments()), true);
  assert.equal(
    phasesInOrder([
      { phase: "requested", at: 1 },
      { phase: "submitted", at: 2 },
      { phase: "quoted", at: 3 },
    ]),
    false,
  );
});

test("backwards or skipped phases are refused even with increasing timestamps", () => {
  const traces: Moment["phase"][][] = [
    ["quoted", "requested"],
    ["quoted"],
    ["requested", "confirmed"],
    ["requested", "quoted", "submitted"],
    ["requested", "quoted", "requested"],
  ];
  for (const phases of traces) {
    const trace = phases.map((phase, at) => ({ phase, at }));
    assert.equal(phasesInOrder(trace), false, phases.join(", "));
    assert.throws(() => measureOrder(trace), /out of order/);
  }
});

test("failure and confirmation end the trace", () => {
  const complete = moments().map((moment) => moment.phase);
  const traces: Moment["phase"][][] = [
    ["failed"],
    ["requested", "failed", "quoted"],
    ["requested", "failed", "failed"],
    [...complete, "failed"],
    [...complete, "confirmed"],
  ];
  for (const phases of traces) {
    const trace = phases.map((phase, at) => ({ phase, at }));
    assert.equal(phasesInOrder(trace), false, phases.join(", "));
    assert.throws(() => measureOrder(trace), /out of order/);
  }
});

test("incomplete prefixes may stop or end in failure, including at equal timestamps", () => {
  assert.equal(phasesInOrder([]), true);
  for (let length = 1; length < moments().length; length += 1) {
    const prefix = moments().slice(0, length).map((moment) => ({ ...moment, at: 100 }));
    assert.equal(phasesInOrder(prefix), true);
    const timing = measureOrder(prefix);
    assert.equal(timing.totalMs, 0);
    assert.equal(timing.settled, false);
    const failed: Moment[] = [...prefix, { phase: "failed", at: 110 }];
    assert.equal(phasesInOrder(failed), true);
    assert.deepEqual(measureOrder(failed), { ...timing, totalMs: 10 });
  }
});

test("consecutive nonterminal retries retain the first timestamp of each phase", () => {
  const trace = moments().flatMap((moment) =>
    moment.phase === "confirmed" ? [moment] : [moment, { ...moment, at: moment.at + 1 }],
  );
  assert.equal(phasesInOrder(trace), true);
  assert.deepEqual(measureOrder(trace), measureOrder(moments()));
});

test("nonfinite timestamps are refused anywhere in a trace", () => {
  for (const at of [NaN, Infinity, -Infinity]) {
    assert.throws(() => measureOrder([{ phase: "requested", at }]), /finite/);
    assert.throws(
      () => measureOrder([{ phase: "requested", at: 0 }, { phase: "quoted", at }]),
      /finite/,
    );
  }
});

test("finite timestamps must also produce a finite elapsed interval", () => {
  assert.throws(
    () => measureOrder([
      { phase: "requested", at: -Number.MAX_VALUE },
      { phase: "quoted", at: Number.MAX_VALUE },
    ]),
    /finite/,
  );
});

test("percentiles are observed values, not interpolations", () => {
  const values = [10, 20, 30, 40, 50];
  assert.equal(percentile(values, 50), 30);
  assert.equal(percentile(values, 90), 50);
  assert.equal(percentile(values, 100), 50);
  assert.throws(() => percentile([], 50), /no values/);
  assert.throws(() => percentile(values, 0), /0\.\.100/);
});

test("a summary reports the tail, which is the number that matters", () => {
  const summary = summarize([100, 110, 120, 130, 4000]);
  assert.equal(summary.count, 5);
  assert.equal(summary.min, 100);
  assert.equal(summary.p50, 120);
  assert.equal(summary.p99, 4000);
  assert.equal(summary.max, 4000);
});

test("a budget is checked against percentiles, and a breach names the metric", () => {
  const summary = summarize([100, 110, 120, 130, 4000]);
  assert.deepEqual(breaches(summary, { p50Ms: 200 }), []);
  const found = breaches(summary, { p50Ms: 100, p99Ms: 1000 });
  assert.equal(found.length, 2);
  assert.equal(found[0]?.metric, "p50");
  assert.equal(found[1]?.metric, "p99");
  assert.equal(found[1]?.actualMs, 4000);
});

test("percentile ranks must be finite and within the supported range", () => {
  for (const rank of [NaN, Infinity, -Infinity, -1, 101]) {
    assert.throws(() => percentile([10, 20], rank), /0\.\.100/);
  }
});

test("boundary ranks and summaries use a sorted copy without changing the input", () => {
  const values = [20, 10, 30];
  assert.equal(percentile(values, Number.MIN_VALUE), 10);
  assert.equal(percentile(values, 100), 30);
  assert.deepEqual(summarize(values), {
    count: 3, min: 10, p50: 20, p90: 30, p99: 30, max: 30,
  });
  assert.deepEqual(values, [20, 10, 30]);
});

test("percentiles and summaries reject nonfinite or missing samples", () => {
  const sparse = new Array<number>(3);
  sparse[0] = 10;
  sparse[2] = 20;
  for (const values of [[10, NaN], [10, Infinity], [10, -Infinity], sparse]) {
    assert.throws(() => percentile(values, 50), /finite/);
    assert.throws(() => summarize(values), /finite/);
  }
  assert.throws(() => summarize([]), /no values/);
});

test("summaries handle large sample batches without a spread-argument limit", () => {
  assert.deepEqual(summarize(new Array<number>(200_000).fill(123)), {
    count: 200_000, min: 123, p50: 123, p90: 123, p99: 123, max: 123,
  });
});

test("budget checks reject empty or malformed summaries even for unbudgeted metrics", () => {
  const summary = summarize([10, 20]);
  for (const count of [0, -1, 1.5, NaN, Infinity]) {
    assert.throws(() => breaches({ ...summary, count }, {}), /summary/);
  }
  for (const metric of ["min", "p50", "p90", "p99", "max"] as const) {
    for (const value of [NaN, Infinity, -Infinity]) {
      assert.throws(() => breaches({ ...summary, [metric]: value }, { p99Ms: 100 }), /summary/);
    }
  }
  assert.throws(() => breaches({ ...summary, p99: 0 }, { p99Ms: 100 }), /summary/);
});

test("budget thresholds must be finite and nonnegative", () => {
  const summary = summarize([10, 20]);
  for (const metric of ["p50Ms", "p90Ms", "p99Ms"] as const) {
    for (const value of [NaN, Infinity, -Infinity, -1]) {
      assert.throws(() => breaches(summary, { [metric]: value }), /budget/);
    }
  }
  assert.deepEqual(breaches(summarize([0]), { p50Ms: 0, p90Ms: 0, p99Ms: 0 }), []);
  assert.deepEqual(breaches(summary, { p50Ms: 0, p90Ms: 20, p99Ms: 20 }), [
    { metric: "p50", budgetMs: 0, actualMs: 10 },
  ]);
});
