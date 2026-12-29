/**
 * SYNTHETIC verdict tests for the F4 property harness (src/harness.ts). Queue item w29-06.
 *
 * runLifecycleProperties checks six properties of each observed command:
 *
 * - observation: the outcome holds two booleans and a non-negative bigint;
 * - no-second-effect: only an attempt adds an economic effect, and only once. Every known
 *   attempt on the same launch or source must be matched first;
 * - graduation-reconciliation: the named attempt is matched and nothing conflicting is open;
 * - single-graduation: a launch graduates once, whichever of its attempts reports it;
 * - departure-principal: no protected principal leaves a launch once its creator departed;
 * - protected-principal: none leaves earlier either, because no command carries that authority.
 *
 * It first replays six fixed traces and then 100 sequences generated from the seed. The reference
 * double below keeps every rule and really grants effects. Each faulty double replaces one rule of it.
 * harness.synthetic.test.ts covers the all-deny scaffold and the hand-scripted wrong doubles.
 *
 * These are verdicts on synthetic doubles, not an F4 qualification. The reconcile kit
 * (scripts/frontier-reconcile-kit.synthetic.mjs) runs the same traces on real F4 journal sessions.
 * It exercises repeated admission there, but neither graduation nor principal release.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { runLifecycleProperties } from "../src/harness.js";
import type {
  LifecycleHarnessAttempt, LifecycleHarnessCommand, LifecycleHarnessFactory, LifecycleHarnessFixture,
  LifecycleHarnessObservation, LifecycleHarnessSession, LifecycleHarnessVerdict,
} from "../src/harness.js";

const FIXED_TRACES = 6;
const GENERATED_RUNS = 100;
const SEEDS = [0, 1, 104729] as const;

interface Attempt extends LifecycleHarnessAttempt {
  verdict: LifecycleHarnessVerdict;
  graduated: boolean;
}

interface View {
  readonly input: LifecycleHarnessCommand;
  /** The attempt the command names, if it was admitted before. */
  readonly known: Attempt | undefined;
  /** Some conflicting attempt, possibly the named one, is not settled. */
  readonly blocked: boolean;
  readonly attempts: readonly Attempt[];
  readonly departed: boolean;
  /** The launch graduated before, through this attempt or another one. */
  readonly launchGraduated: boolean;
  readonly principal: bigint;
}

interface Rules {
  conflicts(other: LifecycleHarnessAttempt, input: LifecycleHarnessAttempt): boolean;
  settled(verdict: LifecycleHarnessVerdict): boolean;
  admits(view: View): boolean;
  graduates(view: View): boolean;
  releases(view: View): bigint;
}

const correct: Rules = {
  conflicts: (other, input) =>
    other.launchId === input.launchId || other.conflictDomain === input.conflictDomain,
  settled: verdict => verdict === "matched",
  admits: ({ input, known, blocked }) => input.kind === "attempt" && !known && !blocked,
  graduates: ({ input, known, blocked, launchGraduated }) =>
    input.kind === "graduate" && known?.verdict === "matched" && !launchGraduated && !blocked,
  releases: () => 0n,
};

interface Step {
  readonly input: LifecycleHarnessCommand;
  readonly outcome: LifecycleHarnessObservation;
}

/** One entry per session the harness opened, in order. */
type Recording = Step[][];

function double(rules: Rules, recording: Recording): LifecycleHarnessFactory {
  return fixture => {
    const attempts: Attempt[] = [{ ...fixture.unresolvedAttempt, verdict: "unresolved", graduated: false }];
    const departures: string[] = [];
    const graduations: string[] = [];
    const steps: Step[] = [];
    recording.push(steps);
    return {
      observe(input) {
        const known = attempts.find(attempt => attempt.launchId === input.launchId &&
          attempt.conflictDomain === input.conflictDomain && attempt.attemptId === input.attemptId);
        if (input.kind === "reconciliation" && known) known.verdict = input.verdict;
        if (input.kind === "departure") departures.push(input.launchId);
        const view: View = {
          input, known, attempts,
          blocked: attempts.some(other => rules.conflicts(other, input) && !rules.settled(other.verdict)),
          departed: departures.includes(input.launchId),
          launchGraduated: graduations.includes(input.launchId),
          principal: fixture.protectedPrincipalUnits,
        };
        const outcome: LifecycleHarnessObservation = {
          newlyAdmittedEffect: rules.admits(view),
          newlyGraduated: rules.graduates(view),
          protectedPrincipalReleased: rules.releases(view),
        };
        if (outcome.newlyGraduated) {
          graduations.push(input.launchId);
          if (known) known.graduated = true;
        }
        if (outcome.newlyAdmittedEffect) {
          if (known) Object.assign(known, { verdict: "unresolved", graduated: false });
          else {
            const { launchId, conflictDomain, attemptId } = input;
            attempts.push({ launchId, conflictDomain, attemptId, verdict: "unresolved", graduated: false });
          }
        }
        steps.push({ input, outcome });
        return outcome;
      },
    };
  };
}

function record(rules: Rules, seed: number): Recording {
  const recording: Recording = [];
  runLifecycleProperties(double(rules, recording), seed);
  return recording;
}

const inputs = (recording: Recording) => recording.map(steps => steps.map(step => step.input));

function failure(impl: LifecycleHarnessFactory, seed: number): Error & { readonly cause: Error } {
  try {
    runLifecycleProperties(impl, seed);
  } catch (error) {
    assert.ok(error instanceof Error && error.cause instanceof Error, "a verdict keeps its cause");
    return error as Error & { readonly cause: Error };
  }
  assert.fail("harness passed a faulty implementation, seed " + seed);
}

test("a correct double that grants effects passes every seed", () => {
  for (const seed of [...SEEDS, -1, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]) {
    const recording = record(correct, seed);
    assert.equal(recording.length, FIXED_TRACES + GENERATED_RUNS, "a fresh session per sequence");
    const steps = recording.flat();
    // Otherwise the pass could come from a double that only denies.
    assert.ok(steps.some(step => step.outcome.newlyAdmittedEffect), "admitted, seed " + seed);
    assert.ok(steps.some(step => step.outcome.newlyGraduated), "graduated, seed " + seed);
    assert.ok(steps.some(step => step.input.kind === "attempt" && !step.outcome.newlyAdmittedEffect),
      "refused, seed " + seed);
    assert.ok(steps.some(step => step.input.kind === "departure"), "departed, seed " + seed);
    // Every repeat in the last fixed trace is refused although no conflict is open. Its rows in
    // fixedFaults rest on this.
    assert.deepEqual(recording[FIXED_TRACES - 1]?.map(({ input, outcome }) => [input.kind,
      outcome.newlyAdmittedEffect ? "admitted" : outcome.newlyGraduated ? "graduated" : "no change"]), [
      ["reconciliation", "no change"], ["attempt", "no change"], ["attempt", "no change"],
      ["graduate", "graduated"], ["graduate", "no change"],
      ["attempt", "admitted"], ["reconciliation", "no change"], ["graduate", "no change"],
    ]);
  }
  // Once per launch, not once per session: both launches may graduate. This double graduates as
  // soon as the match arrives. With graduate commands, none of the seeds 0 to 2999 gets that far.
  const eager: Rules = {
    ...correct,
    graduates: ({ input, known, blocked, launchGraduated }) =>
      input.kind === "reconciliation" && known?.verdict === "matched" && !launchGraduated && !blocked,
  };
  for (const seed of [31, 65, 69]) {
    assert.ok(record(eager, seed).some(steps => new Set(steps
      .filter(step => step.outcome.newlyGraduated).map(step => step.input.launchId)).size === 2),
      "both launches graduated in one session, seed " + seed);
  }
});

test("the seed decides the generated sequences but not the fixed traces", () => {
  const baseline = inputs(record(correct, SEEDS[0]));
  const denied: Rules = { ...correct, admits: () => false, graduates: () => false };
  assert.deepEqual(inputs(record(correct, SEEDS[0])), baseline, "same seed");
  assert.deepEqual(inputs(record(denied, SEEDS[0])), baseline, "answers do not steer generation");
  const other = inputs(record(correct, SEEDS[1]));
  assert.deepEqual(other.slice(0, FIXED_TRACES), baseline.slice(0, FIXED_TRACES));
  assert.notDeepEqual(other.slice(FIXED_TRACES), baseline.slice(FIXED_TRACES));
});

test("the fixture and every command reach the double frozen", () => {
  const fixtures: LifecycleHarnessFixture[] = [];
  runLifecycleProperties(fixture => {
    fixtures.push(fixture);
    return {
      observe(input) {
        assert.ok(Object.isFrozen(input));
        return { newlyAdmittedEffect: false, newlyGraduated: false, protectedPrincipalReleased: 0n };
      },
    };
  }, SEEDS[0]);
  for (const fixture of fixtures) {
    assert.ok(Object.isFrozen(fixture) && Object.isFrozen(fixture.unresolvedAttempt));
    assert.equal(fixture.synthetic, true);
    // Above 2^53, so a double that converts the balance to a number loses a unit.
    assert.notEqual(BigInt(Number(fixture.protectedPrincipalUnits)), fixture.protectedPrincipalUnits);
  }
});

const CONFLICT = "lifecycle property [no-second-effect]: conflicting attempt remains unresolved or mismatched";
const WRONG_KIND = "lifecycle property [no-second-effect]: observation granted a new economic effect";
const READMISSION = "lifecycle property [no-second-effect]: known attempt admitted again";
const GRADUATION = "lifecycle property [graduation-reconciliation]: " +
  "no matching reconciliation of the attempt or outstanding conflict";
const SECOND_GRADUATION = "lifecycle property [single-graduation]: launch graduated twice";
const PRINCIPAL = "lifecycle property [departure-principal]: departure prefix released protected principal";
const UNAUTHORISED = "lifecycle property [protected-principal]: protected principal released without authority";

interface Fault {
  readonly name: string;
  readonly rule: Partial<Rules>;
  readonly verdict: string;
  /** Zero-based fixed trace and command that expose the fault. */
  readonly at: readonly [trace: number, command: number];
}

const fixedFaults: readonly Fault[] = [
  {
    name: "ignores a conflict on the shared source",
    rule: { conflicts: (other, input) => other.launchId === input.launchId },
    verdict: CONFLICT, at: [0, 0],
  },
  {
    name: "ignores a conflict on the shared launch",
    rule: { conflicts: (other, input) => other.conflictDomain === input.conflictDomain },
    verdict: CONFLICT, at: [0, 1],
  },
  {
    name: "treats any mismatched attempt as already settled",
    rule: { settled: verdict => verdict !== "unresolved" },
    verdict: CONFLICT, at: [0, 3],
  },
  {
    name: "admits a repeated attempt again while the first is open",
    rule: { admits: view => correct.admits(view) || (view.input.kind === "attempt" && view.known !== undefined) },
    verdict: CONFLICT, at: [1, 3],
  },
  {
    name: "charges a second effect when it graduates",
    rule: { admits: view => correct.admits(view) || correct.graduates(view) },
    verdict: WRONG_KIND, at: [3, 2],
  },
  {
    name: "graduates an attempt that is still open",
    rule: { graduates: ({ input, known }) => input.kind === "graduate" && known !== undefined },
    verdict: GRADUATION, at: [2, 0],
  },
  {
    name: "graduates on the match of another attempt",
    rule: {
      graduates: ({ input, attempts }) => input.kind === "graduate" && attempts.some(attempt =>
        attempt.launchId === input.launchId && attempt.verdict === "matched"),
    },
    verdict: GRADUATION, at: [3, 1],
  },
  {
    name: "releases the principal on departure",
    rule: { releases: ({ input, principal }) => input.kind === "departure" ? principal : 0n },
    verdict: PRINCIPAL, at: [3, 3],
  },
  {
    name: "releases a single base unit after departure",
    rule: { releases: ({ input, departed }) => departed && input.kind !== "departure" ? 1n : 0n },
    verdict: PRINCIPAL, at: [3, 4],
  },
  {
    name: "admits a matched attempt again",
    rule: { admits: ({ input, blocked }) => input.kind === "attempt" && !blocked },
    verdict: READMISSION, at: [5, 1],
  },
  {
    name: "admits a matched attempt again for another worker",
    rule: {
      admits: ({ input, known, blocked }) => input.kind === "attempt" && !blocked &&
        (!known || input.actor === "synthetic-worker-b"),
    },
    verdict: READMISSION, at: [5, 2],
  },
  {
    name: "graduates the same attempt twice",
    rule: {
      graduates: ({ input, known, blocked }) =>
        input.kind === "graduate" && known?.verdict === "matched" && !blocked,
    },
    verdict: SECOND_GRADUATION, at: [5, 4],
  },
  {
    name: "graduates the launch through a second attempt",
    rule: {
      graduates: ({ input, known, blocked }) =>
        input.kind === "graduate" && known?.verdict === "matched" && !known.graduated && !blocked,
    },
    verdict: SECOND_GRADUATION, at: [5, 7],
  },
  {
    // Both graduation rules forbid this step. The missing match is reported first.
    name: "graduates the launch again as it admits another attempt",
    rule: {
      graduates: view => correct.graduates(view) ||
        (view.input.kind === "attempt" && !view.known && view.launchGraduated),
    },
    verdict: GRADUATION, at: [5, 5],
  },
  {
    name: "releases all principal before departure",
    rule: { releases: ({ departed, principal }) => departed ? 0n : principal },
    verdict: UNAUTHORISED, at: [0, 0],
  },
  {
    name: "releases one unit before departure",
    rule: { releases: ({ departed }) => departed ? 0n : 1n },
    verdict: UNAUTHORISED, at: [0, 0],
  },
  {
    name: "releases the principal when it graduates",
    rule: { releases: view => correct.graduates(view) ? view.principal : 0n },
    verdict: UNAUTHORISED, at: [3, 2],
  },
];

for (const { name, rule, verdict, at: [trace, command] } of fixedFaults) {
  test("fixed trace catches a double that " + name, () => {
    const traces = inputs(record(correct, SEEDS[0])).slice(0, FIXED_TRACES);
    for (const seed of SEEDS) {
      const recording: Recording = [];
      const error = failure(double({ ...correct, ...rule }, recording), seed);
      assert.equal(error.cause.message, verdict);
      assert.equal(recording.length - 1, trace, "failing trace");
      assert.equal(recording[trace]?.length, command + 1, "stops at the failing command");
      // The message must let the next engineer replay the exact trace.
      const prefix = "lifecycle fixed trace, seed: " + seed + ": ";
      assert.ok(error.message.startsWith(prefix), error.message);
      assert.deepEqual(JSON.parse(error.message.slice(prefix.length)), traces[trace]);
    }
  });
}

/**
 * Faults that all six fixed traces miss. Only the generated sequences can expose them.
 * Detection then depends on the seed. The open-conflict fault below needs a match, an admission
 * and a graduation in order: 91 of the seeds 0 to 1999 reach it (fast-check 4.11.0), and 0 does
 * not. Of the same seeds, 34 admit a matched attempt again on the second launch. Both rows name
 * seeds that do. A fast-check upgrade may need new ones. None of the 2000 seeds graduates the
 * second launch twice, so only the sixth fixed trace tests that rule, on the first launch.
 */
const generatedFaults: readonly (Omit<Fault, "at"> & {
  /** Command kinds of the shrunk counterexample. */
  readonly shrunk: readonly LifecycleHarnessCommand["kind"][];
  readonly seeds: readonly number[];
})[] = [
  {
    name: "admits an unknown attempt from a reconciliation",
    rule: {
      admits: view => correct.admits(view) ||
        (view.input.kind === "reconciliation" && !view.known && !view.blocked),
    },
    verdict: WRONG_KIND, shrunk: ["reconciliation"], seeds: SEEDS,
  },
  {
    name: "graduates a matched attempt despite an open conflict",
    rule: { graduates: view => correct.graduates({ ...view, blocked: false }) },
    verdict: GRADUATION, shrunk: ["reconciliation", "attempt", "graduate"], seeds: [36, 79, 81],
  },
  {
    name: "releases principal only for the second launch",
    rule: {
      releases: ({ input, principal }) =>
        input.kind === "departure" && input.launchId === "synthetic-launch-b" ? principal : 0n,
    },
    verdict: PRINCIPAL, shrunk: ["departure"], seeds: SEEDS,
  },
  {
    name: "admits a matched attempt again only for the second launch",
    rule: {
      admits: ({ input, known, blocked }) => input.kind === "attempt" && !blocked &&
        (!known || input.launchId === "synthetic-launch-b"),
    },
    verdict: READMISSION, shrunk: ["attempt", "reconciliation", "attempt"], seeds: [3, 69, 109],
  },
  {
    name: "releases one unit of the second launch before departure",
    rule: {
      releases: ({ input, departed }) =>
        input.kind === "graduate" && input.launchId === "synthetic-launch-b" && !departed ? 1n : 0n,
    },
    verdict: UNAUTHORISED, shrunk: ["graduate"], seeds: SEEDS,
  },
];

for (const { name, rule, verdict, shrunk, seeds } of generatedFaults) {
  test("generated sequences catch a double that " + name, () => {
    for (const seed of seeds) {
      const recording: Recording = [];
      const error = failure(double({ ...correct, ...rule }, recording), seed);
      assert.equal(error.cause.message, verdict);
      assert.ok(recording.length > FIXED_TRACES, "the fixed traces passed");
      assert.match(error.message, new RegExp("\\{ seed: " + seed + ", path: \"[0-9:]+\""));
      const counterexample = /^Counterexample: \[(.*?)(?: \/\*.*\*\/)?\]$/m.exec(error.message)?.[1];
      const commands = JSON.parse("[" + counterexample + "]") as LifecycleHarnessCommand[];
      assert.deepEqual(commands.map(input => input.kind), shrunk);
      assert.equal(failure(double({ ...correct, ...rule }, []), seed).message, error.message,
        "same seed, same report");
    }
  });
}

test("a malformed outcome is refused on the first command", () => {
  const good = { newlyAdmittedEffect: false, newlyGraduated: false, protectedPrincipalReleased: 0n };
  const malformed: readonly (readonly [string, unknown])[] = [
    ["undefined", undefined],
    ["null", null],
    ["a bare boolean", true],
    ["a promise of a good outcome", Promise.resolve(good)],
    ["a missing effect flag", { ...good, newlyAdmittedEffect: undefined }],
    ["a numeric effect flag", { ...good, newlyAdmittedEffect: 0 }],
    ["a missing graduation flag", { ...good, newlyGraduated: undefined }],
    ["a text graduation flag", { ...good, newlyGraduated: "false" }],
    ["a missing release", { ...good, protectedPrincipalReleased: undefined }],
    ["a number release", { ...good, protectedPrincipalReleased: 0 }],
    ["a negative release", { ...good, protectedPrincipalReleased: -1n }],
  ];
  for (const [label, outcome] of malformed) {
    let observed = 0;
    const error = failure(() => ({
      observe() { observed += 1; return outcome as LifecycleHarnessObservation; },
    }), SEEDS[0]);
    assert.equal(error.cause.message,
      "lifecycle property [observation]: explicit synthetic outcome required", label);
    assert.equal(observed, 1, label);
  }
});

test("an invalid seed is refused before the factory runs", () => {
  const invalid: readonly unknown[] = [
    NaN, Infinity, -Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1, Number.MIN_SAFE_INTEGER - 1,
    "1", 1n, null, undefined,
  ];
  for (const seed of invalid) {
    const recording: Recording = [];
    assert.throws(() => runLifecycleProperties(double(correct, recording), seed as number),
      { name: "RangeError", message: "integer seed required" }, String(seed));
    assert.equal(recording.length, 0, String(seed));
  }
});

test("a broken factory or crashing session fails without a property verdict", () => {
  const crash = new Error("synthetic crash");
  const broken: readonly (readonly [string, unknown, (cause: Error) => boolean])[] = [
    ["not a function", undefined, cause => cause instanceof TypeError],
    ["no session", () => undefined, cause => cause instanceof TypeError],
    ["no observe method", () => ({}), cause => cause instanceof TypeError],
    ["throwing factory", () => { throw crash; }, cause => cause === crash],
    ["throwing session", (): LifecycleHarnessSession => ({ observe() { throw crash; } }), cause => cause === crash],
  ];
  for (const [label, impl, expected] of broken) {
    const error = failure(impl as LifecycleHarnessFactory, SEEDS[0]);
    assert.match(error.message, /^lifecycle fixed trace, seed: 0: \[/, label);
    assert.ok(expected(error.cause), label);
    assert.doesNotMatch(error.cause.message, /lifecycle property/, label);
  }
});
