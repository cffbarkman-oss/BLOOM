import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { schemaProblems, type Schema } from "../src/index.js";

const root = new URL("../../../../docs/fixtures/r2/", import.meta.url);
const document = JSON.parse(readFileSync(new URL("../../../../docs/openapi.json", import.meta.url), "utf8")) as {
  paths: Record<string, { get: { responses: Record<string, { content: Record<string, { schema: Schema }> }> } }>;
  components: { schemas: Record<string, Schema> };
};
const routes = ["marketplace", "terminal/{projectId}", "intelligence/{projectId}", "watchlist",
  "community/{projectId}", "profile/{principalId}", "moderation", "paper/account", "paper/trade",
  "listing-ops/{projectId}", "embed/{projectId}"];
const requiredStates = ["loading", "empty", "partial", "stale", "blocked", "error", "frontier-pending"];
test("R2 synthetic states match generated response contracts", () => {
  const required = new Set<string>();
  for (const [index, path] of routes.entries()) {
    const screen = "R2-" + String(index + 1).padStart(2, "0");
    const schema = document.paths["/v1/views/r2/" + path]!.get.responses["200"]!.content["application/json"]!.schema;
    for (const state of requiredStates) {
      const name = screen.toLowerCase() + "." + state + ".synthetic.json";
      required.add(name);
      const value = JSON.parse(readFileSync(new URL(name, root), "utf8"));
      assert.equal(value.synthetic, true, name);
      assert.equal(value.screen, screen, name);
      assert.equal(value.state, state, name);
      assert.equal(value.action, "blocked", name);
      assert.equal(value.freshness, state === "stale" ? "stale" : "not-established", name);
      assert.deepEqual(schemaProblems(schema, value, document.components.schemas), [], name);
      assert.notEqual(schemaProblems(schema, { ...value, action: "enabled" }, document.components.schemas).length, 0);
      if (index === 7 || index === 8) {
        assert.equal(value.mode, "paper");
        assert.equal(value.data.simulator, "ReferenceSimulator");
        assert.equal(value.data.model, "reference-naive");
      }
    }
  }
  for (const name of readdirSync(root)) {
    if (required.has(name)) continue;
    // Additional observed fixtures must also match their screen contract.
    assert.match(name, /^r2-(?:0[1-9]|1[01])\.observed\.synthetic\.json$/);
    const value = JSON.parse(readFileSync(new URL(name, root), "utf8"));
    const index = Number(name.slice(3, 5)) - 1;
    assert.equal(value.screen, "R2-" + name.slice(3, 5));
    assert.equal(value.synthetic, true);
    assert.equal(value.state, "observed");
    assert.equal(value.action, "blocked");
    const schema = document.paths["/v1/views/r2/" + routes[index]]!.get.responses["200"]!.content["application/json"]!.schema;
    assert.deepEqual(schemaProblems(schema, value, document.components.schemas), [], name);
  }
});
