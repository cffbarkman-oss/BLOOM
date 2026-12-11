import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { checkFrontierBoundary, moduleReferences } from "./check-frontier-boundary.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-frontier-boundary-synthetic-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = [];
  const write = (path, contents) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
    if (!paths.includes(path)) paths.push(path);
  };
  const manifest = (directory, name, overrides = {}) => write(
    directory + "/package.json",
    JSON.stringify({
      synthetic: true, name, version: "0.0.0", type: "module",
      exports: { ".": { types: "./dist/src/index.d.ts", default: "./dist/src/index.js" } },
      ...overrides,
    }),
  );
  for (const [directory, name] of [
    ["packages/read", "@bark/read"],
    ["packages/frontier", "@bark/frontier"],
    ["packages/frontier-example", "@bark/frontier-example"],
    ["apps/sample", "sample-app"],
  ]) {
    manifest(directory, name);
    write(directory + "/src/index.ts", "// synthetic: true\nexport const sample = 1;\n");
  }
  const recon = "packages/read/test/read.synthetic.ts";
  const frontier = "packages/frontier-example/src/adapter.synthetic.ts";
  const check = () => checkFrontierBoundary(root, paths);
  return { root, write, manifest, recon, frontier, check };
}

test("interface contracts and frontier imports of public recon indexes are allowed", t => {
  const f = fixture(t);
  f.write(f.recon, '// synthetic: true\nimport "@bark/frontier";\nimport "../src/index.js";');
  f.write(f.frontier, [
    "// synthetic: true",
    'import { sample } from "@bark/read";',
    'import type { Example } from "@bark/frontier";',
    'export * from "../../read/src/index.js";',
    'export * from "../src/index.js";',
    'export * from "../../read/dist/src/index.js";',
  ].join("\n"));
  assert.deepEqual(f.check(), []);
});

test("module AST detects import forms without treating prose and string literals as imports", () => {
  const source = [
    "// synthetic: true",
    '// import missing from "@bark/frontier-ignore";',
    'const sample = \'import "@bark/frontier-ignore";\';',
    'import { sample } from "@bark/frontier-example";',
    'import "@bark/frontier-example";',
    'export * from "@bark/frontier-example";',
    'export type { Example } from "@bark/frontier-example";',
    'type Example = import("@bark/frontier-example").Example;',
    'const module = import("@bark/frontier-example");',
    'const common = require("@bark/frontier-example");',
    'import another = require("@bark/frontier-example");',
  ].join("\n");
  assert.deepEqual(moduleReferences("example.synthetic.ts", source).map(({ line, specifier }) => [line, specifier]),
    Array.from({ length: 8 }, (_, i) => [i + 4, "@bark/frontier-example"]));
});

test("recon source and tests cannot import an implementation or an app", t => {
  const f = fixture(t);
  f.write(f.recon, [
    "// synthetic: true",
    'import "@bark/frontier-example";',
    'import type { Example } from "@bark/frontier-unregistered/private";',
    'export * from "../../frontier-example/src/index.js";',
    'const a = import("../../../apps/sample/src/index.js");',
    'import "sample-app";',
    'const b = import(new URL("../../../apps/sample/src/index.js", import.meta.url).href);',
  ].join("\n"));
  f.write("packages/read/helper.synthetic.mjs", '// synthetic: true\nexport * from "@bark/frontier-example";');
  const errors = f.check();
  assert.equal(errors.length, 7);
  assert.ok(errors.every(error => error.includes("recon cannot import frontier implementations or apps")));
  assert.match(errors.join("\n"), /packages\/read\/helper\.synthetic\.mjs:2:/);
});

test("frontier imports of private source, build output, subpath exports and test files are rejected", t => {
  const f = fixture(t);
  f.write(f.frontier, [
    "// synthetic: true",
    'import "@bark/read/private";',
    'import "../../read/src/private.js";',
    'import "../../read/dist/src/private.js";',
    'import "../../read/test/index.ts";',
    'import "../../read/src/sub/index.ts";',
    'import "../../read/package.json";',
    'type Example = import("@bark/read/harness").Example;',
  ].join("\n"));
  const errors = f.check();
  assert.equal(errors.length, 7);
  assert.ok(errors.every(error => error.includes("frontier must import recon through its public index")));
});

test("a bare recon package import must actually expose the public index", t => {
  const f = fixture(t);
  f.write(f.frontier, '// synthetic: true\nimport "@bark/read";');
  f.manifest("packages/read", "@bark/read", { exports: { ".": "./dist/src/entry.js" } });
  assert.match(f.check().join("\n"), /frontier must import recon through its public index/);
  f.write(f.frontier, '// synthetic: true\nimport "../../read/src/index.js";');
  assert.match(f.check().join("\n"), /frontier must import recon through its public index/);
  f.write(f.frontier, '// synthetic: true\nimport "@bark/read";');
  f.manifest("packages/read", "@bark/read", { exports: { ".": { import: "./dist/src/index.js", default: "./dist/src/internal.js" } } });
  assert.match(f.check().join("\n"), /frontier must import recon through its public index/);
});

test("recon dependency declarations cannot introduce implementation or app packages", t => {
  const f = fixture(t);
  f.manifest("packages/read", "@bark/read", {
    dependencies: { "@bark/frontier": "0.0.0", "@bark/frontier-example": "0.0.0" },
    optionalDependencies: { "sample-app": "0.0.0" },
    peerDependencies: { "@bark/frontier-other": "0.0.0" },
    devDependencies: { "@bark/frontier-other": "0.0.0" },
  });
  const errors = f.check();
  assert.equal(errors.length, 4);
  assert.ok(errors.every(error => error.includes("recon cannot depend on frontier implementations or apps")));
});

test("normal module resolution respects configured workspace path aliases", t => {
  const f = fixture(t);
  f.write("tsconfig.json", JSON.stringify({
    synthetic: true, compilerOptions: {
      module: "NodeNext", moduleResolution: "NodeNext", baseUrl: ".",
      paths: { "sample-contract": ["packages/read/src/index.ts"], "sample-app-local": ["apps/sample/src/index.ts"] },
    },
  }));
  f.write(f.frontier, '// synthetic: true\nimport "sample-contract";');
  f.write(f.recon, '// synthetic: true\nimport "sample-app-local";');
  const errors = f.check();
  assert.equal(errors.length, 1);
  assert.match(errors[0], /sample-app-local: recon cannot import/);
});

test("triple-slash file references are relative to the containing source", t => {
  const f = fixture(t);
  f.write(f.frontier, [
    '/// <reference path="../../read/src/private.ts" />',
    '/// <reference path="local.synthetic.ts" />',
    '// synthetic: true',
  ].join("\n"));
  const errors = f.check();
  assert.equal(errors.length, 1);
  assert.match(errors[0], /frontier must import recon through its public index/);
});

test("recon imports require a classified repository module owner", t => {
  const f = fixture(t);
  // Inert modules: only source admission is under test, no module is loaded.
  f.write("shared/constant.synthetic.ts", "// synthetic: true\nexport const sample = 1;");
  f.write("packages/unregistered/constant.synthetic.ts", "// synthetic: true\nexport const sample = 1;");
  f.write("tsconfig.json", JSON.stringify({
    synthetic: true, compilerOptions: {
      module: "NodeNext", moduleResolution: "NodeNext", baseUrl: ".",
      paths: { "shared-constant": ["shared/constant.synthetic.ts"] },
    },
  }));
  f.write(f.recon, [
    "// synthetic: true",
    'import "../../../shared/constant.synthetic.js";',
    'import "shared-constant";',
    'import "../../unregistered/constant.synthetic.js";',
    "import " + JSON.stringify(pathToFileURL(join(f.root, "shared/constant.synthetic.ts")).href) + ";",
  ].join("\n"));
  const errors = f.check();
  assert.equal(errors.length, 4);
  assert.ok(errors.every(error => error.includes("unclassified local module")));
  assert.ok(errors.every(error => error.startsWith(f.recon + ":")));
  assert.match(errors.join("\n"), /shared\/constant\.synthetic/);
});

test("named recon test tooling: owner-only admission and checked imports", t => {
  const f = fixture(t);
  const testPath = "packages/runner/test/startup.synthetic.ts";
  const toolPath = "scripts/serve-args.mjs";
  f.manifest("packages/runner", "@bark/runner");
  f.write("packages/runner/tsconfig.json", JSON.stringify({
    synthetic: true, compilerOptions: {
      module: "NodeNext", moduleResolution: "NodeNext", rootDir: ".", outDir: "dist",
    },
  }));
  f.write(toolPath, "// synthetic: true\nexport const sample = 1;");
  f.write(testPath, [
    "// synthetic: true",
    'await import(new URL("../../../../scripts/serve-args.mjs", import.meta.url).href);',
  ].join("\n"));
  assert.deepEqual(f.check(), []);

  const sourcePath = "packages/runner/src/startup.synthetic.ts";
  f.write(sourcePath, [
    "// synthetic: true",
    'await import(new URL("../../../../scripts/serve-args.mjs", import.meta.url).href);',
  ].join("\n"));
  assert.match(f.check().join("\n"), /scripts\/serve-args\.mjs: recon test tooling/);
  f.write(sourcePath, "// synthetic: true\nexport const sample = 1;");

  // Its own unclassified import is independently refused, even though the
  // root tooling file is not a package directory member.
  f.write("shared/constant.synthetic.ts", "// synthetic: true\nexport const sample = 1;");
  f.write(toolPath, '// synthetic: true\nexport * from "../shared/constant.synthetic.js";');
  const errors = f.check();
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^scripts\/serve-args\.mjs:2: .*unclassified local module/);
});
