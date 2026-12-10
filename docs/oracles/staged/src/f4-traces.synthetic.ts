import { trace } from "./f4-reconcile.js";
import type { Command, Decision, Fact, Posting, Proof, Reserve, Resolution } from "./f4-reconcile.js";
import type { OracleVector } from "./types.js";

/** Report projection of all authority/accounting state after every input prefix.
 * Input command history already carries full immutable proof content. */
export function evaluateF4TraceVector(commands: readonly Command[]) {
  return trace(commands).map(({ state, decision }) => ({
    decision,
    attempts: state.attempts.map(a => ({
      ...a.plan, reservedHold: a.plan.hold,
      phase: a.phase, resolution: a.resolution, everExposed: a.everExposed,
      hold: a.hold, posted: a.posted, posting: a.posting === null ? null : { ...a.posting },
      facts: a.facts.map(w => ({ id: w.id, fact: { ...w.fact }, comparableActual: w.comparableActual })),
    })),
    consumedMilestones: state.consumedMilestones,
    frozenResources: state.frozenResources,
    revokedResources: state.revokedResources,
    intact: state.intact,
  }));
}

// This independent literal witness shape intentionally excludes plan fields
// repeated verbatim from the input. Tests separately assert plan preservation.
interface ExpectedAttempt {
  readonly attempt: string;
  readonly phase: "reserved" | "handoff-possible" | "closed";
  readonly resolution: Resolution;
  readonly everExposed: boolean;
  readonly hold: bigint;
  readonly posted: bigint | null;
  readonly posting: Posting | null;
  readonly facts: readonly string[];
}
interface ExpectedPrefix {
  readonly decision: Decision;
  readonly attempts: readonly ExpectedAttempt[];
  readonly consumedMilestones: readonly string[];
  readonly frozenResources: readonly string[];
  readonly revokedResources: readonly string[];
  readonly intact: boolean;
}

const reserve = (attempt: string, fields: Partial<Reserve> = {}): Reserve => ({
  kind: "reserve", attempt, operation: "op-" + attempt, milestone: "step-" + attempt,
  consent: "consent-" + attempt, message: "mock-message-" + attempt, resources: ["launch-one", "shared-source"],
  hold: 103n, cap: 110n, maxAttempts: 2n, expected: 10n, partial: null, residualOf: null,
  ...fields,
});
const expose = (attempt: string): Command => ({ kind: "expose", attempt });
const observe = (attempt: string, id: string, fact: Fact): Command => ({ kind: "observe", attempt, id, fact });
const progress = (attempt: string, id: string, status: Extract<Fact, { kind: "progress" }>["status"]): Command =>
  observe(attempt, id, { kind: "progress", status });
const proof = (fields: Partial<Proof> = {}): Proof => ({
  kind: "proof", basis: "chain-success", qualified: true, scopeMatches: true, complete: true, finalized: true,
  noFurtherEffect: true, actual: 103n, delivered: 10n, contradiction: false, ...fields,
});
const success = proof();
const failure = proof({ basis: "chain-failure", actual: 3n, delivered: 0n });
const noDispatch = proof({ basis: "no-dispatch", finalized: false, actual: 0n, delivered: 0n });
const absent = proof({ basis: "negative-history", actual: 0n, delivered: 0n });
const restart: Command = { kind: "restart" };
const revoke = (resource: string): Command => ({ kind: "revoke", resource });
const unrelated = reserve("C", { resources: ["launch-two", "other-source"] });
const shared = reserve("B", { resources: ["launch-two", "shared-source"] });
const first = reserve("A");
const retry = reserve("A2", { operation: first.operation, milestone: first.milestone, hold: 107n });
const over = { ...retry, attempt: "A-over", hold: 108n };
const scope = ["launch-one", "shared-source"];

// Manually constructed expectations, derived from the outcome precedence and
// durable phase table (§§4.3–4.4) and numerical/ordering witnesses in §5a.
const waiting = (attempt: string, hold = 103n, facts: readonly string[] = []): ExpectedAttempt => ({
  attempt, phase: "reserved", resolution: "unresolved", everExposed: false, hold, posted: null, posting: null, facts,
});
const exposed = (attempt: string, hold = 103n, facts: readonly string[] = [], resolution: Resolution = "unresolved"): ExpectedAttempt => ({
  ...waiting(attempt, hold, facts), phase: "handoff-possible", everExposed: true, resolution,
});
const posted = (attempt: string, resolution: Resolution, gross: bigint, delivered: bigint,
  factId: string, facts: readonly string[] = [factId], everExposed = true): ExpectedAttempt => ({
  attempt, phase: "closed", resolution, everExposed, hold: 0n, posted: gross,
  posting: { resolution, factId, gross, delivered }, facts,
});
const prefix = (decision: Decision, attempts: readonly ExpectedAttempt[],
  consumedMilestones: readonly string[] = [], frozenResources: readonly string[] = [],
  revokedResources: readonly string[] = [], intact = true): ExpectedPrefix =>
  ({ decision, attempts, consumedMilestones, frozenResources, revokedResources, intact });
const rA = waiting("A");
const eA = exposed("A");
const cA = posted("A", "matched-success", 103n, 10n, "final");
const fA = posted("A", "finalized-no-success", 3n, 0n, "fail");
const nA = posted("A", "proven-no-dispatch", 0n, 0n, "none", ["none"], false);
const consume = ["step-A"];
const vectors: OracleVector<readonly Command[]>[] = [];
const expected: Record<string, readonly ExpectedPrefix[]> = {};
const add = (id: string, commands: readonly Command[], prefixes: readonly ExpectedPrefix[]): void => {
  vectors.push({ id: "f4.trace." + id, synthetic: true, input: commands });
  expected["f4.trace." + id] = prefixes;
};

// §5a confirmed_then_delayed_finalized / expiry_without_non_inclusion.
add("confirmed-timeout-expiry", [first, expose("A"), progress("A", "confirmed", "confirmed"),
  progress("A", "timeout", "timeout"), progress("A", "missing", "missing"), progress("A", "expired", "expiry"), shared,
  observe("A", "final", success), observe("A", "final", success), progress("A", "older", "confirmed")], [
  prefix("reserved", [rA]), prefix("exposed", [eA]), prefix("observed", [exposed("A", 103n, ["confirmed"])]),
  prefix("observed", [exposed("A", 103n, ["confirmed", "timeout"])]),
  prefix("observed", [exposed("A", 103n, ["confirmed", "timeout", "missing"])]),
  prefix("observed", [exposed("A", 103n, ["confirmed", "timeout", "missing", "expired"])]),
  prefix("denied", [exposed("A", 103n, ["confirmed", "timeout", "missing", "expired"])]),
  prefix("closed", [{ ...cA, facts: ["confirmed", "timeout", "missing", "expired", "final"] }], consume),
  prefix("duplicate", [{ ...cA, facts: ["confirmed", "timeout", "missing", "expired", "final"] }], consume),
  prefix("observed", [{ ...cA, facts: ["confirmed", "timeout", "missing", "expired", "final", "older"] }], consume),
]);
add("causal-predecessor", [observe("A", "early", success), first, observe("A", "early", success), expose("A"),
  observe("A", "early", success), observe("A", "final", success)], [
  prefix("denied", []), prefix("reserved", [rA]), prefix("observed", [waiting("A", 103n, ["early"])]),
  prefix("exposed", [exposed("A", 103n, ["early"])]), prefix("duplicate", [exposed("A", 103n, ["early"])]),
  prefix("closed", [{ ...cA, facts: ["early", "final"] }], consume),
]);
// §5a N04: retries, original cap and no credit on failure fee.
add("n04-fee-retry-cap", [first, expose("A"), observe("A", "fail", failure), observe("A", "fail", failure),
  over, retry, expose("A2"), observe("A2", "second-final", proof({ actual: 106n })),
  reserve("A3", { operation: first.operation, milestone: first.milestone, hold: 1n })], [
  prefix("reserved", [rA]), prefix("exposed", [eA]), prefix("closed", [fA]), prefix("duplicate", [fA]),
  prefix("denied", [fA]), prefix("reserved", [fA, waiting("A2", 107n)]), prefix("exposed", [fA, exposed("A2", 107n)]),
  prefix("closed", [fA, posted("A2", "matched-success", 106n, 10n, "second-final")], consume),
  prefix("denied", [fA, posted("A2", "matched-success", 106n, 10n, "second-final")], consume),
]);
add("n04-proven-no-dispatch", [first, observe("A", "incomplete", { ...noDispatch, noFurtherEffect: false }),
  shared, observe("A", "none", noDispatch), observe("A", "none-again", noDispatch),
  { ...retry, consent: first.consent }, { ...retry, message: first.message }, retry], [
  prefix("reserved", [rA]), prefix("observed", [waiting("A", 103n, ["incomplete"])]),
  prefix("denied", [waiting("A", 103n, ["incomplete"])]),
  prefix("closed", [{ ...nA, facts: ["incomplete", "none"] }]),
  prefix("observed", [{ ...nA, facts: ["incomplete", "none", "none-again"] }]),
  prefix("denied", [{ ...nA, facts: ["incomplete", "none", "none-again"] }]),
  prefix("denied", [{ ...nA, facts: ["incomplete", "none", "none-again"] }]),
  prefix("reserved", [{ ...nA, facts: ["incomplete", "none", "none-again"] }, waiting("A2", 107n)]),
]);
add("n04-known-breach", [first, expose("A"), observe("A", "breach", proof({ actual: 111n })), shared, unrelated], [
  prefix("reserved", [rA]), prefix("exposed", [eA]),
  prefix("incident", [posted("A", "mismatched", 111n, 10n, "breach")], [], scope),
  prefix("denied", [posted("A", "mismatched", 111n, 10n, "breach")], [], scope),
  prefix("reserved", [posted("A", "mismatched", 111n, 10n, "breach"), waiting("C")], [], scope),
]);
add("negative-history-not-expiry", [first, expose("A"), progress("A", "expiry", "expiry"),
  observe("A", "gap", { ...absent, complete: false }), observe("A", "maybe-live", { ...absent, noFurtherEffect: false }),
  observe("A", "contrary-nodispatch", noDispatch), shared, observe("A", "history", absent)], [
  prefix("reserved", [rA]), prefix("exposed", [eA]), prefix("observed", [exposed("A", 103n, ["expiry"])]),
  prefix("observed", [exposed("A", 103n, ["expiry", "gap"])]),
  prefix("observed", [exposed("A", 103n, ["expiry", "gap", "maybe-live"])]),
  prefix("observed", [exposed("A", 103n, ["expiry", "gap", "maybe-live", "contrary-nodispatch"])]),
  prefix("denied", [exposed("A", 103n, ["expiry", "gap", "maybe-live", "contrary-nodispatch"])]),
  prefix("closed", [posted("A", "proven-non-inclusion", 0n, 0n, "history", ["expiry", "gap", "maybe-live", "contrary-nodispatch", "history"])]),
]);
add("missing-finality-or-actual", [first, expose("A"), observe("A", "nonfinal", { ...success, finalized: false }),
  observe("A", "missing-actual", { ...success, actual: null }), observe("A", "missing-delivery", { ...success, delivered: null }),
  observe("A", "incomplete", { ...success, complete: false }), shared], [
  prefix("reserved", [rA]), prefix("exposed", [eA]), prefix("observed", [exposed("A", 103n, ["nonfinal"])]),
  prefix("observed", [exposed("A", 103n, ["nonfinal", "missing-actual"])]),
  prefix("observed", [exposed("A", 103n, ["nonfinal", "missing-actual", "missing-delivery"])]),
  prefix("observed", [exposed("A", 103n, ["nonfinal", "missing-actual", "missing-delivery", "incomplete"])]),
  prefix("denied", [exposed("A", 103n, ["nonfinal", "missing-actual", "missing-delivery", "incomplete"])]),
]);
// §4.3 precedence: known qualified wrong recipient dominates unknown obligation.
add("incomplete-mismatch-then-accounting", [first, expose("A"),
  observe("A", "wrong", { ...success, contradiction: true, actual: null, complete: false }), shared,
  observe("A", "known-wrong", { ...success, contradiction: true }), shared], [
  prefix("reserved", [rA]), prefix("exposed", [eA]),
  prefix("incident", [exposed("A", 103n, ["wrong"], "mismatched")], [], scope),
  prefix("denied", [exposed("A", 103n, ["wrong"], "mismatched")], [], scope),
  prefix("incident", [posted("A", "mismatched", 103n, 10n, "known-wrong", ["wrong", "known-wrong"])], [], scope),
  prefix("denied", [posted("A", "mismatched", 103n, 10n, "known-wrong", ["wrong", "known-wrong"])], [], scope),
]);
add("incompatible-actual-keeps-hold", [first, expose("A"),
  observe("A", "incomplete", { ...success, actual: 102n, delivered: null, complete: false }),
  observe("A", "later", success), shared], [
  prefix("reserved", [rA]), prefix("exposed", [eA]),
  prefix("observed", [exposed("A", 103n, ["incomplete"])]),
  prefix("incident", [exposed("A", 103n, ["incomplete", "later"], "mismatched")], [], scope),
  prefix("denied", [exposed("A", 103n, ["incomplete", "later"], "mismatched")], [], scope),
]);
add("late-contradiction-not-hint", [first, expose("A"), observe("A", "final", success),
  observe("A", "untrusted", { ...success, qualified: false, actual: 111n, contradiction: true }),
  observe("A", "foreign", { ...success, scopeMatches: false, actual: 111n, contradiction: true }),
  observe("A", "second-source", success), observe("A", "different", { ...success, actual: 102n }), shared], [
  prefix("reserved", [rA]), prefix("exposed", [eA]), prefix("closed", [cA], consume),
  prefix("observed", [{ ...cA, facts: ["final", "untrusted"] }], consume),
  prefix("observed", [{ ...cA, facts: ["final", "untrusted", "foreign"] }], consume),
  prefix("observed", [{ ...cA, facts: ["final", "untrusted", "foreign", "second-source"] }], consume),
  prefix("incident", [{ ...cA, resolution: "mismatched", facts: ["final", "untrusted", "foreign", "second-source", "different"] }], consume, scope),
  prefix("denied", [{ ...cA, resolution: "mismatched", facts: ["final", "untrusted", "foreign", "second-source", "different"] }], consume, scope),
]);
add("late-execution-after-proven-no-dispatch", [first, observe("A", "none", noDispatch),
  observe("A", "late-chain", success), shared], [
  prefix("reserved", [rA]), prefix("closed", [nA]),
  prefix("incident", [{ ...nA, resolution: "mismatched", facts: ["none", "late-chain"] }], [], scope),
  prefix("denied", [{ ...nA, resolution: "mismatched", facts: ["none", "late-chain"] }], [], scope),
]);
add("contradictory-negative-proof", [first, observe("A", "false-none", { ...noDispatch, actual: 1n }), shared], [
  prefix("reserved", [rA]), prefix("incident", [{ ...waiting("A", 103n, ["false-none"]), resolution: "mismatched" }], [], scope),
  prefix("denied", [{ ...waiting("A", 103n, ["false-none"]), resolution: "mismatched" }], [], scope),
]);
add("same-evidence-id-different-content", [first, expose("A"), observe("A", "final", success),
  observe("A", "final", failure), observe("A", "final", failure), shared], [
  prefix("reserved", [rA]), prefix("exposed", [eA]), prefix("closed", [cA], consume),
  prefix("incident", [{ ...cA, resolution: "mismatched", facts: ["final", "final"] }], consume, scope),
  prefix("duplicate", [{ ...cA, resolution: "mismatched", facts: ["final", "final"] }], consume, scope),
  prefix("denied", [{ ...cA, resolution: "mismatched", facts: ["final", "final"] }], consume, scope),
]);
// §5a N08: partial success is not a refill or refund of restricted principal.
const partialPlan = { ...first, hold: 10n, cap: 10n, partial: 6n };
const partialProof = proof({ actual: 6n, delivered: 6n });
const residual = reserve("R", { operation: first.operation, milestone: "residual-A", residualOf: first.attempt,
  hold: 4n, cap: 10n, expected: 4n });
const pA = posted("A", "matched-partial", 6n, 6n, "partial", ["still-live", "partial"]);
add("n08-authorized-residual-only", [partialPlan, expose("A"), observe("A", "still-live", { ...partialProof, noFurtherEffect: false }),
  shared, observe("A", "partial", partialProof), { ...residual, milestone: first.milestone },
  { ...residual, expected: 5n }, residual, expose("R"), observe("R", "remaining", proof({ actual: 4n, delivered: 4n }))], [
  prefix("reserved", [waiting("A", 10n)]), prefix("exposed", [exposed("A", 10n)]),
  prefix("observed", [exposed("A", 10n, ["still-live"])]), prefix("denied", [exposed("A", 10n, ["still-live"])]),
  prefix("closed", [pA], consume), prefix("denied", [pA], consume), prefix("denied", [pA], consume),
  prefix("reserved", [pA, waiting("R", 4n)], consume), prefix("exposed", [pA, exposed("R", 4n)], consume),
  prefix("closed", [pA, posted("R", "matched-success", 4n, 4n, "remaining")], ["residual-A", "step-A"]),
]);
add("n08-unapproved-partial", [first, expose("A"), observe("A", "partial", partialProof), shared], [
  prefix("reserved", [rA]), prefix("exposed", [eA]),
  prefix("incident", [posted("A", "mismatched", 6n, 6n, "partial")], [], scope),
  prefix("denied", [posted("A", "mismatched", 6n, 6n, "partial")], [], scope),
]);
add("lost-response-restart-idempotence", [first, restart, first, { ...first, hold: 102n }, expose("A"), restart, expose("A"),
  observe("A", "final", success), restart, first, observe("A", "final", success), expose("A")], [
  prefix("reserved", [rA]), prefix("restarted", [rA]), prefix("duplicate", [rA]), prefix("denied", [rA]),
  prefix("exposed", [eA]), prefix("restarted", [eA]), prefix("denied", [eA]),
  prefix("closed", [cA], consume), prefix("restarted", [cA], consume), prefix("duplicate", [cA], consume),
  prefix("duplicate", [cA], consume), prefix("denied", [cA], consume),
]);
add("revocation-before-exposure", [first, revoke("launch-one"), expose("A"), shared, observe("A", "none", noDispatch)], [
  prefix("reserved", [rA]), prefix("revoked", [rA], [], [], ["launch-one"]),
  prefix("denied", [rA], [], [], ["launch-one"]), prefix("denied", [rA], [], [], ["launch-one"]),
  prefix("closed", [nA], [], [], ["launch-one"]),
]);
add("revocation-after-possible-handoff", [first, expose("A"), revoke("launch-one"), progress("A", "timeout", "timeout"), shared,
  observe("A", "final", success), { ...retry, milestone: "new-step" }], [
  prefix("reserved", [rA]), prefix("exposed", [eA]), prefix("revoked", [eA], [], [], ["launch-one"]),
  prefix("observed", [exposed("A", 103n, ["timeout"])], [], [], ["launch-one"]),
  prefix("denied", [exposed("A", 103n, ["timeout"])], [], [], ["launch-one"]),
  prefix("closed", [{ ...cA, facts: ["timeout", "final"] }], consume, [], ["launch-one"]),
  prefix("denied", [{ ...cA, facts: ["timeout", "final"] }], consume, [], ["launch-one"]),
]);
add("journal-continuity", [first, expose("A"), { kind: "invalidate-journal" }, restart, unrelated,
  observe("A", "final", success), expose("A")], [
  prefix("reserved", [rA]), prefix("exposed", [eA]), prefix("invalidated", [eA], [], [], [], false),
  prefix("restarted", [eA], [], [], [], false), prefix("denied", [eA], [], [], [], false),
  prefix("denied", [eA], [], [], [], false), prefix("denied", [eA], [], [], [], false),
]);
add("shared-conflict-independent-concurrency", [first, shared, unrelated, expose("A"), expose("C"),
  observe("A", "final", success), shared, observe("C", "c-final", success)], [
  prefix("reserved", [rA]), prefix("denied", [rA]), prefix("reserved", [rA, waiting("C")]),
  prefix("exposed", [eA, waiting("C")]), prefix("exposed", [eA, exposed("C")]),
  prefix("closed", [cA, exposed("C")], consume), prefix("denied", [cA, exposed("C")], consume),
  prefix("closed", [cA, posted("C", "matched-success", 103n, 10n, "c-final")], ["step-A", "step-C"]),
]);
add("permanent-identities", [first, expose("A"), observe("A", "final", success),
  { ...unrelated, message: first.message }, { ...unrelated, consent: first.consent },
  { ...unrelated, milestone: first.milestone }, unrelated], [
  prefix("reserved", [rA]), prefix("exposed", [eA]), prefix("closed", [cA], consume), prefix("denied", [cA], consume),
  prefix("denied", [cA], consume), prefix("denied", [cA], consume), prefix("reserved", [cA, waiting("C")], consume),
]);
add("cross-attempt-evidence-identity", [first, unrelated, expose("A"), expose("C"), observe("A", "final", success),
  observe("C", "final", success)], [
  prefix("reserved", [rA]), prefix("reserved", [rA, waiting("C")]), prefix("exposed", [eA, waiting("C")]),
  prefix("exposed", [eA, exposed("C")]), prefix("closed", [cA, exposed("C")], consume),
  prefix("incident", [{ ...cA, resolution: "mismatched" }, exposed("C", 103n, ["final"], "mismatched")], consume,
    ["launch-one", "launch-two", "other-source", "shared-source"]),
]);
add("original-budget-not-reset", [first, expose("A"), observe("A", "fail", failure),
  { ...retry, cap: 111n }, { ...retry, maxAttempts: 3n }, { ...retry, operation: "fresh-operation" }, retry], [
  prefix("reserved", [rA]), prefix("exposed", [eA]), prefix("closed", [fA]), prefix("denied", [fA]),
  prefix("denied", [fA]), prefix("denied", [fA]), prefix("reserved", [fA, waiting("A2", 107n)]),
]);

// §5a.4: contradictory finalized execution and qualified negative proof
// must freeze scope in both observation orders; audit/posting history may differ.
add("finalized-before-negative-no-dispatch", [first, observe("A", "early-chain", success), observe("A", "none", noDispatch), shared], [
  prefix("reserved", [rA]), prefix("observed", [waiting("A", 103n, ["early-chain"])]),
  prefix("incident", [{ ...waiting("A", 103n, ["early-chain", "none"]), resolution: "mismatched" }], [], scope),
  prefix("denied", [{ ...waiting("A", 103n, ["early-chain", "none"]), resolution: "mismatched" }], [], scope),
]);
add("negative-history-before-incomplete-execution", [first, expose("A"), observe("A", "history", absent),
  observe("A", "late-chain", { ...success, actual: null, complete: false }), shared], [
  prefix("reserved", [rA]), prefix("exposed", [eA]),
  prefix("closed", [posted("A", "proven-non-inclusion", 0n, 0n, "history")]),
  prefix("incident", [{ ...posted("A", "proven-non-inclusion", 0n, 0n, "history", ["history", "late-chain"]), resolution: "mismatched" }], [], scope),
  prefix("denied", [{ ...posted("A", "proven-non-inclusion", 0n, 0n, "history", ["history", "late-chain"]), resolution: "mismatched" }], [], scope),
]);

export const f4TraceVectors: readonly OracleVector<readonly Command[]>[] = vectors;
export const expectedF4Trace: Readonly<Record<string, readonly ExpectedPrefix[]>> = expected;
