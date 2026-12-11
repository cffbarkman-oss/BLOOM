import assert from "node:assert/strict";
import test from "node:test";
import { emptyJournal, step } from "../src/f4-reconcile.js";

type Journal = ReturnType<typeof emptyJournal>;
type Command = Parameters<typeof step>[1];
type Decision = ReturnType<typeof step>["decision"];
type Reserve = Extract<Command, { kind: "reserve" }>;
type Observation = Extract<Command, { kind: "observe" }>;
type Fact = Observation["fact"];

// §4.4 and §5a.5 finite synthetic domain. No venue, chain or driver model.
// The numbers denote counts (Number) or abstract base units (bigint).
const OBSERVATION_LIMIT = 4;
const synthetic = true;
const reserve = (attempt: string, resources: readonly string[], patch: Partial<Reserve> = {}): Reserve =>
  ({
    kind: "reserve", attempt, operation: attempt, milestone: attempt + "-milestone",
    consent: attempt + "-consent", message: attempt + "-message", resources,
    hold: 2n, cap: 2n, maxAttempts: 1n, expected: 2n, partial: null, residualOf: null,
    ...patch,
  });
const progress = (status: Extract<Fact, { kind: "progress" }>["status"]): Fact =>
  ({ kind: "progress", status });
const proof = (
  basis: Extract<Fact, { kind: "proof" }>["basis"],
  patch: Partial<Extract<Fact, { kind: "proof" }>> = {},
): Fact => ({
  kind: "proof", basis, qualified: true, scopeMatches: true, complete: true, finalized: true,
  noFurtherEffect: true, actual: 2n, delivered: 2n, contradiction: false, ...patch,
});
const success = proof("chain-success");
const failure = proof("chain-failure", { actual: 1n, delivered: 0n });
const noDispatch = proof("no-dispatch", { actual: 0n, delivered: 0n, finalized: false });
const nonInclusion = proof("negative-history", { actual: 0n, delivered: 0n });
const mismatch = proof("chain-success", { contradiction: true, actual: 2n, delivered: 1n });
const unknownMismatch = proof("chain-success", { contradiction: true, complete: false, actual: null, delivered: null });

interface Cohort {
  readonly name: string;
  readonly plans: readonly Reserve[];
  readonly observations: readonly (readonly Observation[])[];
  readonly controls?: readonly Command[];
  readonly required: readonly Decision[];
  readonly maxConcurrent: number;
}
const packets = (attempt: string, facts: readonly Fact[]): Observation[] =>
  facts.map((fact, index) => ({ kind: "observe", attempt, id: attempt + "-fact-" + index, fact }));

const intersects = (left: readonly string[], right: readonly string[]): boolean => left.some(key => right.includes(key));
const encode = (value: unknown): string =>
  JSON.stringify(value, (_key, part: unknown) => typeof part === "bigint" ? part.toString() + "n" : part);
const factCache = new WeakMap<Fact, string>();
function factKey(fact: Fact): string {
  let key = factCache.get(fact);
  if (key === undefined) {
    key = encode(fact);
    factCache.set(fact, key);
  }
  return key;
}

// Canonical financial-state equivalence: fixed plan identities bind immutable
// payloads; keep every accepted fact and the immutable historic posting. The
// ordering of attempts for DISTINCT operations and independent fact IDs is
// audit-only. Keep same-operation reservation order and same-ID fact order.
// Decisions are asserted on every incoming edge, even those returning to a
// previously visited state. No closure, fence, amount or freeze bit is elided.
const cmp = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
function stateKey(journal: Journal): string {
  const attempts = [...journal.attempts].sort((a, b) => cmp(a.plan.operation, b.plan.operation));
  return encode([
    journal.intact,
    [...journal.consumedMilestones].sort(),
    [...journal.frozenResources].sort(),
    [...journal.revokedResources].sort(),
    attempts.map(a => [
      a.plan.attempt, a.phase, a.resolution, a.everExposed, a.hold, a.posted, a.posting,
      [...a.facts].sort((x, y) => cmp(x.id, y.id)).map(f => [f.id, factKey(f.fact), f.comparableActual]),
    ]),
  ]);
}

function checkState(journal: Journal): void {
  const attemptIds = new Set<string>();
  const consents = new Set<string>();
  const messages = new Set<string>();
  const active: (typeof journal.attempts)[number][] = [];
  for (const a of journal.attempts) {
    // Durable identity and admission are unique; a hold can be disposed only
    // with a posting, and no accounted gross debit or fee is rounded away.
    assert.ok(!attemptIds.has(a.plan.attempt), "repeat attempt");
    assert.ok(!consents.has(a.plan.consent), "repeat consent");
    assert.ok(!messages.has(a.plan.message), "repeat exact message");
    attemptIds.add(a.plan.attempt);
    consents.add(a.plan.consent);
    messages.add(a.plan.message);
    if (a.phase === "closed") {
      assert.equal(a.hold, 0n, "closed attempt retains hold");
      assert.notEqual(a.posting, null, "closed attempt without durable disposition");
      assert.equal(a.posted, a.posting?.gross, "posted total differs from gross disposition");
    } else {
      assert.equal(a.hold, a.plan.hold, "unresolved actuals lose hold");
      assert.equal(a.posted, null, "posted before terminal accounting");
      assert.equal(a.posting, null, "posting before terminal accounting");
      assert.ok(!active.some(b => intersects(a.plan.resources, b.plan.resources)),
        "two unresolved effects on overlapping scopes");
      active.push(a);
    }
    if (a.resolution === "mismatched") {
      assert.ok(a.plan.resources.every(key => journal.frozenResources.includes(key)), "mismatch not frozen");
    }
    if (a.posting?.resolution === "matched-success" || a.posting?.resolution === "matched-partial") {
      assert.ok(journal.consumedMilestones.includes(a.plan.milestone), "matched completion not consumed");
    }
    if (a.posted !== null) assert.ok(a.posted >= 0n, "negative gross debit");
  }
  for (const operation of new Set(journal.attempts.map(a => a.plan.operation))) {
    const sameOp = journal.attempts.filter(a => a.plan.operation === operation);
    const original = sameOp[0].plan;
    assert.ok(BigInt(sameOp.length) <= original.maxAttempts, "attempt limit reset");
    const committed = sameOp.reduce((sum, a) => sum + a.hold + (a.posted ?? 0n), 0n);
    // §4.3: a known over-cap actual must still be posted truthfully and
    // freeze. If an earlier receipt is contradicted later, its historical
    // posting is retained; never manufacture cap by deleting it.
    if (committed > original.cap) {
      assert.ok(sameOp.some(a => a.resolution === "mismatched"), "cap breach without incident");
    }
  }
}

function checkTransition(before: Journal, command: Command, after: Journal, decision: Decision): void {
  // An identity-preserving stutter cannot add an attempt, disposition or
  // change authority. Its state was already checked at reachability.
  if (before === after) {
    assert.ok(decision !== "reserved" && decision !== "exposed" && decision !== "closed" &&
      decision !== "observed", "new fact or effect on stutter");
    if (before.intact && command.kind === "observe" && command.fact.kind === "proof" &&
        command.fact.qualified && command.fact.scopeMatches && command.fact.contradiction) {
      const a = before.attempts.find(x => x.plan.attempt === command.attempt);
      if (a) assert.ok(a.plan.resources.every(r => before.frozenResources.includes(r)), "contradiction discarded");
    }
    return;
  }
  if (decision === "denied" || decision === "duplicate" || decision === "restarted") {
    assert.deepEqual(after, before, "denial/replay changed journal");
    return;
  }
  for (const key of before.frozenResources) {
    assert.ok(after.frozenResources.includes(key), "freeze erased");
  }
  for (const milestone of before.consumedMilestones) {
    assert.ok(after.consumedMilestones.includes(milestone), "milestone forgotten");
  }
  for (const key of before.revokedResources) {
    assert.ok(after.revokedResources.includes(key), "revocation erased");
  }
  if (!before.intact) assert.equal(after.intact, false, "corrupt prefix became authorizing");
  // Previously accounted effects and their immutable intent never change;
  // late contradictory evidence freezes authority, not history.
  for (const prev of before.attempts) {
    const next = after.attempts.find(a => a.plan.attempt === prev.plan.attempt);
    assert.ok(next, "attempt forgotten");
    if (next.plan !== prev.plan) assert.deepEqual(next.plan, prev.plan, "immutable expected plan rewritten");
    assert.ok(next.facts.length >= prev.facts.length, "fact history truncated");
    for (let i = 0; i < prev.facts.length; i++) {
      if (next.facts[i] !== prev.facts[i]) assert.deepEqual(next.facts[i], prev.facts[i], "fact history altered");
    }
    if (prev.posting !== null) {
      if (next.posting !== prev.posting) assert.deepEqual(next.posting, prev.posting, "duplicate or replacement of prior posting");
      assert.equal(next.posted, prev.posted, "posted gross changed");
    }
    if (prev.resolution === "mismatched") assert.equal(next.resolution, "mismatched", "incident classification forgotten");
    if (prev.everExposed) assert.equal(next.everExposed, true, "possible exposure forgotten");
    if (command.kind === "observe" && prev.plan.attempt !== command.attempt) {
      assert.equal(next.hold, prev.hold, "other-attempt observation disposed hold");
      assert.equal(next.posted, prev.posted, "other-attempt observation posted actual");
    }
    if (prev.phase === "closed") assert.equal(next.phase, "closed", "closed disposition replayed");
  }
  if (decision === "reserved") {
    assert.equal(command.kind, "reserve");
    assert.equal(after.attempts.length, before.attempts.length + 1);
    assert.equal(before.intact, true, "reservation from corrupt journal");
    assert.ok(!intersects(command.resources, before.frozenResources), "reservation on frozen scope");
    assert.ok(!intersects(command.resources, before.revokedResources), "reservation on revoked scope");
    assert.ok(!before.attempts.some(a => a.phase !== "closed" && intersects(command.resources, a.plan.resources)),
      "reservation conflicts with unresolved predecessor");
    assert.ok(!before.consumedMilestones.includes(command.milestone), "fulfilled milestone reissued");
    const admitted = after.attempts.find(a => a.plan.attempt === command.attempt);
    assert.ok(admitted);
    assert.deepEqual(admitted.plan, { ...command, resources: [...command.resources].sort() });
    assert.equal(admitted.hold, command.hold);
    assert.equal(admitted.everExposed, false);
    assert.equal(admitted.posting, null);
  } else {
    assert.equal(after.attempts.length, before.attempts.length, "nonreservation created durable grant");
  }
  if (decision === "exposed") {
    assert.equal(command.kind, "expose");
    const prev = before.attempts.find(a => a.plan.attempt === command.attempt);
    const next = after.attempts.find(a => a.plan.attempt === command.attempt);
    assert.ok(prev && next);
    assert.equal(prev.phase, "reserved");
    assert.equal(prev.everExposed, false, "second exposure");
    assert.equal(next.everExposed, true);
    assert.equal(before.intact, true);
    assert.ok(!intersects(prev.plan.resources, before.frozenResources));
    assert.ok(!intersects(prev.plan.resources, before.revokedResources));
  }
  if (command.kind === "observe") {
    const prev = before.attempts.find(a => a.plan.attempt === command.attempt);
    const next = after.attempts.find(a => a.plan.attempt === command.attempt);
    if (prev && next) {
      const { fact } = command;
      if (fact.kind === "progress" || !fact.qualified || !fact.scopeMatches) {
        assert.equal(next.hold, prev.hold, "incomplete/unverified observation released hold");
        assert.equal(next.posted, prev.posted, "incomplete/unverified observation posted actual");
        assert.equal(next.resolution, prev.resolution, "progress/hint reclassified authoritative outcome");
        assert.deepEqual(after.frozenResources, before.frozenResources, "unqualified hint froze scope");
      } else {
        // No chain completion can be attributed before possible exposure;
        // proven no-dispatch does not hold after that boundary. True
        // mismatches may still freeze before a complete actual debit exists.
        if (((fact.basis === "chain-success" || fact.basis === "chain-failure") && !prev.everExposed) ||
            (fact.basis === "no-dispatch" && prev.everExposed) ||
            !fact.complete || !fact.noFurtherEffect ||
            ((fact.basis === "chain-success" || fact.basis === "chain-failure") && !fact.finalized)) {
          assert.equal(next.posted, prev.posted, "incomplete causal/terminal closure posted actual");
        }
        if (prev.posting === null && next.posting !== null) {
          assert.equal(next.posting.factId, command.id, "closure does not bind admitted fact");
          assert.equal(next.posting.gross, fact.actual, "gross accounting differs from evidence");
          assert.equal(next.posting.delivered, fact.delivered, "delivery accounting differs from evidence");
          assert.equal(fact.complete, true, "missing terminal footprint");
          assert.equal(fact.noFurtherEffect, true, "still-possible effect closed");
          if (next.posting.resolution !== "mismatched") {
            assert.equal(fact.contradiction, false, "known contradiction accepted");
            assert.ok(next.posting.gross <= next.plan.hold, "unfrozen excess debit");
          }
          if (next.posting.resolution === "matched-success") {
            assert.equal(fact.basis, "chain-success");
            assert.equal(next.posting.delivered, next.plan.expected);
          }
          if (next.posting.resolution === "matched-partial") {
            assert.equal(fact.basis, "chain-success");
            assert.equal(next.posting.delivered, next.plan.partial, "unreviewed partial matched");
          }
          if (next.posting.resolution === "proven-no-dispatch") {
            assert.equal(fact.basis, "no-dispatch");
            assert.equal(prev.everExposed, false);
            assert.equal(next.posting.gross, 0n);
            assert.equal(next.posting.delivered, 0n);
          }
          if (next.posting.resolution === "proven-non-inclusion") {
            assert.equal(fact.basis, "negative-history");
            assert.equal(fact.finalized, true);
            assert.equal(next.posting.gross, 0n);
            assert.equal(next.posting.delivered, 0n);
          }
          if (next.posting.resolution === "finalized-no-success") {
            assert.equal(fact.basis, "chain-failure");
            assert.equal(fact.finalized, true);
            assert.equal(next.posting.delivered, 0n);
          }
        }
        if (fact.contradiction && before.intact) {
          assert.ok(next.plan.resources.every(key => after.frozenResources.includes(key)), "qualified contradiction did not freeze");
        }
      }
    }
  } else if (command.kind !== "reserve") {
    for (const prev of before.attempts) {
      const next = after.attempts.find(a => a.plan.attempt === prev.plan.attempt);
      assert.equal(next?.hold, prev.hold, "non-observation disposed hold");
      assert.equal(next?.posted, prev.posted, "non-observation posted actual");
    }
  }
}

interface FrontierNode {
  readonly journal: Journal;
  readonly counts: readonly number[];
  readonly prefix: readonly Command[];
}
interface SearchStats {
  readonly states: number;
  readonly expansions: number;
  readonly transitions: number;
  readonly denials: number;
  readonly maxOperations: number;
  readonly maxObservations: readonly number[];
  readonly maxConcurrent: number;
  readonly unrelatedGrantsWhileFrozen: number;
  readonly resolutions: readonly string[];
  readonly decisions: readonly string[];
}

// Exact finite reachability with observation budget dominance. Two prefixes
// at the same canonical financial state have identical enabled transitions
// except for their remaining observation budgets. A prefix with componentwise
// <= deliveries dominates one with fewer remaining commands; expanding the
// former covers every suffix reachable from the latter. The duplicate edge is
// still checked (including stuttering restart, deny, and replay). Keep all
// incomparable budget vectors, not just a minimum total or maximum depth.
function explore(cohort: Cohort): SearchStats {
  assert.equal(synthetic, true);
  assert.ok(cohort.plans.length <= 3);
  const empty = emptyJournal();
  const zeroes = cohort.plans.map(() => 0);
  const pending: FrontierNode[] = [{ journal: empty, counts: zeroes, prefix: [] }];
  const reached = new Map<string, (readonly number[])[]>([[stateKey(empty), [zeroes]]]);
  const resolutions = new Set<string>();
  const decisions = new Set<string>();
  const always: Command[] = [
    ...cohort.plans,
    ...cohort.plans.map((plan): Command => ({ kind: "expose", attempt: plan.attempt })),
    { kind: "restart" },
    ...(cohort.controls ?? []),
  ];
  let expansions = 0;
  let transitions = 0;
  let denials = 0;
  let maxOperations = 0;
  const maxObservations = cohort.plans.map(() => 0);
  let maxConcurrent = 0;
  let unrelatedGrantsWhileFrozen = 0;
  const dominates = (left: readonly number[], right: readonly number[]): boolean =>
    left.every((used, i) => used <= right[i]);
  while (pending.length > 0) {
    const node = pending.pop()!;
    expansions++;
    maxOperations = Math.max(maxOperations, node.journal.attempts.length);
    maxConcurrent = Math.max(maxConcurrent, node.journal.attempts.filter(a => a.phase !== "closed").length);
    for (const a of node.journal.attempts) resolutions.add(a.resolution);
    checkState(node.journal);
    const startKey = stateKey(node.journal);
    const inputBytes = encode(node.journal);
    const choices: { command: Command; counts: readonly number[] }[] =
      always.map(command => ({ command, counts: node.counts }));
    for (let i = 0; i < cohort.plans.length; i++) {
      if (node.counts[i] >= OBSERVATION_LIMIT) continue;
      const incremented = node.counts.map((used, j) => i === j ? used + 1 : used);
      for (const command of cohort.observations[i]) choices.push({ command, counts: incremented });
    }
    for (const { command, counts } of choices) {
      let result: ReturnType<typeof step>;
      try {
        result = step(node.journal, command);
        checkTransition(node.journal, command, result.state, result.decision);
      } catch (cause) {
        throw new Error("F4 invariant violation on synthetic prefix " + encode([...node.prefix, command]), { cause });
      }
      transitions++;
      for (let i = 0; i < counts.length; i++) maxObservations[i] = Math.max(maxObservations[i], counts[i]);
      if (result.decision === "reserved" && command.kind === "reserve" &&
          node.journal.frozenResources.length > 0 && !intersects(command.resources, node.journal.frozenResources))
        unrelatedGrantsWhileFrozen++;
      decisions.add(result.decision);
      if (result.decision === "denied") denials++;
      const key = result.state === node.journal ? startKey : stateKey(result.state);
      const frontier = reached.get(key) ?? [];
      if (frontier.some(previous => dominates(previous, counts))) continue;
      reached.set(key, [...frontier.filter(previous => !dominates(counts, previous)), counts]);
      pending.push({ journal: result.state, counts, prefix: [...node.prefix, command] });
    }
    assert.equal(encode(node.journal), inputBytes, "reduction mutated input journal");
  }
  for (const decision of cohort.required) {
    assert.ok(decisions.has(decision), "missing required decision: " + decision);
  }
  assert.equal(maxOperations, cohort.plans.length, "all durable operations must be reachable");
  assert.equal(maxConcurrent, cohort.maxConcurrent, "unexpected concurrency reachability");
  assert.ok(maxObservations.every(n => n <= OBSERVATION_LIMIT), "exceeded observation bound");
  return { states: reached.size, expansions, transitions, denials, maxOperations, maxObservations,
    maxConcurrent, unrelatedGrantsWhileFrozen,
    resolutions: [...resolutions].sort(), decisions: [...decisions].sort() };
}

const a = reserve("a", ["launch-x", "custody-x"]);
const b = reserve("b", ["launch-y", "custody-x"]); // same custody despite different launch
const c = reserve("c", ["launch-z", "custody-z"]);
const aPartial = reserve("a", ["launch-x"], { partial: 1n });
const scenarios: Cohort[] = [
  {
    name: "one operation, terminal and progress evidence variants",
    plans: [a],
    observations: [packets("a", [
      progress("confirmed"), progress("timeout"), progress("missing"), progress("expiry"),
      success, failure, noDispatch, nonInclusion, mismatch, proof("chain-success", { actual: 3n }),
    ])],
    required: ["denied", "reserved", "exposed", "observed", "closed", "incident", "duplicate", "restarted"],
    maxConcurrent: 1,
  },
  {
    name: "one operation, incomplete and conflicting evidence identities",
    plans: [aPartial],
    observations: [[...packets("a", [
      proof("chain-success", { delivered: 1n, actual: 1n }),
      proof("chain-success", { qualified: false, contradiction: true }),
      proof("chain-success", { scopeMatches: false, contradiction: true }),
      proof("chain-success", { complete: false }),
      proof("chain-success", { finalized: false }),
      proof("chain-success", { noFurtherEffect: false }),
      unknownMismatch,
    ]),
      { kind: "observe", attempt: "a", id: "a-fact-0", fact: success },
    ]],
    required: ["denied", "reserved", "exposed", "observed", "closed", "incident", "duplicate", "restarted"],
    maxConcurrent: 1,
  },
  {
    name: "one operation with journal invalidation and revocation interleavings",
    plans: [a],
    observations: [packets("a", [progress("timeout"), success, failure, unknownMismatch])],
    controls: [{ kind: "revoke", resource: "launch-x" }, { kind: "invalidate-journal" }],
    required: ["reserved", "denied", "closed", "incident", "revoked", "invalidated", "restarted"],
    maxConcurrent: 1,
  },
  {
    name: "three operations, two aliased custody scopes and one independent scope",
    plans: [a, b, c],
    observations: [
      packets("a", [progress("missing"), failure, mismatch]),
      packets("b", [progress("confirmed"), success, unknownMismatch]),
      packets("c", [progress("timeout"), noDispatch, success]),
    ],
    required: ["reserved", "exposed", "denied", "closed", "incident", "duplicate", "restarted"],
    maxConcurrent: 2,
  },
  {
    name: "three bounded attempts, original retry cap and consumed milestone",
    plans: [
      reserve("a", ["launch-x"], { operation: "op", milestone: "shared", hold: 1n, cap: 2n, maxAttempts: 2n }),
      reserve("b", ["launch-x"], { operation: "op", milestone: "shared", hold: 1n, cap: 2n, maxAttempts: 2n }),
      reserve("c", ["launch-x"], { operation: "later", hold: 1n, cap: 2n }),
    ],
    observations: [
      packets("a", [progress("timeout"), failure, noDispatch]),
      packets("b", [progress("missing"), proof("chain-success", { actual: 1n }), noDispatch]),
      packets("c", [progress("confirmed"), proof("chain-success", { actual: 1n }), noDispatch]),
    ],
    required: ["reserved", "exposed", "denied", "closed", "duplicate", "restarted"],
    maxConcurrent: 1,
  },
  {
    name: "three independent scopes permit concurrent eligible work",
    plans: [a, reserve("b", ["launch-y", "custody-y"]), c],
    observations: [
      packets("a", [progress("missing"), success]),
      packets("b", [progress("confirmed"), success]),
      packets("c", [progress("timeout"), success]),
    ],
    required: ["reserved", "exposed", "denied", "closed", "duplicate", "restarted"],
    maxConcurrent: 3,
  },
];

for (const cohort of scenarios) {
  test("F4 exhaustive reachable journal: " + cohort.name, context => {
    const stats = explore(cohort);
    context.diagnostic(encode(stats));
    assert.ok(stats.transitions > stats.states);
    assert.ok(stats.denials > 0);
    assert.ok(stats.resolutions.includes("unresolved"));
    if (cohort.name.includes("aliased custody")) {
      assert.deepEqual(stats.maxObservations, [4, 4, 4], "all three per-operation delivery bounds reached");
      assert.ok(stats.unrelatedGrantsWhileFrozen > 0, "freeze incorrectly consumes unrelated scope");
    }
  });
}
