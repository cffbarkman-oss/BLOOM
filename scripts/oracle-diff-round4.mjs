#!/usr/bin/env node
// Offline index of the independent, already-generated synthetic reports.
// No runtime activation; retain per-area files so the original report checks stay valid.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const areas = [
  ["rational", "scripts/oracle-diff.mjs", "docs/audit/R4-ORACLE-DIFFS.json"],
  ...[1, 2, 3, 4, 5].map(n => [
    "F" + n, "scripts/oracle-diff-f" + n + ".mjs", "docs/oracles/f" + n + "-diffs.synthetic.json",
  ]),
];
const finding = (area, cohort, pattern, count, number, kind) => ({
  area, cohort, pattern, count, classification: "implementation-finding",
  finding: "R4-ORACLE-" + String(number).padStart(3, "0"), kind,
});
const ambiguity = (area, cohort, pattern, count, question, design) => ({
  area, cohort, pattern, count, classification: "doc-ambiguity", question, design,
});
const rules = [
  // Recorded by fold-11b: trunk's reviewed completion latch (CLAUDE-money-curve-001) refuses this
  // vector; the independent oracle quotes it as non-executable. Neither side executes.
  ambiguity("F1", "Sell after completion: latch refusal versus non-executable quote", /^f1\.preferred\.graduated-sell-one$/, 1,
    "After the buy that completes the sale, must a curve sell be refused (completion latch) or quoted as non-executable zero-receipt dust, with neither executing?",
    "docs/frontier/curve-engine-and-final-fill.md §5 invariant 15 and §4 graduation threshold (O16)"),
  finding("F2", "DBC synthetic terminal price boundary", /^f2\.dbc\.synthetic\.\d+\.0\./, 40, 1, "arithmetic-discrepancy"),
  finding("F2", "DBC fee-bearing parity unavailable", /^f2\.dbc\.synthetic\.\d+\.100000000\./, 100, 2, "coverage-gap"),
  finding("F3", "A/B full waterfall analytic composition", /^f3\.(?:A\.(?!inverse-zero$)|B\.)/, 21, 3, "output-contract"),
  finding("F3", "Q03 residual policy representation", /^f3\.Q03\./, 3, 4, "coverage-gap"),
  ambiguity("F3", "Pure inverse at zero", /^f3\.A\.inverse-zero$/, 1,
    "Should the pure inverse reject target zero or return mathematical zero while the quote and consent boundary rejects?",
    "docs/frontier/fees-and-consent.md §4.3(3–4)"),
  finding("F3", "Table C complete outcome projection", /^f3\.c\./, 14, 5, "coverage-gap"),
  finding("F3", "Table D complete retry comparison contract", /^f3\.d\./, 29, 6, "coverage-gap"),
  ambiguity("F4", "Unavailable versus unknown scalar status", /^f4\.scalar\.v08-/, 3,
    "Must the computed scalar comparison preserve unavailable separately from unknown when both remain unresolved?",
    "docs/frontier/reconciliation.md §5a.2 V08/V12"),
  ambiguity("F4", "Invalid scalar boundary disposition", /^f4\.scalar\.v10-/, 2,
    "Should invalid base units at the typed scalar boundary yield a structured unresolved result or a boundary exception, with both refusing?",
    "docs/frontier/reconciliation.md §5a.2 V10"),
  finding("F4", "Scope, finality and obligation inventory comparison", /^f4\.scalar\.(?:v09-|n02-|empty-manifest$|duplicate-manifest$|omitted-obligation$)/, 7, 7, "coverage-gap"),
  finding("F4", "Full journal comparison and supplemental classification", /^f4\.trace\./, 41, 8, "coverage-gap"),
  finding("F4", "V1 migration admission vocabulary", /^f4\.admission\./, 2, 9, "coverage-gap"),
  finding("F5", "Missing opening and effective policy coverage", /^f5\.period\.(?:unknown-opening-not-zero-holders|missing-effective-split)$/, 2, 10, "coverage-gap"),
  ambiguity("F5", "Prospective split-effective time", /^f5\.period\.split-version-changes-mid-period$/, 1,
    "Which prospective split-effective-time policy governs mid-period earnings, the occurrence policy or whole-period boundaries?",
    "docs/frontier/claims-ledger.md §2 F5-O6 and §4.4/§4.6"),
  ambiguity("F5", "Quarantine scope and clearance", /^f5\.history\./, 1,
    "What is the affected quarantine scope and what qualified correction or clearance permits an independent later period to proceed?",
    "docs/frontier/claims-ledger.md §4.5 and invariant 21"),
];

function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== "--check")) {
    throw new Error("usage: node scripts/oracle-diff-round4.mjs [--check]");
  }
  if (process.env.BARK_FRONTIER_PROFILE !== undefined && process.env.BARK_FRONTIER_PROFILE !== "test") {
    throw new Error("round-four oracle comparisons require the synthetic test profile");
  }

  const ids = rules.map(() => []);
  const summaries = areas.map(([area, script, report]) => {
    // Invoke the unchanged individual freshness checks, not effectful APIs.
    const result = spawnSync(process.execPath, [script, "--check"], {
      encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: "test" },
    });
    if (result.status !== 0) throw new Error(area + " report check failed: " + (result.stderr || result.error || result.status));
    const records = JSON.parse(readFileSync(report, "utf8"));
    if (!Array.isArray(records) || records.length === 0) throw new Error(area + " report is empty");
    const distinct = new Set();
    let disagree = 0;
    for (const row of records) {
      // Match the vector ID contract in oracle-diff.mjs even for agreeing rows.
      if (typeof row?.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(row.id) ||
          distinct.has(row.id) || row.synthetic !== true || !["agree", "disagree"].includes(row.verdict)) {
        throw new Error(area + " invalid or duplicate report row");
      }
      distinct.add(row.id);
      if (row.verdict !== "disagree") continue;
      disagree++;
      const matched = rules.flatMap((rule, i) => rule.area === area && rule.pattern.test(row.id) ? [i] : []);
      if (matched.length !== 1) throw new Error(area + " disagreement has no unique review disposition");
      ids[matched[0]].push(row.id);
    }
    return { area, report, total: records.length, agree: records.length - disagree, disagree };
  });
  for (let i = 0; i < rules.length; i++) {
    if (ids[i].length !== rules[i].count) throw new Error(rules[i].cohort + " count changed; review before recording a new disposition");
  }
  // A count alone lets a same-size swap of disagreeing ids through (rev11-005), so each
  // cohort's sorted id set must also hash to its reviewed pin, in both modes.
  const digests = ids.map(cohortIds => idSetDigest(cohortIds.sort()));
  for (let i = 0; i < rules.length; i++) {
    if (digests[i] !== reviewedIdSets[rules[i].cohort]) {
      throw new Error(rules[i].cohort + " disagreeing id set differs from the reviewed set (sha256 " + digests[i] +
        "); review before recording a new disposition");
    }
  }
  if (Object.keys(reviewedIdSets).length !== rules.length) throw new Error("reviewed id set pins do not match the triage cohorts");

  const sum = field => summaries.reduce((n, area) => n + area[field], 0);
  const index = {
    synthetic: true, qualification: false,
    total: sum("total"), agree: sum("agree"), disagree: sum("disagree"),
    areas: summaries,
    triage: rules.map(({ pattern, ...rule }, i) => ({ ...rule, idsSha256: digests[i], ids: ids[i] })),
  };
  const path = "docs/oracles/round4-diff-index.synthetic.json";
  const rendered = JSON.stringify(index, null, 2) + "\n";
  if (args[0] === "--check") {
    if (readFileSync(path, "utf8") !== rendered) throw new Error("round-four index stale; regenerate after review");
  } else {
    writeFileSync(path, rendered);
  }
  console.log("round-four synthetic report rows: " + index.total + ", " + index.agree + " agree, " + index.disagree + " disagree");
}

// sha256 of JSON.stringify(ids) for the cohort's disagreeing ids sorted in code-unit order;
// the index lists the ids themselves. Changing a pin is a new disposition, like a count.
function idSetDigest(sortedIds) {
  return createHash("sha256").update(JSON.stringify(sortedIds)).digest("hex");
}
const reviewedIdSets = {
  "Sell after completion: latch refusal versus non-executable quote": "4200a462eee4598abee225c0348a2cd196d47bbb08abcfcd461d4b60819bfc8b",
  "DBC synthetic terminal price boundary": "2154e4e5b7dd0468c0de53bc8ac1afb361499fd6f0ded90f0f095a4b788190ca",
  "DBC fee-bearing parity unavailable": "538a49d66c5bb2794322b012cdba89b22fee1e99b7f3bc5bf5a868a6c302de67",
  "A/B full waterfall analytic composition": "55a8efef3e6fb1a1f40417f84bea540b4fe5e28ec3960a5f18495610bbee883b",
  "Q03 residual policy representation": "3f271746bfe3e5d5014c8dfcc61600cf2cf5a6e4de13c98c53679c7b97bd6546",
  "Pure inverse at zero": "5df5b0a26e9101cb961bef5128a5d250f16c2ca9e3788b88646c78921161f17e",
  "Table C complete outcome projection": "de15b822877e124fb5cdf674da2a2feb95ad29100e5604ff1974608fb7d21c20",
  "Table D complete retry comparison contract": "f83280759e321af1d7d6bf5d5f61803cb4ac2bf7e87613e417ed983f134a0e73",
  "Unavailable versus unknown scalar status": "0e90b963830e37ae1402518c8427b7c8124831f7592429ecbeebb8af8b4f7239",
  "Invalid scalar boundary disposition": "29f5f71edcc554e4a3691b1c9f4b9afd493035b7555357b2397c13313bcd81df",
  "Scope, finality and obligation inventory comparison": "ec5ce99e30b9a37e916a30dcfb2b125396b22c4e294d1e7413771204a1a725b1",
  "Full journal comparison and supplemental classification": "bfbe9fed2f9b9bac4681841f863da683829790aede4ff710b99959d51160ec27",
  "V1 migration admission vocabulary": "3b66afb98de0d93165f7e331ed8df04cb7fe8d069bb29beed3eeedd21160a967",
  "Missing opening and effective policy coverage": "e8a13f465dc3392a962a873e7a771c77f322e0c88ceb96d3ac705d022c1ffddb",
  "Prospective split-effective time": "aec29e02a7f55f2c256d412855704cc17d959af329bbdee95647d5758058aba7",
  "Quarantine scope and clearance": "4c4cd549bb547d0c1adfdf2e262d37176683938c005f042a0d6674b30a7b55df",
};

try { main(); } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
