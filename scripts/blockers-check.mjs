#!/usr/bin/env node
/**
 * The blocker register: every unverified claim names what would settle it, and where.
 *
 * docs/unverified.json says which claims are unproven. This checks that each of them has exactly one
 * entry here, that the entry's evidence path exists, and that plan-only blockers do not silently
 * become claims. A blocker without a settle condition is an excuse.
 *
 * A register this check cannot read, or an entry it cannot name, is a failure too: skipping one
 * would report the register clean without looking.
 *
 * Usage: node scripts/blockers-check.mjs
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Lower-case words joined by hyphens: ids that look the same are the same. */
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const hasId = (entry) => typeof entry?.id === "string" && ID.test(entry.id);
const says = (value, least) => typeof value === "string" && value.trim().length >= least;

/** An entry by its id, or by its place when the id is unusable. */
const labelOf = (name, entry, index) => (hasId(entry) ? entry.id : name + " item " + (index + 1));

/** A path from the repository root that cannot name the root or leave it. */
const isRepositoryPath = (value) =>
  typeof value === "string" && value.split("/").every((part) => part.trim() !== "" && part !== "." && part !== "..");

/** The usable ids of one list. An unusable or repeated one becomes a problem. */
function idsOf(name, list, problems) {
  const ids = new Set();
  const repeated = new Set();
  for (const [index, entry] of list.entries()) {
    if (!hasId(entry)) problems.push(labelOf(name, entry, index) + " has a missing or malformed id");
    else if (ids.has(entry.id)) repeated.add(entry.id);
    else ids.add(entry.id);
  }
  for (const id of repeated) problems.push(name + " repeat the id " + id);
  return ids;
}

/**
 * One sentence per disagreement between the parsed docs/unverified.json and docs/blockers.json.
 * An empty list means they agree. Nothing is read or printed, so whether the evidence exists is
 * left to checkBlockerFiles.
 */
export function checkBlockers(unverified, register) {
  const problems = [];
  const lists = [
    ["unverified claims", unverified?.claims],
    ["blocker entries", register?.claims],
    ["plan-only entries", register?.planOnly],
  ];
  for (const [name, list] of lists) if (!Array.isArray(list)) problems.push(name + " are not a list");
  // Comparing with a list that is not there would only blame every entry of the other one.
  if (problems.length > 0) return problems;

  const [claimed, registered] = lists.map(([name, list]) => idsOf(name, list, problems));
  for (const id of claimed) if (!registered.has(id)) problems.push("unverified claim with no blocker entry: " + id);
  for (const id of registered) if (!claimed.has(id)) problems.push("blocker entry for a claim that is not unverified: " + id);

  for (const [index, entry] of register.claims.entries()) {
    const label = labelOf("blocker entries", entry, index);
    if (!says(entry?.whatUnblocks, 12)) problems.push(label + " does not say what would unblock it");
    if (!says(entry?.planItem, 1)) problems.push(label + " names no plan item");
    if (!isRepositoryPath(entry?.evidence)) problems.push(label + " cites no evidence path inside the repository");
  }
  for (const [index, entry] of register.planOnly.entries()) {
    const label = labelOf("plan-only entries", entry, index);
    if (claimed.has(entry?.id)) problems.push(label + " is listed as plan-only but appears as an unverified claim");
    if (!says(entry?.why, 20)) problems.push(label + " is plan-only without a reason");
  }
  return problems;
}

/**
 * checkBlockers on the two files under rootDir, plus whether each evidence path exists there.
 * The counts are for the report, and only meaningful without problems.
 */
export function checkBlockerFiles(rootDir) {
  const problems = [];
  const read = (file) => {
    try {
      return JSON.parse(readFileSync(join(rootDir, file), "utf8"));
    } catch (error) {
      problems.push(file + " cannot be read: " + error.message);
      return undefined;
    }
  };
  const unverified = read("docs/unverified.json");
  const register = read("docs/blockers.json");
  if (problems.length > 0) return { claims: 0, planOnly: 0, problems };

  problems.push(...checkBlockers(unverified, register));
  const claims = Array.isArray(register?.claims) ? register.claims : [];
  for (const [index, entry] of claims.entries()) {
    if (isRepositoryPath(entry?.evidence) && !existsSync(join(rootDir, entry.evidence))) {
      problems.push(labelOf("blocker entries", entry, index) + " cites evidence that does not exist: " + entry.evidence);
    }
  }
  return { claims: claims.length, planOnly: register?.planOnly?.length ?? 0, problems };
}

// Both sides are resolved, because a run through a symlink would otherwise check nothing and exit 0.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const { claims, planOnly, problems } = checkBlockerFiles(process.cwd());
  if (problems.length > 0) {
    console.log("blocker register failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exitCode = 1;
  } else {
    console.log("blocker register ok: " + claims + " unverified claims, " + planOnly + " plan-only items");
  }
}
