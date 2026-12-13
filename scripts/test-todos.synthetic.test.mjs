import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assignReferences, referenceIds, renderTodos, scanTodoDeclarations, unitMembership,
} from "./test-todos.mjs";

const path = "packages/example/test/example.synthetic.test.ts";
const marker = id => "TODO" + "(frontier: " + id + ")";
const refs = new Map([
  ["F1", { kind: "frontier", link: "frontier-todos.md" }],
  ["F2", { kind: "frontier", link: "frontier-todos.md" }],
  ["Q05", { kind: "decision", link: "frontier/decisions.json", status: "unanswered" }],
  ["N1", { kind: "decision", link: "frontier/decisions.json", status: "unanswered" }],
  ["AUD-001", { kind: "audit", link: "audit/findings.json", status: "fixed", moneyMoving: false }],
]);
const parse = body => scanTodoDeclarations(path, 'import { test } from "node:test";\n' + body);
const assigned = body => assignReferences(parse(body), refs, []);

test("TODO inventory finds literal method, option, alias, context and boolean declarations", () => {
  const source = [
    'import { test as check, it } from "node:test";',
    'import * as nodeTest from "node:test";',
    'check.todo("Q05: entry one");',
    'it("entry two", { todo: "N1: entry two" });',
    'nodeTest.test("AUD-001: entry three", { todo: true });',
    'nodeTest.it.todo("F1: entry four", () => {});',
    'check("entry five", t => t.todo("Q05: waiting"));',
    'check("parent", t => t.test("entry six", { todo: "F2" }));',
    'check("F1: active", { todo: false }, () => {});',
  ].join("\n");
  const rows = scanTodoDeclarations(path, source);
  assert.deepEqual(rows.map(row => [row.line, row.name, row.reason]), [
    [3, "Q05: entry one", "Q05: entry one"],
    [4, "entry two", "N1: entry two"],
    [5, "AUD-001: entry three", "AUD-001: entry three"],
    [6, "F1: entry four", "F1: entry four"],
    [7, "entry five", "Q05: waiting"],
    [8, "entry six", "F2"],
  ]);
});

test("inventory ignores source strings, comments and non-test fixture TODO properties", () => {
  assert.deepEqual(parse([
    '// test.todo("example");',
    'const code = "test.todo(123)";',
    'const fixture = { synthetic: true, todo: "Q05" };',
    'const nonTest = { todo() {} }; nonTest.todo("Q05");',
    'test("non-todo", () => { const fixture = { todo: true, synthetic: true }; });',
  ].join("\n")), []);
});

test("TODO options require resolvable names and reasons", () => {
  const cases = [
    ['test.todo(title);', /literal nonempty name/],
    ['test("dynamic", { todo: flag });', /unresolved TODO option/],
    ['test("dynamic", { ...opts }, () => {});', /unresolved test options/],
    ['test("dynamic", t => t.todo(reason));', /unresolved runtime TODO reason/],
    ['test("dynamic", opts, () => {});', /unresolved test options/],
    ['test("empty", { todo: "" });', /nonempty reason/],
  ];
  for (const [source, message] of cases) assert.throws(() => parse(source), message);
});

test("harness-style dynamic TODO records the exact fixture witness", () => {
  const rows = scanTodoDeclarations(path, 'import test from "node:test"; test("scenario", frontier("case"));',
    option => option.getText() === 'frontier("case")'
      ? { reason: marker("F1") + ": evidence missing", fixture: "example.synthetic.json" } : undefined);
  assert.deepEqual(rows, [{
    file: path, line: 1, name: "scenario", reason: marker("F1") + ": evidence missing",
    fixture: "example.synthetic.json",
  }]);
});

test("reference validation rejects absent, invalid and duplicate declarations, not just malformed markers", () => {
  assert.throws(() => assigned('test.todo("untagged");'), /lacks a registered reference/);
  assert.throws(() => assigned('test.todo("Q050 Q05");'), /unknown reference Q050/);
  assert.throws(() => assigned('test.todo("AUD-999");'), /unknown reference AUD-999/);
  assert.throws(() => assigned('test.todo("F99");'), /unknown reference F99/);
  assert.throws(() => assigned('test.todo("Q05"); test.todo("Q05");'), /duplicate TODO test name/);
  assert.deepEqual(referenceIds('F1 F2 F1 AUD-001 Q05 N1 F13-RECON-002 R3-G11-008'), [
    "F1", "F2", "AUD-001", "Q05", "N1", "F13-RECON-002", "R3-G11-008",
  ]);
});

test("registered owner and status are explicit, while stale legacy assignments are errors", () => {
  const rows = assigned([
    'test.todo("AUD-001: fix review");',
    'test.todo("Q05: policy");',
    'test.todo("F1: frontier review");',
  ].join("\n"));
  assert.deepEqual(rows.map(row => row.owner), ["Sol", "Sol", "Astra"]);
  assert.equal(rows[0].refs[0].status, "fixed");
  assert.equal(rows[1].refs[0].status, "unanswered");
  const legacy = [[path, "legacy title", ["Q05"], "review record", "fixture.md"]];
  assert.equal(assignReferences(parse('test.todo("legacy title");'), refs, legacy)[0].legacyLink, "fixture.md");
  assert.throws(() => assignReferences(parse('test.todo("Q05: renamed");'), refs, legacy), /stale legacy assignment/);
  assert.throws(() => assignReferences(parse('test.todo("Q05: renamed");'), refs,
    [[path, "Q05: renamed", ["Q05"], "review", "fixture.md"]]), /unnecessary legacy assignment/);
});

test("unit membership follows compiled workspace globs, never assumes script gate tests run in npm test", () => {
  const command = "node --test --test-reporter=tap packages/example/dist/test/*.test.js scripts/unit.synthetic.test.mjs";
  assert.equal(unitMembership(command, path), true);
  assert.equal(unitMembership(command, "packages/example/test/deeper/example.test.ts"), false);
  assert.equal(unitMembership(command, "packages/other/test/example.synthetic.test.ts"), false);
  assert.equal(unitMembership(command, "scripts/unit.synthetic.test.mjs"), true);
  assert.equal(unitMembership(command, "scripts/gate.synthetic.test.mjs"), false);
});

test("render is stable, has no totals, and markdown-escapes test text", () => {
  const rows = assigned('test.todo("Q05: <scope> | A & B");').map(row => ({ ...row, unit: true }));
  const rendered = renderTodos(rows);
  assert.equal(rendered, renderTodos(rows));
  assert.doesNotMatch(rendered, /TODO declarations:|\d+ in the root unit suite/);
  assert.ok(rendered.includes("| unit | [" + path + "](../" + path + ") | Q05: &lt;scope&gt; \\| A &amp; B |"));
  assert.ok(rendered.includes("&lt;scope&gt; \\| A &amp; B"));
  assert.ok(rendered.includes("[Q05](frontier/decisions.json) (unanswered) | Sol |"));
});

test("register rows are keyed by file and test title, not by line", () => {
  const render = (body, file = path) => renderTodos(assignReferences(scanTodoDeclarations(file,
    'import { test } from "node:test";\n' + body), refs, []).map(row => ({ ...row, unit: true })));
  const body = [
    'test("Q05: first", { todo: true });',
    'test("parent", t => {',
    '  t.test("N1: nested", { todo: "N1" });',
    '});',
  ].join("\n");
  const rendered = render(body);
  assert.doesNotMatch(rendered, /example\.synthetic\.test\.ts:\d|#L\d/);
  // Inserting lines above a TODO test leaves the register unchanged; so does reordering tests.
  assert.equal(render("// synthetic shift\n\n" + body.replace("t => {", "t => {\n  const unrelated = 1;")), rendered);
  assert.equal(render(body.split("\n").slice(1).join("\n") + "\n" + body.split("\n")[0]), rendered);
  // Adding a TODO test changes it.
  assert.notEqual(render(body + '\ntest.todo("Q05: added");'), rendered);
  // Moving a TODO test to another file changes it.
  assert.notEqual(render(body, "packages/example/test/other.synthetic.test.ts"), rendered);
  // Two TODO tests in one file are keyed (and sorted) by their distinct titles, so they
  // need no ordinal; a repeated title in one file is refused rather than numbered.
  assert.ok(rendered.indexOf("| N1: nested |") < rendered.indexOf("| Q05: first |"));
  assert.throws(() => render(body + '\ntest("Q05: first", { todo: true });'), /duplicate TODO test name/);
});

// Exercise the real CLI against a missing/stale document without changing the
// repository's generated register. The fixture contains only labelled test data.
test("CLI rejects missing and stale inventory, then restores deterministic exact output", t => {
  const root = mkdtempSync(join(tmpdir(), "test-todos.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, content) => {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  const manifest = { synthetic: true, scripts: { test: "node --test --test-reporter=tap packages/paper/dist/test/*.test.js packages/server/dist/test/*.test.js" } };
  write("package.json", JSON.stringify(manifest));
  write("docs/frontier/decisions.json", JSON.stringify({
    synthetic: true, decisions: ["Q04", "Q05", "Q14"].map(question => ({ question, status: "unanswered" })),
  }));
  for (const name of ["findings", "F13-FINDINGS", "R3-FINDINGS"]) write("docs/audit/" + name + ".json", "[]");
  // The exact legacy titles are currently required by the real registry's
  // stale-assignment check. Each fake test intentionally has no other claim.
  const titles = [
    ["packages/paper/test/rank.test.ts", "public paper leaderboard and rewards rules"],
    ["packages/server/test/help-content-http.synthetic.test.ts", "qualified help publication and editorial authority"],
    ["packages/server/test/notify-http.synthetic.test.ts", "qualified privacy, identity and retention approval for real-purpose notification inbox"],
    ["packages/server/test/search-http.synthetic.test.ts", "qualified real-purpose search discovery and query policy"],
    ["packages/server/test/wallet-tracking-http.synthetic.test.ts", "approved real-data tracking scope and retention"],
  ];
  for (const [path, title] of titles) write(path, 'import test from "node:test"; test.todo(' + JSON.stringify(title) + ');\n');
  const gate = fileURLToPath(new URL("./test-todos.mjs", import.meta.url));
  const invoke = arg => {
    const child = spawnSync(process.execPath, [gate, arg], { cwd: root, encoding: "utf8" });
    assert.ifError(child.error);
    return child;
  };
  const missing = invoke("--check");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /missing or stale/);
  assert.equal(invoke("--write").status, 0);
  const target = join(root, "docs/test-todos.md");
  const saved = readFileSync(target, "utf8");
  assert.equal(invoke("--check").status, 0);
  writeFileSync(target, saved + "stale\n");
  assert.equal(invoke("--check").status, 1);
  assert.equal(invoke("--write").status, 0);
  assert.equal(readFileSync(target, "utf8"), saved);
});
