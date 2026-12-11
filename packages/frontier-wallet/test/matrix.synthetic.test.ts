import assert from "node:assert/strict";
import test from "node:test";
import { rehearse } from "../src/gate.js";
import { scenario } from "./scenario.synthetic.js";

test("each wallet stage independently needs a loaded Sol 60 row", async t => {
  for (const stage of ["handoff", "verified", "simulation", "dispatch"] as const) {
    const s = scenario();
    t.after(s.clean);
    const matrix = s.host.matrix!;
    s.host.matrix = (hook, scope) => hook === "wallet-" + stage ? undefined : matrix(hook, scope);
    await assert.rejects(rehearse(s.host, s.store, s.unsigned), /matrix-unapproved/);
    assert.deepEqual([s.state.signs, s.state.simulations, s.state.dispatches],
      [Number(stage !== "handoff"), Number(stage === "dispatch"), 0]);
  }
});
