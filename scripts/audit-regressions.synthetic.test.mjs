import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

function runFixture(t, sources, registry, { stale = [], arrange = () => {}, args = [] } = {}) {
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
  // A test may rearrange the tree, or return another path for the gate script.
  const script = arrange(root) ?? gate;
  const env = { ...process.env };
  // Start a new runner, not a child of the outer node:test harness.
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root, env, encoding: "utf8", timeout: 20_000,
  });
  assert.ifError(result.error);
  return { ...result, root };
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

// Exact messages, so that a lost ID or a changed order is visible.
function messageOf(action) {
  try {
    action();
  } catch (error) {
    return error.message.split("\n");
  }
  assert.fail("expected a rejection");
}

test("findings must be a nonempty array", () => {
  for (const invalid of [[], null, undefined, {}, "AUD-001", { length: 1 }]) {
    assert.throws(() => validateRegressionMap(invalid, map()), /require a nonempty array/);
  }
});

test("every bad finding is named, including holes in sparse arrays", () => {
  const bad = [
    findings[0],
    { synthetic: true, id: "AUD-1", status: "fixed" },
    { synthetic: true, id: "AUD-0004", status: "fixed" },
    { synthetic: true, id: "aud-005", status: "fixed" },
    { synthetic: true, id: "AUD-006\n", status: "fixed" },
    { synthetic: true, id: 7, status: "fixed" },
    null,
    { synthetic: true, id: "AUD-008", status: "Fixed" },
    { synthetic: true, id: "AUD-009" },
  ];
  bad.length += 1;
  assert.deepEqual(messageOf(() => validateRegressionMap(bad, map())), [
    'findings[1]: malformed finding ID "AUD-1" (expected AUD-###)',
    'findings[2]: malformed finding ID "AUD-0004" (expected AUD-###)',
    'findings[3]: malformed finding ID "aud-005" (expected AUD-###)',
    'findings[4]: malformed finding ID "AUD-006\\n" (expected AUD-###)',
    'findings[5]: malformed finding ID 7 (expected AUD-###)',
    'findings[6]: malformed finding ID undefined (expected AUD-###)',
    'AUD-008: unknown status "Fixed" (audit findings require normalized statuses)',
    'AUD-009: unknown status undefined (audit findings require normalized statuses)',
    'findings[9]: malformed finding ID undefined (expected AUD-###)',
  ]);
  const repeated = [...findings, findings[1], findings[0], findings[1]];
  assert.deepEqual(messageOf(() => validateRegressionMap(repeated, map())), [
    "AUD-001: duplicate finding ID (audit findings require unique IDs)",
    "AUD-002: duplicate finding ID (audit findings require unique IDs)",
  ]);
});

test("a map without a regressions array is refused", () => {
  for (const invalid of [null, undefined, [], {}, { regressions: {} }, { regressions: "AUD-001" }]) {
    assert.throws(() => validateRegressionMap(findings, invalid), /requires a regressions array/);
  }
});

test("bad regression entries are located and explained", () => {
  const sparse = [fixed(ref("ordinary")), partial(), entry("AUD-003", []), entry("AUD-999", []), entry("AUD-1", []), null];
  sparse.length += 1;
  assert.deepEqual(messageOf(() => validateRegressionMap(findings, { regressions: sparse })), [
    'regressions[2]: unexpected regression ID "AUD-003" (finding status is open; only fixed or partial IDs are mapped)',
    'regressions[3]: unexpected regression ID "AUD-999" (no such finding)',
    'regressions[4]: unexpected regression ID "AUD-1" (expected AUD-###)',
    'regressions[5]: unexpected regression ID undefined (expected AUD-###)',
    'regressions[6]: unexpected regression ID undefined (expected AUD-###)',
  ]);
  for (const tests of [undefined, null, {}, "ordinary"]) {
    assert.throws(() => validateRegressionMap(findings, map(entry("AUD-001", tests), partial())), /AUD-001: tests must be an array/);
  }
});

test("bad references name their ID, position, file and name", () => {
  const holes = [ref("ordinary")];
  holes.length += 1;
  assert.throws(() => validateRegressionMap(findings, map(entry("AUD-001", holes), partial())), /AUD-001: tests\[1\]: expected a compiled/);
  const escaped = "packages/example/dist/test/gate..synthetic.test.js";
  assert.deepEqual(messageOf(() => validateRegressionMap(findings, map(fixed(ref("ordinary"), ref("x", escaped)), partial()))), [
    'AUD-001: tests[1]: expected a compiled dist/test .test.js path and an exact nonempty test name, got file "' +
      escaped + '" and name "x"',
  ]);
  for (const path of [
    "packages/../dist/test/gate.test.js", "packages/example/dist/test/...test.js",
    "packages/example/dist/test/nested/gate.test.js", "packages/Example/dist/test/gate.test.js",
    "packages\\example\\dist\\test\\gate.test.js", "./" + file, file + "\n", file + "/", "apps/web/dist/test/gate.test.js",
    "packages//dist/test/gate.test.js", "packages/example/dist/test/gate.test.mjs",
  ]) {
    assert.throws(() => validateRegressionMap(findings, map(fixed(ref("ordinary", path)), partial())), /AUD-001: tests\[0\]: expected a compiled/, path);
  }
});

const linked = [
  ["compiled test file", file, /compiled test file missing or invalid/],
  ["compiled test directory", "packages/example/dist/test", /compiled test file missing or invalid/],
  ["package directory", "packages/example", /compiled test file missing or invalid/],
  ["test source file", file.replace("/dist/", "/").replace(/js$/, "ts"), /compiled test has no corresponding test source/],
];
for (const [label, path, expected] of linked) {
  test("gate rejects a symlinked " + label, t => {
    // The target holds identical content, so only the link can be at fault.
    const arrange = root => {
      renameSync(join(root, path), join(root, "moved"));
      symlinkSync(join(root, "moved"), join(root, path));
    };
    const result = runFixture(t, { [file]: active }, map(fixed(ref("ordinary")), partial()), { arrange });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, expected);
    assert.ok(result.stderr.includes("AUD-001, AUD-002: "), result.stderr);
    assert.ok(result.stderr.includes("symlink"), result.stderr);
  });
}

test("gate reports every unusable file with all of its IDs and no checkout path", t => {
  const missing = "packages/example/dist/test/missing.synthetic.test.js";
  const result = runFixture(t, { [file]: active, [other]: active },
    map(fixed(ref("first", missing), ref("ordinary", other)), partial(ref("second", missing))), { stale: [other] });
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "audit-regressions: AUD-001, AUD-002: compiled test file missing or invalid: " + missing +
    " (ENOENT)\nAUD-001: compiled test has no corresponding test source: " + other + " (ENOENT)\n");
});

test("gate names runner failures by their path inside the checkout", t => {
  const result = runFixture(t, { [file]: active + '\ntest("unmapped", () => assert.equal(1, 2));' },
    map(fixed(ref("ordinary")), partial()));
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes("test runner failure: " + file + " — unmapped"), result.stderr);
  assert.ok(!result.stderr.includes(result.root), result.stderr);
});

test("gate rejects skips and TODOs whose reason is an empty string", t => {
  const source = [
    'test("runtime skip", t => t.skip(""));',
    'test("runtime todo", t => t.todo(""));',
    'test("option todo", { todo: "" }, () => {});',
    'test("option skip", { skip: "" }, () => {});',
  ].join("\n");
  const names = ["runtime skip", "runtime todo", "option todo", "option skip"];
  const result = runFixture(t, { [file]: source }, map(fixed(...names.map(name => ref(name))), partial(ref("runtime skip"))));
  assert.equal(result.status, 1, result.stdout);
  for (const name of names) {
    assert.ok(result.stderr.includes(JSON.stringify(name) + ": mapped test is skipped or TODO"), result.stderr);
  }
});

test("gate names an unreadable or malformed audit file", t => {
  for (const name of ["findings.json", "regressions.json"]) {
    const broken = runFixture(t, {}, map(), { arrange: root => writeFileSync(join(root, "docs/audit", name), "{") });
    assert.equal(broken.status, 1);
    assert.ok(broken.stderr.startsWith("audit-regressions: cannot read docs/audit/" + name + " ("), broken.stderr);
    const absent = runFixture(t, {}, map(), { arrange: root => rmSync(join(root, "docs/audit", name)) });
    assert.equal(absent.status, 1);
    assert.equal(absent.stderr, "audit-regressions: cannot read docs/audit/" + name + " (ENOENT)\n");
  }
});

test("gate still runs when invoked through a symlinked path", t => {
  const arrange = root => {
    symlinkSync(gate, join(root, "linked-gate.mjs"));
    return join(root, "linked-gate.mjs");
  };
  const rejected = runFixture(t, { [file]: active }, map(partial()), { arrange });
  assert.equal(rejected.status, 1, "a symlinked invocation must not pass silently");
  assert.match(rejected.stderr, /AUD-001: missing regression entry/);
  const passed = runFixture(t, { [file]: active }, map(fixed(ref("ordinary")), partial()), { arrange });
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(passed.stdout, /1 fixed, 1 partial; 1 distinct passing regression references/);
});

test("gate accepts only the optional check flag", t => {
  const registry = map(fixed(ref("ordinary")), partial());
  assert.equal(runFixture(t, { [file]: active }, registry, { args: ["--check"] }).status, 0);
  for (const args of [["--skip"], ["--check", "--check"]]) {
    const result = runFixture(t, { [file]: active }, registry, { args });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /usage: /);
  }
});
