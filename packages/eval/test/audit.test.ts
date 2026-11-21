import assert from "node:assert/strict";
import { test } from "node:test";
import { auditAgreement, sampleForAudit } from "../src/audit.js";

const records = Array.from({ length: 10 }, (_, index) => ({
  mint: "Mint" + index,
  verdict: index % 2 === 0 ? ("rug" as const) : ("survivor" as const),
  liquidityUsd: index * 100,
  capturedAt: 1_700_000_000 + index,
}));

test("the same seed produces the same sample and the sheet hides the rule verdict", () => {
  const first = sampleForAudit(records, 5, 7);
  const second = sampleForAudit(records, 5, 7);
  assert.deepEqual(first, second);
  assert.equal(first.sheet.length, 5);
  assert.equal("verdict" in first.sheet[0], false);
  assert.equal(first.key.length, 5);
  assert.notDeepEqual(sampleForAudit(records, 5, 8).sheet, first.sheet);
});

test("agreement counts every disagreement and computes kappa on decidable pairs", () => {
  const result = auditAgreement(
    [
      { mint: "a", verdict: "rug" },
      { mint: "b", verdict: "survivor" },
      { mint: "c", verdict: "unclear" },
    ],
    [
      { mint: "a", rule: "rug" },
      { mint: "b", rule: "rug" },
      { mint: "c", rule: "rug" },
    ],
  );
  assert.equal(result.total, 3);
  assert.equal(result.agree, 1);
  assert.equal(result.disagreements.length, 2);
  assert.equal(typeof result.kappa, "number");
});

test("an empty human set is refused by sampling and returns clean zeros in agreement", () => {
  assert.throws(() => sampleForAudit([], 5, 1), /nothing to sample/);
  assert.equal(auditAgreement([], []).rate, 0);
});
