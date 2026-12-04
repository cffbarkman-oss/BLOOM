import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { checkProtected, parseApprovals, regionHash, wholeHash, WHOLE_PATHS } from "./check-protected.mjs";

const file = "packages/example/src/source.synthetic.ts";
const protectedFile = "packages/execution/fixture.synthetic.ts";
const initial = "// synthetic: true\nexport function pinned() { return 1; }\nexport function ordinary() { return 2; }\n";
const table = "| Region | New SHA-256 | Commit | Reason | Frontier review |\n| --- | --- | --- | --- | --- |\n";
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-regions-synthetic-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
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
