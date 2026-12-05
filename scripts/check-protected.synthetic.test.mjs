import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { checkProtected, parseApprovals, regionHash, wholeHash, WHOLE_PATHS } from "./check-protected.mjs";
import { createSyntheticRepo } from "./register-git.synthetic.mjs";

const file = "packages/example/src/source.synthetic.ts";
const protectedFile = "packages/execution/fixture.synthetic.ts";
const initial = "// synthetic: true\nexport function pinned() { return 1; }\nexport function ordinary() { return 2; }\n";
const table = "| Region | New SHA-256 | Commit | Reason | Frontier review |\n| --- | --- | --- | --- | --- |\n";
function fixture(t, repo) {
  const root = repo?.root ?? mkdtempSync(join(tmpdir(), "bark-regions-synthetic-"));
  if (!repo) t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, source) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), source);
  };
  write(file, initial);
  write(protectedFile, "// synthetic: true\n");
  const paths = [file, protectedFile];
  const region = { id: "pinned", file, selector: { kind: "symbol", name: "pinned" }, auditIds: ["AUD-001"] };
  region.sha256 = regionHash(root, region);
  const registry = {
    synthetic: true, version: 1, normalization: "CRLF-to-LF only", regions: [region],
    wholePaths: WHOLE_PATHS.map(path => ({ id: "whole:" + path, path, sha256: wholeHash(root, path, paths) })),
  };
  const findings = [{ synthetic: true, id: "AUD-001", moneyMoving: true, files: [file + ":2"] }];
  const check = (changes = table) => checkProtected({
    root, registry, findings, paths, approvals: parseApprovals(changes),
    commitExists: commit => commit === "abc1234",
  });
  return { root, write, check, registry, region, paths };
}

const changesPath = "docs/audit/protected-changes.md";
const approvalRow = (id, hash) => `| ${id} | ${hash} | self | Synthetic reason | frontier review: pending |\n`;
function gitFixture(t) {
  const repo = createSyntheticRepo(t);
  const f = fixture(t, repo);
  repo.write("docs/audit/protected-regions.json", JSON.stringify(f.registry));
  repo.write("docs/audit/findings.json", JSON.stringify([{ synthetic: true, id: "AUD-001", moneyMoving: true, files: [file + ":2"] }]));
  repo.write(changesPath, table);
  repo.commit("synthetic baseline");
  assert.equal(cliCheck(repo.root).status, 0);
  return { ...repo, ...f };
}

function cliCheck(root) {
  return spawnSync(process.execPath, [fileURLToPath(new URL("./check-protected.mjs", import.meta.url))], {
    cwd: root, encoding: "utf8",
  });
}

test("self approvals bind exact regional and whole-path changes before and after the runner commit", t => {
  const f = gitFixture(t);
  f.write(file, initial.replace("return 1", "return 4"));
  const addition = "packages/execution/addition.synthetic.ts";
  f.write(addition, "// synthetic: true; added\n");
  f.paths.push(addition);
  const changes = table + approvalRow("pinned", regionHash(f.root, f.region)) +
    approvalRow("whole:packages/execution/", wholeHash(f.root, "packages/execution/", f.paths));
  f.write(changesPath, changes);
  let check = cliCheck(f.root);
  assert.equal(check.status, 0, check.stderr);
  f.commit("synthetic runner change");
  check = cliCheck(f.root);
  assert.equal(check.status, 0, check.stderr);
  f.write(file, initial.replace("return 1", "return 4").replace("return 2", "return 3"));
  f.write(changesPath, changes + "\nLater synthetic documentation.\n");
  f.commit("synthetic later adjacent edit");
  check = cliCheck(f.root);
  assert.equal(check.status, 0, check.stderr);
  // Original approvals must continue resolving their own digests even after
  // a later, distinct protected change has a new self approval.
  f.write(protectedFile, "// synthetic: true; changed again\n");
  const later = approvalRow("whole:packages/execution/", wholeHash(f.root, "packages/execution/", f.paths));
  f.write(changesPath, changes + later + "\nLater synthetic documentation.\n");
  check = cliCheck(f.root);
  assert.equal(check.status, 0, check.stderr);
  f.commit("synthetic second protected edit");
  check = cliCheck(f.root);
  assert.equal(check.status, 0, check.stderr);
});

test("self approval rejects a row that did not introduce an exact protected digest change", t => {
  const f = gitFixture(t);
  f.write(file, initial.replace("return 2", "return 3"));
  f.write(changesPath, table + approvalRow("pinned", regionHash(f.root, f.region)));
  let check = cliCheck(f.root);
  assert.notEqual(check.status, 0);
  assert.match(check.stderr, /self.*protected digest/);
  f.commit("synthetic adjacent-only change");
  check = cliCheck(f.root);
  assert.notEqual(check.status, 0);
  assert.match(check.stderr, /self.*protected digest/);
  f.write(file, initial.replace("return 1", "return 4"));
  f.commit("synthetic protected edit without approval row");
  f.write(changesPath, table + approvalRow("pinned", regionHash(f.root, f.region)));
  check = cliCheck(f.root);
  assert.notEqual(check.status, 0);
  assert.match(check.stderr, /self.*protected digest/);
  f.commit("synthetic approval row added after protected edit");
  check = cliCheck(f.root);
  assert.notEqual(check.status, 0);
  assert.match(check.stderr, /self.*protected digest/);
});

test("self approval cannot reuse a historical digest for a different introducing change", t => {
  const f = gitFixture(t);
  f.write(file, initial.replace("return 1", "return 4"));
  const wrongHash = regionHash(f.root, f.region);
  f.write(file, initial.replace("return 1", "return 5"));
  f.write(changesPath, table + approvalRow("pinned", wrongHash));
  const check = cliCheck(f.root);
  assert.notEqual(check.status, 0);
  assert.match(check.stderr, /self.*protected digest/);
});

test("protected region allows adjacent edits and normalizes CRLF only", t => {
  const f = fixture(t);
  assert.deepEqual(f.check(), []);
  f.write(file, initial.replace("return 2", "return 3").replaceAll("\n", "\r\n"));
  assert.deepEqual(f.check(), []);
  f.write(file, initial.replace("return 1", "return  1"));
  assert.match(f.check().join("\n"), /protected digest changed/);
});

test("protected region missing, ambiguous or no longer mapped fails closed", t => {
  const f = fixture(t);
  f.write(file, initial.replace("pinned", "renamed"));
  assert.match(f.check().join("\n"), /found 0/);
  f.write(file, initial + "function pinned() {}\n");
  assert.match(f.check().join("\n"), /found 2/);
  f.write(file, initial);
  f.registry.regions.length = 0;
  assert.match(f.check().join("\n"), /unprotected money-moving citation/);
});

test("pending frontier review is bound to region, exact digest and an existing commit", t => {
  const f = fixture(t);
  f.write(file, initial.replace("return 1", "return 4"));
  const hash = regionHash(f.root, f.region);
  const row = "| pinned | " + hash + " | abc1234 | Synthetic review reason | frontier review: pending |\n";
  assert.match(f.check().join("\n"), /protected digest changed/);
  assert.deepEqual(f.check(table + row), []);
  assert.match(f.check(table + row.replace("abc1234", "def5678")).join("\n"), /commit does not exist/);
  assert.throws(() => f.check(table + row.replace("Synthetic review reason", "")), /malformed/);
  assert.throws(() => f.check(table + row.replace("frontier review: pending", "reviewed")), /malformed/);
  assert.throws(() => f.check(table + row + row), /duplicate/);
  f.write(file, initial.replace("return 1", "return 5"));
  assert.match(f.check(table + row).join("\n"), /protected digest changed/);
});

test("whole-path protection includes prospective additions and refuses missing scope", t => {
  const f = fixture(t);
  f.write(protectedFile, "// synthetic: true; changed\n");
  assert.match(f.check().join("\n"), /whole:packages\/execution\/.*digest changed/);
  f.write(protectedFile, "// synthetic: true\n");
  const path = "apps/fixture.synthetic.ts";
  f.write(path, "// synthetic: true\n");
  f.paths.push(path);
  assert.match(f.check().join("\n"), /whole:apps\/.*digest changed/);
  f.registry.wholePaths.pop();
  assert.match(f.check().join("\n"), /scope does not match/);
});

test("named method, test, branch and anchored range selectors are unique and relocatable", t => {
  const f = fixture(t);
  const source = '// synthetic: true\nclass Sample { method() { return 1; } }\n' +
    'test("fixture", () => { assert.ok(true); });\n' +
    'function dispatch() { if (flag === "sample") { return 1; } }\n' +
    '// anchor start\nconst value = 1;\n// anchor end\n';
  f.write(file, source);
  const selectors = [
    { kind: "symbol", name: "Sample.method" },
    { kind: "test", name: "fixture" },
    { kind: "branch", symbol: "dispatch", condition: 'flag === "sample"' },
    { kind: "range", name: "sample", start: "// anchor start", end: "// anchor end" },
  ];
  const hashes = selectors.map(selector => regionHash(f.root, { file, selector }));
  f.write(file, "\n// unrelated\n" + source);
  assert.deepEqual(selectors.map(selector => regionHash(f.root, { file, selector })), hashes);
  f.write(file, source + "// anchor start\n");
  assert.throws(() => regionHash(f.root, { file, selector: selectors[3] }), /found 2/);
});
