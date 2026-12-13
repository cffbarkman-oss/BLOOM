import assert from "node:assert/strict";
import { test } from "node:test";
import { classifySimulation } from "../src/honeypot.js";

test("AUD-043 incomplete simulation results have unknown sellability", () => {
  const fixture = { synthetic: true, profile: "test", value: { logs: [] } };
  assert.equal(classifySimulation(fixture).verdict, "unknown");
  // M1: a success whose logs show no program run is a partial reply, not a run.
  assert.equal(classifySimulation({ ...fixture, value: { ...fixture.value, err: null } }).verdict, "unknown");
  assert.equal(classifySimulation({ ...fixture, value: { err: null } }).verdict, "unknown");
  // Q28 A: a run gets no sellability or honeypot verdict until proceeds are checked.
  const ran = classifySimulation({ ...fixture, value: { err: null, logs: ["Program 11111111111111111111111111111111 invoke [1]", "Program 11111111111111111111111111111111 success"] } });
  assert.deepEqual([ran.verdict, ran.sellable, ran.honeypot, ran.reasons],
    ["ran-proceeds-unchecked", false, null, ["the sell ran in simulation at an unknown slot; proceeds not checked"]]);
});
