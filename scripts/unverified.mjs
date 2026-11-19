#!/usr/bin/env node
/**
 * What this build does not prove.
 *
 * Every other script in this repository checks something that IS true. This one states, in one
 * place, the four claims that are not verified - each with the blocker that would settle it - and
 * pushes them into the CI run summary when running in Actions.
 *
 * The reason is the same one the health endpoint has an "indexer: null": a green pipeline is an
 * invitation to assume everything passed, and the honest thing to do is name the exceptions where
 * someone is already looking.
 *
 * Usage:
 *   node scripts/unverified.mjs            print the list
 *   node scripts/unverified.mjs --check    validate the list's shape (CI)
 */

import { readFileSync, existsSync, appendFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const data = JSON.parse(readFileSync(join(ROOT, "docs/unverified.json"), "utf8"));
const claims = data.claims ?? [];

const ledger = JSON.parse(readFileSync(join(ROOT, "docs/claims.json"), "utf8"));
const itemsByRank = new Map(ledger.items.map((item) => [item.rank, item]));

const errors = [];
const seen = new Set();
const claimed = new Set();
for (const claim of claims) {
  for (const field of ["id", "claim", "blocker", "settles", "evidence"]) {
    if (typeof claim[field] !== "string" || claim[field].trim().length < 3) {
      errors.push("claim " + (claim.id ?? "(no id)") + ": missing or empty " + field);
    }
  }
  if (seen.has(claim.id)) errors.push("duplicate claim id: " + claim.id);
  seen.add(claim.id);

  // every claim names the ranked item it blocks, so the two documents check each other
  if (!Array.isArray(claim.items) || claim.items.length === 0) {
    errors.push("claim " + claim.id + ": names no ledger item, so nothing cross-checks it");
  } else {
    for (const rank of claim.items) {
      const item = itemsByRank.get(rank);
      if (item === undefined) {
        errors.push("claim " + claim.id + ": ledger item " + rank + " does not exist");
        continue;
      }
      if (item.status === "built") {
        errors.push("claim " + claim.id + ": item " + rank + " is marked built, so it cannot be blocked");
      }
      claimed.add(rank);
    }
  }
  const evidence = claim.evidence ?? "";
  // an evidence path that does not exist is an unverified claim pointing at nothing
  if (/^(docs|packages|scripts)\//.test(evidence) && !existsSync(join(ROOT, evidence))) {
    errors.push("claim " + claim.id + ": evidence path does not exist: " + evidence);
  }
}

// the other direction: a deploy-blocked item must be blocked by something named
const exempt = new Map((data.exemptItems ?? []).map((entry) => [entry.rank, entry.reason]));
for (const [rank, reason] of exempt) {
  const item = itemsByRank.get(rank);
  if (item === undefined) errors.push("exemption names ledger item " + rank + ", which does not exist");
  else if (item.status !== "partial-deploy") {
    errors.push("item " + rank + " is exempt but is " + item.status + ", not partial-deploy");
  }
}
for (const item of ledger.items) {
  if (item.status !== "partial-deploy") continue;
  if (claimed.has(item.rank) || exempt.has(item.rank)) continue;
  errors.push("item " + item.rank + " (" + item.title + ") is partial-deploy but no unverified claim covers it");
}

if (errors.length > 0) {
  console.log("unverified list failed:");
  for (const error of errors) console.log("  - " + error);
  process.exit(1);
}

const NL = String.fromCharCode(10);
console.log("unverified claims: " + claims.length);
console.log("");
for (const claim of claims) {
  console.log("  " + claim.id);
  console.log("    claim   : " + claim.claim);
  console.log("    blocker : " + claim.blocker);
  console.log("    settles : " + claim.settles);
  console.log("    blocks  : " + (claim.items ?? []).map((rank) => "#" + rank).join(", "));
}

const summaryLines = [
  "## Not verified in this run",
  "",
  ...claims.map(
    (claim) =>
      "- **" + claim.id + "** (#" + (claim.items ?? []).join(", #") + ") - " + claim.claim +
      " _(blocked on: " + claim.blocker + ")_",
  ),
  "",
];
if (process.env.GITHUB_ACTIONS) {
  const compact = claims.map((claim) => claim.id).join(", ");
  console.log("");
  console.log("::warning title=Unverified claims (" + claims.length + ")::" + compact);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryLines.join(NL) + NL, "utf8");
    } catch {
      // a summary that cannot be written must not fail the check
    }
  }
}
