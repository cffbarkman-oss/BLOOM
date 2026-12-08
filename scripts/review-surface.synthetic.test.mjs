import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSurface, inspectSource, renderSurface } from "./review-surface.mjs";

const synthetic = {
  routes: [{ method: "GET", path: "/synthetic-review", auth: "none" }],
  commands: [], manifests: [], files: [], workflow: "",
};

test("synthetic surface gate rejects a new route or absent inventory", () => {
  const before = renderSurface(synthetic);
  const after = renderSurface({ ...synthetic, routes: [...synthetic.routes, {
    method: "POST", path: "/synthetic-new", auth: "key", socialScope: "read",
  }] });
  assert.match(after, /POST \| `\/synthetic-new` \| key/);
  assert.throws(() => checkSurface(before, after), /stale or missing/);
  assert.throws(() => checkSurface("", before), /stale or missing/);
  assert.doesNotThrow(() => checkSurface(after, after));
});

test("synthetic surface gate rejects a new environment name through common static forms", () => {
  const file = "packages/sample/src/synthetic.ts";
  const sources = [
    "process.env.SYNTHETIC_DOT",
    'process["env"]["SYNTHETIC_BRACKET"]',
    "const settings = process.env; settings.SYNTHETIC_ALIAS",
    "const { env: settings } = process; settings.SYNTHETIC_PROCESS_BIND",
    "const { SYNTHETIC_BIND: binding } = process.env",
    'const key = "SYNTHETIC_CONSTANT"; process.env[key]',
    "function run(env: NodeJS.ProcessEnv) { return env.SYNTHETIC_INJECTED; }",
    "const child = { ...process.env, SYNTHETIC_OVERRIDE: 'inert' };",
  ];
  const before = renderSurface(synthetic);
  for (const source of sources) {
    const name = /SYNTHETIC_[A-Z_]+/.exec(source)[0];
    const after = renderSurface({ ...synthetic, files: [[file, source]] });
    assert.ok(after.includes("| `" + name + "` |"), name);
    assert.throws(() => checkSurface(before, after), /stale or missing/);
  }
  assert.throws(() => inspectSource(file, "process.env[callerSelectedName]"), /unresolved environment key/);
});

test("synthetic surface extracts alias writes and transport/parser sites without values or raw URL paths", () => {
  const result = inspectSource("packages/sample/src/synthetic.ts", `
    import { writeFileSync as save, renameSync } from "node:fs";
    import * as fs from "node:fs/promises";
    function parseFixture(text) { return JSON.parse(text); }
    save("sample.synthetic.json", "inert payload");
    renameSync(staged, output);
    fs.writeFile(target, data);
    fetch("https://example.invalid/synthetic");
    process.env.SYNTHETIC_NAME;
  `);
  assert.deepEqual([...result.writes].sort(), [
    "renameSync(staged, output)", "writeFile(target)", 'writeFileSync("sample.synthetic.json")',
  ]);
  assert.ok(result.paths.has("sample.synthetic.json"));
  assert.deepEqual([...result.hosts], ["https · example.invalid"]);
  assert.deepEqual([...result.network], ["fetch((constructed or configured))"]);
  assert.ok(result.parsers.has("parseFixture"));
  assert.ok(result.parsers.has("JSON.parse"));
  assert.ok(result.env.has("SYNTHETIC_NAME"));
});

test("surface inventory distinguishes optional workflow declarations", () => {
  const after = renderSurface({
    ...synthetic,
    workflow: "          SYNTHETIC_AUTOMATIC: inert\n",
    optionalWorkflow: "          SYNTHETIC_MANUAL: inert\n",
  });
  assert.match(after, /SYNTHETIC_AUTOMATIC.*\.github\/workflows\/ci\.yml/);
  assert.match(after, /SYNTHETIC_MANUAL.*\.github\/workflows\/ci-optional\.yml/);
  assert.throws(() => checkSurface(renderSurface(synthetic), after), /stale or missing/);
});
