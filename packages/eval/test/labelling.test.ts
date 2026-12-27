import assert from "node:assert/strict";
import { test } from "node:test";
import { labellingCost, parseLabels, labellingProgress, renderCost, renderProgress, type LabelRecord } from "../src/labelling.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const good = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ mint: MINT, verdict: "rug", verifier: "cb", labelledAt: "2026-11-19T15:00:00Z", notes: "price went to zero in 4h", ...overrides });

test("a complete label parses", () => {
  const file = parseLabels(good());
  assert.equal(file.problems.length, 0);
  assert.equal(file.records[0]?.verdict, "rug");
  assert.deepEqual(file.records[0]?.evidence, []);
});

test("every problem is reported, not just the first", () => {
  const file = parseLabels([good({ verdict: "maybe" }), good({ verifier: "" }), "not json", good({ notes: "x" })].join(String.fromCharCode(10)));
  assert.equal(file.records.length, 0);
  assert.equal(file.problems.length, 4);
});

test("a duplicate mint is refused rather than silently overwritten", () => {
  const file = parseLabels([good(), good({ verdict: "survivor" })].join(String.fromCharCode(10)));
  assert.equal(file.records.length, 1);
  assert.match(file.problems[0] as string, /already labelled/);
});

test("AUD-116: mixed JSONL shapes produce line-level problems and retain valid labels", () => {
  const secondMint = "synthetic-mint-b".padEnd(32, "b");
  const parsed = parseLabels([
    good(),
    JSON.stringify(null),
    JSON.stringify([]),
    JSON.stringify("not a label"),
    JSON.stringify(7),
    good({ mint: secondMint }),
  ].join("\n"));
  assert.deepEqual(parsed.records.map(record => record.mint), [MINT, secondMint]);
  assert.deepEqual(parsed.problems, [2, 3, 4, 5].map(line => "line " + line + ": expected a label object"));
});

test("progress counts verdicts and refuses to call zero out of zero a success", () => {
  const progress = labellingProgress([], 200);
  assert.equal(progress.remaining, 200);
  assert.equal(progress.unclearRate, 0);
  assert.match(renderProgress(progress, "labels.jsonl"), /no labels yet/);
});

test("a high unclear rate is called out", () => {
  const records = Array.from({ length: 10 }, (_, index) => ({
    mint: MINT.slice(0, 30) + index, verdict: (index < 4 ? "unclear" : "rug") as "unclear" | "rug",
    verifier: "cb", labelledAt: "2026-11-19T15:00:00Z", notes: "checked", evidence: [],
  }));
  const text = renderProgress(labellingProgress(records), "labels.jsonl");
  assert.match(text, /high unclear rate/);
});


test("AUD-082: a label requires an unambiguous ISO decision timestamp", () => {
  for (const labelledAt of ["November 20, 2026", "2026-11-20T10:00:00", "2026-02-30T10:00:00Z", "2026-11-20"]) {
    const file = parseLabels(good({ labelledAt }));
    assert.equal(file.records.length, 0, labelledAt);
    assert.match(file.problems[0] ?? "", /labelledAt must be an ISO date/);
  }
  for (const labelledAt of ["2026-11-20T10:00:00Z", "2026-11-20T11:00:00+01:00", "2024-02-29T10:00:00.123Z"]) {
    const file = parseLabels(good({ labelledAt }));
    assert.equal(file.problems.length, 0);
    assert.equal(file.records[0]?.labelledAt, labelledAt);
  }
});


test("AUD-134: malformed imported evidence is diagnosed rather than silently dropped", () => {
  const parsed = parseLabels(good({ synthetic: true, evidence: ["fixture", 1] }));
  assert.equal(parsed.records.length, 0);
  assert.match(parsed.problems[0] ?? "", /evidence must be an array of strings/);
});

/** Synthetic decisions separated by exactly the given gaps, in seconds. */
function decisionsWithGaps(gaps: readonly number[]): LabelRecord[] {
  let time = Date.UTC(2026, 10, 19, 15, 0);
  return [0, ...gaps].map((gap) => {
    time += gap * 1000;
    return { mint: MINT, verdict: "rug", verifier: "cb", labelledAt: new Date(time).toISOString(), notes: "checked", evidence: [] };
  });
}

test("BUG-11: p90 of ten gaps is the ninth smallest, not the maximum", () => {
  const cost = labellingCost(decisionsWithGaps([100, 30, 70, 10, 90, 50, 20, 80, 40, 60]));
  assert.deepEqual(cost, { intervals: 10, medianSeconds: 55, p90Seconds: 90, excludedBreaks: 0 });
  assert.match(renderCost(cost, 11), /p90 {9}90s per label/);
});

test("BUG-11: p90 follows the exact nearest-rank definition for every count from 1 to 200", () => {
  for (let count = 1; count <= 200; count += 1) {
    // Gaps of 1..count seconds, so the value at each rank is the rank itself.
    const gaps = Array.from({ length: count }, (_, index) => index + 1);
    // Integer arithmetic only: the smallest rank covering at least nine tenths of all gaps, with no rounding.
    const expected = gaps.find((rank) => rank * 10 >= count * 9);
    assert.equal(labellingCost(decisionsWithGaps(gaps)).p90Seconds, expected, `${count} gaps`);
  }
});

test("BUG-11: excluded breaks do not shift the p90 rank", () => {
  const cost = labellingCost(decisionsWithGaps([10, 20, 30, 40, 7200, 50, 60, 70, 80, 90, 100, 7200]));
  assert.deepEqual(cost, { intervals: 10, medianSeconds: 55, p90Seconds: 90, excludedBreaks: 2 });
});
