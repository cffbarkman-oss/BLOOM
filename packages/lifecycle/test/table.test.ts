import assert from "node:assert/strict";
import test from "node:test";
import { isFrontierPending } from "@bark/frontier";
import {
  EVIDENCE_PURPOSES, GUARDS, LIFECYCLE_EVENT_TYPES, LIFECYCLE_STATES,
  REVIEW_ACTIONS, TERMINAL_STATES, TRANSITION_TABLE,
  canTransition, evaluateTransitionGuard, NotImplementedError, reconcile,
} from "../src/index.js";
import type {
  LifecycleEvent, LifecycleState, LifecycleTransition, ReconciliationInput,
} from "../src/index.js";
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
      allowed: false, reason: "TODO(frontier: F4)",
    });
  }
  assert.deepEqual(evaluateTransitionGuard("draft", syntheticEvent("graduation-observed")), {
    allowed: false, reason: "illegal transition",
  });
});

test("candidate progression follows the curve path or the funded direct path, with no shortcuts", () => {
  // Independent of the table: pin the documented progression, not just lookup parity.
  const expected = [
    ["draft", "validation-recorded", "validated"],
    ["validated", "funding-started", "funding"],
    ["funding", "publication-observed", "published"],
    ["published", "curve-trading-observed", "curve-trading"],
    ["curve-trading", "graduation-pending-observed", "graduation-pending"],
    ["graduation-pending", "migration-started", "migrating"],
    ["migrating", "graduation-observed", "graduated"],
    ["funding", "direct-pool-observed", "direct-pool-created"],
  ];
  const progressionEvents = new Set(expected.map(([, event]) => event));
  assert.deepEqual(
    table.filter(row => progressionEvents.has(row.event)).map(row => [row.from, row.event, row.to]).sort(),
    expected.sort(),
  );
  assert.deepEqual([...terminal].sort(), ["abandoned", "direct-pool-created", "failed", "graduated"]);
});

test("unresolved states have only review or terminal candidate transitions, not progression", () => {
  for (const [state, reviewEvent, reviewState] of [
    ["incomplete", "reconciliation-required", "awaiting-reconciliation"],
    ["awaiting-reconciliation", "incomplete-recorded", "incomplete"],
  ] as const) {
    assert.deepEqual(
      table.filter(row => row.from === state).map(row => [row.event, row.to]).sort(),
      [["creator-departure-recorded", "abandoned"], ["failure-recorded", "failed"], [reviewEvent, reviewState]].sort(),
      state,
    );
  }
});

test("completion, incomplete, failure and departure candidates retain their documented evidence requirements", () => {
  const requirements = {
    "graduation-observed": ["net-reserves", "final-fill", "protected-successor-liquidity", "reconciliation"],
    "direct-pool-observed": ["funded-pool", "destination-spendability", "reconciliation"],
    "creator-departure-recorded": ["creator-departure", "incomplete-stage", "ownership", "protected-principal"],
    "incomplete-recorded": ["incomplete-stage", "ownership", "reconciliation"],
    "failure-recorded": ["failure", "incomplete-stage", "ownership"],
  } as const;
  for (const [event, required] of Object.entries(requirements)) {
    const candidates = table.filter(row => row.event === event);
    assert.ok(candidates.length > 0, event);
    for (const row of candidates) {
      for (const purpose of required) assert.ok(row.evidenceRequirement.includes(purpose), row.from + "/" + event + "/" + purpose);
    }
  }
});

test("candidate next actions always include record and evidence inspection and remain review-only", () => {
  const reviewOnly = ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"];
  assert.deepEqual([...REVIEW_ACTIONS].sort(), reviewOnly.slice().sort());
  for (const row of table) {
    assert.ok(row.permittedNextActions.includes("inspect-record"));
    assert.ok(row.permittedNextActions.includes("inspect-evidence"));
    assert.equal(new Set(row.permittedNextActions).size, row.permittedNextActions.length);
    if (row.to === "incomplete" || row.to === "awaiting-reconciliation") {
      assert.ok(row.permittedNextActions.includes("review-recovery"));
      assert.ok(row.permittedNextActions.includes("request-reconciliation"));
    }
  }
});

test("guard denials cover every state/event pair with unknown observations or all evidence labels", () => {
  for (const state of LIFECYCLE_STATES) {
    for (const type of LIFECYCLE_EVENT_TYPES) {
      const base = syntheticEvent(type);
      const unknown = { status: "unknown" } as const;
      const missing: LifecycleEvent = {
        ...base,
        evidenceRefs: [],
        step: {
          stepId: base.step.stepId,
          actualStage: unknown, confirmation: unknown, finality: unknown,
          ownership: unknown, amountsSpent: unknown, unusedReserves: unknown,
          receipts: { sourceDebit: unknown, inTransit: unknown, destinationSpendability: unknown },
          permittedNextActions: unknown,
        },
      };
      const labelled: LifecycleEvent = {
        ...base,
        evidenceRefs: EVIDENCE_PURPOSES.map(purpose => ({ ...SYNTHETIC_EVIDENCE, purpose })),
      };
      const candidate = table.some(row => row.from === state && row.event === type);
      for (const event of [missing, labelled]) {
        assert.deepEqual(
          evaluateTransitionGuard(state, event),
          { allowed: false, reason: candidate ? "TODO(frontier: F4)" : "illegal transition" },
          state + "/" + type,
        );
      }
    }
  }
});

test("reconcile is unimplemented even for supplied equal-looking amounts", () => {
  const observed = { status: "observed", value: SYNTHETIC_AMOUNT, evidence: SYNTHETIC_EVIDENCE } as const;
  assert.throws(() => reconcile({
    launchId: "synthetic-launch", stepId: "synthetic-step", expected: observed, observed,
  }), error => {
    assert.ok(error instanceof NotImplementedError);
    assert.ok(isFrontierPending(error));
    assert.equal(error.name, "NotImplementedError");
    assert.equal(error.message, "TODO(frontier: F4)");
    assert.equal(error.item, "F4");
    assert.equal(error.site, "@bark/lifecycle.reconcile");
    assert.equal(error.question, "Q01");
    return true;
  });
});

test("reconcile stays fail-closed for every pair of missing and supplied amount evidence cases", () => {
  const cases: readonly ReconciliationInput["expected"][] = [
    { status: "unknown" },
    { status: "unavailable", reason: "synthetic amount unavailable" },
    { status: "observed", value: { ...SYNTHETIC_AMOUNT, units: 0n }, evidence: SYNTHETIC_EVIDENCE },
    { status: "observed", value: { ...SYNTHETIC_AMOUNT, units: -1n }, evidence: SYNTHETIC_EVIDENCE },
    { status: "observed", value: SYNTHETIC_AMOUNT, evidence: SYNTHETIC_EVIDENCE },
    {
      status: "observed",
      value: {
        asset: { kind: "chainAsset", chain: "simulation", assetId: "synthetic-other-asset", decimals: 6 },
        units: SYNTHETIC_AMOUNT.units,
      },
      evidence: SYNTHETIC_EVIDENCE,
    },
  ];
  for (const expected of cases) {
    for (const observed of cases) {
      const input: ReconciliationInput = {
        launchId: "synthetic-launch", stepId: "synthetic-step", expected, observed,
      };
      const before = structuredClone(input);
      assert.throws(() => reconcile(input), { name: "NotImplementedError", message: "TODO(frontier: F4)" });
      assert.deepEqual(input, before);
    }
  }
});

// CLAUDE-money-ledger-011: three of the four lifecycle rules are not empty todo tests here. This
// recon folder may not import @bark/frontier-reconcile (frontier-boundary gate). Three rules have
// direct tests against the F4 synthetic model in that package, which npm test runs:
// - no second effect while unreconciled: runLifecycleProperties (no-second-effect) in
//   scripts/frontier-reconcile-kit.synthetic.mjs, run by
//   packages/frontier-reconcile/test/kits.synthetic.test.ts, measures each admission on real F4
//   journal sessions (journal.reserve); plus the shared-funds race and
//   restart-at-every-effect-boundary tests in store-schedules.synthetic.test.ts. Admission is the
//   only measured answer there: newlyGraduated comes from observeGraduation, which always denies,
//   and protectedPrincipalReleased is a hardcoded 0n, so graduation-reconciliation never fires
//   and departure-principal cannot fail in that composition.
// - graduation only after its proofs, and the direct path: guard-matrix.synthetic.test.ts denies
//   observeGraduation and observeDirectPool without native F6/F7 evidence ("every state, guard
//   and candidate path matches the independent lifecycle worksheet") and denies
//   graduation-pending without its fill.finalized and fill.netReserve proof leaves ("missing
//   proof leaves deny admissible transitions"); the kit run also passes unproven-graduation and
//   unproven-direct-pool.
// The positive conjunctions (complete-graduation-conjunction, complete-direct-pool,
// no-principal-release, no-second-effect-on-unknown) stay vector-needed and are listed one by
// one in docs/frontier/F4-QUALIFICATION.json, which that kit run checks.
// Creator departure has no principal model in F4 (recordCreatorDeparture is allowed once
// authority is verified), so that rule keeps a todo renamed so it does not read as coverage.
test("no direct test yet: creator departure never releases protected principal (F4-QUALIFICATION no-principal-release)", { todo: "TODO(frontier: F4)" }, () => {});
