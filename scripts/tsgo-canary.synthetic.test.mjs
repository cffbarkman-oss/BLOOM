// synthetic: true
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  CANARY_ROOT, buildArguments, canonicalText, checkCanaryLock, coldBuild, compareDiagnostics, compareEmit, compilerApiMembers,
  consumerGates, emitKind, parseArguments, problems,
} from "./tsgo-canary.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const json = path => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const pin = () => [json(CANARY_ROOT + "/package.json"), json(CANARY_ROOT + "/package-lock.json")];

test("the canary pin is one exact registry release, held to the root lockfile rules", () => {
  const [manifest, lock] = pin();
  assert.equal(checkCanaryLock(manifest, lock), manifest.devDependencies.typescript);

  const rejects = (change, expected) => {
    const [changedManifest, changedLock] = pin();
    change(changedManifest, changedLock);
    assert.throws(() => checkCanaryLock(changedManifest, changedLock), expected);
  };
  const compiler = "node_modules/typescript";
  rejects(m => { m.devDependencies.typescript = "npm:other@7.1.2"; }, /exact 7\.x release/);
  rejects(m => { m.devDependencies.typescript = "^7.1.2"; }, /exact 7\.x release/);
  rejects(m => { m.devDependencies.other = "1.0.0"; }, /exactly one development dependency/);
  rejects(m => { m.dependencies = {}; }, /exactly one development dependency/);
  rejects((m, l) => { l.packages[""].devDependencies.typescript = "7.0.2"; }, /manifest and lockfile disagree/);
  rejects((m, l) => { l.packages[compiler].resolved = "https://example.invalid/typescript.tgz"; }, /canonical registry tarball/);
  rejects((m, l) => { l.packages[compiler].name = "other"; }, /canonical registry tarball/);
  rejects((m, l) => { delete l.packages[compiler].integrity; }, /SHA-512 integrity/);
  rejects((m, l) => { l.packages["node_modules/other"] = l.packages[compiler]; }, /unexpected package/);
  rejects((m, l) => { l.packages[compiler].optionalDependencies["@typescript/typescript-linux-x64"] = "npm:other@1.0.0"; }, /outside the pin/);
  rejects((m, l) => { delete l.packages[compiler]; }, /not locked/);
});

test("the canary builds exactly the projects of npm run typecheck", () => {
  const manifest = json("package.json");
  assert.deepEqual(buildArguments(manifest), manifest.scripts.typecheck.split(" ").slice(1));
  assert.throws(() => buildArguments({ scripts: { typecheck: "tsc -b a --pretty false && rm b" } }), /unsupported typecheck script/);
  assert.throws(() => buildArguments({}), /unsupported typecheck script/);
});

test("diagnostics compare by file, position and code, and rewording is counted apart", () => {
  const left = "a.ts(1,2): error TS2322: Type 'x'.\na.ts(3,4): error TS7006: Same.\n";
  assert.deepEqual(compareDiagnostics(left, left), { baseline: 2, candidate: 2, onlyBaseline: [], onlyCandidate: [], reworded: 0 });
  const reworded = compareDiagnostics(left, left.replace("Type 'x'", "Type 'y'"));
  assert.equal(reworded.reworded, 1);
  assert.deepEqual([...reworded.onlyBaseline, ...reworded.onlyCandidate], []);
  const moved = compareDiagnostics(left, left.replace("(1,2)", "(1,3)"));
  assert.deepEqual([moved.onlyBaseline, moved.onlyCandidate, moved.reworded], [["a.ts(1,2) TS2322"], ["a.ts(1,3) TS2322"], 0]);
  assert.deepEqual(compareDiagnostics("", "panic: runtime error").onlyCandidate, ["panic: runtime error"]);
  assert.equal(compareDiagnostics(left + left, left).onlyBaseline.length, 2);
});

test("only orders the language ignores are equivalent", () => {
  const same = (file, a, b) => assert.equal(canonicalText(file, a), canonicalText(file, b));
  const differs = (file, a, b) => assert.notEqual(canonicalText(file, a), canonicalText(file, b));
  same("a.js", "import { a, b } from \"x\";\nrun();\n", "import { b, a } from \"x\";\nrun();\n");
  same("a.js", "import test, {} from \"node:test\";\n", "import test from \"node:test\";\n");
  differs("a.js", "import { a } from \"x\";\n", "import { a } from \"y\";\n");
  differs("a.js", "// one\nrun();\n", "// two\nrun();\n");
  differs("a.js", "export const x = { a: 1, b: 2 };\n", "export const x = { b: 2, a: 1 };\n");

  same("a.d.ts", "export type T = \"a\" | \"b\";", "export type T = \"b\" | \"a\";");
  same("a.d.ts", "export declare const x: { a: 1; b: { c: 1; d: 2 } };", "export declare const x: { b: { d: 2; c: 1 }; a: 1 };");
  same("a.d.ts", "export { x } from \"./x.js\";\nexport declare const y: 1;", "export declare const y: 1;\nexport { x } from \"./x.js\";");
  differs("a.d.ts", "export type T = \"a\" | \"b\";", "export type T = \"a\" | \"c\";");
  differs("a.d.ts", "export declare const x: { readonly a: 1 };", "export declare const x: { a: 1 };");
  differs("a.d.ts", "export declare const x: { a?: 1 };", "export declare const x: { a: 1 };");
  differs("a.d.ts", "export type F = { (a: string): 1; (a: number): 2 };", "export type F = { (a: number): 2; (a: string): 1 };");
  differs("a.d.ts", "export declare function f(...args: Parameters<G>): void;", "export declare function f(a: string): void;");
});

test("emitted files are classified, and a missing or changed file is reported", () => {
  assert.deepEqual(["a.js", "a.mjs", "a.d.ts", "a.d.mts", "a.js.map", "a.d.ts.map", "a.tsbuildInfo", "a.json"].map(emitKind),
    [".js", ".js", ".d.ts", ".d.ts", ".js.map", ".d.ts.map", "tsbuildinfo", "other"]);
  const files = entries => new Map(Object.entries(entries).map(([path, text]) => [path, Buffer.from(text)]));
  const result = compareEmit(
    files({ "a.js": "x;", "b.js": "import { a, b } from \"x\";", "c.js": "x;", "gone.js": "", "a.js.map": "{\"sourceRoot\":\"\",\"mappings\":\"A\"}", "b.js.map": "{\"mappings\":\"A\"}", "p.tsbuildinfo": "1" }),
    files({ "a.js": "x;", "b.js": "import { b, a } from \"x\";", "c.js": "y;", "new.js": "", "a.js.map": "{\"mappings\":\"A\"}", "b.js.map": "{\"mappings\":\"B\"}", "p.tsbuildinfo": "2" }),
  );
  assert.deepEqual(result.kinds[".js"], { files: 3, identical: 1, equivalent: 1, different: 1 });
  assert.deepEqual(result.kinds[".js.map"], { files: 2, identical: 0, equivalent: 1, different: 1 });
  assert.deepEqual(result.kinds.tsbuildinfo, { files: 1, identical: 0, equivalent: 0, different: 0 });
  assert.deepEqual([result.equivalent, result.different, result.onlyBaseline, result.onlyCandidate], [["b.js"], ["c.js"], ["gone.js"], ["new.js"]]);
});

test("compiler API consumers and their gates are discovered from the source", () => {
  const source = "import ts from \"typescript\";\nconst x: ts.Node = ts.createSourceFile(ts.ScriptTarget.Latest);\n";
  assert.deepEqual(compilerApiMembers("a.ts", source), ["ScriptTarget", "createSourceFile"]);
  assert.equal(compilerApiMembers("a.ts", "const name = \"typescript\";"), undefined);
  assert.throws(() => compilerApiMembers("a.ts", "import { version } from \"typescript\";"), /unsupported typescript import form/);
  const gates = [["one", ["node", "scripts/a.mjs"]], ["two", ["node", "--test", "--test-reporter=tap", "scripts/a.synthetic.test.mjs"]], ["three", ["node", "scripts/b.mjs"]]];
  assert.deepEqual(consumerGates(["scripts/a.mjs"], gates).map(([name]) => name), ["one", "two"]);
  const cjs = "import { createRequire } from \"node:module\";\nconst ts = createRequire(import.meta.url)(\"typescript\");\nconst s = ts.createSourceFile(ts.ScriptTarget.Latest);\n";
  assert.deepEqual(compilerApiMembers("b.mjs", cjs), ["ScriptTarget", "createSourceFile"]);
  assert.throws(() => compilerApiMembers("b.mjs", "const { version } = createRequire(import.meta.url)(\"typescript\");"), /unsupported typescript import form/);
  const realConsumers = ["scripts/check-protected.mjs", "scripts/privacy-data-map.mjs", "scripts/review-surface.mjs"].filter(p => compilerApiMembers(p, readFileSync(join(ROOT, p), "utf8")) !== undefined);
  assert.equal(realConsumers.length, 3);
  assert.ok(consumerGates(realConsumers).length >= 3);
});

test("a cold build removes earlier output, leaves sources alone and collects what was emitted", t => {
  const sandbox = mkdtempSync(join(tmpdir(), "tsgo-canary-synthetic-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const write = (path, text) => { mkdirSync(dirname(join(sandbox, path)), { recursive: true }); writeFileSync(join(sandbox, path), text); };
  write("p/tsconfig.json", JSON.stringify({ compilerOptions: { composite: true, outDir: "dist", rootDir: ".", types: [] }, files: ["a.ts"] }));
  write("p/a.ts", "export const a = 1;\n");
  write("p/dist/stale.js", "stale\n");
  const compiler = join(ROOT, "node_modules/typescript/bin/tsc");
  const build = coldBuild(sandbox, new Set(["p/tsconfig.json", "p/a.ts"]), compiler, ["-b", "p", "--pretty", "false"]);
  assert.deepEqual([build.status, build.output], [0, ""]);
  assert.deepEqual([...build.emitted.keys()].sort(), ["p/dist/a.d.ts", "p/dist/a.js", "p/dist/tsconfig.tsbuildinfo"]);
  assert.ok(build.wallSeconds > 0);
  if (process.platform === "linux") assert.ok(build.cpuSeconds > 0);
  else assert.equal(build.cpuSeconds, undefined);
});

test("every kind of drift is a problem, and an empty comparison never passes", () => {
  const clean = { baseline: 0, candidate: 0, onlyBaseline: [], onlyCandidate: [], reworded: 0 };
  const row = { files: 1, identical: 1, equivalent: 0, different: 0 };
  const report = () => ({
    exit: { baseline: 0, candidate: 0 }, diagnostics: { ...clean }, control: { exit: [1, 2], diagnostics: { ...clean, baseline: 8, candidate: 8 } },
    emit: { kinds: { ".js": row, ".d.ts": row }, equivalent: ["a.js"], different: [], onlyBaseline: [], onlyCandidate: [] },
    api: { missing: [], gates: [{ name: "g", ok: true }] },
  });
  assert.deepEqual(problems(report()), []);
  assert.ok(problems({ ...report(), api: { missing: [], gates: [] } }).some(msg => /no compiler API consumer gates/.test(msg)));
  const changes = [
    r => { r.exit = { baseline: 1, candidate: 1 }; }, r => { r.exit.candidate = 2; }, r => { r.diagnostics.onlyCandidate = ["x"]; },
    r => { r.control.exit = [1, 0]; }, r => { r.control.diagnostics.baseline = 0; }, r => { r.control.diagnostics.onlyBaseline = ["x"]; },
    r => { r.emit.kinds = {}; }, r => { r.emit.different = ["a.js"]; }, r => { r.emit.onlyBaseline = ["a.js"]; },
    r => { r.api.missing = ["createSourceFile"]; }, r => { r.api.gates[0].ok = false; },
  ];
  for (const change of changes) {
    const changed = report();
    change(changed);
    assert.equal(problems(changed).length, 1, change.toString());
  }
});

test("arguments are strict", () => {
  assert.deepEqual(parseArguments([]), { runs: 1, json: false });
  assert.deepEqual(parseArguments(["--runs", "3", "--json"]), { runs: 3, json: true });
  for (const args of [["--runs"], ["--runs", "0"], ["--runs", "6"], ["--fix"]]) assert.throws(() => parseArguments(args), /usage:/);
});
