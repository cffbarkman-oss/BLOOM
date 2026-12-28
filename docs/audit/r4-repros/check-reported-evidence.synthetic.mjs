#!/usr/bin/env node
// Read-only reproduction of report evidence, not an execution or recovery test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkCitations, reviewedIndex } from "../../../scripts/oracle-diff-round4.mjs";

const read = file => JSON.parse(readFileSync(file, "utf8"));
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--check" && !/^R4-ORACLE-\d{3}$/.test(args[0]))) {
  throw new Error("usage: node docs/audit/r4-repros/check-reported-evidence.synthetic.mjs [--check|R4-ORACLE-NNN]");
}
const report = read("docs/oracles/round4-diff-index.synthetic.json");
// The differential index covers only the oracle finding namespace. Other
// independent review findings are not oracle comparison rows.
const findings = read("docs/audit/R4-FINDINGS.json").filter(item => item.id.startsWith("R4-ORACLE-"));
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
const selected = args[0]?.startsWith("R4-ORACLE-") ? findings.filter(item => item.id === args[0]) : findings;
assert.ok(selected.length > 0, "unknown finding");
for (const item of selected) {
  const cohort = review.find(group => group.finding === item.id);
  assert.equal(item.synthetic, true);
  assert.equal(item.moneyMoving, true);
  assert.equal(item.owner, "astra");
  const entry = accepted.find(({ finding }) => finding === item.id);
  assert.equal(item.disagreementRows, entry ? entry.fromCount : cohort.count, item.id + " frozen row count");
  assert.equal(cohort.count, entry ? entry.toCount : item.disagreementRows, item.id + " live cohort count");
  assert.equal(item.kind, cohort.kind);
  // Ordinary arithmetic/report witnesses only. Do not exercise any security,
  // retry, journal, admission, claim, or transaction path.
  if (item.id === "R4-ORACLE-001") {
    const rows = read("docs/oracles/f2-diffs.synthetic.json").filter(row =>
      row.verdict === "disagree" && row.id.startsWith("f2.dbc.synthetic.") &&
      row.implementation.sqrt !== undefined);
    assert.equal(rows.length, cohort.count);
    for (const row of rows) {
      assert.equal(row.synthetic, true);
      assert.notDeepEqual(row.oracle.sqrt, row.implementation.sqrt);
    }
  } else if (item.id === "R4-ORACLE-003") {
    const rows = read("docs/oracles/f3-diffs.synthetic.json").filter(row =>
      row.verdict === "disagree" && (row.id.startsWith("f3.A.") || row.id.startsWith("f3.B.")) &&
      row.implementation.idealRate?.unavailable !== undefined);
    assert.equal(rows.length, cohort.count);
    for (const row of rows) {
      assert.ok(row.oracle.idealRate.numerator);
      assert.ok(row.oracle.idealRate.denominator);
    }
  }
}
console.log("synthetic recorded evidence verified for " + selected.length + " open findings (report only)");
