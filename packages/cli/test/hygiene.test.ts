import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../../../", import.meta.url);

test("the root solution typecheck references every workspace project exactly once", () => {
  const solution = JSON.parse(readFileSync(new URL("tsconfig.json", root), "utf8")) as {
    files: string[];
    references: Array<{ path: string }>;
  };
  const packages = readdirSync(new URL("packages/", root), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() &&
      existsSync(new URL(`packages/${entry.name}/package.json`, root)))
    .map((entry) => `./packages/${entry.name}`)
    .sort();
  assert.ok(packages.length > 0, "workspace inventory cannot be empty");
  assert.deepEqual(solution.files, []);
  assert.deepEqual(solution.references.map((ref) => ref.path).sort(), packages);
});

test("the environment example has blank placeholders and documents every application name", () => {
  const example = readFileSync(new URL(".env.example", root), "utf8");
  const names = new Set<string>();
  for (const line of example.split(/\r?\n/)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const match = /^([A-Z][A-Z0-9_]*)=$/.exec(line);
    // Do not include a nonempty placeholder value in a failure message.
    assert.ok(match !== null, "environment example must contain only empty assignments");
    const name = match[1]!;
    assert.ok(!names.has(name), `duplicate environment placeholder: ${name}`);
    names.add(name);
  }
  for (const name of ["SOLANA_RPC_URL", "BARK_RPC_URL", "BARK_ADDRESS", "E2E_RPC_URL"]) {
    assert.ok(names.has(name), `missing environment placeholder: ${name}`);
  }
  const docs = readFileSync(new URL("docs/env.md", root), "utf8");
  for (const name of names) {
    assert.ok(docs.includes("| `" + name + "` |"), `undocumented environment placeholder: ${name}`);
  }
});
