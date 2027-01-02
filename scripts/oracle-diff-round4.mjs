#!/usr/bin/env node
// Offline index of the generated synthetic reports. No runtime activation; per-area files keep their own checks.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { registerGit, resolveSelfRow } from "./register-self-row.mjs";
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

  const path = INDEX_PATH;
  const { index, accepted } = reviewedIndex((area, script) => {
    // Invoke the unchanged individual freshness checks, not effectful APIs.
    const result = spawnSync(process.execPath, [script, "--check"], {
      encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: "test" },
    });
    if (result.status !== 0) throw new Error(area + " report check failed: " + (result.stderr || result.error || result.status));
  });
  const rendered = JSON.stringify(index, null, 2) + "\n";
  if (args[0] === "--check") {
    if (readFileSync(path, "utf8") !== rendered) throw new Error("round-four index stale; regenerate after review");
    checkCitations(accepted, index.triage);
  } else {
    writeFileSync(path, rendered);
  }
  console.log("round-four synthetic report rows: " + index.total + ", " + index.agree + " agree, " + index.disagree + " disagree");
}

/**
 * The index of the area reports as they are now, with the resolution entries it accepts. It throws on a cohort
 * that is neither in its reviewed state nor covered by an entry. Both round-four checks compare the committed
 * index with this one, so neither takes a count or an id from that file alone.
 */
export function reviewedIndex(checkReport = () => {}) {
  const ids = rules.map(() => []);
  const agreeing = {};
  const summaries = areas.map(([area, script, report]) => {
    checkReport(area, script);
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
    agreeing[area] = records.filter(row => row.verdict === "agree").map(row => row.id);
    return { area, report, total: records.length, agree: records.length - disagree, disagree };
  });
  const triage = rules.map(({ pattern, ...rule }, i) => {
    const live = ids[i].sort();
    return { ...rule, count: live.length, idsSha256: idSetDigest(live), ids: live };
  });
  const accepted = matchResolutions(readResolutions(), triage);
  // A count alone lets a same-size swap of disagreeing ids through (rev11-005), so each
  // cohort's sorted id set must also hash to its reviewed pin, in both modes. A cohort
  // with an accepted resolution must be that reviewed set with rows removed, never added.
  for (const row of triage) {
    const entry = accepted.find(({ finding }) => finding === row.finding);
    if (entry) {
      const { finding, ...recorded } = entry;
      row.resolution = { ...recorded, resolvedIds: resolvedIds(row, agreeing[row.area]) };
    } else if (row.idsSha256 !== reviewedIdSets[row.cohort]) {
      throw new Error(row.cohort + " disagreeing id set differs from the reviewed set (sha256 " + row.idsSha256 +
        "); review before recording a new disposition");
    }
  }
  if (Object.keys(reviewedIdSets).length !== rules.length) throw new Error("reviewed id set pins do not match the triage cohorts");

  const sum = field => summaries.reduce((n, area) => n + area[field], 0);
  const index = {
    synthetic: true, qualification: false,
    total: sum("total"), agree: sum("agree"), disagree: sum("disagree"),
    areas: summaries,
    triage,
  };
  return { index, accepted };
}

const INDEX_PATH = "docs/oracles/round4-diff-index.synthetic.json";
// Owner decision of 17 Dec 2026, B4 A. A finding cohort's count in `rules`, its pin in
// `reviewedIdSets` and its R4-FINDINGS.json row all stay frozen. A pull request that fixes rows
// of such a cohort adds one entry to this file instead, and the entry cites that pull request's
// queue item. docs/gates.md has the rule for authors.
const RESOLUTIONS_PATH = "docs/audit/R4-ORACLE-RESOLUTIONS.json";
const RULE_REF = "owner 2026-12-17 B4 A";
const ENTRY_FIELDS = ["finding", "fromCount", "toCount", "resolvedBy", "ruleRef"];
const ITEM_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// The queue item a commit subject names, in the three forms scripts/check-commit-scope.mjs accepts for queue work.
const SUBJECT_ITEM = [/^fix\(review-([a-z0-9-]+)\): /, /^review\(([^()]+)\): /, /^ci\(([^()]+)\): /];

/** The entries on disk, each of the exact shape. No file means no entries, so no changed count is accepted. */
function readResolutions() {
  let text;
  try {
    text = readFileSync(RESOLUTIONS_PATH, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const entries = parsed(text);
  // One canonical rendering, so a repeated JSON key or an odd number form cannot show a reviewer another value.
  if (!Array.isArray(entries) || text !== JSON.stringify(entries, null, 2) + "\n") {
    throw new Error(RESOLUTIONS_PATH + " must be a JSON array, rendered with two-space indentation and one final newline");
  }
  entries.forEach((entry, i) => {
    const problem = entryProblem(entry);
    if (problem) throw new Error(RESOLUTIONS_PATH + " entry " + (i + 1) + ": " + problem);
  });
  return entries;
}

function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function entryProblem(entry) {
  if (entry === null || typeof entry !== "object" || Object.keys(entry).join() !== ENTRY_FIELDS.join()) {
    return "needs exactly the fields " + ENTRY_FIELDS.join(", ") + ", in that order";
  }
  if (![entry.fromCount, entry.toCount].every(count => Number.isSafeInteger(count) && count >= 0)) return "counts must be whole numbers";
  if (entry.toCount >= entry.fromCount) return "a resolution removes disagreements, so toCount must be below fromCount";
  if (typeof entry.resolvedBy !== "string" || !ITEM_ID.test(entry.resolvedBy)) return "resolvedBy must be a queue item id";
  if (entry.ruleRef !== RULE_REF) return "ruleRef must be " + JSON.stringify(RULE_REF);
  return null;
}

/**
 * The entries that account for the changed cohorts of `triage` (index rows with their live count).
 * Throws unless every changed count has exactly one entry from the frozen count to the live count,
 * and every entry belongs to such a change.
 */
export function matchResolutions(entries, triage) {
  const unknown = entries.find(entry => !triage.some(row => row.finding === entry.finding));
  if (unknown) throw new Error(RESOLUTIONS_PATH + " names no round-four finding cohort: " + JSON.stringify(unknown.finding));
  return triage.flatMap(row => {
    const frozen = rules.find(rule => rule.cohort === row.cohort)?.count;
    const own = row.finding === undefined ? [] : entries.filter(entry => entry.finding === row.finding);
    if (own.length > 1) throw new Error(row.finding + " has " + own.length + " resolution entries; exactly one may record its change");
    if (row.count === frozen) {
      if (own.length) throw new Error(row.finding + " has a resolution entry, but its count is still the frozen " + frozen);
      return [];
    }
    if (own.length !== 1 || own[0].fromCount !== frozen || own[0].toCount !== row.count) {
      throw new Error(row.cohort + " count changed; review before recording a new disposition (frozen " + frozen + ", live " + row.count +
        (own.length ? ", resolution entry " + own[0].fromCount + " to " + own[0].toCount : ", no resolution entry") + ")");
    }
    return own;
  });
}

// The reviewed ids of a changed cohort that agree now. The index lists the live and the resolved ids of
// a cohort, and together they must hash to the frozen pin, so an edited index cannot widen the set.
// A resolved id must still be in its area report: deleting or renaming a witness resolves nothing.
function resolvedIds(row, agreeing) {
  const recorded = JSON.parse(readFileSync(INDEX_PATH, "utf8")).triage?.find(({ cohort }) => cohort === row.cohort);
  const reviewed = [...recorded?.ids ?? [], ...recorded?.resolution?.resolvedIds ?? []].sort();
  if (idSetDigest(reviewed) !== reviewedIdSets[row.cohort]) {
    throw new Error(row.cohort + " reviewed id set is not in " + INDEX_PATH + "; restore that file from the base branch, then regenerate");
  }
  const added = row.ids.find(id => !reviewed.includes(id));
  if (added !== undefined) {
    throw new Error(row.cohort + " has a disagreeing id outside the reviewed set (" + added + "); a resolution entry covers removed rows only");
  }
  const resolved = reviewed.filter(id => !row.ids.includes(id));
  const missing = resolved.find(id => !agreeing.includes(id));
  if (missing !== undefined) {
    throw new Error(row.cohort + " reviewed row is gone from the " + row.area + " report (" + missing +
      "); a resolved row stays there with the verdict agree");
  }
  return resolved;
}

/**
 * The self-citation: the subject of the commit that added an entry must name its queue item. The
 * present id set of the cohort must come from the same pull request, so a later same-count swap needs its own entry.
 * Both are traced back from HEAD without a gap, because a later pull request can restore ids the entry's commit once held.
 */
export function checkCitations(accepted, triage) {
  const root = process.cwd();
  const itemOf = commit => {
    const subject = registerGit(root, ["show", "-s", "--format=%s", commit]).toString("utf8").trim();
    return SUBJECT_ITEM.map(pattern => pattern.exec(subject)?.[1]).find(Boolean) ?? "no queue item";
  };
  for (const entry of accepted) {
    const refuse = reason => { throw new Error(entry.finding + " resolution entry " + reason); };
    const introduction = (path, holds) => {
      try {
        return resolveSelfRow(root, path, holds);
      } catch (error) {
        return refuse("has no readable introducing commit in " + path + ": " + error.message);
      }
    };
    const added = introduction(RESOLUTIONS_PATH, text => {
      const entries = parsed(text);
      return Array.isArray(entries) && entries.some(other => JSON.stringify(other) === JSON.stringify(entry));
    });
    if (added.commit === null) refuse("is not committed yet, so no commit shows which queue item added it");
    const item = itemOf(added.commit);
    if (item !== entry.resolvedBy) refuse("cites " + entry.resolvedBy + ", but commit " + added.commit + " that added it names " + item);

    const { idsSha256 } = triage.find(({ finding }) => finding === entry.finding);
    const holdsPresentIds = text => parsed(text)?.triage?.find(({ finding }) => finding === entry.finding)?.idsSha256 === idsSha256;
    // One pull request may add them in two commits: the same queue item, brought to HEAD by the same merges.
    const indexed = introduction(INDEX_PATH, holdsPresentIds);
    if (indexed.commit === null) refuse("has its present disagreeing ids only in an uncommitted " + INDEX_PATH);
    const indexItem = itemOf(indexed.commit);
    if (indexItem !== entry.resolvedBy || indexed.mergedOnto.join() !== added.mergedOnto.join()) {
      refuse("was added by commit " + added.commit + ", but the present disagreeing ids came from another pull request, in commit " +
        indexed.commit + " that names " + indexItem + "; a pull request that changes them adds its own entry");
    }
  }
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

// Compared as real paths: through a symlinked checkout, a plain comparison would skip main() and exit zero.
if (process.argv[1] && import.meta.filename === realpathSync(process.argv[1])) {
  try { main(); } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
