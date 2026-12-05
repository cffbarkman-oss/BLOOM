import assert from "node:assert/strict";
import { test } from "node:test";
import { classifySimulation } from "../src/honeypot.js";

test("AUD-043 incomplete simulation results have unknown sellability", () => {
  const fixture = { synthetic: true, profile: "test", value: { logs: [] } };
  assert.equal(classifySimulation(fixture).verdict, "unknown");
  assert.equal(classifySimulation({ ...fixture, value: { ...fixture.value, err: null } }).verdict, "sellable");
});
