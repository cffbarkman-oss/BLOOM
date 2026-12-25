// synthetic: true
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { posix, sep } from "node:path";
import { test } from "node:test";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");
import { GATES } from "./check-all.mjs";
import { applyTestConcurrency, resolveTestConcurrency } from "./test-concurrency.mjs";
import { unitMembership } from "./test-todos.mjs";

test("BARK_TEST_CONCURRENCY defaults to 4 when unset or invalid", () => {
  assert.equal(resolveTestConcurrency({}), 4);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "" }), 4);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "foo" }), 4);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "1.5" }), 4);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "4x" }), 4);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: " " }), 4);
});

test("BARK_TEST_CONCURRENCY accepts bounded overrides 1, 2, 6 and 8", () => {
  for (const value of ["1", "2", "6", "8"]) {
    assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: value }), Number(value));
  }
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "4" }), 4);
});

test("BARK_TEST_CONCURRENCY clamps out-of-range integers and rewrites the node flag", () => {
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "0" }), 1);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "-3" }), 1);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "9" }), 8);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "99" }), 8);
  assert.deepEqual(
    applyTestConcurrency(["--test", "--test-reporter=tap", "--test-concurrency=4", "file.mjs"], {}),
    ["--test", "--test-reporter=tap", "--test-concurrency=4", "file.mjs"],
  );
  assert.deepEqual(
    applyTestConcurrency(["--test", "--test-reporter=tap", "--test-concurrency=4", "file.mjs"], { BARK_TEST_CONCURRENCY: "6" }),
    ["--test", "--test-reporter=tap", "--test-concurrency=6", "file.mjs"],
  );
  assert.deepEqual(
    applyTestConcurrency(["--test-concurrency", "4"], { BARK_TEST_CONCURRENCY: "0" }),
    ["--test-concurrency", "1"],
  );
});

// W28-04: node --test runs only the files it is given. A script test that no command names passes review, merges and never runs.
// This guard fails until every such file is wired or has a written reason in EXEMPT.
const ROOT = new URL("../", import.meta.url);
const HISTORY = "owner decision G6 (8 Dec 2026): its generator is retired and the tree keeps it as history";
const EXEMPT = {
  "scripts/frontier-status.synthetic.test.mjs": HISTORY,
  "scripts/handoff-index.test.mjs": HISTORY,
};
const { scripts } = JSON.parse(readFileSync(new URL("package.json", ROOT), "utf8"));
const FILES = readdirSync(new URL("scripts/", ROOT), { recursive: true })
  .map(path => "scripts/" + path.split(sep).join("/")).filter(path => path.endsWith(".test.mjs")).sort();

/** The files a module imports statically. The syntax tree gives them, so a path inside a string or comment does not count. */
function staticImports(file, source) {
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest).statements
    .filter(node => ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
    .map(node => node.moduleSpecifier?.text ?? "").filter(path => path.startsWith("."))
    .map(path => posix.join(posix.dirname(file), path));
}
const IMPORTS = Object.fromEntries(FILES.map(file => [file, staticImports(file, readFileSync(new URL(file, ROOT), "utf8"))]));

/** Names every script test that nothing runs, then every exemption that is stale or lacks a reason. */
function wiringProblems({ files = FILES, command = scripts.test, gates = GATES, imports = IMPORTS, exempt = EXEMPT } = {}) {
  const gateArguments = gates.flatMap(([, args]) => args);
  const wired = new Set(files.filter(file => unitMembership(command, file) || gateArguments.includes(file)));
  // This loop also visits the files it adds. That follows a chain of imports to the end.
  for (const file of wired) for (const path of imports[file] ?? []) if (files.includes(path)) wired.add(path);
  return [
    ...files.filter(file => !wired.has(file) && !Object.hasOwn(exempt, file)).map(file => file +
      ": not run by npm test or any gate; add it to the test script in package.json"),
    ...Object.entries(exempt).flatMap(([file, reason]) => [
      ...(files.includes(file) ? [] : [file + ": exempt, but there is no such script test"]),
      ...(wired.has(file) ? [file + ": exempt, but it is wired; delete the exemption"] : []),
      ...(reason.trim() ? [] : [file + ": exempt without a written reason"]),
    ]),
  ];
}
const named = problems => problems.map(problem => problem.slice(0, problem.indexOf(":")));

test("every script test runs in npm test or in a gate, or is exempt with a reason", () => {
  assert.ok(FILES.includes("scripts/test-concurrency.synthetic.test.mjs") && FILES.some(file => file.startsWith("scripts/frontier/")));
  assert.deepEqual(wiringProblems(), []);
});

test("the wiring guard names every script test that nothing runs", () => {
  const already = named(wiringProblems());
  const newly = options => named(wiringProblems(options)).filter(file => !already.includes(file));
  // Take one wired file at a time out of both the test script and every gate.
  const words = [...scripts.test.split(" "), ...GATES.flatMap(([, args]) => args)];
  const direct = FILES.filter(file => words.includes(file));
  const without = file => newly({
    command: scripts.test.split(" ").filter(word => word !== file).join(" "),
    gates: GATES.map(([name, args]) => [name, args.filter(word => word !== file)]),
  });
  assert.ok(direct.includes("scripts/oracle-diff-round4.synthetic.test.mjs"));
  for (const file of direct) assert.deepEqual(without(file).filter(other => direct.includes(other)), [file]);

  // supply-chain.test.mjs is the only importer of two tests. They lose their wiring with it, or with their import line.
  const importer = "scripts/supply-chain.test.mjs";
  const imported = ["scripts/licence-s128.synthetic.test.mjs", "scripts/lockfile-s128.synthetic.test.mjs"];
  assert.deepEqual(without(importer), [...imported, importer]);
  for (const file of imported) {
    assert.deepEqual(newly({ imports: { ...IMPORTS, [importer]: IMPORTS[importer].filter(path => path !== file) } }), [file]);
  }

  // A new file is named, also in a new folder or under the base name of a wired test.
  for (const file of ["scripts/new.synthetic.test.mjs", "scripts/new/deep/nested.test.mjs", "scripts/frontier/slo.synthetic.test.mjs"]) {
    assert.deepEqual(newly({ files: [...FILES, file] }), [file]);
  }
});

test("only a static import from a wired test counts, and stale exemptions are reported", () => {
  const imports = source => staticImports("scripts/deep/a.test.mjs", source);
  assert.deepEqual(imports('import "./b.test.mjs";\nimport { c } from "../c.test.mjs";\nexport * from "./d.test.mjs";\nimport "node:fs";\n'),
    ["scripts/deep/b.test.mjs", "scripts/c.test.mjs", "scripts/deep/d.test.mjs"]);
  assert.deepEqual(imports('// import "./b.test.mjs";\nconst text = `\nimport "./b.test.mjs";\n`;\nif (text === "") await import("./b.test.mjs");\nexport { text };\n'), []);

  const files = ["a", "b", "c", "d"].map(name => "scripts/" + name + ".test.mjs");
  const [a, b, c, d] = files;
  const problems = options => named(wiringProblems({ files, command: a, gates: [], imports: {}, exempt: {}, ...options }));
  assert.deepEqual(problems({ imports: { [a]: [b], [b]: [c], [c]: [d, a] } }), []);
  // Two unwired tests that import each other stay unwired. An exempt test wires nothing.
  assert.deepEqual(problems({ imports: { [b]: [c], [c]: [b] } }), [b, c, d]);
  assert.deepEqual(problems({ imports: { [b]: [c, d] }, exempt: { [b]: "synthetic reason" } }), [c, d]);
  // A gate counts by its command, not by its name.
  assert.deepEqual(problems({ gates: [[b, ["node", c]]] }), [b, d]);

  const wired = { files, command: files.join(" "), gates: [], imports: {} };
  assert.deepEqual(wiringProblems({ ...wired, exempt: { "scripts/gone.test.mjs": "synthetic reason" } }),
    ["scripts/gone.test.mjs: exempt, but there is no such script test"]);
  assert.deepEqual(wiringProblems({ ...wired, exempt: { [a]: "synthetic reason" } }), [a + ": exempt, but it is wired; delete the exemption"]);
  assert.deepEqual(wiringProblems({ ...wired, command: [a, b, c].join(" "), exempt: { [d]: " " } }), [d + ": exempt without a written reason"]);
});

// L4R-13: four packages were arguments of apps/web/build.mjs, which ignores them. Nothing but project references compiled them.
test("the build compiles every project whose tests npm test runs", () => {
  const compile = scripts.build.split("&&").map(part => part.trim().split(/\s+/)).filter(([command]) => command === "tsc");
  assert.equal(compile.length, 1);
  const projects = scripts.test.split(/\s+/).filter(word => word.includes("/dist/test/")).map(word => word.slice(0, word.indexOf("/dist/test/")));
  assert.ok(projects.includes("packages/notify"));
  assert.deepEqual(projects.filter(project => !compile[0].includes(project)), []);
});
