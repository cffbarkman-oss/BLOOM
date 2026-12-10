import assert from "node:assert/strict";
import test from "node:test";
import { emptyJournal, step } from "../src/f4-reconcile.js";

test("F4 §4.4 an empty synthetic journal never reports an effect", () => {
  assert.deepEqual(step(emptyJournal(), { kind: "restart" }).state.attempts, []);
});

import { expectedF4Trace, f4TraceVectors, evaluateF4TraceVector } from "../src/f4-traces.synthetic.js";
import { trace } from "../src/f4-reconcile.js";

for (const vector of f4TraceVectors) {
  test(`F4 independent journal witness ${vector.id}`, () => {
    assert.equal(vector.synthetic, true);
    const evaluated = trace(vector.input);
    assert.equal(evaluated.length, vector.input.length);
    const prefixes = evaluated.map(({ state, decision }) => ({
      decision,
      attempts: state.attempts.map(a => ({
        attempt: a.plan.attempt, phase: a.phase, resolution: a.resolution, everExposed: a.everExposed,
        hold: a.hold, posted: a.posted, posting: a.posting, facts: a.facts.map(w => w.id),
      })),
      consumedMilestones: state.consumedMilestones,
      frozenResources: state.frozenResources,
      revokedResources: state.revokedResources,
      intact: state.intact,
    }));
    assert.deepEqual(prefixes, expectedF4Trace[vector.id]);
    // Every durable intent retains the literal original expected record.
    for (const { state } of evaluated) {
      for (const attempt of state.attempts) {
        const command = vector.input.find((x, index) => x.kind === "reserve" && x.attempt === attempt.plan.attempt &&
          expectedF4Trace[vector.id][index].decision === "reserved");
        assert.ok(command?.kind === "reserve");
        assert.deepEqual(attempt.plan, { ...command, resources: [...command.resources].sort() });
        assert.equal(attempt.posted, attempt.posting?.gross ?? null);
        for (const witness of attempt.facts) {
          assert.ok(vector.input.some(command => command.kind === "observe" && command.attempt === attempt.plan.attempt &&
            command.id === witness.id && assertableSame(command.fact, witness.fact)));
        }
      }
    }
    const replay = evaluateF4TraceVector(vector.input);
    // §4.2 / §4.4 immutable reviewed record survives terminal hold disposition.
    for (const [index, snapshot] of replay.entries()) {
      for (const attempt of snapshot.attempts) {
        assert.equal(attempt.reservedHold, evaluated[index].state.attempts.find(a => a.plan.attempt === attempt.attempt)?.plan.hold);
      }
    }
    assert.deepEqual(replay, evaluateF4TraceVector(structuredClone(vector.input)));
  });
}

function assertableSame(a: unknown, b: unknown): boolean {
  try { assert.deepEqual(a, b); return true; } catch { return false; }
}

test("F4 fixed trace prefixes have matching independent literal expectations", () => {
  assert.deepEqual(f4TraceVectors.map(v => v.id).sort(), Object.keys(expectedF4Trace).sort());
  assert.ok(f4TraceVectors.every(v => expectedF4Trace[v.id].length === v.input.length));
});
