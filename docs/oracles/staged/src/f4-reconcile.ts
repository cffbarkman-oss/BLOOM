/**
 * Independent, test-only synthetic reference, reconciliation.md §§4.2–4.4,
 * §5 and §5a. A finite abstraction of the effect/authority journal, not a
 * verifier, executor, persistence driver or source of live authority. Proof
 * bits stand for independently verified typed packets; a real caller cannot
 * supply these booleans in lieu of those proofs. Amounts use one named
 * synthetic payer/asset compartment per operation. Canonical resource keys
 * represent shared custody/dependency identity (including launch identity).
 */
export type Resolution = "unresolved" | "matched-success" | "proven-no-dispatch" |
  "finalized-no-success" | "proven-non-inclusion" | "matched-partial" | "mismatched";

export interface Reserve {
  readonly kind: "reserve";
  readonly attempt: string;
  readonly operation: string;
  readonly milestone: string;
  readonly consent: string;
  readonly message: string;
  readonly resources: readonly string[];
  readonly hold: bigint;
  readonly cap: bigint;
  readonly maxAttempts: bigint;
  readonly expected: bigint;
  readonly partial: bigint | null;
  readonly residualOf: string | null;
}

export interface Proof {
  readonly kind: "proof";
  /** Distinct proof families, not caller-asserted reconciliation outcomes. */
  readonly basis: "chain-success" | "chain-failure" | "no-dispatch" | "negative-history";
  readonly qualified: boolean;
  readonly scopeMatches: boolean;
  /** Complete independently attributed footprint, known receipts and actuals. */
  readonly complete: boolean;
  /** Qualified finalized transaction OR complete finalized history (negative proof). */
  readonly finalized: boolean;
  readonly noFurtherEffect: boolean;
  readonly actual: bigint | null;
  readonly delivered: bigint | null;
  /** Independently verified contradiction in footprint/recipient or other obligation. */
  readonly contradiction: boolean;
}

export type Fact = Proof | {
  readonly kind: "progress";
  readonly status: "confirmed" | "timeout" | "missing" | "expiry";
};
export type Command = Reserve | { readonly kind: "expose"; readonly attempt: string } |
  { readonly kind: "observe"; readonly attempt: string; readonly id: string; readonly fact: Fact } |
  { readonly kind: "revoke"; readonly resource: string } |
  { readonly kind: "invalidate-journal" } | { readonly kind: "restart" };
export type Decision = "reserved" | "exposed" | "observed" | "closed" | "incident" |
  "duplicate" | "denied" | "revoked" | "invalidated" | "restarted";
export interface Witness {
  readonly id: string;
  readonly fact: Fact;
  readonly comparableActual: boolean;
}
export interface Posting {
  readonly resolution: Resolution;
  readonly factId: string;
  readonly gross: bigint;
  readonly delivered: bigint;
}
export interface Attempt {
  readonly plan: Reserve;
  readonly phase: "reserved" | "handoff-possible" | "closed";
  /** Late contradictory evidence changes current classification, never the original posting. */
  readonly resolution: Resolution;
  readonly everExposed: boolean;
  readonly hold: bigint;
  readonly posted: bigint | null;
  readonly posting: Posting | null;
  readonly facts: readonly Witness[];
}
export interface Journal {
  readonly attempts: readonly Attempt[];
  readonly consumedMilestones: readonly string[];
  readonly frozenResources: readonly string[];
  readonly revokedResources: readonly string[];
  readonly intact: boolean;
}
export interface Reduction {
  readonly state: Journal;
  readonly decision: Decision;
}

export const emptyJournal = (): Journal => ({
  attempts: [], consumedMilestones: [], frozenResources: [], revokedResources: [], intact: true,
});

const set = (values: readonly string[]): readonly string[] => [...new Set(values)].sort();
const overlap = (a: readonly string[], b: readonly string[]): boolean => a.some(x => b.includes(x));
const knownUnits = (value: unknown): value is bigint => typeof value === "bigint" && value >= 0n;
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const result = (state: Journal, decision: Decision): Reduction => ({ state, decision });
// Identity comparison of already typed synthetic records (not a wire codec).
function equal(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
  const a = Object.entries(left).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0);
  const b = Object.entries(right).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0);
  return a.length === b.length && a.every(([k, v], i) => k === b[i][0] && equal(v, b[i][1]));
}
function validPlan(plan: Reserve): boolean {
  return [plan.attempt, plan.operation, plan.milestone, plan.consent, plan.message].every(text) &&
    plan.resources.length > 0 && plan.resources.every(text) && set(plan.resources).length === plan.resources.length &&
    [plan.hold, plan.cap, plan.maxAttempts, plan.expected].every(knownUnits) && plan.maxAttempts > 0n &&
    plan.expected > 0n &&
    (plan.partial === null || (knownUnits(plan.partial) && plan.partial > 0n && plan.partial < plan.expected)) &&
    (plan.residualOf === null || text(plan.residualOf));
}
function blocked(state: Journal, resources: readonly string[]): boolean {
  return overlap(resources, state.frozenResources) || overlap(resources, state.revokedResources);
}
function replace(state: Journal, attempt: Attempt): Journal {
  return { ...state, attempts: state.attempts.map(a => a.plan.attempt === attempt.plan.attempt ? attempt : a) };
}
function freeze(state: Journal, resources: readonly string[]): Journal {
  return { ...state, frozenResources: set([...state.frozenResources, ...resources]) };
}

/** §4.4: atomic reservation, immutable original budget, consent, message and fence. */
function reserve(state: Journal, command: Reserve): Reduction {
  if (!validPlan(command)) return result(state, "denied");
  const plan = { ...command, resources: set(command.resources) };
  const previous = state.attempts.find(a => a.plan.attempt === plan.attempt);
  if (previous) return result(state, equal(previous.plan, plan) ? "duplicate" : "denied");
  if (blocked(state, plan.resources) || state.consumedMilestones.includes(plan.milestone) ||
      state.attempts.some(a => a.plan.consent === plan.consent || a.plan.message === plan.message))
    return result(state, "denied");
  if (state.attempts.some(a => a.phase !== "closed" && overlap(a.plan.resources, plan.resources)))
    return result(state, "denied");
  // Even after no-success, refreshing IDs cannot reset a reviewed economic bound.
  const sameMilestone = state.attempts.filter(a => a.plan.milestone === plan.milestone);
  if (sameMilestone.some(a => a.plan.operation !== plan.operation ||
      a.plan.expected !== plan.expected || a.plan.partial !== plan.partial || a.plan.residualOf !== plan.residualOf ||
      !equal(a.plan.resources, plan.resources))) return result(state, "denied");
  const prior = state.attempts.filter(a => a.plan.operation === plan.operation);
  if (prior.some(a => a.plan.cap !== plan.cap || a.plan.maxAttempts !== plan.maxAttempts ||
      !equal(a.plan.resources, plan.resources) || a.phase !== "closed")) return result(state, "denied");
  if (prior.reduce(n => n + 1n, 0n) >= plan.maxAttempts) return result(state, "denied");
  const committed = prior.reduce((sum, a) => sum + (a.posted ?? 0n) + a.hold, 0n);
  if (committed + plan.hold > plan.cap) return result(state, "denied");
  if (plan.residualOf !== null) {
    const predecessor = prior.find(a => a.plan.attempt === plan.residualOf);
    if (!predecessor || predecessor.resolution !== "matched-partial" || predecessor.posting === null ||
        plan.milestone === predecessor.plan.milestone || plan.expected !== predecessor.plan.expected - predecessor.posting.delivered ||
        prior.some(a => a.plan.residualOf === plan.residualOf && a.plan.milestone !== plan.milestone))
      return result(state, "denied");
  } else if (prior.some(a => a.plan.milestone !== plan.milestone)) {
    return result(state, "denied");
  }
  return result({ ...state, attempts: [...state.attempts, {
    plan, phase: "reserved", resolution: "unresolved", everExposed: false,
    hold: plan.hold, posted: null, posting: null, facts: [],
  }] }, "reserved");
}

const qualified = (fact: Fact): fact is Proof =>
  fact.kind === "proof" && fact.qualified && fact.scopeMatches;
interface Outcome { readonly resolution: Resolution; readonly terminal: boolean }
const unknown: Outcome = { resolution: "unresolved", terminal: false };

/** §4.3 closure precedence: admitted contradiction, then missing facts, then proved branches. */
export function classifyProof(attempt: Attempt, fact: Fact): Outcome {
  if (!qualified(fact)) return unknown;
  const actualKnown = knownUnits(fact.actual);
  const deliveredKnown = knownUnits(fact.delivered);
  const chain = fact.basis === "chain-success" || fact.basis === "chain-failure";
  const causal = fact.basis === "no-dispatch" ? !attempt.everExposed : attempt.everExposed;
  const final = fact.basis === "no-dispatch" || fact.finalized;
  const terminal = causal && final && fact.complete && fact.noFurtherEffect && actualKnown && deliveredKnown &&
    (chain || (fact.actual === 0n && fact.delivered === 0n));
  let contradicted = fact.contradiction;
  if (causal && final) {
    if (actualKnown && fact.actual! > attempt.plan.hold) contradicted = true;
    if (deliveredKnown) {
      if (fact.basis === "chain-success") {
        if (fact.delivered !== attempt.plan.expected && fact.delivered !== attempt.plan.partial) contradicted = true;
      } else if (fact.delivered !== 0n) contradicted = true;
    }
    if (!chain && actualKnown && fact.actual !== 0n) contradicted = true;
  }
  // A qualified finalized execution contradicts already proved non-exposure;
  // preserve the historical no-dispatch posting but freeze (no corrective post).
  if (chain && fact.finalized && (attempt.posting?.resolution === "proven-no-dispatch" ||
      attempt.posting?.resolution === "proven-non-inclusion")) contradicted = true;
  if (contradicted) return { resolution: "mismatched", terminal };
  if (!terminal) return unknown;
  switch (fact.basis) {
    case "chain-success": return { resolution: fact.delivered === attempt.plan.expected ? "matched-success" : "matched-partial", terminal: true };
    case "chain-failure": return { resolution: "finalized-no-success", terminal: true };
    case "no-dispatch": return { resolution: "proven-no-dispatch", terminal: true };
    case "negative-history": return { resolution: "proven-non-inclusion", terminal: true };
  }
}

/** §4.2 and §4.3: append normalized facts; conflicts never replace or unpost history. */
function observe(state: Journal, attempt: Attempt,
  command: Extract<Command, { kind: "observe" }>): Reduction {
  if (!text(command.id)) return result(state, "denied");
  const fact = command.fact;
  const comparableActual = qualified(fact) && knownUnits(fact.actual) &&
    (fact.basis === "no-dispatch" ? !attempt.everExposed : attempt.everExposed && fact.finalized);
  const witness: Witness = { id: command.id, fact: { ...fact }, comparableActual };
  // A duplicate fact does not gain causal force merely because a later stage was reached.
  if (attempt.facts.some(old => old.id === witness.id && equal(old.fact, witness.fact))) return result(state, "duplicate");
  const collisions = state.attempts.filter(a => a.facts.some(old => old.id === witness.id));
  const trustedCollision = qualified(witness.fact) && collisions.some(a => a.facts.some(old =>
    old.id === witness.id && qualified(old.fact) && (a.plan.attempt !== attempt.plan.attempt || !equal(old.fact, witness.fact))));
  // A contradictory unverified hint must not freeze a resource. Preserve all
  // trusted contradictory facts, while rejecting competing untrusted IDs.
  if (collisions.length > 0 && !trustedCollision && !qualified(witness.fact)) return result(state, "denied");
  let next: Attempt = { ...attempt, facts: [...attempt.facts, witness] };
  if (trustedCollision) {
    let updated = replace(state, { ...next, resolution: "mismatched" });
    for (const collided of collisions) {
      if (collided.plan.attempt !== attempt.plan.attempt && collided.facts.some(old => old.id === witness.id && qualified(old.fact))) {
        updated = replace(updated, { ...collided, resolution: "mismatched" });
        updated = freeze(updated, collided.plan.resources);
      }
    }
    return result(freeze(updated, attempt.plan.resources), "incident");
  }
  const verdict = classifyProof(attempt, witness.fact);
  let contradiction = verdict.resolution === "mismatched";
  if (verdict.terminal && fact.kind === "proof" && attempt.posting !== null) {
    // The original terminal accounting is immutable. A distinct incompatible
    // qualified result triggers review, not another posting or hold release.
    contradiction ||= attempt.posting.resolution !== verdict.resolution ||
      attempt.posting.gross !== fact.actual || attempt.posting.delivered !== fact.delivered;
  }
  // A subsequent complete actual cannot silently resolve incompatible earlier
  // known actual evidence. Keep the unresolved hold where accounting disagrees.
  const conflictingActual = comparableActual && fact.kind === "proof" && attempt.facts.some(old =>
    old.comparableActual && old.fact.kind === "proof" && old.fact.actual !== fact.actual);
  // §5a.4: finalized execution contradicts a complete negative closure in
  // either delivery order. Without a prior posting retain the disputed hold.
  const negativeConflict = (verdict.resolution === "proven-no-dispatch" || verdict.resolution === "proven-non-inclusion") &&
    attempt.facts.some(old => qualified(old.fact) && old.fact.finalized &&
      (old.fact.basis === "chain-success" || old.fact.basis === "chain-failure"));
  contradiction ||= conflictingActual || negativeConflict;
  const incident = contradiction || attempt.resolution === "mismatched";
  if (incident) next = { ...next, resolution: "mismatched" };
  if (attempt.posting !== null || !verdict.terminal || conflictingActual || negativeConflict || fact.kind !== "proof" ||
      !knownUnits(fact.actual) || !knownUnits(fact.delivered)) {
    const updated = replace(state, next);
    return contradiction ? result(freeze(updated, attempt.plan.resources), "incident") : result(updated, "observed");
  }
  const resolution = incident ? "mismatched" : verdict.resolution;
  next = { ...next, phase: "closed", resolution, hold: 0n, posted: fact.actual,
    posting: { resolution, factId: witness.id, gross: fact.actual, delivered: fact.delivered } };
  let updated = replace(state, next);
  if (resolution === "matched-success" || resolution === "matched-partial")
    updated = { ...updated, consumedMilestones: set([...updated.consumedMilestones, attempt.plan.milestone]) };
  return incident ? result(freeze(updated, attempt.plan.resources), "incident") : result(updated, "closed");
}

/** Pure deterministic prefix transition. No clock, network, secret or effect driver. */
export function step(state: Journal, command: Command): Reduction {
  if (command.kind === "restart") return result(state, "restarted");
  if (command.kind === "invalidate-journal") return result({ ...state, intact: false }, "invalidated");
  if (!state.intact) return result(state, "denied");
  if (command.kind === "reserve") return reserve(state, command);
  if (command.kind === "revoke") {
    return text(command.resource) ? result({ ...state, revokedResources: set([...state.revokedResources, command.resource]) }, "revoked") :
      result(state, "denied");
  }
  const attempt = state.attempts.find(a => a.plan.attempt === command.attempt);
  if (!attempt) return result(state, "denied");
  if (command.kind === "observe") return observe(state, attempt, command);
  if (attempt.phase !== "reserved" || attempt.resolution === "mismatched" || blocked(state, attempt.plan.resources))
    return result(state, "denied");
  return result(replace(state, { ...attempt, phase: "handoff-possible", everExposed: true }), "exposed");
}

/** Replay returns a read projection of every prefix, not another exposure grant. */
export function trace(commands: readonly Command[]): readonly Reduction[] {
  const out: Reduction[] = [];
  let state = emptyJournal();
  for (const command of commands) {
    const next = step(state, command);
    out.push(next);
    state = next.state;
  }
  return out;
}
