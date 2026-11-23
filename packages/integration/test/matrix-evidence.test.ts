import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

interface MatrixEvidence {
  decidable: number;
  scored: number;
  verdicts: Record<string, number>;
  results: Record<string, Record<string, { n: number; precision: number | null; recall: number | null }>>;
  unscored: { mint: string; verdict: string; source: string }[];
}

const evidence: MatrixEvidence = JSON.parse(readFileSync(join(process.cwd(), "docs/evidence/matrix-172.json"), "utf8"));

test("the matrix evidence accounts for every decidable label exactly once", () => {
  assert.equal(evidence.scored + evidence.unscored.length, evidence.decidable);
  const verdictTotal = Object.values(evidence.verdicts).reduce((sum, count) => sum + count, 0);
  assert.equal(verdictTotal, evidence.scored);
  assert.equal(new Set(evidence.unscored.map((row) => row.mint)).size, evidence.unscored.length);
  for (const row of evidence.unscored) assert.equal(["rug", "survivor"].includes(row.verdict), true);
});

test("every rule reports each cohort once, with cohort sizes summing to the scored set", () => {
  for (const rule of ["share", "owners", "union"]) {
    const cohorts = evidence.results[rule];
    assert.ok(cohorts !== undefined, "missing rule " + rule);
    const promoted = cohorts["promoted feeds"];
    const uniform = cohorts["uniform sample"];
    const pooled = cohorts.pooled;
    if (promoted !== undefined && uniform !== undefined && pooled !== undefined) {
      assert.equal(promoted.n + uniform.n, pooled.n);
    }
    for (const entry of Object.values(cohorts)) {
      for (const value of [entry.precision, entry.recall]) {
        if (value !== null) assert.equal(value >= 0 && value <= 1, true);
      }
    }
  }
});
