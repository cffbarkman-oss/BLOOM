/**
 * The candidate graph cannot be changed at runtime, a missing event is denied, and a timing lookup
 * applies the duration rule of parseLifecyclePolicy to a configuration that skipped it.
 *
 * Offline and synthetic. This file does not repeat the graph itself. The hand-written worksheet of
 * reconciliation-transition-guard-invariants.synthetic.test.ts checks the edges. The columns are all
 * compared with docs/lifecycle.md in doc.test.ts.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  LIFECYCLE_EVENT_TYPES, LIFECYCLE_STATES, LifecyclePolicyError, TRANSITION_TABLE,
  canTransition, evaluateTransitionGuard, parseLifecyclePolicy, providerTimingPolicy,
} from "../src/index.js";
import type { GuardName, LifecycleEvent, LifecyclePolicyConfig, LifecycleState } from "../src/index.js";
import { SYNTHETIC_EVIDENCE, syntheticEvent } from "./fixtures/event.synthetic.js";

// ---------------------------------------------------------------------------------------------------------
// Frozen table

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

// Compile-only: never called. The build fails if freezing widens a literal or makes the table writable.
function tableContracts(): void {
  const names: Same<GuardName,
    | "validateDraft" | "beginFunding" | "observePublication" | "observeCurveTrading" | "observeGraduationPending"
    | "beginMigration" | "observeGraduation" | "observeDirectPool" | "recordIncomplete" | "requireReconciliation"
    | "recordCreatorDeparture" | "recordFailure"> = true;
  const size: Same<typeof TRANSITION_TABLE["length"], 41> = true;
  const first: Same<typeof TRANSITION_TABLE[0]["evidenceRequirement"], readonly ["draft-validation", "provider-policy"]> = true;
  // @ts-expect-error a row is read-only
  TRANSITION_TABLE[0].to = "validated";
  // @ts-expect-error the table has no mutating methods
  TRANSITION_TABLE.push();
  void [names, size, first];
}
void tableContracts;

/** Every object below `root` and `root` itself, each with its path. */
function objectsOf(root: unknown, path = "table"): [path: string, value: object][] {
  if (typeof root !== "object" || root === null) return [];
  return [[path, root], ...Object.entries(root).flatMap(([key, child]) => objectsOf(child, path + "." + key))];
}

/** The answer for every state/event pair, so no single changed pair goes unnoticed. */
const membership = (): string[] => LIFECYCLE_STATES.flatMap(state =>
  LIFECYCLE_EVENT_TYPES.filter(type => canTransition(state, type)).map(type => state + "/" + type));

const GRAPH = structuredClone(TRANSITION_TABLE);
const MEMBERS = membership();

test("the table, all rows and all lists are frozen, and no two rows share a list", () => {
  const found = objectsOf(TRANSITION_TABLE);
  // One table, 41 rows and two lists in each row.
  assert.equal(found.length, 1 + 41 + 2 * 41);
  assert.equal(new Set(found.map(([, value]) => value)).size, found.length);
  assert.deepEqual(found.filter(([, value]) => !Object.isFrozen(value)).map(([path]) => path), []);
});

test("no write reaches the table, a row or a list, so membership cannot change", () => {
  assert.equal(MEMBERS.length, 41);
  const rows = TRANSITION_TABLE as unknown as Record<string, unknown>[];
  const [row] = rows;
  const evidence = row.evidenceRequirement as unknown[];
  const actions = row.permittedNextActions as unknown[];
  const shortcut = { ...row, event: "graduation-observed", to: "graduated", guard: "observeGraduation" };
  const writes: readonly (readonly [string, () => unknown])[] = [
    ["append a row", () => rows.push(shortcut)],
    ["prepend a row", () => rows.unshift(shortcut)],
    ["replace a row", () => { rows[0] = shortcut; }],
    ["drop the last row", () => rows.pop()],
    ["splice out a row", () => rows.splice(0, 1)],
    ["empty the table", () => { rows.length = 0; }],
    ["reorder the rows", () => rows.reverse()],
    ["shadow the lookup method", () => Object.defineProperty(rows, "find", { value: () => shortcut })],
    ["swap the table prototype", () => Object.setPrototypeOf(rows, { find: () => shortcut })],
    ["redirect a row", () => { row.to = "graduated"; }],
    ["relabel a row", () => { row.event = "graduation-observed"; }],
    ["swap a guard", () => { row.guard = "observeGraduation"; }],
    ["drop a guard", () => { delete row.guard; }],
    ["add a claim to a row", () => { row.allowed = true; }],
    ["replace the evidence list", () => { row.evidenceRequirement = []; }],
    ["drop an evidence requirement", () => evidence.pop()],
    ["change an evidence requirement", () => { evidence[0] = "in-transit"; }],
    ["empty the evidence list", () => { evidence.length = 0; }],
    ["add a review action", () => actions.push("synthetic-release-principal")],
  ];
  for (const [label, write] of writes) {
    assert.throws(write, TypeError, label);
    assert.deepEqual(TRANSITION_TABLE, GRAPH, label);
    assert.deepEqual(membership(), MEMBERS, label);
  }
});

// ---------------------------------------------------------------------------------------------------------
// Missing event

test("a null or undefined event is outside the graph and gets the illegal-transition denial", () => {
  const illegal = { allowed: false, reason: "illegal transition" };
  const states: readonly unknown[] = [...LIFECYCLE_STATES, "synthetic-state", undefined, null];
  for (const state of states as readonly LifecycleState[]) {
    for (const missing of [undefined, null]) {
      const label = String(state) + " with " + String(missing);
      const event = missing as unknown as LifecycleEvent;
      assert.equal(canTransition(state, event), false, label);
      const denial = evaluateTransitionGuard(state, event);
      assert.deepEqual(denial, illegal, label);
      // The caller owns its denial. Changing it must not open the next one.
      Object.assign(denial, { allowed: true });
      assert.deepEqual(evaluateTransitionGuard(state, event), illegal, label);
    }
  }
  // A real event from the same state is still answered by its guard, not by the graph.
  assert.equal(canTransition("draft", syntheticEvent("validation-recorded")), true);
  assert.notEqual(evaluateTransitionGuard("draft", syntheticEvent("validation-recorded")).reason, illegal.reason);
});

// ---------------------------------------------------------------------------------------------------------
// Timing lookup

const observed = (value: unknown): object => ({ status: "observed", value, evidence: SYNTHETIC_EVIDENCE });
const PROVIDERS = ["synthetic-first", "synthetic-second"] as const;
const FIELDS = ["migrationWindowMs", "first step", "last step"] as const;

/** Two providers with valid timing, except for one duration of one of them. Never parsed here. */
function configured(target: string, field: typeof FIELDS[number], duration: unknown): LifecyclePolicyConfig {
  const pick = (providerId: string, name: typeof FIELDS[number], usual: unknown): unknown =>
    providerId === target && name === field ? duration : usual;
  return {
    synthetic: true,
    providerPolicies: observed(PROVIDERS.map(providerId => ({
      providerId,
      policyVersion: "synthetic-1",
      timeouts: observed([
        { step: "funding", durationMs: pick(providerId, "first step", observed(1)) },
        { step: "migration", durationMs: pick(providerId, "last step", observed(2)) },
      ]),
      migrationWindowMs: pick(providerId, "migrationWindowMs", observed(3)),
    }))),
  } as unknown as LifecyclePolicyConfig;
}

test("a lookup refuses every duration that the parser refuses, whichever provider it is for", () => {
  const impossible: readonly unknown[] = [
    -1, -5, Number.MIN_SAFE_INTEGER, -Number.MIN_VALUE, Number.MIN_VALUE, 0.5, 1.5, 2 ** 53, 1e21, Number.MAX_VALUE,
    NaN, Infinity, -Infinity, "5", "", 5n, true, null, undefined, [5], {}, Object(5),
  ];
  for (const target of PROVIDERS) for (const field of FIELDS) for (const value of impossible) {
    const config = configured(target, field, observed(value));
    const label = [target, field, typeof value, String(value)].join(" / ");
    // The whole configuration is refused, so an unaffected or unlisted provider gets no answer.
    for (const read of [
      () => parseLifecyclePolicy(config),
      ...[...PROVIDERS, "synthetic-unlisted"].map(id => () => providerTimingPolicy(config, id)),
    ]) {
      assert.throws(read, error => {
        assert.ok(error instanceof LifecyclePolicyError, label);
        assert.equal(error.message, "invalid lifecycle policy configuration", label);
        assert.ok(error.cause instanceof LifecyclePolicyError, label);
        assert.equal(error.cause.message, "expected integer milliseconds", label);
        return true;
      }, label);
    }
  }
});

test("a lookup returns every valid or missing duration exactly as configured", () => {
  const accepted: readonly object[] = [
    ...[0, 1, 86_400_000, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER].map(observed),
    // Missing stays missing. It never becomes zero.
    { status: "unknown" }, { status: "unavailable", reason: "synthetic missing duration" },
  ];
  for (const target of PROVIDERS) for (const field of FIELDS) for (const duration of accepted) {
    const config = configured(target, field, duration);
    const before = structuredClone(config);
    for (const providerId of PROVIDERS) {
      const own = providerId === target;
      assert.deepEqual(providerTimingPolicy(config, providerId), observed({
        providerId,
        policyVersion: "synthetic-1",
        timeouts: observed([
          { step: "funding", durationMs: own && field === "first step" ? duration : observed(1) },
          { step: "migration", durationMs: own && field === "last step" ? duration : observed(2) },
        ]),
        migrationWindowMs: own && field === "migrationWindowMs" ? duration : observed(3),
      }), [target, field, JSON.stringify(duration), providerId].join(" / "));
    }
    assert.deepEqual(config, before);
  }
});
