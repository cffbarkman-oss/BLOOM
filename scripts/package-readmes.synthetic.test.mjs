import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { checkReadmes } from "./package-readmes.mjs";

function tree(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-readmes.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, data) => {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, data);
  };
  const add = dir => put(`packages/${dir}/package.json`, JSON.stringify({ synthetic: true, name: `@bark/${dir}` }));
  const readme = dir => `# @bark/${dir}\n<!-- synthetic: true -->\n` +
    ["Purpose", "Public API", "Stability", "Frontier markers", "Tests"].map(section => `## ${section}\nSynthetic example.\n`).join("\n");
  return { root, put, add, readme };
}

test("requires a local README for each new unsealed package", t => {
  const { root, put, add, readme } = tree(t);
  add("example");
  put("packages/example/README.md", readme("example"));
  assert.deepEqual(checkReadmes(root, []).problems, []);
  add("another");
  put("docs/packages/another/README.md", readme("another"));
  assert.deepEqual(checkReadmes(root, [{ path: "packages/another/src/example.ts" }]).problems,
    ["@bark/another: missing regular README at packages/another/README.md"]);
});

test("requires a companion for a sealed workspace lacking a local README", t => {
  const { root, put, add, readme } = tree(t);
  add("sealed");
  const scope = [{ path: "packages/sealed/" }];
  assert.deepEqual(checkReadmes(root, scope).problems,
    ["@bark/sealed: missing regular README at docs/packages/sealed/README.md"]);
  put("docs/packages/sealed/README.md", readme("sealed"));
  assert.deepEqual(checkReadmes(root, scope), {
    rows: [{ name: "@bark/sealed", path: "docs/packages/sealed/README.md" }], problems: [],
  });
  put("packages/sealed/README.md", readme("sealed"));
  assert.deepEqual(checkReadmes(root, scope).rows, [
    { name: "@bark/sealed", path: "packages/sealed/README.md" },
  ]);
});

test("rejects a placeholder or missing required content", t => {
  const { root, put, add, readme } = tree(t);
  add("example");
  put("packages/example/README.md", readme("example")
    .replace("## Stability\nSynthetic example.", "## Stability")
    .replace("## Tests\nSynthetic example.", ""));
  assert.deepEqual(checkReadmes(root, []).problems, [
    "packages/example/README.md: missing or empty Stability section",
    "packages/example/README.md: missing or empty Tests section",
  ]);
});
