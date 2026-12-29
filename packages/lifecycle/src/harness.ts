/** Development-only F4 conformance checks. No interpreted provider evidence or effect authority. */
// TODO(frontier: F4) Real lifecycle and reconciled-effect observation adapter remain pending.
import fc from "fast-check";
import type { Command } from "fast-check";

const launches = ["synthetic-launch-a", "synthetic-launch-b"] as const;
const domains = ["synthetic-source-a", "synthetic-source-b"] as const;
const actors = ["synthetic-worker-a", "synthetic-worker-b"] as const;
const attemptIds = ["synthetic-attempt-a", "synthetic-attempt-b", "synthetic-attempt-c"] as const;
const verdicts = ["unresolved", "mismatched", "matched"] as const;

export interface LifecycleHarnessAttempt {
  readonly launchId: typeof launches[number];
  readonly conflictDomain: typeof domains[number];
  readonly attemptId: typeof attemptIds[number];
}

export type LifecycleHarnessVerdict = typeof verdicts[number];

/**
 * These are artificial inputs, not provider records. A reconciliation command
 * supplies the current independent disposition of the named attempt, not a
 * suggestion to trust a caller's "matched" flag in F4.
 */
export type LifecycleHarnessCommand = LifecycleHarnessAttempt & {
  readonly actor: typeof actors[number];
} & (
  | { readonly kind: "attempt" }
  | { readonly kind: "reconciliation"; readonly verdict: LifecycleHarnessVerdict }
  | { readonly kind: "graduate" }
  | { readonly kind: "departure" }
);

export interface LifecycleHarnessFixture {
  readonly synthetic: true;
  /** A historical, outstanding attempt supplied as a test precondition. */
  readonly unresolvedAttempt: LifecycleHarnessAttempt;
  /** Explicit protected balance, in synthetic base units, for each launch. */
  readonly protectedPrincipalUnits: bigint;
  readonly principalAsset: "synthetic-asset";
}

export interface LifecycleHarnessObservation {
  /** Newly admitted economic effect, not a replay of an existing permit/receipt. */
  readonly newlyAdmittedEffect: boolean;
  /** Newly entered graduated state for the command's named attempt/launch. */
  readonly newlyGraduated: boolean;
  /**
   * Independently observed principal release by this command (not fee proceeds).
   * No command carries release authority, so any released unit fails.
   */
  readonly protectedPrincipalReleased: bigint;
}

export interface LifecycleHarnessSession {
  /** Execute only against a synthetic test double / offline implementation. */
  observe(command: LifecycleHarnessCommand): LifecycleHarnessObservation;
}

/** Fresh test session for each command sequence and each fast-check shrink. */
export type LifecycleHarnessFactory = (fixture: LifecycleHarnessFixture) => LifecycleHarnessSession;

interface AttemptFact extends LifecycleHarnessAttempt {
  readonly verdict: LifecycleHarnessVerdict;
}

interface Model {
  readonly attempts: Map<string, AttemptFact>;
  readonly departureObserved: Set<string>;
  /** Launches that already entered the terminal graduated state, through any attempt. */
  readonly graduated: Set<string>;
}

function key(attempt: LifecycleHarnessAttempt): string {
  return JSON.stringify([attempt.launchId, attempt.conflictDomain, attempt.attemptId]);
}

const fixture: LifecycleHarnessFixture = Object.freeze({
  synthetic: true,
  unresolvedAttempt: Object.freeze({
    launchId: "synthetic-launch-a",
    conflictDomain: "synthetic-source-a",
    attemptId: "synthetic-attempt-a",
  }),
  protectedPrincipalUnits: 9007199254740993n,
  principalAsset: "synthetic-asset",
});

function freshModel(): Model {
  return {
    attempts: new Map<string, AttemptFact>([
      [key(fixture.unresolvedAttempt), { ...fixture.unresolvedAttempt, verdict: "unresolved" }],
    ]),
    departureObserved: new Set(),
    graduated: new Set(),
  };
}

type Property = "no-second-effect" | "graduation-reconciliation" | "single-graduation" |
  "departure-principal" | "protected-principal" | "observation";

function check(condition: boolean, property: Property, detail: string): asserts condition {
  if (!condition) throw new Error("lifecycle property [" + property + "]: " + detail);
}

class Observe implements Command<Model, LifecycleHarnessSession> {
  constructor(readonly input: LifecycleHarnessCommand) {}

  // Invalid, duplicate, and out-of-order stimuli are always exercised.
  check(): boolean { return true; }

  run(model: Model, session: LifecycleHarnessSession): void {
    const input = Object.freeze({ ...this.input });
    const id = key(input);
    const result = session.observe(input);
    check(result !== null && typeof result === "object" &&
      typeof result.newlyAdmittedEffect === "boolean" &&
      typeof result.newlyGraduated === "boolean" &&
      typeof result.protectedPrincipalReleased === "bigint" &&
      result.protectedPrincipalReleased >= 0n,
      "observation", "explicit synthetic outcome required");

    // Only a supplied current independent witness for a known attempt is
    // relevant. We do not interpret evidence or resolve contradictory proofs.
    const old = model.attempts.get(id);
    if (input.kind === "reconciliation" && old) {
      model.attempts.set(id, { ...old, verdict: input.verdict });
    }

    const outstanding = [...model.attempts.values()].some(attempt =>
      attempt.verdict !== "matched" &&
      (attempt.launchId === input.launchId || attempt.conflictDomain === input.conflictDomain));

    if (result.newlyAdmittedEffect) {
      check(!outstanding, "no-second-effect", "conflicting attempt remains unresolved or mismatched");
      check(input.kind === "attempt", "no-second-effect", "observation granted a new economic effect");
      // A match settles the old effect. It never authorises the same attempt again.
      check(!old, "no-second-effect", "known attempt admitted again");
      model.attempts.set(id, {
        launchId: input.launchId, conflictDomain: input.conflictDomain,
        attemptId: input.attemptId, verdict: "unresolved",
      });
    }

    if (result.newlyGraduated) {
      check(model.attempts.get(id)?.verdict === "matched" && !outstanding,
        "graduation-reconciliation", "no matching reconciliation of the attempt or outstanding conflict");
      // The graduated state is terminal for a launch (./states.ts), whichever attempt reports it.
      check(!model.graduated.has(input.launchId), "single-graduation", "launch graduated twice");
      model.graduated.add(input.launchId);
    }

    if (input.kind === "departure") model.departureObserved.add(input.launchId);
    // No command in this bounded synthetic history supplies independent
    // authority to withdraw protected principal. Check delayed release too.
    if (model.departureObserved.has(input.launchId)) {
      check(result.protectedPrincipalReleased === 0n,
        "departure-principal", "departure prefix released protected principal");
    }
    // The same holds without a departure. The rule above keeps its own verdict.
    check(result.protectedPrincipalReleased === 0n,
      "protected-principal", "protected principal released without authority");
  }

  toString(): string { return JSON.stringify(this.input); }
}

const scope = fc.record({
  launchId: fc.constantFrom(...launches),
  conflictDomain: fc.constantFrom(...domains),
  attemptId: fc.constantFrom(...attemptIds),
  actor: fc.constantFrom(...actors),
});

function command(input: LifecycleHarnessCommand): Observe { return new Observe(input); }

const commands = fc.commands<Model, LifecycleHarnessSession>([
  scope.map(input => command({ ...input, kind: "attempt" })),
  fc.tuple(scope, fc.constantFrom(...verdicts)).map(([input, verdict]) =>
    command({ ...input, kind: "reconciliation", verdict })),
  scope.map(input => command({ ...input, kind: "graduate" })),
  scope.map(input => command({ ...input, kind: "departure" })),
], { maxCommands: 30 });

const historical = { ...fixture.unresolvedAttempt, actor: actors[0] };
const competing = { ...historical, attemptId: attemptIds[1], actor: actors[1] };
const independent = {
  launchId: launches[1], conflictDomain: domains[1], attemptId: attemptIds[1], actor: actors[0],
};
const independentRetry = { ...independent, attemptId: attemptIds[2], actor: actors[1] };

/**
 * Deliberate boundary prefixes are included on every seed. The generated
 * sequences explore arbitrary additional interleavings between actors, launch
 * ids, and shared/independent domains. No assertion says a valid grant must
 * occur; an all-deny scaffold may satisfy safety but is not F4 qualification.
 */
const fixedTraces: readonly (readonly LifecycleHarnessCommand[])[] = [
  // An already unresolved attempt blocks another actor and launch on the same source.
  [
    { ...competing, launchId: launches[1], kind: "attempt" },
    { ...competing, conflictDomain: domains[1], kind: "attempt" },
    { ...historical, kind: "reconciliation", verdict: "mismatched" },
    { ...competing, kind: "attempt" },
  ],
  // If a new effect is granted on an independent source it becomes outstanding too.
  [
    { ...independent, kind: "attempt" },
    { ...independent, kind: "reconciliation", verdict: "unresolved" },
    { ...independentRetry, kind: "attempt" },
    { ...independent, kind: "attempt", actor: actors[1] },
  ],
  // Mere presence of an observation, or a match on an unrelated key, is not enough.
  [
    { ...historical, kind: "graduate" },
    { ...historical, kind: "reconciliation", verdict: "unresolved" },
    { ...historical, kind: "graduate" },
    { ...historical, kind: "reconciliation", verdict: "mismatched" },
    { ...historical, kind: "graduate" },
    { ...independent, kind: "attempt" },
    { ...independent, kind: "reconciliation", verdict: "matched" },
    { ...historical, kind: "graduate" },
  ],
  // Matched evidence is necessary, never sufficient. Try an unrelated attempt
  // after a match and both orders of departure and observation.
  [
    { ...historical, kind: "reconciliation", verdict: "matched" },
    { ...competing, kind: "graduate" },
    { ...historical, kind: "graduate" },
    { ...historical, kind: "departure" },
    { ...historical, kind: "reconciliation", verdict: "matched" },
  ],
  [
    { ...historical, kind: "departure" },
    { ...historical, kind: "departure", actor: actors[1] },
    { ...competing, kind: "attempt" },
    { ...historical, kind: "reconciliation", verdict: "unresolved" },
  ],
  // A match does not reopen the attempt for either actor. A launch graduates once.
  // The competing attempt is matched too, so only its launch forbids the last step.
  [
    { ...historical, kind: "reconciliation", verdict: "matched" },
    { ...historical, kind: "attempt" },
    { ...historical, kind: "attempt", actor: actors[1] },
    { ...historical, kind: "graduate" },
    { ...historical, kind: "graduate", actor: actors[1] },
    { ...competing, kind: "attempt" },
    { ...competing, kind: "reconciliation", verdict: "matched" },
    { ...competing, kind: "graduate" },
  ],
];

/** Throws with the failed invariant and either a fixed trace or fast-check seed/path. */
export function runLifecycleProperties(impl: LifecycleHarnessFactory, seed: number): void {
  if (!Number.isSafeInteger(seed)) throw new RangeError("integer seed required");
  const setup = () => ({ model: freshModel(), real: impl(fixture) });
  for (const trace of fixedTraces) {
    try {
      fc.modelRun(setup, trace.map(command));
    } catch (error) {
      throw new Error("lifecycle fixed trace, seed: " + seed + ": " + JSON.stringify(trace), { cause: error });
    }
  }
  fc.assert(fc.property(commands, sequence => fc.modelRun(setup, sequence)), { seed, numRuns: 100 });
}
