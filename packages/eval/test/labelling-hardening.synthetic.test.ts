/**
 * Input hardening for the labelling intake (synthetic, offline).
 *
 * Every record below is a synthetic fixture built in this file. No network, file, clock or
 * environment is read. The cases cover inputs the intake used to accept silently: a non-string
 * label file, an unknown verdict key (which reached the prototype or added a bucket), and a
 * NaN, negative, fractional or infinite target, break threshold or decision count. Before this
 * change each one printed as a real figure; now each one throws.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  labellingCost,
  labellingProgress,
  parseLabels,
  renderCost,
  renderProgress,
  type LabelRecord,
  type LabellingCost,
} from "../src/labelling.js";

const MINT = "M".repeat(40);
const START = Date.UTC(2026, 10, 19, 15, 0);

function record(minutes: number, overrides: Record<string, unknown> = {}): LabelRecord {
  return {
    mint: MINT,
    verdict: "rug",
    verifier: "cb",
    labelledAt: new Date(START + minutes * 60_000).toISOString(),
    notes: "checked",
    evidence: [],
    ...overrides,
  } as LabelRecord;
}

const RECORDS: LabelRecord[] = [record(0), record(1, { verdict: "survivor" }), record(2, { verdict: "unclear" }), record(3)];
const MEASURED: LabellingCost = { intervals: 3, medianSeconds: 60, p90Seconds: 60, excludedBreaks: 0 };
const UNMEASURED: LabellingCost = { intervals: 0, medianSeconds: null, p90Seconds: null, excludedBreaks: 0 };

/** Call a function with arguments the declared types forbid, as an untyped caller could. */
function untyped<T>(fn: (...args: never[]) => T, ...args: unknown[]): T {
  return (fn as unknown as (...rest: unknown[]) => T)(...args);
}

describe("parseLabels input", () => {
  test("a non-string label file is a TypeError", () => {
    for (const text of [undefined, null, 42, ["{}"], { split: () => [] }, new Uint8Array([123, 125])]) {
      assert.throws(() => untyped(parseLabels, text), TypeError);
    }
  });

  test("an empty string still parses to nothing", () => {
    assert.deepEqual(parseLabels(""), { records: [], problems: [] });
  });

  test("a prototype-key verdict line is a problem, not a record", () => {
    const line = JSON.stringify({ mint: MINT, verdict: "__proto__", verifier: "cb", labelledAt: "2026-11-19T15:00:00Z", notes: "looked at it" });
    const file = parseLabels(line);
    assert.equal(file.records.length, 0);
    assert.deepEqual(file.problems, ["line 1: verdict must be rug, survivor or unclear"]);
  });
});

describe("labellingProgress input", () => {
  test("counts each verdict and keeps the default target", () => {
    const progress = labellingProgress(RECORDS);
    assert.deepEqual(progress, {
      labelled: 4,
      target: 200,
      remaining: 196,
      byVerdict: { rug: 2, survivor: 1, unclear: 1 },
      unclearRate: 0.25,
    });
  });

  test("a zero target is allowed and leaves nothing to go", () => {
    const progress = labellingProgress(RECORDS, 0);
    assert.equal(progress.target, 0);
    assert.equal(progress.remaining, 0);
  });

  test("the largest safe integer target is allowed", () => {
    const progress = labellingProgress([], Number.MAX_SAFE_INTEGER);
    assert.equal(progress.remaining, Number.MAX_SAFE_INTEGER);
  });

  test("a negative target is a RangeError, not a negative figure", () => {
    assert.throws(() => labellingProgress(RECORDS, -5), RangeError);
  });

  test("NaN, infinite, fractional or unsafe targets are RangeErrors", () => {
    for (const target of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => labellingProgress(RECORDS, target), RangeError, String(target));
    }
  });

  test("a non-number target is a TypeError", () => {
    for (const target of ["200", null, 200n, {}]) {
      assert.throws(() => untyped(labellingProgress, RECORDS, target), TypeError);
    }
  });

  test("a non-array record list is a TypeError", () => {
    for (const records of [undefined, null, "records", { length: 1, 0: record(0) }]) {
      assert.throws(() => untyped(labellingProgress, records), TypeError);
    }
  });

  test("null, primitive or missing entries are TypeErrors", () => {
    assert.throws(() => untyped(labellingProgress, [record(0), null]), /record 1 is not an object/);
    assert.throws(() => untyped(labellingProgress, ["rug"]), TypeError);
    // A sparse array has a hole where a record should be.
    const sparse: LabelRecord[] = [record(0)];
    sparse.length = 2;
    assert.throws(() => labellingProgress(sparse), TypeError);
  });

  test("prototype keys as verdicts are refused and leave Object intact", () => {
    for (const verdict of ["__proto__", "toString", "constructor", "hasOwnProperty", "valueOf"]) {
      assert.throws(() => labellingProgress([record(0, { verdict })]), RangeError, verdict);
    }
    assert.equal(typeof Object.prototype.toString, "function");
    assert.equal(Object.getPrototypeOf({}), Object.prototype);
  });

  test("unknown or non-string verdicts are refused with the record index", () => {
    assert.throws(() => labellingProgress([record(0), record(1, { verdict: "maybe" })]), /record 1 has an unknown verdict/);
    for (const verdict of [undefined, null, 0, "RUG", "rug ", ["rug"]]) {
      assert.throws(() => labellingProgress([record(0, { verdict })]), RangeError);
    }
  });

  test("a refused record adds no bucket to the rendered verdicts", () => {
    // Before the guard, "maybe" became a fourth key and the shares no longer summed to one.
    assert.throws(() => labellingProgress([record(0), record(1, { verdict: "maybe" })]), RangeError);
    const text = renderProgress(labellingProgress([record(0)]), "labels.jsonl");
    assert.match(text, /rug 1, survivor 0, unclear 0/);
  });
});

describe("labellingCost input", () => {
  test("the default threshold still measures the minute pace", () => {
    const cost = labellingCost(RECORDS);
    assert.deepEqual(cost, { intervals: 3, medianSeconds: 60, p90Seconds: 60, excludedBreaks: 0 });
  });

  test("a NaN threshold is a RangeError, not a cost", () => {
    assert.throws(() => labellingCost(RECORDS, Number.NaN), RangeError);
  });

  test("zero, negative and infinite thresholds are RangeErrors", () => {
    for (const breakSeconds of [0, -0, -1, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
      assert.throws(() => labellingCost(RECORDS, breakSeconds), RangeError, String(breakSeconds));
    }
  });

  test("a non-number threshold is a TypeError", () => {
    for (const breakSeconds of ["1800", null, 1800n]) {
      assert.throws(() => untyped(labellingCost, RECORDS, breakSeconds), TypeError);
    }
  });

  test("a fractional threshold is allowed and splits gaps exactly", () => {
    // Gaps of 60 s: a 59.5 s threshold counts each gap as a break.
    assert.deepEqual(labellingCost(RECORDS, 59.5), { intervals: 0, medianSeconds: null, p90Seconds: null, excludedBreaks: 3 });
    assert.equal(labellingCost(RECORDS, 60).intervals, 3);
  });

  test("a non-array or holed record list is a TypeError", () => {
    for (const records of [undefined, null, "records", new Set([record(0)])]) {
      assert.throws(() => untyped(labellingCost, records), TypeError);
    }
    assert.throws(() => untyped(labellingCost, [record(0), undefined]), /record 1 is not an object/);
  });

  test("a non-string decision time is skipped, not coerced", () => {
    // An object whose text form is a valid ISO date must not count as a decision.
    const disguised = { toString: () => new Date(START + 120_000).toISOString() };
    const cost = labellingCost([record(0), record(1), record(2, { labelledAt: disguised })]);
    assert.equal(cost.intervals, 1);
    assert.equal(cost.medianSeconds, 60);
  });
});

describe("renderCost input", () => {
  test("valid counts still render the estimate", () => {
    assert.match(renderCost(MEASURED, 4, 200), /remaining   196 labels, about 3\.3h at the median/);
    assert.match(renderCost(MEASURED, 250, 200), /remaining   0 labels, about 0h at the median/);
    assert.match(renderCost(UNMEASURED, 0, 0), /not measurable yet/);
  });

  test("negative, fractional or NaN decisions are RangeErrors", () => {
    for (const decisions of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => renderCost(MEASURED, decisions), RangeError, String(decisions));
    }
  });

  test("negative, fractional or NaN targets are RangeErrors", () => {
    for (const target of [-5, 0.5, Number.NaN, Number.NEGATIVE_INFINITY, 2 ** 60]) {
      assert.throws(() => renderCost(MEASURED, 4, target), RangeError, String(target));
    }
  });

  test("bad counts are refused even when nothing is measurable", () => {
    assert.throws(() => renderCost(UNMEASURED, -1), RangeError);
    assert.throws(() => renderCost(UNMEASURED, 1, Number.NaN), RangeError);
  });

  test("non-number counts and a missing cost are TypeErrors", () => {
    assert.throws(() => untyped(renderCost, MEASURED, "4"), TypeError);
    assert.throws(() => untyped(renderCost, MEASURED, 4, "200"), TypeError);
    assert.throws(() => untyped(renderCost, MEASURED, undefined), TypeError);
    assert.throws(() => untyped(renderCost, null, 4), TypeError);
  });
});
