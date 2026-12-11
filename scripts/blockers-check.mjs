#!/usr/bin/env node
/**
 * The blocker register: every unverified claim names what would settle it, and where.
 *
 * docs/unverified.json says which claims are unproven. This checks that each of them has exactly one
 * entry here, that the entry's evidence path exists, and that plan-only blockers do not silently
 * become claims. A blocker without a settle condition is an excuse.
 *
 * Usage: node scripts/blockers-check.mjs
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const unverified = JSON.parse(readFileSync(join(ROOT, "docs/unverified.json"), "utf8"));
const register = JSON.parse(readFileSync(join(ROOT, "docs/blockers.json"), "utf8"));

const problems = [];
// a Set collapses duplicates: two entries for one claim read as one, and the extra is invisible
const duplicates = (list) => list.map((entry) => entry.id).filter((id, index, all) => all.indexOf(id) !== index);
const claimed = new Set(unverified.claims.map((claim) => claim.id));
const registered = new Set(register.claims.map((entry) => entry.id));
for (const id of duplicates(unverified.claims)) problems.push("unverified claims repeat the id " + id);
for (const id of duplicates(register.claims)) problems.push("blocker entries repeat the id " + id);
for (const id of duplicates(register.planOnly)) problems.push("plan-only entries repeat the id " + id);
for (const id of claimed) if (!registered.has(id)) problems.push("unverified claim with no blocker entry: " + id);
for (const id of registered) if (!claimed.has(id)) problems.push("blocker entry for a claim that is not unverified: " + id);

for (const entry of register.claims) {
  if (typeof entry.whatUnblocks !== "string" || entry.whatUnblocks.length < 12) problems.push(entry.id + " does not say what would unblock it");
  if (typeof entry.planItem !== "string" || entry.planItem.length === 0) problems.push(entry.id + " names no plan item");
  if (!existsSync(join(ROOT, entry.evidence))) problems.push(entry.id + " cites evidence that does not exist: " + entry.evidence);
}
for (const entry of register.planOnly) {
  if (claimed.has(entry.id)) problems.push(entry.id + " is listed as plan-only but appears as an unverified claim");
  if (typeof entry.why !== "string" || entry.why.length < 20) problems.push(entry.id + " is plan-only without a reason");
}

if (problems.length > 0) {
  console.log("blocker register failed:");
  for (const problem of problems) console.log("  - " + problem);
  process.exit(1);
}
console.log("blocker register ok: " + register.claims.length + " unverified claims, " + register.planOnly.length + " plan-only items");
