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
