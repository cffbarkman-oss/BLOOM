import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { validateRegressionMap } from "./audit-regressions.mjs";

const gate = fileURLToPath(new URL("./audit-regressions.mjs", import.meta.url));
const file = "packages/example/dist/test/gate.synthetic.test.js";
const other = "packages/example/dist/test/other.synthetic.test.js";
const findings = [
  { synthetic: true, id: "AUD-001", status: "fixed" },
  { synthetic: true, id: "AUD-002", status: "partial" },
  { synthetic: true, id: "AUD-003", status: "open" },
];
const ref = (name, path = file) => ({ file: path, name });
const entry = (id, tests) => ({ id, tests });
const map = (...regressions) => ({ synthetic: true, regressions });
const fixed = (...tests) => entry("AUD-001", tests);
const partial = (...tests) => entry("AUD-002", tests.length ? tests : [ref("ordinary")]);
const active = 'test("ordinary", () => assert.equal(2 + 2, 4));';

function runFixture(t, sources, registry, { stale = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "audit-regressions.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, content) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  write("package.json", JSON.stringify({ synthetic: true, type: "module" }));
  write("docs/audit/findings.json", JSON.stringify(findings));
  write("docs/audit/regressions.json", JSON.stringify(registry));
  for (const [path, body] of Object.entries(sources)) {
    const code = 'import { test, describe } from "node:test";\n' +
      'import assert from "node:assert/strict";\n' + body + "\n";
    write(path, code);
    if (!stale.includes(path)) write(path.replace("/dist/test/", "/test/").replace(/\.js$/, ".ts"), code);
  }
  const env = { ...process.env };
  // Start a new runner, not a child of the outer node:test harness.
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, [gate], {
    cwd: root, env, encoding: "utf8", timeout: 20_000,
  });
  assert.ifError(result.error);
  return result;
}

test("coverage requires an entry for every fixed or partial ID", () => {
  assert.throws(() => validateRegressionMap(findings, map(partial())), /AUD-001: missing regression entry/);
  assert.throws(() => validateRegressionMap(findings, map(fixed())), /AUD-001: fixed ID has no regression test/);
  assert.throws(() => validateRegressionMap(findings, map(fixed(ref("ordinary")))), /AUD-002: missing regression entry/);
  assert.throws(() => validateRegressionMap(findings, map(fixed(ref("ordinary")), entry("AUD-002", []))), /AUD-002: partial ID has no regression test/);
  const result = validateRegressionMap(findings, map(fixed(ref("ordinary")), partial()));
  assert.equal(result.references.length, 1);
  assert.equal(result.fixed, 1);
  assert.equal(result.partial, 1);
});

test("a test may cover multiple IDs but entries and references are unique", () => {
  const shared = ref("ordinary");
  const result = validateRegressionMap(findings, map(fixed(shared), partial(shared)));
  assert.deepEqual(result.references, [{ ...shared, ids: ["AUD-001", "AUD-002"] }]);
  assert.throws(() => validateRegressionMap(findings, map(fixed(shared), fixed(shared), partial())), /duplicate regression entry/);
  assert.throws(() => validateRegressionMap(findings, map(fixed(shared, shared), partial())), /duplicate test reference/);
  for (const id of ["AUD-003", "AUD-999", "unknown"]) {
    assert.throws(() => validateRegressionMap(findings, map(fixed(shared), partial(), entry(id, []))), /unexpected regression ID/);
  }
  assert.throws(() => validateRegressionMap([...findings, findings[0]], map(fixed(shared), partial())), /unique IDs/);
  assert.throws(() => validateRegressionMap([{ ...findings[0], status: "maybe fixed" }], map()), /normalized statuses/);
});

test("references are exact named compiled test files, not arbitrary paths", () => {
  for (const invalid of [
    ref("ordinary", "../" + file), ref("ordinary", "/tmp/gate.synthetic.test.js"),
    ref("ordinary", "packages/example/test/gate.synthetic.test.ts"),
    ref("ordinary", "packages/example/dist/test/../gate.synthetic.test.js"),
    ref("ordinary", "packages/example/dist/test/gate.synthetic.js"),
    ref(""), ref("  "), { file }, null,
  ]) {
    assert.throws(() => validateRegressionMap(findings, map(fixed(invalid), partial())), /expected a compiled/);
  }
});

test("gate passes actual uniquely named active tests including shared and computed names", t => {
  const source = active + '\nconst title = "computed"; test(title, () => assert.ok(true));';
  const result = runFixture(t, { [file]: source }, map(fixed(ref("ordinary"), ref("computed")), partial(ref("ordinary"))));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1 fixed, 1 partial; 2 distinct passing regression references/);
});

test("gate rejects a missing compiled test file", t => {
  const result = runFixture(t, { [file]: active }, map(fixed(ref("ordinary", other)), partial()));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AUD-001: compiled test file missing or invalid/);
});

test("gate rejects a compiled artifact whose source was removed", t => {
  const result = runFixture(t, { [file]: active }, map(fixed(ref("ordinary")), partial()), { stale: [file] });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /compiled test has no corresponding test source/);
});

test("gate rejects title substrings, comments, suite labels and titles in another file", t => {
  const source = active + '\n// test("commented", () => {});\n' +
    'describe("suite", () => { test("child", () => {}); });';
  const result = runFixture(t, { [file]: source, [other]: 'test("elsewhere", () => {});' },
    map(fixed(ref("ordinar"), ref("commented"), ref("suite"), ref("elsewhere")),
      partial(ref("elsewhere", other))));
  assert.equal(result.status, 1);
  for (const name of ["ordinar", "commented", "suite", "elsewhere"]) {
    assert.ok(result.stderr.includes(JSON.stringify(name) + ": test not found"), result.stderr);
  }
});

test("gate rejects option and runtime skips and TODOs, including those which pass", t => {
  const source = [active,
    'test.skip("option skip", () => {});',
    'test.todo("option todo", () => {});',
    'test("runtime skip", t => t.skip("synthetic"));',
    'test("runtime todo", t => t.todo("synthetic"));',
    'test("todo failure", { todo: true }, () => assert.equal(2, 3));',
    'test("todo parent", { todo: true }, async t => { await t.test("todo child", () => {}); });',
  ].join("\n");
  const names = ["option skip", "option todo", "runtime skip", "runtime todo", "todo failure", "todo child"];
  const result = runFixture(t, { [file]: source }, map(fixed(...names.map(name => ref(name))), partial()));
  assert.equal(result.status, 1);
  for (const name of names) {
    assert.ok(result.stderr.includes(JSON.stringify(name) + ": mapped test is skipped or TODO"), result.stderr);
  }
});

test("gate rejects ambiguous test names instead of accepting one instance", t => {
  const result = runFixture(t, { [file]: active + '\ntest.skip("ordinary", () => {});' },
    map(fixed(ref("ordinary")), partial()));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /"ordinary": ambiguous duplicate test name/);
});

test("gate rejects a mapped failing test", t => {
  const result = runFixture(t, { [file]: 'test("ordinary", () => assert.equal(2, 3));' },
    map(fixed(ref("ordinary")), partial()));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /"ordinary": mapped test did not pass/);
});
