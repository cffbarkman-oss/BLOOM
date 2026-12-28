import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateTransitionGuard } from "../src/index.js";
import type { LifecycleEventType, LifecycleState } from "../src/index.js";
import { runLifecycleProperties } from "../src/harness.js";
import type {
  LifecycleHarnessCommand, LifecycleHarnessFactory, LifecycleHarnessObservation,
} from "../src/harness.js";
import { syntheticEvent } from "./fixtures/event.synthetic.js";

const seed = 104729;

const noChange: LifecycleHarnessObservation = Object.freeze({
  newlyAdmittedEffect: false,
  newlyGraduated: false,
  protectedPrincipalReleased: 0n,
});

// These are valid candidate edges, rather than deliberately illegal transitions
// which would deny before exercising the relevant named guards.
const edges = {
  attempt: ["graduation-pending", "migration-started"],
  reconciliation: ["migrating", "reconciliation-required"],
  graduate: ["migrating", "graduation-observed"],
  departure: ["migrating", "creator-departure-recorded"],
} as const satisfies Record<LifecycleHarnessCommand["kind"], readonly [LifecycleState, LifecycleEventType]>;

function guardedAdapter(seen: LifecycleHarnessCommand[]): LifecycleHarnessFactory {
  return fixture => ({
    observe(input) {
      const [state, eventType] = edges[input.kind];
      const base = syntheticEvent(eventType, JSON.stringify(input));
      const event = {
        ...base,
        synthetic: fixture.synthetic,
        launchId: input.launchId,
        step: {
          ...base.step,
          stepId: input.attemptId,
        },
      };
      seen.push(structuredClone(input));
      const decision = evaluateTransitionGuard(state, event);
      assert.deepEqual(decision, { allowed: false, reason: "TODO(frontier: F4)" });
      // Scaffold denial did not transition or emit any economic effect.
      return noChange;
    },
  });
}

function detects(impl: LifecycleHarnessFactory, property: string): void {
  assert.throws(() => runLifecycleProperties(impl, seed), error => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /seed: 104729/);
    assert.match(error.message, /lifecycle fixed trace|Counterexample:/);
    assert.ok(error.cause instanceof Error);
    assert.match(error.cause.message, new RegExp("lifecycle property \\[" + property + "\\]"));
    return true;
  });
}

test("model harness exercises all-deny lifecycle guards for every command kind", () => {
  const seen: LifecycleHarnessCommand[] = [];
  runLifecycleProperties(guardedAdapter(seen), seed);
  assert.deepEqual([...new Set(seen.map(input => input.kind))].sort(), Object.keys(edges).sort());
  assert.ok(seen.some(input => input.kind === "attempt" && input.actor === "synthetic-worker-b"));
  assert.ok(seen.length > 100);
});

test("model harness detects a new effect on an unresolved shared resource", () => {
  detects(() => ({
    observe(input) {
      return { ...noChange, newlyAdmittedEffect: input.kind === "attempt" };
    },
  }), "no-second-effect");
});

test("model harness detects another effect after an independent admission remains unresolved", () => {
  // Scripted wrong double: grants on the otherwise independent launch/source,
  // even when it granted the first attempt already.
  detects(() => ({
    observe(input) {
      return {
        ...noChange,
        newlyAdmittedEffect: input.kind === "attempt" &&
          input.launchId === "synthetic-launch-b" && input.conflictDomain === "synthetic-source-b",
      };
    },
  }), "no-second-effect");
});

test("model harness detects premature graduation despite missing or mismatched reconciliation", () => {
  detects(() => ({
    observe(input) {
      return { ...noChange, newlyGraduated: input.kind === "graduate" };
    },
  }), "graduation-reconciliation");
  detects(() => {
    let sawMismatch = false;
    return {
      observe(input) {
        if (input.kind === "reconciliation" && input.verdict === "mismatched") sawMismatch = true;
        return { ...noChange, newlyGraduated: input.kind === "graduate" && sawMismatch };
      },
    };
  }, "graduation-reconciliation");
});

test("model harness detects treating another attempt's matching receipt as graduation proof", () => {
  detects(() => {
    let sawMatch = false;
    return {
      observe(input) {
        if (input.kind === "reconciliation" && input.verdict === "matched") sawMatch = true;
        return {
          ...noChange, newlyGraduated: input.kind === "graduate" && sawMatch,
          newlyAdmittedEffect: input.kind === "attempt" && input.launchId === "synthetic-launch-b" &&
            input.conflictDomain === "synthetic-source-b" && input.attemptId === "synthetic-attempt-b" &&
            input.actor === "synthetic-worker-a",
        };
      },
    };
  }, "graduation-reconciliation");
});

test("model harness detects treating another step in the same launch as reconciled", () => {
  detects(() => {
    let sawLaunchMatch = false;
    return {
      observe(input) {
        if (input.kind === "reconciliation" && input.verdict === "matched" &&
          input.launchId === "synthetic-launch-a") sawLaunchMatch = true;
        return {
          ...noChange,
          newlyGraduated: input.kind === "graduate" && input.launchId === "synthetic-launch-a" && sawLaunchMatch,
        };
      },
    };
  }, "graduation-reconciliation");
});

test("model harness detects abandonment releasing protected principal", () => {
  detects(fixture => ({
    observe(input) {
      return {
        ...noChange,
        protectedPrincipalReleased: input.kind === "departure" ? fixture.protectedPrincipalUnits : 0n,
      };
    },
  }), "departure-principal");
});

test("model harness detects delayed principal release after creator departure", () => {
  detects(fixture => {
    let departureSeen = false;
    return {
      observe(input) {
        if (input.kind === "departure") departureSeen = true;
        return {
          ...noChange,
          protectedPrincipalReleased: departureSeen && input.kind === "reconciliation" ?
            fixture.protectedPrincipalUnits : 0n,
        };
      },
    };
  }, "departure-principal");
});

test("model harness rejects missing observation data rather than assuming a safe outcome", () => {
  detects(() => ({
    observe() { return {} as LifecycleHarnessObservation; },
  }), "observation");
});

test("model harness is deterministic for a seed and rejects invalid seeds", () => {
  const first: LifecycleHarnessCommand[] = [];
  const second: LifecycleHarnessCommand[] = [];
  const different: LifecycleHarnessCommand[] = [];
  runLifecycleProperties(guardedAdapter(first), seed);
  runLifecycleProperties(guardedAdapter(second), seed);
  runLifecycleProperties(guardedAdapter(different), seed + 1);
  assert.deepEqual(first, second);
  assert.notDeepEqual(first, different);
  assert.throws(() => runLifecycleProperties(guardedAdapter([]), NaN), /integer seed required/);
});

// CLAUDE-money-ledger-011: no empty todo test here. runLifecycleProperties runs against real
// F4 journal sessions (frontier-reconcile) on every recorded seed in
// scripts/frontier-reconcile-kit.synthetic.mjs, run by
// packages/frontier-reconcile/test/kits.synthetic.test.ts, which npm test runs; this folder
// may not import that package (frontier-boundary gate). Only admissions are measured there,
// including a matched attempt that either worker submits again. newlyGraduated comes from
// observeGraduation, which always denies without F6/F7 evidence, and protectedPrincipalReleased
// is a hardcoded 0n. So graduation-reconciliation and single-graduation never fire, and
// neither departure-principal nor protected-principal can fail. The departure rule keeps its own
// renamed todo in ./table.test.ts (F4-QUALIFICATION no-principal-release).
