#!/usr/bin/env node
/** Check audit regression references against actual results from the compiled test suite. */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { run } from "node:test";
import { fileURLToPath } from "node:url";

const idPattern = /^AUD-\d{3}$/;
// The workspace test runner runs these compiled files, not source or fixtures.
const filePattern = /^packages\/[a-z0-9-]+\/dist\/test\/[a-zA-Z0-9_.-]+\.test\.js$/;
const statuses = new Set(["fixed", "partial", "open", "document-only", "frontier", "conflict"]);
const eligible = finding => finding.status === "fixed" || finding.status === "partial";
const refKey = (file, name) => JSON.stringify([file, name]);

export function validateRegressionMap(findings, map) {
  if (!Array.isArray(findings) || !findings.length ||
      findings.some(f => !f || typeof f.id !== "string" || !idPattern.test(f.id) || !statuses.has(f.status)) ||
      new Set(findings.map(f => f.id)).size !== findings.length) {
    throw new Error("audit findings require unique IDs and normalized statuses");
  }
  if (!map || !Array.isArray(map.regressions)) throw new Error("regressions.json requires a regressions array");
  const expected = new Map(findings.filter(eligible).map(f => [f.id, f.status]));
  const seen = new Set();
  const references = new Map();
  const errors = [];
  for (const entry of map.regressions) {
    if (!entry || typeof entry.id !== "string" || !idPattern.test(entry.id) || !expected.has(entry.id)) {
      errors.push("unexpected regression ID: " + entry?.id);
      continue;
    }
    const { id, tests } = entry;
    if (seen.has(id)) {
      errors.push(id + ": duplicate regression entry");
      continue;
    }
    seen.add(id);
    if (!Array.isArray(tests)) {
      errors.push(id + ": tests must be an array");
      continue;
    }
    if (!tests.length) {
      errors.push(id + ": " + expected.get(id) + " ID has no regression test");
    }
    const ownRefs = new Set();
    for (const ref of tests) {
      if (!ref || typeof ref.file !== "string" || !filePattern.test(ref.file) ||
          typeof ref.name !== "string" || !ref.name.trim()) {
        errors.push(id + ": expected a compiled dist/test .test.js path and an exact nonempty test name");
        continue;
      }
      const key = refKey(ref.file, ref.name);
      if (ownRefs.has(key)) {
        errors.push(id + ": duplicate test reference " + key);
        continue;
      }
      ownRefs.add(key);
      if (!references.has(key)) references.set(key, { file: ref.file, name: ref.name, ids: [] });
      references.get(key).ids.push(id);
    }
  }
  for (const id of expected.keys()) {
    if (!seen.has(id)) errors.push(id + ": missing regression entry (" + expected.get(id) + ")");
  }
  if (errors.length) throw new Error(errors.join("\n"));
  return {
    references: [...references.values()],
    fixed: findings.filter(f => f.status === "fixed").length,
    partial: findings.filter(f => f.status === "partial").length,
  };
}

export async function verifyRegressionTests(root, references) {
  // Resolve paths before handing them to the runner. Reject a missing compiled
  // test (or a reference that traverses a symlink out of the intended tree).
  const base = realpathSync(root);
  const paths = new Map();
  for (const ref of references) {
    if (paths.has(ref.file)) continue;
    const absolute = resolve(base, ref.file);
    try {
      if (!filePattern.test(ref.file) || !lstatSync(absolute).isFile() ||
          realpathSync(absolute) !== absolute) throw new Error("not a regular compiled test file");
    } catch (error) {
      throw new Error(ref.ids.join(", ") + ": compiled test file missing or invalid: " + ref.file + " (" + error.message + ")");
    }
    // Incremental TypeScript builds need not remove dist artifacts for deleted
    // source files. Do not accept a stale artifact as coverage evidence.
    const source = resolve(base, ref.file.replace("/dist/test/", "/test/").replace(/\.js$/, ".ts"));
    try {
      if (!lstatSync(source).isFile() || realpathSync(source) !== source) throw new Error("not a regular source file");
    } catch (error) {
      throw new Error(ref.ids.join(", ") + ": compiled test has no corresponding test source: " + ref.file + " (" + error.message + ")");
    }
    paths.set(ref.file, absolute);
  }
  if (!paths.size) return;

  const wanted = new Map(references.map(ref => [
    refKey(paths.get(ref.file), ref.name), { ...ref, results: [] },
  ]));
  const failures = [];
  // Use the structured node:test stream, not string matches in test sources
  // or TAP output. This also catches dynamic names, skip()/todo() calls and
  // inactive registrations. Each mapped file runs once, with normal test
  // selection (no name filtering), in the fixed, built workspace.
  const concurrency = Math.max(1, Math.min(8, availableParallelism() - 1));
  for await (const { type, data } of run({ files: [...paths.values()], concurrency })) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    if (type === "test:fail" && !data.skip && !data.todo) {
      failures.push("test runner failure: " + (data.file ?? "(unknown file)") + " — " + data.name);
    }
    // Suite containers and the synthesized file-level summary are not tests.
    if (typeof data.file !== "string" || data.details?.type === "suite" ||
        (data.nesting === 0 && data.name === data.file)) continue;
    const target = wanted.get(refKey(resolve(data.file), data.name));
    if (target) target.results.push({ type, skip: data.skip, todo: data.todo });
  }
  for (const { ids, file, name, results } of wanted.values()) {
    const label = ids.join(", ") + ": " + file + " — " + JSON.stringify(name);
    if (!results.length) failures.push(label + ": test not found in compiled test results");
    else if (results.length !== 1) failures.push(label + ": ambiguous duplicate test name");
    else if (results[0].skip || results[0].todo) failures.push(label + ": mapped test is skipped or TODO");
    else if (results[0].type !== "test:pass") failures.push(label + ": mapped test did not pass");
  }
  if (failures.length) throw new Error(failures.join("\n"));
}

export async function checkAuditRegressions(root = process.cwd()) {
  const read = path => JSON.parse(readFileSync(resolve(root, "docs/audit", path), "utf8"));
  // The preceding audit-status gate checks that this generated catalog reflects
  // the source status tables and their commit provenance.
  const validated = validateRegressionMap(read("findings.json"), read("regressions.json"));
  await verifyRegressionTests(root, validated.references);
  return validated;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    if (process.argv.slice(2).some(arg => arg !== "--check") || process.argv.length > 3)
      throw new Error("usage: node scripts/audit-regressions.mjs [--check]");
    const { fixed, partial, references } = await checkAuditRegressions();
    console.log("audit-regressions: " + fixed + " fixed, " + partial + " partial; " + references.length + " distinct passing regression references");
  } catch (error) {
    console.error("audit-regressions: " + error.message);
    process.exitCode = 1;
  }
}
