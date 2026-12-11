import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { renderClient } from "./gen-api-client.mjs";

test("every documented GET has an operationId-named typed wrapper", () => {
  const doc = JSON.parse(readFileSync("docs/openapi.json", "utf8"));
  const source = renderClient(doc);
  for (const [path, methods] of Object.entries(doc.paths)) {
    const read = methods.get;
    if (!read) continue;
    assert.equal(read["x-client"], "read-draft");
    const key = "GET " + path.replace(/\{([^}]+)\}/g, ":$1");
    const name = read.operationId;
    assert.ok(source.includes("  " + name + "("), name + " wrapper missing");
    assert.ok(source.includes("return this.request(" + JSON.stringify(key) + ", input);"), key + " request missing");
  }
});

test("api-client-drift is registered as a standalone offline aggregate gate", async () => {
  const { GATES } = await import("./check-all.mjs");
  assert.deepEqual(GATES.find(([name]) => name === "api-client-drift"),
    ["api-client-drift", ["node", "scripts/gen-api-client.mjs", "--check"]]);
});


test("standalone drift check detects both output edits and OpenAPI edits; write restores exact bytes", () => {
  // Temporary synthetic workspace; no modifications to the actual document/client.
  const fixture = { synthetic: true, source: readFileSync("docs/openapi.json", "utf8") };
  const cwd = mkdtempSync(resolve(tmpdir(), "bark-api-client-synthetic-"));
  try {
    const generator = resolve("scripts/gen-api-client.mjs");
    const invoke = mode => spawnSync(process.execPath, [generator, mode], { cwd, encoding: "utf8" });
    const sourcePath = resolve(cwd, "docs/openapi.json");
    const outputPath = resolve(cwd, "packages/api-client/src/generated.ts");
    mkdirSync(resolve(cwd, "docs"));
    mkdirSync(resolve(cwd, "packages/api-client/src"), { recursive: true });
    writeFileSync(sourcePath, fixture.source);
    const missing = invoke("--check");
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /is stale/);
    assert.equal(invoke("--write").status, 0);
    assert.equal(invoke("--check").status, 0);
    const baseline = readFileSync(outputPath, "utf8");
    assert.equal(baseline, renderClient(JSON.parse(fixture.source)));

    const altered = baseline + "// synthetic local edit\n";
    writeFileSync(outputPath, altered);
    const stale = invoke("--check");
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /is stale/);
    assert.equal(readFileSync(outputPath, "utf8"), altered, "check must not repair drift");
    assert.equal(invoke("--write").status, 0);
    assert.equal(readFileSync(outputPath, "utf8"), baseline);

    // A schema-only change must change generated types even without a build,
    // route registry, or Git metadata in this temporary workspace.
    const document = JSON.parse(fixture.source);
    document.components.schemas.SyntheticExample = { type: "string", enum: ["synthetic"] };
    writeFileSync(sourcePath, JSON.stringify(document));
    assert.equal(invoke("--check").status, 1);
    assert.equal(readFileSync(outputPath, "utf8"), baseline);
    assert.equal(invoke("--write").status, 0);
    assert.match(readFileSync(outputPath, "utf8"), /export type SyntheticExample = "synthetic";/);
    assert.equal(invoke("--check").status, 0);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("generator fails closed on missing reads, duplicate names and newly enabled forwarding", () => {
  const doc = JSON.parse(readFileSync("docs/openapi.json", "utf8"));
  const copy = () => structuredClone(doc);
  const omitted = copy();
  omitted.paths["/health"].get["x-client"] = "excluded";
  assert.throws(() => renderClient(omitted), /GET not available/);
  const duplicate = copy();
  duplicate.paths["/metrics"].get.operationId = duplicate.paths["/health"].get.operationId;
  assert.throws(() => renderClient(duplicate), /duplicate read operationId/);
  const effect = copy();
  effect.paths["/orders"].post["x-client"] = "read-draft";
  assert.throws(() => renderClient(effect), /unsupported forwarding policy/);
});
