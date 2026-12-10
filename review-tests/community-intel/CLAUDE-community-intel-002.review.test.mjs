// CLAUDE-community-intel-002: missing evidence must not score as "low" risk.
// Fixed here: a concentration report without a top-10 share is no longer read as 0%.
// Still open (marked todo): the empty assessment and the zero-launch creator factor. The
// existing packages/market-intel/test/risk.test.ts asserts the old results ("handles an empty
// input", "preserves valid zero and upper-endpoint risk severities"), and that file is outside
// queue item rf-lexical-filter's areas, so those two changes were not made.
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyseConcentration, assessRisk, buildDevProfile } from "../../packages/market-intel/dist/src/index.js";

const concentration = analyseConcentration([{ owner: "synthetic-whale", amount: 990n }, { owner: "synthetic-other", amount: 10n }], 1_000n);

test("control: an observed top-10 share is scored", () => {
  const factor = assessRisk({ concentration }).factors.find(f => f.id === "holder-concentration");
  assert.equal(factor.severity, 1);
});

test("a report without a top-10 share adds no concentration factor and no 0% claim", () => {
  const { "10": _dropped, ...topShares } = concentration.topShares;
  const assessment = assessRisk({ concentration: { ...concentration, topShares }, liquidityUsd: 0 });
  assert.equal(assessment.factors.some(f => f.id === "holder-concentration"), false);
  assert.ok(!assessment.factors.some(f => /0\.0% of supply/.test(f.detail)));
  // The missing share no longer pulls a bad liquidity reading down.
  assert.ok(assessment.score > assessRisk({ concentration: { ...concentration, topShares: { ...topShares, "10": 0 } }, liquidityUsd: 0 }).score);
  // The rest of the report is still validated.
  assert.throws(() => assessRisk({ concentration: { ...concentration, topShares, holderCount: NaN } }), /holderCount/);
});

test("an empty assessment is not a low-risk verdict", { todo: "needs packages/market-intel/test/risk.test.ts, outside this item's areas" }, () => {
  assert.notEqual(assessRisk({}).level, "low");
});

test("a creator with no known launches is not scored as a clean history", { todo: "needs packages/market-intel/test/risk.test.ts, outside this item's areas" }, () => {
  const assessment = assessRisk({ dev: buildDevProfile("synthetic-creator", []) });
  assert.equal(assessment.factors.some(f => f.id === "creator-history"), false);
});
