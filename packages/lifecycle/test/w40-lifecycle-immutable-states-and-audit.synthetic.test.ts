/**
 * Frozen allowlists, explained refusals and the read-only launch timeline.
 *
 * Offline and synthetic. The graph rules are written by hand from docs/lifecycle.md. So a wrong table
 * row disagrees with them, and so does a timeline that copies one.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import fc from "fast-check";
import * as lifecycle from "../src/index.js";
import {
  EVIDENCE_PURPOSES, FileEventLog, InMemoryEventLog, LAUNCH_STAGES, LIFECYCLE_EVENT_TYPES, LIFECYCLE_STATES,
  LifecycleLogError, NotImplementedError, REVIEW_ACTIONS, TERMINAL_STATES, TRANSITION_TABLE,
  evaluateTransitionGuard, explainReconciliation, explainTransition, lifecycleEventId, reconcile,
  summarizeLifecycleTimeline,
} from "../src/index.js";
import type {
  EvidencePurpose, LaunchStage, LifecycleEvent, LifecycleEventType, LifecycleState, LifecycleTimeline,
  LoggedLifecycleEvent, ReconciliationExplanation, ReconciliationInput, TransitionExplanation,
} from "../src/index.js";
import { SYNTHETIC_AMOUNT, SYNTHETIC_EVIDENCE, SYNTHETIC_TIME, syntheticEvent } from "./fixtures/event.synthetic.js";

const LAUNCH = "synthetic-launch";
const UNKNOWN = { status: "unknown" } as const;
const unavailable = { status: "unavailable", reason: "synthetic outage" } as const;
const seen = <T>(value: T) => ({ status: "observed", value, evidence: SYNTHETIC_EVIDENCE }) as const;

const OPEN = ["validated", "funding", "published", "curve-trading", "graduation-pending", "migrating"] as const;
/** Where each event leads, and the states it may start from. */
const RULES: Readonly<Record<LifecycleEventType, { to: LifecycleState; from: readonly LifecycleState[] }>> = {
  "validation-recorded": { to: "validated", from: ["draft"] },
  "funding-started": { to: "funding", from: ["validated"] },
  "publication-observed": { to: "published", from: ["funding"] },
  "curve-trading-observed": { to: "curve-trading", from: ["published"] },
  "graduation-pending-observed": { to: "graduation-pending", from: ["curve-trading"] },
  "migration-started": { to: "migrating", from: ["graduation-pending"] },
  "graduation-observed": { to: "graduated", from: ["migrating"] },
  "direct-pool-observed": { to: "direct-pool-created", from: ["funding"] },
  "incomplete-recorded": { to: "incomplete", from: ["draft", ...OPEN, "awaiting-reconciliation"] },
  "reconciliation-required": { to: "awaiting-reconciliation", from: [...OPEN, "incomplete"] },
  "creator-departure-recorded": { to: "abandoned", from: ["draft", ...OPEN, "incomplete", "awaiting-reconciliation"] },
  "failure-recorded": { to: "failed", from: ["draft", ...OPEN, "incomplete", "awaiting-reconciliation"] },
};
const CURVE_ROUTE = [
  "validation-recorded", "funding-started", "publication-observed", "curve-trading-observed",
  "graduation-pending-observed", "migration-started", "graduation-observed",
] as const;
const STAGES: readonly LaunchStage[] = [
  "draft", "validated", "funding", "published", "curve-trading",
  "graduation-pending", "migrating", "graduated", "direct-pool-created",
];
const stageOf = (type: LifecycleEventType): LaunchStage | undefined => STAGES.find(stage => stage === RULES[type].to);

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

interface Fact {
  key?: string; time?: string; launch?: string; synthetic?: boolean;
  stage?: LifecycleEvent["step"]["actualStage"];
}

/** One stored record. Without a given stage, a forward event reports its own and any other one says unknown. */
function recordOf(type: LifecycleEventType, fact: Fact = {}): LoggedLifecycleEvent {
  const { synthetic: _label, ...base } = syntheticEvent(type, fact.key ?? type);
  const own = stageOf(type);
  const event = {
    ...base,
    ...(fact.synthetic === false ? {} : { synthetic: true }),
    launchId: fact.launch ?? LAUNCH,
    step: { ...base.step, actualStage: fact.stage ?? (own === undefined ? UNKNOWN : seen(own)) },
  } as LifecycleEvent;
  return { id: lifecycleEventId(event), recordedAt: fact.time ?? SYNTHETIC_TIME, event };
}

const at = (second: number): string => new Date(Date.UTC(2026, 0, 1) + second * 1000).toISOString();
const route = (types: readonly LifecycleEventType[]): LoggedLifecycleEvent[] =>
  types.map((type, index) => recordOf(type, { key: type + "-" + index, time: at(index) }));
const outcomes = (timeline: LifecycleTimeline): string[] =>
  timeline.entries.map(entry => entry.outcome === "followed" ? "followed" : entry.outcome + ": " + entry.reason);

// ---------------------------------------------------------------------------------------------------------
// Frozen lists

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

// Compile-only: never called. The build fails if freezing widens a literal or makes a list writable.
function listContracts(): void {
  const stage: Same<LaunchStage, Exclude<LifecycleState, "incomplete" | "abandoned" | "failed" | "awaiting-reconciliation">> = true;
  const sizes: Same<[
    typeof LIFECYCLE_STATES["length"], typeof LAUNCH_STAGES["length"],
    typeof TERMINAL_STATES["length"], typeof REVIEW_ACTIONS["length"],
  ], [13, 9, 4, 4]> = true;
  // @ts-expect-error a stage cannot be replaced
  LAUNCH_STAGES[0] = "draft";
  // @ts-expect-error a list has no mutating methods
  REVIEW_ACTIONS.push("inspect-record");
  void [stage, sizes];
}
void listContracts;

test("every exported lifecycle list is frozen, and no kind of write changes one", () => {
  const lists = Object.entries<unknown>(lifecycle).filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]));
  assert.deepEqual(lists.map(([name]) => name).sort(), [
    "EVIDENCE_PURPOSES", "LAUNCH_STAGES", "LIFECYCLE_EVENT_TYPES", "LIFECYCLE_STATES", "REVIEW_ACTIONS",
    "TERMINAL_STATES", "TRANSITION_TABLE",
  ]);
  // Checked for all lists before the first write, so a failure here cannot damage a list for later tests.
  assert.deepEqual(lists.filter(([, list]) => !Object.isFrozen(list)).map(([name]) => name), []);
  for (const [name, list] of lists) {
    const before = structuredClone(list);
    const writes: readonly (readonly [string, () => unknown])[] = [
      ["push", () => list.push("synthetic-permit")], ["unshift", () => list.unshift("synthetic-permit")],
      ["replace", () => { list[0] = "synthetic-permit"; }], ["splice", () => list.splice(0, 1)],
      ["pop", () => list.pop()], ["shift", () => list.shift()], ["reverse", () => list.reverse()],
      ["empty", () => { list.length = 0; }],
      ["shadow the lookup", () => Object.defineProperty(list, "find", { value: () => "synthetic-permit" })],
      ["swap the prototype", () => Object.setPrototypeOf(list, { find: () => "synthetic-permit" })],
    ];
    for (const [write, attempt] of writes) {
      assert.throws(attempt, TypeError, name + " " + write);
      assert.deepEqual(list, before, name + " " + write);
    }
  }
  assert.deepEqual([...LAUNCH_STAGES], STAGES);
  assert.deepEqual([...LIFECYCLE_STATES], [...STAGES, "incomplete", "abandoned", "failed", "awaiting-reconciliation"]);
  assert.deepEqual([...TERMINAL_STATES], ["graduated", "direct-pool-created", "abandoned", "failed"]);
  assert.deepEqual([...REVIEW_ACTIONS], ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"]);
});

test("an importer cannot plant a new stage or review action in the log", () => {
  const log = new InMemoryEventLog(() => SYNTHETIC_TIME);
  const event = syntheticEvent();
  const planted = [
    [LAUNCH_STAGES, { ...event, step: { ...event.step, actualStage: seen("synthetic-safe-stage") } }, "synthetic-safe-stage"],
    [REVIEW_ACTIONS, { ...event, step: { ...event.step, permittedNextActions: seen(["synthetic-release"]) } }, "synthetic-release"],
  ] as const;
  for (const [list, wrong, name] of planted) {
    assert.throws(() => (list as unknown as string[]).push(name), TypeError, name);
    assert.throws(() => log.append(wrong as unknown as LifecycleEvent), error => {
      assert.ok(error instanceof LifecycleLogError);
      assert.equal(error.message, "invalid lifecycle log field: enum (" + list.join(", ") + ")");
      return true;
    });
  }
  assert.deepEqual(log.replay(), []);
  assert.deepEqual(log.append(event).event, event, "the unchanged event is still accepted");
});

// ---------------------------------------------------------------------------------------------------------
// Explained refusals

const labels = (purposes: readonly EvidencePurpose[]) => purposes.map(purpose => ({ ...SYNTHETIC_EVIDENCE, purpose }));
const labelled = (type: LifecycleEventType, purposes: readonly EvidencePurpose[]): LifecycleEvent =>
  ({ ...syntheticEvent(type), evidenceRefs: labels(purposes) });

test("every state and event pair is explained as a guarded edge or a denial", () => {
  const tally = { "guard-denied": 0, "missing-input": 0, "denied-transition": 0, "unrecognized-input": 0 };
  for (const state of LIFECYCLE_STATES) {
    for (const type of LIFECYCLE_EVENT_TYPES) {
      const pair = state + "/" + type;
      const bare = labelled(type, []);
      const full = labelled(type, EVIDENCE_PURPOSES);
      const explained = [bare, full].map(event => explainTransition(state, deepFreeze(event)));
      for (const { refusal, allowed } of explained) {
        assert.strictEqual(allowed, false, pair);
        tally[refusal]++;
      }
      const row = TRANSITION_TABLE.find(candidate => candidate.from === state && candidate.event === type);
      if (RULES[type].from.includes(state)) {
        assert.ok(row !== undefined, pair);
        const required = [...row.evidenceRequirement];
        assert.deepEqual(explained, [
          { allowed: false, refusal: "missing-input", reason: "missing input: " + required.join(", "), missing: required },
          { allowed: false, refusal: "guard-denied", missing: [],
            reason: row.guard + " denied: " + evaluateTransitionGuard(state, full).reason },
        ], pair);
      } else {
        assert.equal(row, undefined, pair);
        assert.deepEqual(explained[0], explained[1], pair + " depends on evidence");
        assert.deepEqual([explained[0].refusal, explained[0].missing], ["denied-transition", []], pair);
        // The short denial of the gate itself keeps its exact form.
        assert.deepEqual(evaluateTransitionGuard(state, full), { allowed: false, reason: "illegal transition" }, pair);
      }
    }
  }
  assert.deepEqual(tally, { "guard-denied": 41, "missing-input": 41, "denied-transition": 2 * (13 * 12 - 41), "unrecognized-input": 0 });
});

test("a denied transition says whether it repeats, follows an ending or starts elsewhere", () => {
  const reason = (state: LifecycleState, type: LifecycleEventType) => explainTransition(state, syntheticEvent(type)).reason;
  assert.equal(reason("funding", "funding-started"), "denied transition: funding-started repeats, the launch is already funding");
  assert.equal(reason("graduated", "graduation-observed"), "denied transition: graduation-observed repeats, the launch is already graduated");
  assert.equal(reason("abandoned", "funding-started"), "denied transition: abandoned is terminal, so funding-started cannot follow");
  assert.equal(reason("funding", "curve-trading-observed"),
    "denied transition: curve-trading-observed starts from published, not from funding");
  assert.equal(reason("draft", "reconciliation-required"), "denied transition: reconciliation-required starts from " +
    "validated or funding or published or curve-trading or graduation-pending or migrating or incomplete, not from draft");
});

test("a missing state or event is never called a denied transition, and an unknown name is neither", () => {
  const event = labelled("validation-recorded", ["draft-validation"]);
  const missing = (...names: TransitionExplanation["missing"]) =>
    ({ allowed: false, refusal: "missing-input", reason: "missing input: " + names.join(", "), missing: names });
  const unrecognized = (reason: string) => ({ allowed: false, refusal: "unrecognized-input", reason, missing: [] });
  const badState = unrecognized("the state is not a known lifecycle state");
  const badType = unrecognized("the event type is not a known lifecycle event type");
  const cases: readonly (readonly [state: unknown, event: unknown, expected: object])[] = [
    [undefined, event, missing("state")], [null, event, missing("state")],
    ["draft", undefined, missing("event")], ["draft", null, missing("event")],
    [undefined, null, missing("state", "event")],
    ["draft", {}, missing("event-type")], ["draft", { ...event, type: null }, missing("event-type")],
    [null, { type: undefined }, missing("state", "event-type")],
    // An ended launch does not make a missing event a denial.
    ["graduated", undefined, missing("event")],
    ["draft", event, missing("provider-policy")],
    ["draft", { type: "validation-recorded" }, missing("draft-validation", "provider-policy")],
    ["draft", { ...event, evidenceRefs: [null, 7, { purpose: "Provider-Policy" }] }, missing("draft-validation", "provider-policy")],
    ["synthetic caller text", event, badState], ["", event, badState], [{}, event, badState], [["draft"], event, badState],
    ["draft", { ...event, type: "synthetic caller text" }, badType], ["draft", { ...event, type: "" }, badType],
    ["draft", { ...event, type: ["validation-recorded"] }, badType], ["draft", { ...event, type: "draft" }, badType],
  ];
  for (const [index, [state, given, expected]] of cases.entries()) {
    assert.deepEqual(explainTransition(state as LifecycleState, given as LifecycleEvent), expected, "case " + index);
  }
});

test("the event type is read once, so a changing answer cannot mix two explanations", () => {
  let reads = 0;
  const event = Object.defineProperty({ ...syntheticEvent() }, "type", {
    get: () => reads++ === 0 ? "graduation-observed" : "validation-recorded",
  });
  assert.equal(explainTransition("draft", event).reason, "denied transition: graduation-observed starts from migrating, not from draft");
  assert.equal(reads, 1);
});

// ---------------------------------------------------------------------------------------------------------
// Explained reconciliation

const NEEDS = ["publication", "source-debit", "destination-spendability", "ownership", "reconciliation"] as const;
const amounts = (expected: unknown, observed: unknown): ReconciliationInput =>
  ({ launchId: LAUNCH, stepId: "synthetic-step", expected, observed }) as ReconciliationInput;

test("a reconciliation waits for input or is denied, and the explanation says which", () => {
  const ready = labelled("publication-observed", NEEDS);
  const both = amounts(seen(SYNTHETIC_AMOUNT), seen(SYNTHETIC_AMOUNT));
  const gap = (input: ReconciliationExplanation["missing"][number]["input"], status: string) => ({ input, status });
  const denied = "denied transition: publication-observed starts from funding, not from draft";
  const cases: readonly (readonly [string, ReconciliationInput, LifecycleState | undefined, LifecycleEvent | undefined, object])[] = [
    ["unknown amount", amounts(UNKNOWN, seen(SYNTHETIC_AMOUNT)), "funding", ready, {
      cause: "missing-input", reason: "missing input: expected (unknown)", missing: [gap("expected", "unknown")],
    }],
    ["unavailable and absent amounts", amounts(unavailable, undefined), "funding", ready, {
      cause: "missing-input", reason: "missing input: expected (unavailable), observed (absent)",
      missing: [gap("expected", "unavailable"), gap("observed", "absent")],
    }],
    ["missing label", both, "funding", labelled("publication-observed", NEEDS.slice(0, 4)), {
      cause: "missing-input", reason: "missing input: reconciliation (absent)", missing: [gap("reconciliation", "absent")],
    }],
    ["no context", both, undefined, undefined, {
      cause: "missing-input", reason: "missing input: state (absent), event (absent)",
      missing: [gap("state", "absent"), gap("event", "absent")],
    }],
    ["denied with every amount", both, "draft", ready, { cause: "denied-transition", reason: denied, missing: [] }],
    // The denial stays the cause, since no amount can lift it. The gap is still listed.
    ["denied without an amount", amounts(seen(SYNTHETIC_AMOUNT), UNKNOWN), "draft", ready, {
      cause: "denied-transition", reason: denied, missing: [gap("observed", "unknown")],
    }],
    ["unknown state name", amounts(UNKNOWN, UNKNOWN), "synthetic-state" as LifecycleState, ready, {
      cause: "unrecognized-input", reason: "the state is not a known lifecycle state",
      missing: [gap("expected", "unknown"), gap("observed", "unknown")],
    }],
    ["everything supplied", both, "funding", ready, {
      cause: "guard-denied", missing: [],
      reason: "observePublication denied: " + evaluateTransitionGuard("funding", ready).reason,
    }],
  ];
  for (const [label, input, state, event, expected] of cases) {
    const before = structuredClone(input);
    assert.deepEqual(explainReconciliation(deepFreeze(input), { state, event }), { verdict: "unresolved", ...expected }, label);
    assert.deepEqual(input, before, label);
    // The explanation replaces nothing: the reviewed comparison is still pending.
    assert.throws(() => reconcile(input), NotImplementedError, label);
  }
});

test("a reconciliation without a usable launch or step id says so, also for a denied step", () => {
  const event = labelled("publication-observed", NEEDS);
  const both = amounts(seen(SYNTHETIC_AMOUNT), seen(SYNTHETIC_AMOUNT));
  const { launchId: _launch, ...noLaunch } = both;
  const { stepId: _step, ...noStep } = both;
  const { launchId: _both, ...noIds } = noStep;
  type Gaps = readonly (readonly ["launchId" | "stepId", "absent" | "malformed"])[];
  const cases: readonly (readonly [string, object, Gaps])[] = [
    ["no launch", noLaunch, [["launchId", "absent"]]],
    ["no step", noStep, [["stepId", "absent"]]],
    ["neither id", noIds, [["launchId", "absent"], ["stepId", "absent"]]],
    ["null and undefined", { ...both, launchId: null, stepId: undefined }, [["launchId", "absent"], ["stepId", "absent"]]],
    ["empty launch", { ...both, launchId: "" }, [["launchId", "malformed"]]],
    ["empty step", { ...both, stepId: "" }, [["stepId", "malformed"]]],
    ["other types", { ...both, launchId: 7, stepId: [LAUNCH] }, [["launchId", "malformed"], ["stepId", "malformed"]]],
    ["mixed", { ...noLaunch, stepId: {} }, [["launchId", "absent"], ["stepId", "malformed"]]],
  ];
  for (const [label, given, gaps] of cases) {
    const input = deepFreeze(given) as Partial<ReconciliationInput>;
    const missing = gaps.map(([name, status]) => ({ input: name, status }));
    assert.deepEqual(explainReconciliation(input, { state: "funding", event }), {
      verdict: "unresolved", cause: "missing-input", missing,
      reason: "missing input: " + gaps.map(([name, status]) => name + " (" + status + ")").join(", "),
    }, label);
    // An id cannot lift a denial. It stays the cause and the gap is listed.
    assert.deepEqual(explainReconciliation(input, { state: "draft", event }), {
      verdict: "unresolved", cause: "denied-transition", missing,
      reason: "denied transition: publication-observed starts from funding, not from draft",
    }, label + ", denied");
  }
  const nothing = ["launchId", "stepId", "state", "event", "expected", "observed"];
  assert.deepEqual(explainReconciliation({}, {}), {
    verdict: "unresolved", cause: "missing-input",
    reason: "missing input: " + nothing.map(name => name + " (absent)").join(", "),
    missing: nothing.map(input => ({ input, status: "absent" })),
  });
});

test("equal, different and zero amounts get the same open explanation", () => {
  const context = { state: "funding", event: labelled("publication-observed", NEEDS) } as const;
  const units = (value: bigint) => seen({ ...SYNTHETIC_AMOUNT, units: value });
  const explained = [[0n, 0n], [5n, 5n], [5n, 6n], [2n ** 64n, 2n ** 64n + 1n]].map(([left, right]) =>
    explainReconciliation(amounts(units(left), units(right)), context));
  assert.deepEqual(explained.map(({ verdict, cause }) => [verdict, cause]), Array(4).fill(["unresolved", "guard-denied"]));
  for (const other of explained) assert.deepEqual(other, explained[0]);
});

test("an amount that is not exact evidence is reported as malformed, without its text", () => {
  const context = { state: "funding", event: labelled("publication-observed", NEEDS) } as const;
  const text = "synthetic caller text";
  const malformed: readonly unknown[] = [
    7, text, [], {}, { status: "final" }, { status: "unavailable" }, { status: "unknown", note: text },
    seen(undefined), seen({ ...SYNTHETIC_AMOUNT, units: 5 }), seen({ ...SYNTHETIC_AMOUNT, units: "5" }),
    seen({ ...SYNTHETIC_AMOUNT, units: 5n, note: text }), { status: "observed", value: SYNTHETIC_AMOUNT },
    { get status() { throw new Error(text); } }, new Proxy({}, { ownKeys: () => { throw new Error(text); } }),
  ];
  for (const [index, value] of malformed.entries()) {
    const explained = explainReconciliation(amounts(value, seen(SYNTHETIC_AMOUNT)), context);
    assert.deepEqual(explained, {
      verdict: "unresolved", cause: "missing-input", reason: "missing input: expected (malformed)",
      missing: [{ input: "expected", status: "malformed" }],
    }, "case " + index);
  }
});

// ---------------------------------------------------------------------------------------------------------
// Timeline

test("a full launch is ordered by recorded time, whatever order the records come in", () => {
  const records = deepFreeze(route(CURVE_ROUTE));
  const expected = summarizeLifecycleTimeline(LAUNCH, records);
  assert.deepEqual(expected, {
    launchId: LAUNCH, basis: "graph-only", status: "consistent", synthetic: true,
    currentState: "graduated", currentStage: seen("graduated"), unreadable: [], reordered: false,
    entries: records.map(({ id, recordedAt, event }, position) => ({
      position, id, recordedAt, type: event.type, synthetic: true, outcome: "followed",
      from: STAGES[position], to: STAGES[position + 1], observedStage: seen(STAGES[position + 1]),
    })),
  });
  const withoutPosition = (timeline: LifecycleTimeline) =>
    timeline.entries.map(({ position: _position, ...entry }) => entry);
  for (const shuffled of [[...records].reverse(), [3, 0, 6, 2, 5, 1, 4].map(index => records[index])]) {
    const timeline = summarizeLifecycleTimeline(LAUNCH, shuffled);
    assert.deepEqual(withoutPosition(timeline), withoutPosition(expected));
    assert.deepEqual([timeline.reordered, timeline.status, timeline.currentState], [true, "consistent", "graduated"]);
    for (const entry of timeline.entries) assert.equal(shuffled[entry.position].id, entry.id);
  }
});

test("recorded times are compared across offsets and below a millisecond", () => {
  const times = [
    "2026-01-01T02:00:00+02:00", "2026-01-01T00:00:00.0000001Z", "2026-01-01T01:00:00.00000010+01:00",
    "2026-01-01T00:00:00.0000002Z", "2026-01-01T00:00:00.00010Z", "2026-01-01T00:00:00.001Z", "2025-12-31T23:00:01-01:00",
  ];
  const records = CURVE_ROUTE.map((type, index) => recordOf(type, { time: times[index] }));
  const inOrder = summarizeLifecycleTimeline(LAUNCH, records);
  assert.deepEqual([inOrder.status, inOrder.reordered, inOrder.currentState], ["consistent", false, "graduated"]);
  // Records 1 and 2 have the same time. Swapping them swaps their entries, and only then is one refused.
  const swapped = summarizeLifecycleTimeline(LAUNCH, [records[0], records[2], records[1]]);
  assert.deepEqual([swapped.reordered, ...outcomes(swapped)], [
    false, "followed", "refused: denied transition: publication-observed starts from funding, not from validated", "followed",
  ]);
  // A long run of zeros must not slow the comparison down.
  const long = (last: string): string => "2026-01-01T00:00:00." + "0".repeat(100_000) + last + "Z";
  const pair = [recordOf("funding-started", { time: long("2") }), recordOf("validation-recorded", { time: long("1") })];
  assert.equal(summarizeLifecycleTimeline(LAUNCH, pair).currentState, "funding");
});

test("refused events keep a reason and never move the launch", () => {
  const timeline = summarizeLifecycleTimeline(LAUNCH, route([
    "validation-recorded", "curve-trading-observed", "funding-started", "funding-started", "direct-pool-observed",
    "direct-pool-observed", "failure-recorded",
  ]));
  assert.deepEqual(outcomes(timeline), [
    "followed", "refused: denied transition: curve-trading-observed starts from published, not from validated",
    "followed", "refused: denied transition: funding-started repeats, the launch is already funding",
    "followed", "refused: denied transition: direct-pool-observed repeats, the launch is already direct-pool-created",
    "refused: denied transition: direct-pool-created is terminal, so failure-recorded cannot follow",
  ]);
  assert.deepEqual(timeline.entries.map(entry => entry.to), [
    "validated", "validated", "funding", "funding", "direct-pool-created", "direct-pool-created", "direct-pool-created",
  ]);
  assert.deepEqual([timeline.status, timeline.currentState, timeline.currentStage],
    ["disputed", "direct-pool-created", seen("direct-pool-created")]);
});

test("a launch without a usable first event has an unknown state and stage, not a draft", () => {
  const nothing = { currentState: "unknown", currentStage: UNKNOWN };
  const pick = ({ currentState, currentStage, status }: LifecycleTimeline) => ({ currentState, currentStage, status });
  assert.deepEqual(pick(summarizeLifecycleTimeline(LAUNCH, [])), { ...nothing, status: "empty" });
  const other = summarizeLifecycleTimeline(LAUNCH, [recordOf("validation-recorded", { launch: "synthetic-other" })]);
  assert.deepEqual([pick(other), other.entries, "synthetic" in other], [{ ...nothing, status: "empty" }, [], false]);
  // The history before this event is lost. Its observed stage stays readable on the entry.
  const gap = summarizeLifecycleTimeline(LAUNCH, [recordOf("graduation-observed")]);
  assert.deepEqual(pick(gap), { ...nothing, status: "disputed" });
  assert.deepEqual(gap.entries[0].observedStage, seen("graduated"));
});

test("an unknown or unavailable newest stage is not replaced by an older observation", () => {
  for (const stage of [UNKNOWN, unavailable]) {
    const records = [recordOf("validation-recorded", { time: at(0) }), recordOf("funding-started", { time: at(1), stage })];
    const timeline = summarizeLifecycleTimeline(LAUNCH, records);
    assert.deepEqual([timeline.status, timeline.currentState, timeline.currentStage], ["consistent", "funding", stage]);
  }
});

test("an event that contradicts its own stage cannot advance the launch", () => {
  const timeline = summarizeLifecycleTimeline(LAUNCH, [
    ...route(CURVE_ROUTE.slice(0, 6)),
    recordOf("graduation-observed", { key: "contradictory", time: at(6), stage: seen("migrating") }),
    recordOf("graduation-observed", { key: "correct", time: at(7) }),
  ]);
  assert.deepEqual(outcomes(timeline).slice(5), [
    "followed", "inconsistent: reports stage migrating, but graduation-observed leads to graduated", "followed",
  ]);
  assert.deepEqual(timeline.entries.slice(6).map(({ from, to }) => [from, to]), [["migrating", "migrating"], ["migrating", "graduated"]]);
  assert.deepEqual([timeline.status, timeline.currentState], ["disputed", "graduated"]);
});

test("a contradictory warning still counts, and its observed stage is the current one", () => {
  for (const type of ["incomplete-recorded", "failure-recorded", "creator-departure-recorded", "reconciliation-required"] as const) {
    const before = route(CURVE_ROUTE.slice(0, 2));
    const consistent = summarizeLifecycleTimeline(LAUNCH, [...before, recordOf(type, { time: at(2), stage: seen("funding") })]);
    assert.deepEqual([consistent.status, consistent.currentState, consistent.currentStage],
      ["consistent", RULES[type].to, seen("funding")], type);
    const timeline = summarizeLifecycleTimeline(LAUNCH, [...before, recordOf(type, { time: at(2), stage: seen("published") })]);
    assert.equal(outcomes(timeline)[2], "inconsistent: reports stage published, but the launch last reached funding", type);
    assert.deepEqual([timeline.status, timeline.currentState, timeline.currentStage],
      ["disputed", RULES[type].to, seen("published")], type);
  }
});

test("a repeated record is refused, and one key with other facts is inconsistent", () => {
  const first = recordOf("validation-recorded", { key: "one", time: at(0) });
  const reused = recordOf("funding-started", { key: "one", time: at(1) });
  assert.equal(first.id, reused.id);
  const timeline = summarizeLifecycleTimeline(LAUNCH, [first, { ...first, recordedAt: at(2) }, reused]);
  assert.deepEqual(outcomes(timeline), [
    "followed", "inconsistent: reuses the idempotency key of an earlier record for other facts",
    "refused: repeats an earlier record",
  ]);
  assert.deepEqual([timeline.status, timeline.currentState], ["disputed", "validated"]);
});

test("an unreadable record is reported by position, without quoting its text", () => {
  const good = recordOf("validation-recorded");
  const text = "synthetic caller text";
  const step = { ...good.event.step, amountsSpent: seen([{ ...SYNTHETIC_AMOUNT, units: 5 }]) };
  const bad: readonly (readonly [unknown, string])[] = [
    [null, "invalid lifecycle log field: object"],
    [{ ...good, note: text }, "invalid lifecycle log field: object keys (id, recordedAt, event)"],
    [{ ...good, id: text }, "incorrect lifecycle event id"],
    [{ ...good, recordedAt: text }, "invalid lifecycle log field: timestamp"],
    [{ ...good, recordedAt: "2026-02-30T00:00:00Z" }, "invalid lifecycle log field: timestamp calendar date"],
    [{ ...good, event: { ...good.event, step } }, "invalid lifecycle log field: nonempty string"],
    [{ ...good, event: { ...good.event, synthetic: false } }, "invalid lifecycle log field: synthetic marker"],
    [Object.defineProperty({ ...good }, "event", { enumerable: true, get: () => assert.fail("read") }),
      "invalid lifecycle log field: plain data properties"],
    [new Proxy({ ...good }, { ownKeys: () => { throw new Error(text); } }), "unreadable record"],
  ];
  const records = [good, ...bad.map(([value]) => value)] as LoggedLifecycleEvent[];
  const timeline = summarizeLifecycleTimeline(LAUNCH, records);
  assert.deepEqual(timeline.unreadable, bad.map(([, reason], index) => ({ position: index + 1, reason })));
  assert.deepEqual([timeline.status, timeline.currentState, timeline.entries.length], ["disputed", "validated", 1]);
  // The launch of an unreadable record is unknown, so another launch lists it too.
  assert.equal(summarizeLifecycleTimeline("synthetic-other", records).status, "disputed");
  for (const list of [undefined, null, {}, "records", new Set([good]), new Array(1), Object.assign([good], { extra: 1 })]) {
    assert.throws(() => summarizeLifecycleTimeline(LAUNCH, list as unknown as LoggedLifecycleEvent[]), LifecycleLogError);
  }
  for (const launchId of ["", " " + LAUNCH, undefined]) {
    const none = summarizeLifecycleTimeline(launchId as string, [good]);
    assert.deepEqual([none.status, none.currentState, none.entries], ["empty", "unknown", []]);
  }
});

test("one synthetic event labels the timeline, and unlabelled events stay unlabelled", () => {
  const plain = recordOf("validation-recorded", { synthetic: false, time: at(0) });
  const real = summarizeLifecycleTimeline(LAUNCH, [plain]);
  assert.equal("synthetic" in real || "synthetic" in real.entries[0], false);
  const mixed = summarizeLifecycleTimeline(LAUNCH, [plain, recordOf("funding-started", { time: at(1) })]);
  assert.strictEqual(mixed.synthetic, true);
  assert.deepEqual(mixed.entries.map(entry => entry.synthetic), [undefined, true]);
});

test("any history follows the hand-written rules in every supplied order", () => {
  const stage = fc.oneof(
    { weight: 3, arbitrary: fc.constant("own" as const) }, { weight: 1, arbitrary: fc.constant("none" as const) },
    { weight: 1, arbitrary: fc.constantFrom(...STAGES) },
  );
  // Mostly the next event of the curve route, so many histories get past the first states.
  const step = fc.record({ type: fc.option(fc.constantFrom(...LIFECYCLE_EVENT_TYPES), { freq: 2 }), stage });
  const finals = new Set<string>();
  const counts = { followed: 0, refused: 0, inconsistent: 0 };
  fc.assert(fc.property(fc.array(step, { maxLength: 14 }), fc.infiniteStream(fc.nat()), (steps, dice) => {
    let state: LifecycleState = "draft";
    let reached: LaunchStage = "draft";
    let current: LifecycleTimeline["currentStage"] | undefined;
    const expected: string[] = [];
    const records = steps.map(({ type: chosen, stage: reported }, index) => {
      const type = chosen ?? CURVE_ROUTE[STAGES.findIndex(known => known === state)] ?? "failure-recorded";
      const target = stageOf(type);
      const means = target ?? reached;
      const observed = reported === "none" ? UNKNOWN : seen(reported === "own" ? means : reported);
      const legal = RULES[type].from.includes(state);
      const agrees = observed.status === "unknown" || observed.value === means;
      const moves = legal && (agrees || target === undefined);
      if (moves) {
        state = RULES[type].to;
        reached = means;
        current = observed;
      }
      expected.push([!legal ? "refused" : agrees ? "followed" : "inconsistent", state].join(" "));
      return recordOf(type, { key: "step-" + index, time: at(index), stage: observed });
    });
    const shuffled = records.map(record => ({ record, rank: dice.next().value as number }))
      .sort((a, b) => a.rank - b.rank).map(({ record }) => record);
    for (const supplied of [records, shuffled]) {
      const before = structuredClone(supplied);
      const timeline = summarizeLifecycleTimeline(LAUNCH, supplied);
      assert.deepEqual(timeline.entries.map(entry => entry.outcome + " " + entry.to), expected);
      assert.deepEqual([timeline.currentState, timeline.currentStage],
        current === undefined ? ["unknown", UNKNOWN] : [state, current]);
      assert.deepEqual(supplied, before);
    }
    finals.add(state);
    for (const line of expected) counts[line.split(" ")[0] as keyof typeof counts]++;
  }), { seed: 4025, numRuns: 400 });
  // The run proves little unless it reached every state and outcome.
  assert.deepEqual([...finals].sort(), [...LIFECYCLE_STATES].sort());
  for (const [outcome, count] of Object.entries(counts)) assert.ok(count > 100, outcome + ": " + count);
});

// ---------------------------------------------------------------------------------------------------------
// Stored journals

test("a hand-written journal still replays unchanged and feeds the timeline", () => {
  const evidence = { id: "synthetic-evidence", source: "synthetic", observedAt: "2026-01-01T00:00:00Z" };
  const seenText = (value: unknown) => ({ status: "observed", value, evidence });
  const units = { asset: { kind: "chainAsset", assetId: "synthetic-asset", chain: "simulation", decimals: 9 }, units: "9007199254740993" };
  const lineOf = (type: string, key: string, second: number, stage: string, action: string): string => JSON.stringify({
    id: createHash("sha256").update(JSON.stringify([LAUNCH, key])).digest("hex"),
    recordedAt: "2026-01-01T00:00:0" + second + "Z",
    event: {
      type, launchId: LAUNCH, idempotencyKey: key, evidenceRefs: [{ ...evidence, purpose: "ownership" }],
      step: {
        stepId: "synthetic-step", actualStage: seenText(stage), confirmation: { status: "unknown" }, finality: { status: "unknown" },
        ownership: { status: "unknown" }, amountsSpent: seenText([units]), unusedReserves: { status: "unknown" },
        receipts: { sourceDebit: { status: "unknown" }, inTransit: { status: "unknown" }, destinationSpendability: { status: "unknown" } },
        permittedNextActions: seenText([action]),
      },
      synthetic: true,
    },
  });
  const journal = [
    lineOf("validation-recorded", "a", 1, "validated", "inspect-record"),
    lineOf("funding-started", "b", 2, "funding", "inspect-evidence"),
    // The log keeps an event that the graph refuses. That stays valid, and only the timeline judges it.
    lineOf("curve-trading-observed", "c", 3, "curve-trading", "review-recovery"),
    lineOf("incomplete-recorded", "d", 4, "funding", "request-reconciliation"),
  ].join("\n") + "\n";
  const folder = mkdtempSync(join(tmpdir(), "lifecycle-timeline-"));
  try {
    const path = join(folder, "events.jsonl");
    writeFileSync(path, journal, { mode: 0o600 });
    const log = new FileEventLog(path, () => "2026-01-01T00:00:05Z");
    const replayed = log.replay();
    assert.deepEqual(replayed.map(entry => entry.event.type), [
      "validation-recorded", "funding-started", "curve-trading-observed", "incomplete-recorded",
    ]);
    const [spent] = replayed.map(entry => entry.event.step.amountsSpent);
    assert.deepEqual(spent.status === "observed" && spent.value.map(amount => amount.units), [9007199254740993n]);

    const timeline = summarizeLifecycleTimeline(LAUNCH, replayed);
    assert.deepEqual(outcomes(timeline), [
      "followed", "followed", "refused: denied transition: curve-trading-observed starts from published, not from funding", "followed",
    ]);
    assert.deepEqual([timeline.currentState, timeline.currentStage.status === "observed" && timeline.currentStage.value],
      ["incomplete", "funding"]);
    assert.equal(readFileSync(path, "utf8"), journal, "reading and summarizing left the file as it was");

    // A summary shares nothing with the log, and the journal still takes a new line after the old ones.
    Object.assign(timeline.entries[0].observedStage, { status: "unknown" });
    assert.deepEqual(log.replay(), replayed);
    const { event } = recordOf("reconciliation-required", { key: "e", stage: seen("funding") });
    log.append(event);
    assert.ok(readFileSync(path, "utf8").startsWith(journal));
    assert.equal(summarizeLifecycleTimeline(LAUNCH, new FileEventLog(path, () => SYNTHETIC_TIME).replay()).currentState,
      "awaiting-reconciliation");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
