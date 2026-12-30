#!/usr/bin/env node
// Read-only reproduction of report evidence, not an execution or recovery test.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkCitations, reviewedIndex } from "../../../scripts/oracle-diff-round4.mjs";

const read = file => JSON.parse(readFileSync(file, "utf8"));
const FINDINGS_PATH = "docs/audit/R4-FINDINGS.json";
// The frozen content of each oracle finding row (G8): sha256 of JSON.stringify(row), so every field, its value
// and the field order count. A fix adds a resolution entry and leaves the rows and pins alone.
const frozenRows = {
  "R4-ORACLE-001": "0f33175d87c7319e558b6b0960416970c9b21f4c085de6a6fdc30fa81c94c838",
  "R4-ORACLE-002": "c450c2a56e0c06e1ff66ff91a229a44309d93ab0e2e1d6da0969a4c333cc2d8c",
  "R4-ORACLE-003": "0798a2b7f8187ed6a2458df538218df468c8af16da2dcec06e4ad00949cf39e5",
  "R4-ORACLE-004": "7dd2aeb1f4d7c0bd91da8dddda3f90142699077c184ad26a8153d05e9d6e1859",
  "R4-ORACLE-005": "1a009086be0acf82d36a14807291bfe564d4beaa046d2bfb9ba279f7ecde0c11",
  "R4-ORACLE-006": "a73f7859b629b7dd16b97e31c04c76f14457a4ca206f47aba637c783db51c9b1",
  "R4-ORACLE-007": "1020926777d3a12a96e501f1b16c80c2cae53e028f1c91761358bfb1ebceeaab",
  "R4-ORACLE-008": "c7222d4a316cdc8564866d6ea7affa15598aff476c3b9ad0a6fadbfd0163cb27",
  "R4-ORACLE-009": "f4396cbef151fb462e99819d000a610403e738193456abf2efc3bdc03c9f7a0a",
  "R4-ORACLE-010": "50b1964b628a917eac062a02fc6f5301c8bf4f96b4fe60b6de57fdbb2d7dce53",
};
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--check" && !/^R4-ORACLE-\d{3}$/.test(args[0]))) {
  throw new Error("usage: node docs/audit/r4-repros/check-reported-evidence.synthetic.mjs [--check|R4-ORACLE-NNN]");
}
const report = read("docs/oracles/round4-diff-index.synthetic.json");
// The differential index covers only the oracle finding namespace. Other
// independent review findings are not oracle comparison rows.
const registerText = readFileSync(FINDINGS_PATH, "utf8");
const register = JSON.parse(registerText);
const findings = register.filter(item => item.id.startsWith("R4-ORACLE-"));
const review = report.triage.filter(item => item.classification === "implementation-finding");
assert.equal(report.synthetic, true);
assert.equal(report.qualification, false);
assert.deepEqual(findings.map(item => item.id), review.map(item => item.finding));
// The finding rows are frozen (G8). Owner decision of 17 Dec 2026, B4 A: a cohort count may differ from
// its frozen row only through one self-citing resolution entry that records exactly that change. Live
// counts and ids come from the area reports, never from the committed index.
const { index, accepted } = reviewedIndex();
assert.deepEqual(report, index, "round-four index differs from the area reports; regenerate after review");
checkCitations(accepted, index.triage);
// All frozen rows are compared, also when one finding is selected.
for (const item of findings) {
  const entry = accepted.find(({ finding }) => finding === item.id);
  assert.equal(item.disagreementRows, entry ? entry.fromCount : cohortOf(item).count, item.id + " frozen row count");
  assert.equal(createHash("sha256").update(JSON.stringify(item)).digest("hex"), frozenRows[item.id],
    item.id + " differs from its frozen row in " + FINDINGS_PATH + "; restore the row, a fix is recorded as a resolution entry");
}
// JSON.parse keeps the last value of a repeated key, so a reader could see a value that was not compared.
assert.ok(registerText === JSON.stringify(register, null, 2) + "\n",
  FINDINGS_PATH + " must stay rendered with two-space indentation, one value per key and one final newline");
const selected = args[0]?.startsWith("R4-ORACLE-") ? findings.filter(item => item.id === args[0]) : findings;
assert.ok(selected.length > 0, "unknown finding");
for (const item of selected) {
  const cohort = cohortOf(item);
  assert.equal(item.synthetic, true);
  assert.equal(item.moneyMoving, true);
  assert.equal(item.owner, "astra");
  const entry = accepted.find(({ finding }) => finding === item.id);
  assert.equal(cohort.count, entry ? entry.toCount : item.disagreementRows, item.id + " live cohort count");
  assert.equal(item.kind, cohort.kind);
  // Ordinary arithmetic/report witnesses only. Do not exercise any security,
  // retry, journal, admission, claim, or transaction path.
  if (item.id === "R4-ORACLE-001") {
    for (const row of liveRows(cohort)) {
      assert.equal(row.synthetic, true);
      assert.ok([row.oracle, row.implementation].every(side => isWholeNumber(side?.sqrt)),
        item.id + " live row has no sqrt witness on both sides: " + row.id);
      assert.notEqual(row.oracle.sqrt.$bigint, row.implementation.sqrt.$bigint, item.id + " live row has equal sqrt values: " + row.id);
    }
  } else if (item.id === "R4-ORACLE-003") {
    for (const row of liveRows(cohort)) {
      assert.ok(row.implementation?.idealRate?.unavailable !== undefined,
        item.id + " live row does not show the ideal rate as unavailable: " + row.id);
      assert.ok(row.oracle?.idealRate?.numerator && row.oracle.idealRate.denominator, item.id + " live row has no oracle ideal rate: " + row.id);
    }
  }
}
console.log("synthetic recorded evidence verified for " + selected.length + " open findings (report only)");

function cohortOf(item) {
  return review.find(group => group.finding === item.id);
}

/**
 * The report rows of a cohort, one for each of its validated live ids. A filter over the whole report would also
 * match rows of a neighbouring cohort, and such a row could replace a witness that is missing here.
 */
function liveRows(cohort) {
  const { report: path } = index.areas.find(({ area }) => area === cohort.area);
  const rows = read(path);
  return cohort.ids.map(id => rows.find(row => row.id === id));
}

function isWholeNumber(value) {
  return typeof value?.$bigint === "string" && /^(?:0|[1-9][0-9]*)$/.test(value.$bigint);
}
