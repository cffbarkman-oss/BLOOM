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

const humanRows = [{ mint: "a", verdict: "rug" as const }, { mint: "b", verdict: "survivor" as const }];
const keyRows = [{ mint: "a", rule: "rug" as const }, { mint: "b", rule: "survivor" as const }];

test("agreement rejects incomplete or mismatched ID sets on either side", () => {
  assert.throws(() => auditAgreement(humanRows.slice(0, 1), keyRows));
  assert.throws(() => auditAgreement(humanRows, keyRows.slice(0, 1)));
  assert.throws(() => auditAgreement([{ ...humanRows[0], mint: "c" }, humanRows[1]], keyRows));
});

test("agreement rejects duplicate IDs on either side", () => {
  assert.throws(() => auditAgreement([humanRows[0], humanRows[0]], keyRows));
  assert.throws(() => auditAgreement(humanRows, [keyRows[0], keyRows[0]]));
});

test("agreement rejects invalid verdicts from untyped input on either side", () => {
  for (const verdict of ["", "typo", undefined, null]) {
    const human = [{ ...humanRows[0], verdict }, humanRows[1]] as typeof humanRows;
    const key = [{ ...keyRows[0], rule: verdict }, keyRows[1]] as typeof keyRows;
    assert.throws(() => auditAgreement(human, keyRows));
    assert.throws(() => auditAgreement(humanRows, key));
  }
});

test("agreement rejects missing or blank IDs even when both inputs match", () => {
  for (const mint of ["", " ", undefined, 1]) {
    const human = [{ ...humanRows[0], mint }] as typeof humanRows;
    const key = [{ ...keyRows[0], mint }] as typeof keyRows;
    assert.throws(() => auditAgreement(human, key));
  }
});

test("AUD-038: audit sampling uses one valid unit per mint and does not silently normalize IDs", () => {
  for (const row of [
    records[0],
    { ...records[0], verdict: "survivor" as const },
    { ...records[0], mint: " " },
    { ...records[0], mint: " Mint0" },
    { ...records[0], mint: "MintNew", capturedAt: -1 },
    { ...records[0], mint: "MintNew", liquidityUsd: -1 },
  ]) {
    assert.throws(() => sampleForAudit([...records, row], 5, 7), /duplicate|invalid/);
  }
  assert.throws(() => auditAgreement([{ mint: " a", verdict: "rug" }], [{ mint: " a", rule: "rug" }]), /invalid/);
});
