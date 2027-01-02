import assert from "node:assert/strict";
import { test } from "node:test";
import { isAutomatedVerifier, labellingCost, parseLabels, labellingProgress, renderCost, renderProgress, type LabelRecord } from "../src/labelling.js";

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

/** Every verifier name in the committed label file, and the two a sampling script can still write. */
const SCRIPT_VERIFIERS = [
  "boop-uniform-sample", "dexscreener-market-state", "dexscreener-market-state-second-capture",
  "dexscreener-market-state-third-capture", "dexscreener-structured-capture", "dexscreener-structured-capture+decay",
  "gecko-new-pool-sample", "launchlab-random-sample", "launchlab-uniform-sample", "moonshot-uniform-sample",
  "pump-create-event-sample", "some-later-capture+decay",
];
const FIVE_SCRIPTS = SCRIPT_VERIFIERS.slice(0, 5);

const labelBy = (verifier: string, verdict = "rug"): LabelRecord =>
  ({ mint: MINT, verdict, verifier, labelledAt: "2026-11-19T15:00:00Z", notes: "checked", evidence: [] }) as LabelRecord;

test("a script verifier is recognised by its whole prefix or suffix, and a user name is not", () => {
  for (const name of SCRIPT_VERIFIERS) assert.equal(isAutomatedVerifier(name), true, name);
  for (const name of ["cb", "unknown", "dexscreener", "my-dexscreener-notes", "sample", "sampler", "a-sample-b", "decay", "x+decay2"]) {
    assert.equal(isAutomatedVerifier(name), false, name);
  }
  assert.throws(() => isAutomatedVerifier(undefined as unknown as string), TypeError);
});

test("labels by scripts alone leave the whole target to go", () => {
  const progress = labellingProgress(FIVE_SCRIPTS.map((name) => labelBy(name)));
  assert.deepEqual(progress, {
    labelled: 0, target: 200, remaining: 200, byVerdict: { rug: 0, survivor: 0, unclear: 0 }, unclearRate: 0, automated: 5,
  });
  assert.equal(renderProgress(progress, "labels.jsonl"), [
    "labels labels.jsonl",
    "",
    "  labelled  0 of 200 (200 to go)",
    "  verdicts  rug 0, survivor 0, unclear 0",
    "  unclear   0% of decisions",
    "  scripts   5 more labels, not counted: the target is labels by a person",
    "",
    "  no labels by a person yet: the benchmark is blocked on this file, not on code",
  ].join("\n"));
});

test("a mixed file reports the verdicts and unclear rate of the people only", () => {
  // The scripts come first, last and in between, and none of them is unclear: counting them would give 14%.
  const [first, second, ...rest] = FIVE_SCRIPTS.map((name) => labelBy(name)) as [LabelRecord, LabelRecord, ...LabelRecord[]];
  const progress = labellingProgress([first, labelBy("cb", "survivor"), second, labelBy("ana", "unclear"), ...rest], 3);
  assert.deepEqual(progress, {
    labelled: 2, target: 3, remaining: 1, byVerdict: { rug: 0, survivor: 1, unclear: 1 }, unclearRate: 0.5, automated: 5,
  });
  const text = renderProgress(progress, "labels.jsonl");
  assert.match(text, /labelled {2}2 of 3 \(1 to go\)/);
  assert.match(text, /unclear {3}50% of decisions\n {2}scripts {3}5 more labels, not counted/);
  assert.match(text, /high unclear rate/);
  assert.doesNotMatch(text, /no labels/);
});

test("an unclear script label raises no warning", () => {
  const progress = labellingProgress([labelBy("cb"), labelBy("gecko-new-pool-sample", "unclear")]);
  assert.equal(progress.unclearRate, 0);
  const text = renderProgress(progress, "labels.jsonl");
  assert.match(text, /scripts {3}1 more label, not counted/);
  assert.doesNotMatch(text, /high unclear rate/);
});

test("a script label is still checked: an unknown verdict or a missing verifier throws", () => {
  for (const verdict of ["maybe", "__proto__"]) {
    assert.throws(() => labellingProgress([labelBy("cb"), labelBy("gecko-new-pool-sample", verdict)]), /record 1 has an unknown verdict/);
  }
  assert.throws(() => labellingProgress([labelBy(undefined as unknown as string)]), /record 0 has no verifier/);
});

test("a file without script labels keeps its old object and text", () => {
  const progress = labellingProgress([labelBy("cb"), labelBy("ana", "survivor")]);
  assert.equal(Object.hasOwn(progress, "automated"), false);
  assert.deepEqual(progress, {
    labelled: 2, target: 200, remaining: 198, byVerdict: { rug: 1, survivor: 1, unclear: 0 }, unclearRate: 0,
  });
  assert.equal(renderProgress(progress, "labels.jsonl"), [
    "labels labels.jsonl",
    "",
    "  labelled  2 of 200 (198 to go)",
    "  verdicts  rug 1, survivor 1, unclear 0",
    "  unclear   0% of decisions",
  ].join("\n"));
  const empty = labellingProgress([]);
  assert.equal(Object.hasOwn(empty, "automated"), false);
  assert.match(renderProgress(empty, "labels.jsonl"), /\n {2}no labels yet: the benchmark is blocked/);
});
