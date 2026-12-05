import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { packageFrontiers, renderPackageSections } from "./package-sections.mjs";

const registryRow = (file, line, item = "F1", title = "Example boundary", design = "frontier/example.md") =>
  `| [${file}:${line}](../${file}#L${line}) | [${item}: ${title}](${design}) | unassigned |`;
const registry = rows => [`**${rows.length} markers**`, "", ...rows, ""].join("\n");

test("registry groups source and test occurrences by package and F-item", () => {
  const items = packageFrontiers(registry([
    registryRow("packages/example/src/index.synthetic.ts", 1),
    registryRow("packages/example/test/index.synthetic.test.ts", 2),
    registryRow("packages/another/src/index.synthetic.ts", 1),
    registryRow("packages/example/src/index.synthetic.ts", 3, "F4"),
    registryRow("scripts/example.synthetic.mjs", 1),
  ]));
  assert.deepEqual([...items.keys()], ["example", "another"]);
  assert.deepEqual(items.get("example").get("F1"), { title: "Example boundary", design: "frontier/example.md", count: 2 });
  assert.equal(items.get("another").get("F1").count, 1);
  assert.equal(items.get("example").get("F4").count, 1);
});

test("registry rejects malformed and inconsistent data rather than omitting a boundary", () => {
  const valid = registryRow("packages/example/src/index.synthetic.ts", 1);
  assert.throws(() => packageFrontiers(registry([valid]).replace("#L1", "#L2")), /malformed frontier registry row/);
  assert.throws(() => packageFrontiers(registry([valid]).replace("1 markers", "2 markers")), /does not match rows/);
  assert.throws(() => packageFrontiers(registry([valid, registryRow("packages/example/test/index.synthetic.test.ts", 2, "F1", "Different title")])), /inconsistent F1/);
});

test("README rendering follows manifest entrypoints, type and alias exports, nested barrels and registry changes", t => {
  const root = mkdtempSync(join(tmpdir(), "bark-package-sections-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file, content) => {
    const full = join(root, file);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, "// synthetic: true\n" + content);
  };
  const entry = file => ({ types: `./dist/src/${file}.synthetic.d.ts`, default: `./dist/src/${file}.synthetic.js` });
  const manifest = { synthetic: true, name: "@bark/example", exports: { ".": entry("index"), "./harness": entry("harness") } };
  const row = { manifest, name: manifest.name, dir: "example", description: "Example.", tests: 1 };
  put("packages/example/src/index.synthetic.ts", `export type { Alias as PublicAlias } from "@bark/other";
export type * from "./types.synthetic.js";
export { first as renamed } from "./values.synthetic.js";
export * from "./barrel.synthetic.js";
export const DIRECT = 1;
const privateValue = 2;`);
  put("packages/example/src/types.synthetic.ts", "export type Contract = string;");
  put("packages/example/src/values.synthetic.ts", "export const first = 1, other = 2;");
  put("packages/example/src/barrel.synthetic.ts", 'export * from "./nested.synthetic.js";');
  put("packages/example/src/nested.synthetic.ts", "export function nested() {}\nexport default function hiddenDefault() {}");
  put("packages/example/src/harness.synthetic.ts", "export function check() {}");
  const sourceRow = registryRow("packages/example/src/index.synthetic.ts", 1);
  const render = rows => renderPackageSections(root, [row], registry(rows)).join("\n");
  const original = render([sourceRow]);
  assert.match(original, /### @bark\/example\n/);
  assert.match(original, /\*\*Purpose:\*\* Example\./);
  assert.match(original, /\*\*Status:\*\* code written; tests passing/);
  assert.match(original, /Types only from `@bark\/other`: `PublicAlias`/);
  assert.match(original, /Types only from \[src\/types\.synthetic\.ts\].*: `Contract`/);
  assert.match(original, /values\.synthetic\.ts\): `renamed`/);
  assert.match(original, /barrel\.synthetic\.ts\): `nested`/);
  assert.match(original, /Declared: `DIRECT`/);
  assert.match(original, /- `@bark\/example\/harness`.*\n  - Declared: `check`/);
  assert.doesNotMatch(original, /`privateValue`|`first`|`other`|`hiddenDefault`|`default`/);
  assert.match(original, /\[F1: Example boundary\]\(frontier\/example\.md\) \(1 marker\)/);
  const withNewMarker = render([sourceRow, registryRow("packages/example/test/index.synthetic.test.ts", 1, "F4")]);
  assert.notEqual(original, withNewMarker);
  assert.match(withNewMarker, /F4: Example boundary/);
  put("packages/example/src/nested.synthetic.ts", "export function renamedNested() {}");
  assert.match(render([sourceRow]), /`renamedNested`/);
  assert.doesNotMatch(render([sourceRow]), /`nested`/);
});

test("package sections cover the actual workspace inventory with source-linked APIs and constrained status words", () => {
  const root = process.cwd();
  const doc = readFileSync(join(root, "docs/package-index.md"), "utf8");
  const sections = [...doc.matchAll(/^### (@bark\/[^\n]+)\n([\s\S]*?)(?=^### |$)/gm)];
  // Use independent checks for headings and per-section blocks (the end anchor above is line-based).
  const indexed = new Set(sections.map(section => section[1]));
  const names = ["packages", "apps"].flatMap(base => readdirSync(join(root, base)).map(dir =>
    JSON.parse(readFileSync(join(root, base, dir, "package.json"), "utf8")).name));
  assert.deepEqual([...indexed].sort(), names.sort());
  const body = doc.split("## Package READMEs\n")[1];
  const blocks = body.split(/^### /m).slice(1);
  assert.equal(blocks.length, names.length);
  for (const block of blocks) {
    assert.match(block, /\*\*Purpose:\*\* .+/);
    assert.match(block, /\*\*Status:\*\* code written(?:; tests passing)?\n/);
    assert.match(block, /\*\*Public API:\*\*\n\n- /);
    assert.match(block, /\*\*Frontier stubs \/ TODOs:\*\* .+/);
  }
  assert.match(doc, /Executable `bark-recon` .*command reference/);
});

test("explicit test-kit entrypoints link their source without admitting other out-of-src exports", t => {
  const root = mkdtempSync(join(tmpdir(), "bark-test-kit-sections-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "packages/example/test-kit");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.ts"), "// synthetic: true\nexport function runContractKit() {}");
  const entry = { types: "./dist/test-kit/index.d.ts", default: "./dist/test-kit/index.js" };
  const render = exports => renderPackageSections(root, [{
    manifest: { synthetic: true, name: "@bark/example", exports },
    name: "@bark/example", dir: "example", description: "Example.", tests: 1,
  }], registry([])).join("\n");
  assert.match(render({ "./test-kit": entry }),
    /- `@bark\/example\/test-kit` \(\[test-kit\/index\.ts\].*\n  - Declared: `runContractKit`/);
  assert.throws(() => render({ ".": entry }), /unsupported public entrypoint/);
  assert.throws(() => render({ "./other": entry }), /unsupported public entrypoint/);
  assert.throws(() => render({ "./test-kit": { ...entry, default: "./dist/test-kit/other.js" } }), /unsupported public entrypoint/);
});
