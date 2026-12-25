// synthetic: true
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildDigest, prepareBuild } from "./build-cache.mjs";

const TSC = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url));
const OPTIONS = { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, declaration: true, declarationMap: true,
  sourceMap: true, composite: true, lib: ["ES5"], types: [], rootDir: ".", outDir: "dist", tsBuildInfoFile: "dist/.tsbuildinfo" };
const FILES = {
  "packages/a/package.json": '{"name":"a","type":"module"}', "packages/b/package.json": '{"name":"b","type":"module"}',
  "packages/a/tsconfig.json": JSON.stringify({ compilerOptions: OPTIONS, include: ["src/**/*.ts"] }),
  "packages/b/tsconfig.json": JSON.stringify({ compilerOptions: OPTIONS, include: ["src/**/*.ts"], references: [{ path: "../a" }] }),
  "packages/a/src/index.ts": "export const size: number = 1;\n",
  "packages/a/src/extra.ts": "export const extra: string = 'x';\n",
  "packages/b/src/index.ts": 'import { size } from "../../a/src/index.js";\nexport const twice = size + size;\n',
};

/** A checkout of `files`, as CI makes one: every file is new. */
function checkout(t, files) {
  const root = mkdtempSync(join(tmpdir(), "bark-build-cache.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}
const compile = root => execFileSync(process.execPath, [TSC, "-b", "packages/a", "packages/b", "--listEmittedFiles"], { cwd: root, encoding: "utf8" });
/** The cache action: the output of `from` with its times, in a fresh checkout. */
function restore(from, root) {
  for (const name of ["a", "b"]) {
    if (existsSync(join(from, "packages", name, "dist"))) cpSync(join(from, "packages", name, "dist"), join(root, "packages", name, "dist"), { recursive: true, preserveTimestamps: true });
  }
}
/** The digest and the compiler's list of written files for `files`, started from the output of FILES. */
function fromCache(t, files, spoil = () => {}) {
  const main = checkout(t, FILES);
  compile(main);
  const root = checkout(t, files);
  restore(main, root);
  spoil(root);
  const prepared = prepareBuild(root, { tracked: Object.keys(files) });
  const written = compile(root);
  return { root, prepared, written, digest: buildDigest(root) };
}
function cold(t, files) {
  const root = checkout(t, files);
  compile(root);
  return buildDigest(root);
}

test("an unchanged tree compiles nothing and has the cold digest", t => {
  const { prepared, written, digest } = fromCache(t, FILES);
  assert.deepEqual(prepared, { kept: ["packages/a", "packages/b"], dropped: [] });
  assert.doesNotMatch(written, /\.js$/m);
  assert.equal(digest.files, 12);
  assert.deepEqual(digest, cold(t, FILES));
});

test("a changed, added, deleted or renamed source gives the cold digest", t => {
  const { "packages/a/src/extra.ts": extra, ...without } = FILES;
  const cases = {
    "changed type": { ...FILES, "packages/a/src/index.ts": "export const size: 7 = 7;\n" },
    "changed value only": { ...FILES, "packages/a/src/extra.ts": "export const extra: string = 'y';\n" },
    added: { ...FILES, "packages/b/src/more.ts": "export const more = true;\n" },
    deleted: without,
    renamed: { ...without, "packages/a/src/other.ts": extra },
  };
  for (const [name, files] of Object.entries(cases)) assert.deepEqual(fromCache(t, files).digest, cold(t, files), name);
});

test("a source older than the cached output is still compared by content", t => {
  const files = { ...FILES, "packages/a/src/index.ts": "export const size: number = 2;\n" };
  const past = new Date("2001-01-01T00:00:00Z");
  const { digest } = fromCache(t, files, root => utimesSync(join(root, "packages/a/src/index.ts"), past, past));
  assert.deepEqual(digest, cold(t, files));
});

test("output that no source explains, or without compiler state, is dropped", t => {
  const stray = fromCache(t, FILES, root => writeFileSync(join(root, "packages/a/dist/src/gone.test.js"), ""));
  assert.deepEqual(stray.prepared, { kept: ["packages/b"], dropped: ["packages/a"] });
  assert.deepEqual(stray.digest, cold(t, FILES));
  const unknown = fromCache(t, FILES, root => writeFileSync(join(root, "packages/b/dist/notes.txt"), ""));
  assert.deepEqual(unknown.prepared.dropped, ["packages/b"]);
  const stateless = fromCache(t, FILES, root => rmSync(join(root, "packages/a/dist/.tsbuildinfo")));
  assert.deepEqual(stateless.prepared.dropped, ["packages/a"]);
  assert.deepEqual(stateless.digest, cold(t, FILES));
});

test("a package that the commit does not have leaves nothing behind", t => {
  const { root, prepared } = fromCache(t, FILES, folder => {
    mkdirSync(join(folder, "packages/old/dist"), { recursive: true });
    writeFileSync(join(folder, "packages/old/dist/index.js"), "");
  });
  assert.deepEqual(prepared.dropped, ["packages/old"]);
  assert.equal(existsSync(join(root, "packages/old")), false);
});

test("without a restored cache nothing changes", t => {
  const root = checkout(t, FILES);
  assert.deepEqual(prepareBuild(root, { tracked: Object.keys(FILES) }), { kept: [], dropped: [] });
  assert.equal(buildDigest(root).files, 0);
});

test("the digest covers path and content of every emitted file, not the compiler state", t => {
  const root = checkout(t, FILES);
  compile(root);
  const before = buildDigest(root);
  writeFileSync(join(root, "packages/a/dist/.tsbuildinfo"), "{}");
  assert.deepEqual(buildDigest(root), before);
  writeFileSync(join(root, "packages/a/dist/src/extra.js"), "// edited\n");
  assert.notEqual(buildDigest(root).sha256, before.sha256);
  renameSync(join(root, "packages/b/dist/src/index.js"), join(root, "packages/b/dist/src/moved.js"));
  assert.equal(buildDigest(root).files, before.files);
});
