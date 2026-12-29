/**
 * Refusal pins for unknown states, unknown events and repeated terminal events.
 *
 * reconciliation-transition-guard-invariants.synthetic.test.ts covers the plain sweeps: each known pair, a
 * list of bad names and one replay per edge. This file adds generated misspellings, unknown names on both
 * sides, values that convert to a label, what a refusal reads, repeats after arrival, and the event log.
 *
 * A legal pair is only checked for `allowed: false`. The F4 marker is never named, so the pins outlive it.
 */
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  InMemoryEventLog, LIFECYCLE_EVENT_TYPES, LIFECYCLE_STATES, LifecycleLogError, TERMINAL_STATES,
  canTransition, evaluateTransitionGuard,
} from "../src/index.js";
import type { LifecycleEvent, LifecycleEventType, LifecycleState } from "../src/index.js";
import { SYNTHETIC_EVIDENCE, SYNTHETIC_TIME, syntheticEvent } from "./fixtures/event.synthetic.js";

/** The documented refusal: a returned denial with this exact reason, not a thrown error. */
const ILLEGAL = { allowed: false, reason: "illegal transition" } as const;

/** Hand-written from docs/lifecycle.md, so a wrong table row disagrees with it. */
const FORWARD: Partial<Record<LifecycleState, readonly LifecycleEventType[]>> = {
  "draft": ["validation-recorded"],
  "validated": ["funding-started"],
  "funding": ["publication-observed", "direct-pool-observed"],
  "published": ["curve-trading-observed"],
  "curve-trading": ["graduation-pending-observed"],
  "graduation-pending": ["migration-started"],
  "migrating": ["graduation-observed"],
};
const TERMINAL: readonly unknown[] = ["graduated", "direct-pool-created", "abandoned", "failed"];

function legal(state: unknown, type: unknown): boolean {
  if (!(LIFECYCLE_STATES as readonly unknown[]).includes(state) || TERMINAL.includes(state)) return false;
  if (type === "creator-departure-recorded" || type === "failure-recorded") return true;
  if (type === "incomplete-recorded") return state !== "incomplete";
  // A draft has no effect to reconcile yet.
  if (type === "reconciliation-required") return state !== "draft" && state !== "awaiting-reconciliation";
  return (FORWARD[state as LifecycleState] as readonly unknown[] | undefined)?.includes(type) ?? false;
}

const eventOf = (type: unknown): LifecycleEvent => ({ ...syntheticEvent(), type }) as unknown as LifecycleEvent;
const member = (state: unknown, type: unknown): boolean =>
  canTransition(state as LifecycleState, type as LifecycleEventType);
const verdict = (state: unknown, event: unknown) =>
  evaluateTransitionGuard(state as LifecycleState, event as LifecycleEvent);

function assertIllegal(state: unknown, type: unknown, label: string): void {
  assert.equal(member(state, type), false, label);
  assert.equal(member(state, { type }), false, label);
  assert.deepEqual(verdict(state, eventOf(type)), ILLEGAL, label);
}

const LABELS: readonly string[] = [...LIFECYCLE_STATES, ...LIFECYCLE_EVENT_TYPES];

/** Spellings that a trimming, case-folding, normalising or prefix comparison would accept. */
function misspellings(label: string): string[] {
  const rest = label.slice(1);
  return [
    label.toUpperCase(), label[0]!.toUpperCase() + rest, " " + label, label + " ", label + "\n", label + "\u0000",
    label + "\u200b", label.slice(0, -1), rest, label + "-", label + "," + label,
    String.fromCharCode(label.charCodeAt(0) + 0xfee0) + rest, // Full-width letter: NFKC folds it back.
    ...(label.includes("-") ? [label.replaceAll("-", "_"), label.replaceAll("-", "")] : []),
  ];
}

test("no misspelling of any label is accepted, and no refusal depends on which side is wrong", () => {
  let checked = 0;
  for (const label of LABELS) {
    for (const wrong of misspellings(label)) {
      const name = JSON.stringify(wrong);
      assert.equal(LABELS.includes(wrong), false, name + " is a real label");
      for (const type of LIFECYCLE_EVENT_TYPES) assertIllegal(wrong, type, name + " as state, " + type);
      for (const state of LIFECYCLE_STATES) assertIllegal(state, wrong, state + ", " + name + " as event");
      assertIllegal(wrong, wrong, name + " on both sides");
      checked++;
    }
  }
  const hyphenated = LABELS.filter(label => label.includes("-")).length;
  assert.deepEqual([LABELS.length, checked], [25, 25 * 12 + hyphenated * 2]);
});

test("a state name is never an event type, and swapped arguments are refused", () => {
  assert.equal(new Set(LABELS).size, LABELS.length, "a label is both a state and an event type");
  for (const state of LIFECYCLE_STATES) {
    for (const other of LIFECYCLE_STATES) assertIllegal(state, other, state + " with state " + other);
    for (const type of LIFECYCLE_EVENT_TYPES) assertIllegal(type, state, type + " swapped with " + state);
  }
  for (const missing of [undefined, null]) {
    assertIllegal(missing, missing, "nothing on both sides");
    assert.deepEqual(verdict(missing, missing), ILLEGAL);
  }
});

test("any state and event type follow the hand-written rules and get a repeatable denial", () => {
  const side = (known: readonly string[]) => fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom(...known) }, { weight: 1, arbitrary: fc.constantFrom(...LABELS) },
    { weight: 1, arbitrary: fc.string() }, { weight: 1, arbitrary: fc.anything() },
  );
  let legalRuns = 0;
  let illegalRuns = 0;
  fc.assert(fc.property(side(LIFECYCLE_STATES), side(LIFECYCLE_EVENT_TYPES), (state, type) => {
    const expected = legal(state, type);
    const event = eventOf(type);
    assert.equal(canTransition(state as LifecycleState, event), expected);
    const first = verdict(state, event);
    assert.strictEqual(first.allowed, false);
    if (expected) assert.notEqual(first.reason, ILLEGAL.reason); // A legal pair reaches its own guard.
    else assert.deepEqual(first, ILLEGAL);
    assert.deepEqual(verdict(state, event), first);
    if (expected) legalRuns++;
    else illegalRuns++;
  }), { seed: 3905, numRuns: 2_000 });
  assert.ok(legalRuns > 200 && illegalRuns > 200, legalRuns + " legal, " + illegalRuns + " illegal");
});

test("a value that would convert to a known label is refused without being converted", () => {
  let conversions = 0;
  const posing = (label: string): readonly unknown[] => {
    const convert = (): string => { conversions++; return label; };
    return [
      { toString: convert }, { valueOf: convert }, { [Symbol.toPrimitive]: convert }, { toJSON: convert },
      new String(label), [label], new Set([label]), Symbol.for(label), () => label,
    ];
  };
  for (const state of LIFECYCLE_STATES) {
    for (const type of LIFECYCLE_EVENT_TYPES.filter(candidate => legal(state, candidate))) {
      const label = state + "/" + type;
      assert.equal(member(state, type), true, label + " is legal when both sides are plain text");
      for (const [index, pose] of posing(state).entries()) assertIllegal(pose, type, label + " state pose " + index);
      for (const [index, pose] of posing(type).entries()) assertIllegal(state, pose, label + " event pose " + index);
    }
  }
  assert.equal(conversions, 0);
});

test("a refusal reads the event type once and nothing else, and no verdict writes to the event", () => {
  const states: readonly string[] = [...LIFECYCLE_STATES, "synthetic-state"];
  let refused = 0;
  for (const state of states) {
    for (const type of LIFECYCLE_EVENT_TYPES) {
      const label = state + "/" + type;
      const trace: string[] = [];
      const source = syntheticEvent(type);
      const before = structuredClone(source);
      const note = (trap: string) => (_target: object, key: PropertyKey): never => assert.fail(label + ": " + trap + " " + String(key));
      const event = new Proxy(source, {
        get: (target, key, receiver) => { trace.push(String(key)); return Reflect.get(target, key, receiver) as unknown; },
        set: note("set"), defineProperty: note("define"), deleteProperty: note("delete"),
      });
      const answer = verdict(state, event);
      assert.strictEqual(answer.allowed, false, label);
      assert.deepEqual(source, before, label);
      // Guards may start to read evidence once F4 lands. A refused pair must not get that far.
      if (legal(state, type)) continue;
      assert.deepEqual(answer, ILLEGAL, label);
      assert.deepEqual(trace, ["type"], label);
      refused++;
    }
  }
  assert.equal(refused, 14 * 12 - 41);
});

test("an event type that changes between reads is judged by its first answer only", () => {
  for (const state of LIFECYCLE_STATES) {
    const legalType = LIFECYCLE_EVENT_TYPES.find(type => legal(state, type)) ?? "failure-recorded";
    for (const firstType of ["graduated", "synthetic-event", undefined]) {
      let reads = 0;
      const event = Object.defineProperty({ ...syntheticEvent() }, "type", {
        get: () => reads++ === 0 ? firstType : legalType,
      });
      assert.deepEqual(verdict(state, event), ILLEGAL, state);
      assert.equal(reads, 1, state);
    }
  }
});

// ---------------------------------------------------------------------------------------------------------
// Repeated terminal events

/** One written route to each terminal state. The last event is the terminal one. */
const ROUTES: readonly (readonly [LifecycleState, readonly LifecycleEventType[]])[] = [
  ["graduated", [
    "validation-recorded", "funding-started", "publication-observed", "curve-trading-observed",
    "graduation-pending-observed", "migration-started", "graduation-observed",
  ]],
  ["direct-pool-created", ["validation-recorded", "funding-started", "direct-pool-observed"]],
  ["abandoned", ["validation-recorded", "funding-started", "incomplete-recorded", "creator-departure-recorded"]],
  ["failed", ["validation-recorded", "funding-started", "reconciliation-required", "failure-recorded"]],
];
/** Where each event leads, written by hand. An event never has two targets. */
const TARGET: Readonly<Record<LifecycleEventType, LifecycleState>> = {
  "validation-recorded": "validated", "funding-started": "funding", "publication-observed": "published",
  "curve-trading-observed": "curve-trading", "graduation-pending-observed": "graduation-pending",
  "migration-started": "migrating", "graduation-observed": "graduated", "direct-pool-observed": "direct-pool-created",
  "incomplete-recorded": "incomplete", "creator-departure-recorded": "abandoned", "failure-recorded": "failed",
  "reconciliation-required": "awaiting-reconciliation",
};
/** Follows graph membership only. The package itself never applies a transition. */
const follow = (state: LifecycleState, event: LifecycleEvent): LifecycleState =>
  canTransition(state, event) ? TARGET[event.type] : state;

test("after arrival at a terminal state, repeats and later events leave the launch where it is", () => {
  assert.deepEqual(ROUTES.map(([state]) => state).sort(), [...TERMINAL_STATES].sort());
  for (const [terminal, route] of ROUTES) {
    const visited = route.reduce<LifecycleState[]>(
      (states, type) => [...states, follow(states.at(-1)!, syntheticEvent(type))], ["draft"]);
    assert.equal(visited.at(-1), terminal);
    assert.equal(new Set(visited).size, route.length + 1, terminal + ": every event on the route moved the launch");
    const arrival = syntheticEvent(route.at(-1));
    const repeats: LifecycleEvent[] = [
      arrival, arrival, { ...arrival, idempotencyKey: "synthetic-retry" },
      { ...arrival, evidenceRefs: [] },
      // Stronger evidence than the first report does not buy a second transition either.
      { ...arrival, step: {
        ...arrival.step, finality: { status: "observed", value: "finalized", evidence: SYNTHETIC_EVIDENCE },
      } },
      // The whole route again, then each event type in both orders.
      ...[...route, ...LIFECYCLE_EVENT_TYPES, ...[...LIFECYCLE_EVENT_TYPES].reverse()].map(type => syntheticEvent(type)),
    ];
    const state = repeats.reduce((current, event) => {
      assert.deepEqual(verdict(current, event), ILLEGAL, terminal + "/" + event.type);
      return follow(current, event);
    }, visited.at(-1)!);
    assert.equal(state, terminal);
  }
});

test("the log may keep a repeated terminal report as a fact, but the guard always refuses it", () => {
  for (const [terminal, route] of ROUTES) {
    let ticks = 0;
    const log = new InMemoryEventLog(() => { ticks++; return SYNTHETIC_TIME; });
    const arrival = syntheticEvent(route.at(-1), "synthetic-arrival");
    const first = log.append(arrival);
    // The same key and facts return the first record, so nothing new is stored or timed.
    assert.deepEqual(log.append(arrival), first, terminal);
    assert.deepEqual([log.replay().length, ticks], [1, 1], terminal);
    // A second ending under the same key contradicts the first one.
    for (const [other, otherRoute] of ROUTES) {
      if (other === terminal) continue;
      assert.throws(() => log.append(syntheticEvent(otherRoute.at(-1), "synthetic-arrival")), {
        name: "LifecycleLogError", message: "conflicting reuse of lifecycle idempotency key",
      }, terminal + " then " + other);
    }
    assert.deepEqual(log.replay(), [first], terminal);
    // The log records reports and does not judge them. A new key is a new report, not a new transition.
    const repeat = log.append(syntheticEvent(route.at(-1), "synthetic-repeat"));
    assert.notEqual(repeat.id, first.id, terminal);
    assert.deepEqual(log.replay(), [first, repeat], terminal);
    for (const { event } of log.replay()) assert.deepEqual(verdict(terminal, event), ILLEGAL, terminal);
  }
});

test("the guard and the log refuse the same unknown event types, each in its documented way", () => {
  const log = new InMemoryEventLog(() => assert.fail("a refused event must not read the clock"));
  const unknown: readonly unknown[] = [
    ...LIFECYCLE_STATES, ...LIFECYCLE_EVENT_TYPES.flatMap(misspellings), "", "__proto__", "constructor", 0, true, null,
  ];
  for (const type of unknown) {
    const label = JSON.stringify(type);
    const event = eventOf(type);
    for (const state of LIFECYCLE_STATES) assert.deepEqual(verdict(state, event), ILLEGAL, state + "/" + label);
    assert.throws(() => log.append(event), error => {
      assert.ok(error instanceof LifecycleLogError, label);
      assert.match(error.message, /^invalid lifecycle log field: enum \(validation-recorded, /, label);
      return true;
    });
  }
  assert.deepEqual(log.replay(), []);
  // The same shape with a known type is accepted, so the type alone caused each refusal above.
  const accepting = new InMemoryEventLog(() => SYNTHETIC_TIME);
  for (const type of LIFECYCLE_EVENT_TYPES) {
    assert.equal(accepting.append({ ...syntheticEvent(type, type) }).event.type, type);
  }
});
