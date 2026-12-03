import assert from "node:assert/strict";
import test from "node:test";
import {
  EVIDENCE_PURPOSES, GUARDS, LIFECYCLE_EVENT_TYPES, LIFECYCLE_STATES,
  REVIEW_ACTIONS, TERMINAL_STATES, TRANSITION_TABLE,
  canTransition, evaluateTransitionGuard, NotImplementedError, reconcile,
} from "../src/index.js";
import type { LifecycleState, LifecycleTransition } from "../src/index.js";
import { SYNTHETIC_AMOUNT, SYNTHETIC_EVIDENCE, syntheticEvent } from "./fixtures/event.synthetic.js";

const table: readonly LifecycleTransition[] = TRANSITION_TABLE;
const terminal: readonly LifecycleState[] = TERMINAL_STATES;

test("transition table uses known states, evidence, events, actions and registered guards", () => {
  const pairs = new Set<string>();
  for (const row of table) {
    assert.ok(LIFECYCLE_STATES.includes(row.from));
    assert.ok(LIFECYCLE_STATES.includes(row.to));
    assert.ok(LIFECYCLE_EVENT_TYPES.includes(row.event));
    assert.ok(Object.hasOwn(GUARDS, row.guard));
    assert.ok(row.evidenceRequirement.length > 0);
    for (const item of row.evidenceRequirement) assert.ok(EVIDENCE_PURPOSES.includes(item));
    for (const action of row.permittedNextActions) assert.ok(REVIEW_ACTIONS.includes(action));
    const pair = JSON.stringify([row.from, row.event]);
    assert.ok(!pairs.has(pair), "ambiguous state/event: " + pair);
    pairs.add(pair);
  }
  assert.deepEqual(new Set(table.map(row => row.event)), new Set(LIFECYCLE_EVENT_TYPES));
  assert.deepEqual(new Set(table.map(row => row.guard)), new Set(Object.keys(GUARDS)));
});

test("every lifecycle state is reachable from draft with no orphans or terminal departures", () => {
  const reached = new Set<LifecycleState>(["draft"]);
  for (const state of reached) {
    for (const row of table.filter(row => row.from === state)) reached.add(row.to);
  }
  assert.deepEqual(reached, new Set(LIFECYCLE_STATES));
  for (const state of LIFECYCLE_STATES) {
    assert.equal(table.some(row => row.from === state), !terminal.includes(state), state);
    assert.equal(table.some(row => row.to === state), state !== "draft", state);
  }
});

test("canTransition checks graph membership only; all other pairs are refused", () => {
  for (const state of LIFECYCLE_STATES) {
    for (const event of LIFECYCLE_EVENT_TYPES) {
      const member = table.some(row => row.from === state && row.event === event);
      assert.equal(canTransition(state, event), member, state + "/" + event);
      assert.equal(canTransition(state, syntheticEvent(event)), member);
    }
  }
  assert.equal(canTransition("draft", "graduation-observed"), false);
  assert.equal(canTransition("draft", "direct-pool-observed"), false);
  assert.equal(canTransition("awaiting-reconciliation", "funding-started"), false);
  assert.equal(canTransition("incomplete", "migration-started"), false);
  assert.equal(canTransition("validated", "funding-started"), true);
});

test("every candidate guard fails closed, regardless of graph membership", () => {
  for (const row of table) {
    assert.deepEqual(evaluateTransitionGuard(row.from, syntheticEvent(row.event)), {
      allowed: false, reason: "TODO(frontier)",
    });
  }
  assert.deepEqual(evaluateTransitionGuard("draft", syntheticEvent("graduation-observed")), {
    allowed: false, reason: "illegal transition",
  });
});

test("reconcile is unimplemented even for supplied equal-looking amounts", () => {
  const observed = { status: "observed", value: SYNTHETIC_AMOUNT, evidence: SYNTHETIC_EVIDENCE } as const;
  assert.throws(() => reconcile({
    launchId: "synthetic-launch", stepId: "synthetic-step", expected: observed, observed,
  }), { name: NotImplementedError.name, message: "TODO(frontier)" });
});

test("no second money-moving effect while a step is unreconciled", { todo: true }, () => {});
test("graduation completes only after reconciled net reserves, final fill and protected successor liquidity", { todo: true }, () => {});
test("creator departure never releases protected principal", { todo: true }, () => {});
test("direct path requires verified funded pool", { todo: true }, () => {});
