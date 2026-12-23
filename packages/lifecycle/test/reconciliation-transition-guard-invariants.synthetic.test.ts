/**
 * Class 4 invariants: candidate graph membership, guard denials and the unimplemented reconciliation seam.
 *
 * The worksheet below is written by hand, not derived from TRANSITION_TABLE, so a wrong table row
 * disagrees with it. table.test.ts checks lookup parity against the table itself.
 *
 * `reconcile` and every guard are F4 stubs today: no input may yield a verdict or a permission. When F4
 * lands, replace the pending-marker assertions with the reviewed behaviour; do not relax them.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { FrontierPendingError, frontierDeny, isFrontierPending } from "@bark/frontier";
import {
  EVIDENCE_PURPOSES, GUARDS, LIFECYCLE_EVENT_TYPES, LIFECYCLE_STATES, NotImplementedError,
  TERMINAL_STATES, TRANSITION_TABLE, canTransition, deny, evaluateTransitionGuard, reconcile,
} from "../src/index.js";
import type {
  GuardContext, GuardName, LifecycleEvent, LifecycleEventType, LifecycleState, LifecycleTransition,
  ReconciliationInput, ReconciliationVerdict,
} from "../src/index.js";
import { SYNTHETIC_AMOUNT, SYNTHETIC_EVIDENCE, syntheticEvent } from "./fixtures/event.synthetic.js";

type Amounts = ReconciliationInput["expected"];
type Edge = readonly [event: LifecycleEventType, to: LifecycleState, guard: GuardName];

const PENDING = { allowed: false, reason: frontierDeny("F4").reason } as const;
const ILLEGAL = { allowed: false, reason: "illegal transition" } as const;

const INCOMPLETE: Edge = ["incomplete-recorded", "incomplete", "recordIncomplete"];
const REVIEW: Edge = ["reconciliation-required", "awaiting-reconciliation", "requireReconciliation"];
const DEPARTURE: Edge = ["creator-departure-recorded", "abandoned", "recordCreatorDeparture"];
const FAILURE: Edge = ["failure-recorded", "failed", "recordFailure"];

/** Every allowed edge by source state. A pair that is not listed is a disallowed pair. */
const WORKSHEET: Readonly<Record<LifecycleState, readonly Edge[]>> = {
  // A draft has spent nothing, so there is no effect to reconcile yet.
  "draft": [["validation-recorded", "validated", "validateDraft"], INCOMPLETE, DEPARTURE, FAILURE],
  "validated": [["funding-started", "funding", "beginFunding"], INCOMPLETE, REVIEW, DEPARTURE, FAILURE],
  "funding": [
    ["publication-observed", "published", "observePublication"],
    ["direct-pool-observed", "direct-pool-created", "observeDirectPool"],
    INCOMPLETE, REVIEW, DEPARTURE, FAILURE,
  ],
  "published": [["curve-trading-observed", "curve-trading", "observeCurveTrading"], INCOMPLETE, REVIEW, DEPARTURE, FAILURE],
  "curve-trading": [
    ["graduation-pending-observed", "graduation-pending", "observeGraduationPending"],
    INCOMPLETE, REVIEW, DEPARTURE, FAILURE,
  ],
  "graduation-pending": [["migration-started", "migrating", "beginMigration"], INCOMPLETE, REVIEW, DEPARTURE, FAILURE],
  "migrating": [["graduation-observed", "graduated", "observeGraduation"], INCOMPLETE, REVIEW, DEPARTURE, FAILURE],
  "incomplete": [REVIEW, DEPARTURE, FAILURE],
  "awaiting-reconciliation": [INCOMPLETE, DEPARTURE, FAILURE],
  "graduated": [],
  "direct-pool-created": [],
  "abandoned": [],
  "failed": [],
};

interface Pair {
  readonly state: LifecycleState;
  readonly type: LifecycleEventType;
  readonly label: string;
}

const PAIRS: readonly Pair[] = LIFECYCLE_STATES.flatMap(state =>
  LIFECYCLE_EVENT_TYPES.map(type => ({ state, type, label: state + "/" + type })));
const listed = ({ state, type }: Pair): boolean => WORKSHEET[state].some(([event]) => event === type);
const ALLOWED = PAIRS.filter(listed);
const DISALLOWED = PAIRS.filter(pair => !listed(pair));
const GUARD_NAMES = Object.keys(GUARDS) as GuardName[];

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** Reading, writing or enumerating the returned object fails the test. */
function untouchable(label: string): object {
  const refuse = (): never => assert.fail(label + " was inspected");
  return new Proxy({}, {
    get: refuse, set: refuse, has: refuse, ownKeys: refuse, getPrototypeOf: refuse,
    getOwnPropertyDescriptor: refuse, defineProperty: refuse, deleteProperty: refuse,
  });
}

function observed(units: bigint, asset: typeof SYNTHETIC_AMOUNT.asset = SYNTHETIC_AMOUNT.asset): Amounts {
  return { status: "observed", value: { asset, units }, evidence: SYNTHETIC_EVIDENCE };
}

function inputOf(expected: Amounts, actual: Amounts): ReconciliationInput {
  return { launchId: "synthetic-launch", stepId: "synthetic-step", expected, observed: actual };
}

function pendingFrom(input: unknown, label: string): FrontierPendingError {
  let outcome: unknown;
  try {
    outcome = reconcile(input as ReconciliationInput);
  } catch (error) {
    assert.ok(isFrontierPending(error), label + " raised something other than the pending error: " + String(error));
    return error;
  }
  return assert.fail(label + " produced a verdict: " + typeof outcome);
}

test("the source table holds exactly the hand-written worksheet of edges, targets and guard names", () => {
  const written = LIFECYCLE_STATES.flatMap(from =>
    WORKSHEET[from].map(([event, to, guard]) => [from, event, to, guard].join(" ")));
  assert.deepEqual(TRANSITION_TABLE.map(row => [row.from, row.event, row.to, row.guard].join(" ")).sort(), written.sort());
  assert.equal(written.length, 41);
  assert.equal(ALLOWED.length, 41, "one worksheet entry per state/event pair");
  assert.equal(DISALLOWED.length, 13 * 12 - 41);
});

test("canTransition agrees with the worksheet for every pair, for both strings and events", () => {
  for (const pair of PAIRS) {
    assert.equal(canTransition(pair.state, pair.type), listed(pair), pair.label);
    // Only the discriminant decides; a bare record is enough and extra claims change nothing.
    assert.equal(canTransition(pair.state, { type: pair.type }), listed(pair), pair.label);
    const claimed = { ...syntheticEvent(pair.type), allowed: true, to: "graduated" };
    assert.equal(canTransition(pair.state, claimed), listed(pair), pair.label);
  }
});

test("every disallowed pair gets the same exact denial, which differs from a pending guard", () => {
  assert.notEqual(ILLEGAL.reason, PENDING.reason);
  for (const { state, type, label } of DISALLOWED) {
    const event = syntheticEvent(type);
    const first = evaluateTransitionGuard(state, event);
    assert.deepEqual(first, ILLEGAL, label);
    assert.deepEqual(evaluateTransitionGuard(state, event), first, label);
  }
});

test("every allowed pair is still denied by its guard, so membership never grants permission", () => {
  for (const { state, type, label } of ALLOWED) {
    assert.equal(canTransition(state, type), true, label);
    assert.deepEqual(evaluateTransitionGuard(state, syntheticEvent(type)), PENDING, label);
  }
});

test("terminal states refuse all twelve events, even the one leading there", () => {
  const withoutExit = LIFECYCLE_STATES.filter(state => WORKSHEET[state].length === 0);
  assert.deepEqual([...TERMINAL_STATES].sort(), withoutExit.sort());
  for (const state of TERMINAL_STATES) {
    const refused = LIFECYCLE_EVENT_TYPES.filter(type =>
      !canTransition(state, type) && evaluateTransitionGuard(state, syntheticEvent(type)).reason === ILLEGAL.reason);
    assert.deepEqual(refused, [...LIFECYCLE_EVENT_TYPES], state);
  }
});

test("replaying an event from the state it leads to is illegal for every edge", () => {
  for (const row of TRANSITION_TABLE) {
    const label = row.from + "/" + row.event;
    assert.equal(canTransition(row.to, row.event), false, label);
    assert.deepEqual(evaluateTransitionGuard(row.to, syntheticEvent(row.event)), ILLEGAL, label);
  }
});

test("graduation needs all seven curve events, and an unresolved launch can never reach success", () => {
  const targets = new Map<string, LifecycleState>(TRANSITION_TABLE.map(row => [row.from + "/" + row.event, row.to]));
  const reachable = (start: LifecycleState, without?: LifecycleEventType): Set<LifecycleState> => {
    const reached = new Set<LifecycleState>([start]);
    // A Set visits members added while it is iterated, so this loop is the full closure.
    for (const state of reached) {
      for (const type of LIFECYCLE_EVENT_TYPES) {
        if (type === without || !canTransition(state, type)) continue;
        const to = targets.get(state + "/" + type);
        assert.ok(to !== undefined, state + "/" + type);
        reached.add(to);
      }
    }
    return reached;
  };
  assert.ok(reachable("draft").has("graduated"));
  const required = LIFECYCLE_EVENT_TYPES.filter(type => !reachable("draft", type).has("graduated"));
  assert.deepEqual(required, [
    "validation-recorded", "funding-started", "publication-observed", "curve-trading-observed",
    "graduation-pending-observed", "migration-started", "graduation-observed",
  ]);
  for (const start of ["incomplete", "awaiting-reconciliation"] as const) {
    assert.deepEqual([...reachable(start)].sort(), ["abandoned", "awaiting-reconciliation", "failed", "incomplete"], start);
  }
});

test("unknown, misspelled and inherited names are refused as states and as event types", () => {
  const names: readonly unknown[] = [
    "", " ", "Draft", "draft ", "dr\u0430ft", "validation_recorded", "VALIDATION-RECORDED",
    "__proto__", "constructor", "toString", "hasOwnProperty", "0", 0, NaN, 1n, true, Symbol("draft"),
  ];
  for (const name of names) {
    const label = String(name);
    for (const type of LIFECYCLE_EVENT_TYPES) {
      assert.equal(canTransition(name as LifecycleState, type), false, label);
      assert.deepEqual(evaluateTransitionGuard(name as LifecycleState, syntheticEvent(type)), ILLEGAL, label);
    }
    for (const state of LIFECYCLE_STATES) {
      const event = { ...syntheticEvent(), type: name } as unknown as LifecycleEvent;
      assert.equal(canTransition(state, name as LifecycleEventType), false, label);
      assert.equal(canTransition(state, event), false, label);
      assert.deepEqual(evaluateTransitionGuard(state, event), ILLEGAL, label);
    }
  }
});

test("a missing state or discriminant is denied and a missing event always throws", () => {
  const legal = syntheticEvent("validation-recorded");
  for (const state of [undefined, null, {}, ["draft"]]) {
    assert.equal(canTransition(state as unknown as LifecycleState, legal), false);
    assert.deepEqual(evaluateTransitionGuard(state as unknown as LifecycleState, legal), ILLEGAL);
  }
  for (const event of [{}, { type: undefined }, { type: null }, { type: ["validation-recorded"] }, []]) {
    assert.equal(canTransition("draft", event as unknown as LifecycleEvent), false);
    assert.deepEqual(evaluateTransitionGuard("draft", event as unknown as LifecycleEvent), ILLEGAL);
  }
  // Current behaviour: null and undefined raise a TypeError rather than return a denial. Still fail closed.
  for (const event of [undefined, null]) {
    assert.throws(() => canTransition("draft", event as unknown as LifecycleEvent), TypeError);
    assert.throws(() => evaluateTransitionGuard("draft", event as unknown as LifecycleEvent), TypeError);
  }
});

test("denials ignore evidence and evaluation order and never change the event", () => {
  const variants = LIFECYCLE_EVENT_TYPES.flatMap((type): LifecycleEvent[] => {
    const base = syntheticEvent(type);
    const labelled: LifecycleEvent = { ...base, evidenceRefs: EVIDENCE_PURPOSES.map(purpose => ({ ...SYNTHETIC_EVIDENCE, purpose })) };
    // A stage that contradicts the state must not change the answer.
    const contradictory: LifecycleEvent = {
      ...base,
      step: {
        ...base.step,
        actualStage: { status: "observed", value: "graduated", evidence: SYNTHETIC_EVIDENCE },
        finality: { status: "observed", value: "finalized", evidence: SYNTHETIC_EVIDENCE },
      },
    };
    return [base, labelled, contradictory].map(event => deepFreeze(structuredClone(event)));
  });
  const before = structuredClone(variants);
  const cases = LIFECYCLE_STATES.flatMap(state => variants.map(event => ({ state, event })));
  const answer = ({ state, event }: typeof cases[number]) => evaluateTransitionGuard(state, event).reason;
  const forward = cases.map(answer);
  const backward = [...cases].reverse().map(answer).reverse();
  assert.deepEqual(backward, forward);
  assert.deepEqual(forward, cases.map(({ state, event }) =>
    WORKSHEET[state].some(([type]) => type === event.type) ? PENDING.reason : ILLEGAL.reason));
  assert.deepEqual(variants, before);
});

test("every guard denies a missing, partial, mistyped or self-approving context", () => {
  const event = syntheticEvent();
  const contexts: readonly (readonly [string, unknown])[] = [
    ["undefined", undefined], ["null", null], ["empty", {}], ["array", []], ["string", "draft"], ["true", true],
    ["state only", { state: "draft" }], ["event only", { event }],
    ["null state", { state: null, event }], ["null event", { state: "funding", event: null }],
    ["unknown state", { state: "synthetic-state", event }], ["empty event", { state: "funding", event: {} }],
    ["event without evidence", { state: "funding", event: { ...event, evidenceRefs: undefined } }],
    ["event without step", { state: "funding", event: { ...event, step: undefined } }],
    ["self-approving", { state: "funding", event, allowed: true, verdict: "matched", reason: "approved" }],
  ];
  assert.equal(GUARD_NAMES.length, 12);
  for (const name of GUARD_NAMES) {
    for (const [label, context] of contexts) {
      assert.deepEqual(GUARDS[name](context as GuardContext), PENDING, name + " with " + label);
    }
    assert.deepEqual((GUARDS[name] as () => unknown)(), PENDING, name + " without an argument");
  }
});

test("guards deny a complete context on every edge they serve, without inspecting it", () => {
  const seen = new Set<GuardName>();
  for (const state of LIFECYCLE_STATES) {
    for (const [type, , guard] of WORKSHEET[state]) {
      const context = deepFreeze({ state, event: syntheticEvent(type) });
      assert.deepEqual(GUARDS[guard](context), PENDING, state + "/" + type);
      seen.add(guard);
    }
  }
  assert.deepEqual([...seen].sort(), [...GUARD_NAMES].sort());
  // Reading a field would mean that a guard has begun to interpret evidence before F4 is reviewed.
  for (const name of GUARD_NAMES) assert.deepEqual(GUARDS[name](untouchable(name) as GuardContext), PENDING, name);
});

test("the guard registry cannot be replaced, extended or emptied at runtime", () => {
  const registry = GUARDS as unknown as Record<string, unknown>;
  const permit = () => ({ allowed: true });
  const before = { ...GUARDS };
  assert.ok(Object.isFrozen(GUARDS));
  for (const name of GUARD_NAMES) {
    assert.throws(() => { registry[name] = permit; }, TypeError, name);
    assert.throws(() => { delete registry[name]; }, TypeError, name);
  }
  assert.throws(() => { registry["syntheticPermit"] = permit; }, TypeError);
  assert.deepEqual({ ...GUARDS }, before);
});

test("a tampered denial never changes the next answer", () => {
  const ask: readonly (readonly [string, () => object, object])[] = [
    ["illegal pair", () => evaluateTransitionGuard("draft", syntheticEvent("graduation-observed")), ILLEGAL],
    ["pending pair", () => evaluateTransitionGuard("draft", syntheticEvent("validation-recorded")), PENDING],
    ["deny", () => deny(ILLEGAL.reason), ILLEGAL],
    ...GUARD_NAMES.map(name =>
      [name, () => GUARDS[name]({ state: "draft", event: syntheticEvent() }), PENDING] as const),
  ];
  for (const [label, answer, expected] of ask) {
    const first = answer();
    Object.assign(first, { allowed: true, reason: "tampered" });
    assert.notStrictEqual(answer(), first, label);
    assert.deepEqual(answer(), expected, label);
  }
});

test("deny keeps its reason verbatim and has no way to allow", () => {
  // Current behaviour: an empty reason is accepted, so callers must supply real text.
  for (const reason of ["", " padded ", "allowed", "illegal transition", "line\nbreak", "\u0000", "\u00e9"]) {
    assert.deepEqual(deny(reason), { allowed: false, reason });
  }
  const extra = (deny as (...values: unknown[]) => unknown)("synthetic", { allowed: true }, true);
  assert.deepEqual(extra, { allowed: false, reason: "synthetic" });
});

test("a table row injected at runtime changes membership but still cannot open its guard", () => {
  // Current behaviour: GUARDS is frozen but TRANSITION_TABLE is not, so only the guard still denies here.
  assert.equal(Object.isFrozen(TRANSITION_TABLE), false);
  const rows = TRANSITION_TABLE as unknown as LifecycleTransition[];
  const size = rows.length;
  const event = syntheticEvent("graduation-observed");
  rows.push({
    from: "draft", event: "graduation-observed", to: "graduated", guard: "observeGraduation",
    evidenceRequirement: [], permittedNextActions: [],
  });
  try {
    assert.equal(canTransition("draft", event), true);
    assert.deepEqual(evaluateTransitionGuard("draft", event), PENDING);
  } finally {
    rows.length = size;
  }
  assert.equal(canTransition("draft", event), false);
  assert.deepEqual(evaluateTransitionGuard("draft", event), ILLEGAL);
});

test("reconcile gives no verdict for matching, divergent or boundary amounts and leaves input unchanged", () => {
  const u64 = 2n ** 64n - 1n;
  const asset = SYNTHETIC_AMOUNT.asset;
  const cases: readonly (readonly [string, Amounts, Amounts])[] = [
    ["both zero", observed(0n), observed(0n)],
    ["equal u64 maximum", observed(u64), observed(u64)],
    ["one unit short", observed(u64), observed(u64 - 1n)],
    ["one unit over", observed(u64), observed(u64 + 1n)],
    // Both sides round to the same Number, so a float comparison would call this pair equal.
    ["one unit apart above 2^53", observed(2n ** 53n), observed(2n ** 53n + 1n)],
    ["opposite signs", observed(1n), observed(-1n)],
    ["same units, other decimals", observed(5n), observed(5n, { ...asset, decimals: 6 })],
    ["same units, other chain", observed(5n), observed(5n, { ...asset, chain: "solana" })],
    ["same units, other kind", observed(5n), observed(5n, {
      kind: "projectToken", projectId: "synthetic-project", chain: "simulation", decimals: 9,
    })],
    ["zero against unknown", observed(0n), { status: "unknown" }],
    ["zero against unavailable", observed(0n), { status: "unavailable", reason: "synthetic outage" }],
    ["both unknown", { status: "unknown" }, { status: "unknown" }],
  ];
  for (const [label, expected, actual] of cases) {
    for (const [left, right] of [[expected, actual], [actual, expected]] as const) {
      const input = deepFreeze(inputOf(structuredClone(left), structuredClone(right)));
      const before = structuredClone(input);
      const error = pendingFrom(input, label);
      assert.deepEqual([error.item, error.question, error.site], ["F4", "Q01", "@bark/lifecycle.reconcile"], label);
      assert.deepEqual(input, before, label);
    }
  }
});

test("reconcile never echoes a verdict the caller supplies", () => {
  const verdicts: Readonly<Record<ReconciliationVerdict, true>> = { matched: true, mismatched: true, unresolved: true };
  for (const verdict of Object.keys(verdicts)) {
    const claimed = {
      ...inputOf(observed(1n), observed(1n)), verdict,
      difference: { status: "observed", value: 0n, evidence: SYNTHETIC_EVIDENCE },
    };
    assert.equal(pendingFrom(claimed, verdict).item, "F4");
  }
});

test("reconcile raises the pending error before inspecting even a malformed input", () => {
  const complete = inputOf(observed(1n), observed(1n));
  const malformed: readonly (readonly [string, unknown])[] = [
    ["undefined", undefined], ["null", null], ["empty", {}], ["string", "matched"],
    ["without expected", { ...complete, expected: undefined }],
    ["without observed", { ...complete, observed: undefined }],
    ["empty identifiers", { ...complete, launchId: "", stepId: "" }],
    ["number units", { ...complete, observed: { status: "observed", value: { ...SYNTHETIC_AMOUNT, units: 1 } } }],
    ["untouchable", untouchable("reconcile input")],
  ];
  for (const [label, input] of malformed) assert.equal(pendingFrom(input, label).site, "@bark/lifecycle.reconcile", label);
});

test("reconcile failures are equal in content, separate in identity and carry no input", () => {
  const input = inputOf(observed(123456789n), observed(987654321n));
  const first = pendingFrom(input, "first");
  const second = pendingFrom(input, "second");
  assert.notStrictEqual(first, second);
  for (const error of [first, second]) {
    assert.equal(error.message, PENDING.reason);
    assert.deepEqual(Object.keys(error).sort(), ["item", "name", "question", "site"]);
    assert.doesNotMatch(String(error.stack).split("\n")[0]!, /123456789|987654321|synthetic-launch/);
  }
  // The package's historical alias must stay the shared class, or callers would miss the pending error.
  assert.strictEqual(NotImplementedError, FrontierPendingError);
});
