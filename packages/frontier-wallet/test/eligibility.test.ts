import assert from "node:assert/strict";
import test from "node:test";
import { rehearse } from "../src/gate.js";
import { scenario } from "./scenario.synthetic.js";

test("missing and revoked F14 policy stop each wallet exposure", async t => {
  for (const stage of ["missing", "handoff", "simulation", "dispatch"] as const) {
    const s = scenario();
    t.after(s.clean);
    if (stage === "missing") delete s.host.eligibility;
    else s.host.eligibility = { evaluate: (_, next) => next === stage ? "deny" : "permit" };
    await assert.rejects(rehearse(s.host, s.store, s.unsigned),
      stage === "missing" ? /matrix-unapproved/ : /eligibility-denied/);
    assert.equal(s.state.signs, Number(stage === "simulation" || stage === "dispatch"));
    assert.equal(s.state.simulations, Number(stage === "dispatch"));
    assert.equal(s.state.dispatches, 0);
  }
});
