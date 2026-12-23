#!/usr/bin/env node
/** Check audit regression references against actual results from the compiled test suite. */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { availableParallelism } from "node:os";
import { relative, resolve } from "node:path";
import { run } from "node:test";
import { fileURLToPath } from "node:url";

const idPattern = /^AUD-\d{3}$/;
// The workspace test runner runs these compiled files, not source or fixtures.
// The lookahead refuses ".." anywhere, not only as a whole path segment.
const filePattern = /^(?!.*\.\.)packages\/[a-z0-9-]+\/dist\/test\/[a-zA-Z0-9_.-]+\.test\.js$/;
const statuses = new Set(["fixed", "partial", "open", "document-only", "frontier", "conflict"]);
const eligible = finding => finding.status === "fixed" || finding.status === "partial";
const refKey = (file, name) => JSON.stringify([file, name]);

export function validateRegressionMap(findings, map) {
  if (!Array.isArray(findings) || !findings.length) throw new Error("audit findings require a nonempty array");
  const invalid = [];
  // An indexed loop, unlike some(), also visits the holes of a sparse array.
  for (let index = 0; index < findings.length; index += 1) {
    const finding = findings[index];
    if (!finding || typeof finding.id !== "string" || !idPattern.test(finding.id)) {
      invalid.push("findings[" + index + "]: malformed finding ID " + JSON.stringify(finding?.id) + " (expected AUD-###)");
    } else if (!statuses.has(finding.status)) {
      invalid.push(finding.id + ": unknown status " + JSON.stringify(finding.status) + " (audit findings require normalized statuses)");
    }
  }
  if (invalid.length) throw new Error(invalid.join("\n"));
  if (new Set(findings.map(f => f.id)).size !== findings.length) {
    const repeated = findings.map(f => f.id)
      .filter((id, index, ids) => ids.indexOf(id) !== index && ids.lastIndexOf(id) === index);
    throw new Error(repeated.map(id => id + ": duplicate finding ID (audit findings require unique IDs)").join("\n"));
  }
  if (!map || !Array.isArray(map.regressions)) throw new Error("regressions.json requires a regressions array");
  const expected = new Map(findings.filter(eligible).map(f => [f.id, f.status]));
  const seen = new Set();
  const references = new Map();
  const errors = [];
  for (let position = 0; position < map.regressions.length; position += 1) {
    const entry = map.regressions[position];
    const where = "regressions[" + position + "]: unexpected regression ID " + JSON.stringify(entry?.id);
    if (!entry || typeof entry.id !== "string" || !idPattern.test(entry.id)) {
      errors.push(where + " (expected AUD-###)");
      continue;
    }
    if (!expected.has(entry.id)) {
      const status = findings.find(f => f.id === entry.id)?.status;
      errors.push(where + (status ? " (finding status is " + status + "; only fixed or partial IDs are mapped)" : " (no such finding)"));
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
    for (let index = 0; index < tests.length; index += 1) {
      const ref = tests[index];
      if (!ref || typeof ref.file !== "string" || !filePattern.test(ref.file) ||
          typeof ref.name !== "string" || !ref.name.trim()) {
        errors.push(id + ": tests[" + index + "]: expected a compiled dist/test .test.js path and an exact nonempty test name, got file " +
          JSON.stringify(ref?.file) + " and name " + JSON.stringify(ref?.name));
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

// Why a path is not a regular file reached without any symlink, or null. Error
// codes replace messages because messages embed the absolute checkout path.
function plainFileProblem(path) {
  try {
    if (!lstatSync(path).isFile() || realpathSync(path) !== path) return "not a regular file, or reached through a symlink";
  } catch (error) {
    return error.code ?? error.message;
  }
  return null;
}

export async function verifyRegressionTests(root, references) {
  // Resolve paths before handing them to the runner. Reject a missing compiled
  // test (or a reference that traverses a symlink out of the intended tree).
  const base = realpathSync(root);
  const paths = new Map();
  const problems = [];
  for (const ref of references) {
    if (paths.has(ref.file)) continue;
    const absolute = resolve(base, ref.file);
    paths.set(ref.file, absolute);
    // Name every finding which depends on this file, not only the first one.
    const ids = references.filter(other => other.file === ref.file).flatMap(other => other.ids)
      .filter((id, index, all) => all.indexOf(id) === index).join(", ");
    const artifact = filePattern.test(ref.file) ? plainFileProblem(absolute) : "not a compiled test path";
    if (artifact) {
      problems.push(ids + ": compiled test file missing or invalid: " + ref.file + " (" + artifact + ")");
      continue;
    }
    // Incremental TypeScript builds need not remove dist artifacts for deleted
    // source files. Do not accept a stale artifact as coverage evidence.
    const source = plainFileProblem(resolve(base, ref.file.replace("/dist/test/", "/test/").replace(/\.js$/, ".ts")));
    if (source) problems.push(ids + ": compiled test has no corresponding test source: " + ref.file + " (" + source + ")");
  }
  // Nothing runs until every mapped file is sound; report all of them at once.
  if (problems.length) throw new Error(problems.join("\n"));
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
      const where = typeof data.file === "string" ? relative(base, data.file) : "(unknown file)";
      failures.push("test runner failure: " + where + " — " + data.name);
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
    // t.skip("") and t.todo("") report an empty reason, so test for presence.
    else if (results[0].skip !== undefined || results[0].todo !== undefined) {
      failures.push(label + ": mapped test is skipped or TODO");
    }
    else if (results[0].type !== "test:pass") failures.push(label + ": mapped test did not pass");
  }
  if (failures.length) throw new Error(failures.join("\n"));
}

export async function checkAuditRegressions(root = process.cwd()) {
  const read = path => {
    try {
      return JSON.parse(readFileSync(resolve(root, "docs/audit", path), "utf8"));
    } catch (error) {
      throw new Error("cannot read docs/audit/" + path + " (" + (error.code ?? error.message) + ")");
    }
  };
  // The preceding audit-status gate checks that this generated catalog reflects
  // the source status tables and their commit provenance.
  const validated = validateRegressionMap(read("findings.json"), read("regressions.json"));
  await verifyRegressionTests(root, validated.references);
  return validated;
}

// Node resolves symlinks for import.meta.url but not for argv[1]. Compare real
// paths, or a symlinked invocation would exit 0 without running the gate.
function invokedDirectly() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // No script argument, or one which is not a file.
  }
}

if (invokedDirectly()) {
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
