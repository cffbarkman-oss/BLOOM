/**
 * Direct contracts of guards.ts and events.ts.
 *
 * reconciliation-transition-guard-invariants.synthetic.test.ts pins today's pending F4 marker. The denial
 * checks here never name that marker. A missing proof, a foreign event or a wrong state must still be
 * denied once a reviewed F4 policy replaces the stubs. All names below are written by hand, so a
 * removed, renamed or added entry fails here.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  EVIDENCE_PURPOSES, GUARDS, InMemoryEventLog, LIFECYCLE_EVENT_TYPES, LIFECYCLE_STATES, LifecycleLogError,
  TERMINAL_STATES, TRANSITION_TABLE, deny,
} from "../src/index.js";
import type {
  EvidencePurpose, GuardContext, GuardDenial, GuardName, LifecycleEvent, LifecycleEventType, LifecycleGuard,
  LifecycleState, LifecycleStepRecord, LifecycleTransition,
} from "../src/index.js";
import { SYNTHETIC_EVIDENCE, SYNTHETIC_TIME, syntheticEvent } from "./fixtures/event.synthetic.js";

interface GuardCase {
  readonly event: LifecycleEventType;
  readonly from: LifecycleState;
  /** The proofs this guard must see. Leaving out any one of them is an unmet precondition. */
  readonly needs: readonly EvidencePurpose[];
}

/** One case per guard. The Record type fails the build if any guard is missing. */
const CASES: Readonly<Record<GuardName, GuardCase>> = {
  validateDraft: { event: "validation-recorded", from: "draft", needs: ["draft-validation", "provider-policy"] },
  beginFunding: {
    event: "funding-started", from: "validated", needs: ["funding-authorization", "reconciliation", "provider-policy"],
  },
  observePublication: {
    event: "publication-observed", from: "funding",
    needs: ["publication", "source-debit", "destination-spendability", "ownership", "reconciliation"],
  },
  observeCurveTrading: {
    event: "curve-trading-observed", from: "published", needs: ["curve-trading", "ownership", "reconciliation"],
  },
  observeGraduationPending: {
    event: "graduation-pending-observed", from: "curve-trading",
    needs: ["graduation-threshold", "final-fill", "net-reserves"],
  },
  beginMigration: {
    event: "migration-started", from: "graduation-pending",
    needs: ["provider-policy", "final-fill", "net-reserves", "reconciliation", "protected-principal"],
  },
  observeGraduation: {
    event: "graduation-observed", from: "migrating",
    needs: [
      "net-reserves", "final-fill", "protected-successor-liquidity", "reconciliation", "destination-spendability",
      "ownership",
    ],
  },
  observeDirectPool: {
    event: "direct-pool-observed", from: "funding",
    needs: ["funded-pool", "destination-spendability", "ownership", "reconciliation"],
  },
  recordIncomplete: {
    event: "incomplete-recorded", from: "migrating", needs: ["incomplete-stage", "ownership", "reconciliation"],
  },
  requireReconciliation: { event: "reconciliation-required", from: "funding", needs: ["reconciliation"] },
  recordCreatorDeparture: {
    event: "creator-departure-recorded", from: "curve-trading",
    needs: ["creator-departure", "incomplete-stage", "ownership", "protected-principal"],
  },
  recordFailure: { event: "failure-recorded", from: "funding", needs: ["failure", "incomplete-stage", "ownership"] },
};
const GUARD_CASES = Object.entries(CASES) as [GuardName, GuardCase][];

/** In schema order. These labels are stored in append-only logs, so renaming one orphans old records. */
const EVENT_TYPES: readonly LifecycleEventType[] = [
  "validation-recorded", "funding-started", "publication-observed", "curve-trading-observed",
  "graduation-pending-observed", "migration-started", "graduation-observed", "direct-pool-observed",
  "incomplete-recorded", "creator-departure-recorded", "failure-recorded", "reconciliation-required",
];
const PURPOSES: readonly EvidencePurpose[] = [
  "draft-validation", "funding-authorization", "source-debit", "in-transit", "destination-spendability",
  "publication", "curve-trading", "graduation-threshold", "final-fill", "net-reserves",
  "protected-successor-liquidity", "funded-pool", "ownership", "reconciliation", "failure", "incomplete-stage",
  "creator-departure", "protected-principal", "provider-policy",
];

const TABLE: readonly LifecycleTransition[] = TRANSITION_TABLE;
const refs = (purposes: readonly EvidencePurpose[]): LifecycleEvent["evidenceRefs"] =>
  purposes.map(purpose => ({ ...SYNTHETIC_EVIDENCE, purpose }));

/** A step in which nothing was observed: every fact has the same missing status. */
function blindStep(missing: { status: "unknown" } | { status: "unavailable"; reason: string }): LifecycleStepRecord {
  return {
    stepId: "synthetic-step", actualStage: missing, confirmation: missing, finality: missing, ownership: missing,
    amountsSpent: missing, unusedReserves: missing, permittedNextActions: missing,
    receipts: { sourceDebit: missing, inTransit: missing, destinationSpendability: missing },
  };
}

/** The whole shape, not just the flag: a denial carries a readable reason and nothing else. */
function assertDenied(verdict: GuardDenial, label: string): void {
  assert.strictEqual(verdict.allowed, false, label);
  assert.equal(typeof verdict.reason, "string", label);
  assert.notEqual(verdict.reason.trim(), "", label + " gave no reason");
  assert.deepEqual(Reflect.ownKeys(verdict).sort(), ["allowed", "reason"], label);
}

/** Lists each entry that is repeated, blank or not a plain lower-case label. */
function catalogueFaults(entries: readonly unknown[]): string[] {
  return Array.from(entries, (entry, index) => {
    if (typeof entry !== "string") return index + " is not a string";
    if (entry === "") return index + " is empty";
    if (!/^[a-z]+(-[a-z]+)*(?![\s\S])/.test(entry)) return index + " is malformed";
    return entries.indexOf(entry) === index ? "" : index + " repeats " + entry;
  }).filter(fault => fault !== "");
}

// Compile-only: never called. The build fails if any of these type errors disappears.
function denialContracts(denial: GuardDenial, guard: LifecycleGuard): void {
  // @ts-expect-error there is no allow verdict
  const permit: GuardDenial = { ...denial, allowed: true };
  // @ts-expect-error a denial states its reason
  const silent: GuardDenial = { allowed: false };
  // @ts-expect-error a guard cannot return a permission
  const permissive: LifecycleGuard = context => ({ ...guard(context), allowed: true });
  const { recordFailure: _removed, ...partial } = GUARDS;
  // @ts-expect-error a registry without every guard is not a registry
  const incomplete: typeof GUARDS = partial;
  // @ts-expect-error the registry is read-only
  GUARDS.recordFailure = guard;
  // @ts-expect-error the event catalogue is read-only
  LIFECYCLE_EVENT_TYPES[0] = "validation-recorded";
  // @ts-expect-error the purpose catalogue has no mutating methods
  EVIDENCE_PURPOSES.push("ownership");
  void [permit, silent, permissive, incomplete];
}

test("deny returns exactly its reason and a false flag, in a fresh plain object", () => {
  assert.equal(typeof denialContracts, "function");
  const reason = "synthetic precondition unmet";
  const denial = deny(reason);
  assertDenied(denial, "deny");
  assert.deepStrictEqual(denial, { allowed: false, reason });
  assert.strictEqual(Object.getPrototypeOf(denial), Object.prototype);
  assert.equal(JSON.stringify(denial), '{"allowed":false,"reason":"synthetic precondition unmet"}');
  assert.notStrictEqual(deny(reason), denial, "callers must not share one denial object");
});

test("GUARDS is frozen and holds one fixed function for each hand-written guard name", () => {
  assert.strictEqual(Object.isFrozen(GUARDS), true);
  // ownKeys also lists symbols and hidden names, which Object.keys would miss.
  assert.deepEqual(Reflect.ownKeys(GUARDS).sort(), Object.keys(CASES).sort());
  assert.deepEqual(Object.keys(GUARDS).sort(), Object.keys(CASES).sort());
  for (const [name] of GUARD_CASES) {
    const property = Object.getOwnPropertyDescriptor(GUARDS, name);
    assert.equal(typeof property?.value, "function", name + " is a plain function, not an accessor");
    assert.deepEqual([property?.writable, property?.configurable, property?.enumerable], [false, false, true], name);
  }
});

test("each case matches its table row, and guards and event types pair off one to one", () => {
  for (const [name, { event, from, needs }] of GUARD_CASES) {
    const rows = TABLE.filter(row => row.guard === name);
    assert.deepEqual([...new Set(rows.map(row => row.event))], [event], name + " serves one event type");
    const row = rows.find(row => row.from === from);
    assert.deepEqual([...row?.evidenceRequirement ?? []].sort(), [...needs].sort(), name);
  }
  assert.deepEqual(GUARD_CASES.map(([, { event }]) => event).sort(), [...LIFECYCLE_EVENT_TYPES].sort());
});

test("every guard denies with a reason whenever a precondition is unmet", () => {
  const exercised = new Map<string, number>();
  const check = (name: GuardName, context: GuardContext, label: string): void => {
    assertDenied(GUARDS[name](context), name + ": " + label);
    exercised.set(name, (exercised.get(name) ?? 0) + 1);
  };
  for (const [name, { event: type, from, needs }] of GUARD_CASES) {
    const complete: LifecycleEvent = { ...syntheticEvent(type), evidenceRefs: refs(needs) };
    check(name, { state: from, event: { ...complete, evidenceRefs: [] } }, "no evidence");
    for (const missing of needs) {
      const partial = refs(PURPOSES.filter(purpose => purpose !== missing));
      check(name, { state: from, event: { ...complete, evidenceRefs: partial } }, "everything but " + missing);
    }
    // Today's behaviour. F4 may let requireReconciliation pass here: unknown facts are what it reviews.
    const unavailable = { status: "unavailable", reason: "synthetic outage" } as const;
    for (const missing of [{ status: "unknown" } as const, unavailable]) {
      check(name, { state: from, event: { ...complete, step: blindStep(missing) } }, missing.status + " observations");
    }
    for (const other of EVENT_TYPES.filter(candidate => candidate !== type)) {
      check(name, { state: from, event: { ...complete, type: other } }, "event of another guard, " + other);
    }
    const sources = new Set(TABLE.filter(row => row.guard === name).map(row => row.from));
    const wrongStates = LIFECYCLE_STATES.filter(state => !sources.has(state));
    for (const state of TERMINAL_STATES) assert.ok(wrongStates.includes(state), name + " leaves terminal " + state);
    for (const state of wrongStates) check(name, { state, event: complete }, "wrong state " + state);
  }
  // In order: no evidence, each missing proof, two blind steps, eleven foreign events, every wrong state.
  const expected = GUARD_CASES.map(([name, { needs }]) =>
    [name, 1 + needs.length + 2 + 11 + 13 - TABLE.filter(row => row.guard === name).length]);
  assert.deepEqual([...exercised], expected);
  assert.deepEqual([...exercised.keys()].sort(), Object.keys(GUARDS).sort(), "a registered guard was not exercised");
});

test("the fault finder reports each kind of bad catalogue entry", () => {
  const bad = ["funding", "", "funding", " funding", "Funding", "fund\u0456ng", "funding\n", "a--b", "-a", 7, undefined];
  assert.deepEqual(catalogueFaults(bad), [
    "1 is empty", "2 repeats funding", "3 is malformed", "4 is malformed", "5 is malformed", "6 is malformed",
    "7 is malformed", "8 is malformed", "9 is not a string", "10 is not a string",
  ]);
  assert.deepEqual(catalogueFaults(new Array(1)), ["0 is not a string"], "a hole is a fault");
});

test("both catalogues hold the exact hand-written entries, with no duplicate or blank one", () => {
  for (const [label, actual, written] of [
    ["LIFECYCLE_EVENT_TYPES", LIFECYCLE_EVENT_TYPES, EVENT_TYPES],
    ["EVIDENCE_PURPOSES", EVIDENCE_PURPOSES, PURPOSES],
  ] as const) {
    assert.deepEqual(catalogueFaults(actual), [], label);
    assert.equal(new Set(actual).size, actual.length, label);
    assert.deepEqual(actual, written, label);
  }
  assert.deepEqual([LIFECYCLE_EVENT_TYPES.length, EVIDENCE_PURPOSES.length], [12, 19]);
});

test("every evidence purpose is required by some transition, apart from the in-transit receipt label", () => {
  const required = new Set(TABLE.flatMap(row => row.evidenceRequirement));
  // Funds in transit have their own receipt, but no candidate transition relies on it.
  assert.deepEqual(EVIDENCE_PURPOSES.filter(purpose => !required.has(purpose)), ["in-transit"]);
});

test("neither catalogue can be widened, reordered or emptied, and the log refuses unknown labels", () => {
  for (const [label, list, written] of [
    ["LIFECYCLE_EVENT_TYPES", LIFECYCLE_EVENT_TYPES, EVENT_TYPES],
    ["EVIDENCE_PURPOSES", EVIDENCE_PURPOSES, PURPOSES],
  ] as const) {
    assert.strictEqual(Object.isFrozen(list), true, label);
    const entries = list as unknown as string[];
    const attempts: readonly (readonly [string, () => unknown])[] = [
      ["push", () => entries.push("synthetic-permit")], ["unshift", () => entries.unshift("synthetic-permit")],
      ["replace", () => { entries[0] = "synthetic-permit"; }], ["reverse", () => entries.reverse()],
      ["pop", () => entries.pop()], ["empty", () => { entries.length = 0; }],
    ];
    for (const [name, attempt] of attempts) assert.throws(attempt, TypeError, label + " " + name);
    assert.deepEqual(list, written, label);
  }
  // The codec reads both lists as allowlists, so a widened one would let an unknown label into the log.
  const log = new InMemoryEventLog(() => SYNTHETIC_TIME);
  const event = syntheticEvent();
  const unknownType = { ...event, type: "synthetic-permit" } as unknown as LifecycleEvent;
  const unknownPurpose = {
    ...event, evidenceRefs: [{ ...SYNTHETIC_EVIDENCE, purpose: "synthetic-permit" }],
  } as unknown as LifecycleEvent;
  for (const refused of [unknownType, unknownPurpose]) assert.throws(() => log.append(refused), LifecycleLogError);
  assert.deepEqual(log.replay(), []);
  assert.deepEqual(log.append(event).event, event, "the unchanged event is still accepted");
});
