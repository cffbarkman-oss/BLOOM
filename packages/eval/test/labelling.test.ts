import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLabels, labellingProgress, renderProgress } from "../src/labelling.js";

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

