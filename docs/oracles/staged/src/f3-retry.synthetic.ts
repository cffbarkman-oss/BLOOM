import { clockFits, retryBound, retryTrace, sharedCapacity } from "./f3-retry.js";
import type { ClockProbe, Debits, RetryBound, RetryEvent, RetrySnapshot, RetryTrace } from "./f3-retry.js";
import type { OracleVector } from "./types.js";

export type F3RetryInput =
  | { readonly kind: "trace"; readonly trace: RetryTrace }
  | { readonly kind: "bound"; readonly bound: RetryBound }
  | { readonly kind: "shared"; readonly maximum: bigint | null; readonly existing: readonly bigint[] | null;
      readonly candidate: bigint | null }
  | { readonly kind: "clock"; readonly clock: ClockProbe };

export function evaluateF3RetryVector(input: F3RetryInput) {
  switch (input.kind) {
    case "trace": return retryTrace(input.trace);
    case "bound": return retryBound(input.bound);
    case "shared": return sharedCapacity(input.maximum, input.existing, input.candidate);
    case "clock": return clockFits(input.clock);
  }
}

const amounts = (X: bigint, G: bigint): Debits => ({ X, G });
const Z = amounts(0n, 0n);
const B = amounts(1000n, 50n);
const A = amounts(1000n, 40n);
const gas = amounts(0n, 10n);
const full = amounts(1000n, 50n);
const partial = amounts(500n, 40n);
const breach = amounts(1001n, 41n);
const reserve = (ordinal: bigint, candidate = A, request = "request-" + ordinal, partialMinimum: bigint | null = null): RetryEvent =>
  ({ kind: "reserve", consent: "consent-" + ordinal, request, candidate, partialMinimum });
const observe = (observation: Exclude<Extract<RetryEvent, { kind: "observe" }>["observation"], "reserve-return">): RetryEvent =>
  ({ kind: "observe", observation });
const terminal = (ordinal: bigint, outcome: Extract<RetryEvent, { kind: "terminal" }>["outcome"],
  actual: Debits | null, partialReceipt: bigint | null = null,
  evidenceComplete = true, noDispatchFence = true): RetryEvent =>
  ({ kind: "terminal", ordinal, receipt: "receipt-" + ordinal, outcome, actual,
    evidenceComplete, noDispatchFence, partialReceipt });

// Hand-derived §5a D expectations. Snapshots are literals assembled from
// printed counters, not calls to the accounting model.
type Attempt = RetrySnapshot["attempts"][number];
const expectedAttempt = (ordinal: bigint, status: Attempt["status"], fence: Attempt["fence"]): Attempt =>
  ({ ordinal, consent: "consent-" + ordinal, request: "request-" + ordinal, status, fence,
    terminalReceipt: fence === "terminal" ? "receipt-" + ordinal : null });
const waiting1 = expectedAttempt(1n, "reserved", "held");
const exposed1 = expectedAttempt(1n, "reserved", "possibly-exposed");
const noop1 = expectedAttempt(1n, "no-effect", "terminal");
const failed1 = expectedAttempt(1n, "failed", "terminal");
const waiting2 = expectedAttempt(2n, "reserved", "held");
const noop2 = expectedAttempt(2n, "no-effect", "terminal");
const success2 = expectedAttempt(2n, "success", "terminal");
const partial1 = expectedAttempt(1n, "partial", "terminal");
const incident1 = expectedAttempt(1n, "incident", "terminal");

const s = (decision: string, attemptsUsed: bigint, cumulative: Debits, held: Debits,
  attempts: readonly Attempt[], journalCardinality: bigint, operation: RetrySnapshot["operation"] = "open"): RetrySnapshot =>
  ({ decision, attemptsUsed, cumulative, held, attempts,
    consumedConsents: attempts.map(attempt => attempt.consent), journalCardinality, operation });
const first = s("reserved", 1n, Z, A, [waiting1], 1n);
const reconciledNone = s("terminal-accounted", 1n, Z, Z, [noop1], 2n);
const reconciledFailure = s("terminal-accounted", 1n, gas, Z, [failed1], 2n);
const afterFailReserve = s("reserved", 2n, gas, A, [failed1, waiting2], 3n);

const vector = (id: string, input: F3RetryInput): OracleVector<F3RetryInput> =>
  ({ id: "f3.d." + id, synthetic: true, input });
const trace = (id: string, events: readonly RetryEvent[]): OracleVector<F3RetryInput> =>
  vector(id, { kind: "trace", trace: { maximum: B, maxAttempts: 2n, events } });
const reserveFirst = reserve(1n);
const noEffectFirst = terminal(1n, "no-effect", Z);
const failFirst = terminal(1n, "failed", gas);
const reserveSecond = reserve(2n);
const noEffectSecond = terminal(2n, "no-effect", Z);
const heldObservations = ["possible-handoff", "lost-response", "timeout", "status-null", "confirmed",
  "cancelled", "expired"] as const;

const traceCases = [
  [trace("duplicate-consumed", [reserveFirst, reserveFirst, reserve(1n, A, "other-request")]),
    [first, s("duplicate-status", 1n, Z, A, [waiting1], 1n), s("consumed-consent", 1n, Z, A, [waiting1], 1n)]],
  [trace("no-dispatch", [reserveFirst, noEffectFirst, reserveSecond]),
    [first, reconciledNone, s("reserved", 2n, Z, A, [noop1, waiting2], 3n)]],
  [trace("two-no-effects", [reserveFirst, noEffectFirst, reserveSecond, noEffectSecond, reserve(3n)]),
    [first, reconciledNone, s("reserved", 2n, Z, A, [noop1, waiting2], 3n),
      s("terminal-accounted", 2n, Z, Z, [noop1, noop2], 4n),
      s("attempt-limit", 2n, Z, Z, [noop1, noop2], 4n)]],
  [trace("possible-handoff", [reserveFirst, ...heldObservations.map(observe), reserveSecond]),
    [first, ...heldObservations.map(() => s("hold-retained", 1n, Z, A, [exposed1], 1n)),
      s("unresolved", 1n, Z, A, [exposed1], 1n)]],
  [trace("finalized-incomplete", [reserveFirst, observe("finalized-incomplete"),
    terminal(1n, "failed", null, null, false)]),
    [first, s("hold-retained", 1n, Z, A, [waiting1], 1n), s("hold-retained", 1n, Z, A, [waiting1], 1n)]],
  [trace("failed-replay-confirmed", [reserveFirst, failFirst, failFirst, observe("confirmed")]),
    [first, reconciledFailure, s("duplicate-receipt", 1n, gas, Z, [failed1], 2n),
      s("no-economic-change", 1n, gas, Z, [failed1], 2n)]],
  [trace("retry-equality", [reserveFirst, failFirst, reserveSecond]), [first, reconciledFailure, afterFailReserve]],
  [trace("retry-one-over", [reserveFirst, failFirst, reserve(2n, amounts(1000n, 41n))]),
    [first, reconciledFailure, s("over-bound", 1n, gas, Z, [failed1], 2n)]],
  [trace("full-after-failed-gas-return", [reserveFirst, failFirst, reserveSecond, terminal(2n, "success", A),
    { kind: "observe", observation: "reserve-return", recovered: amounts(0n, 30n) }, reserve(3n)]),
    [first, reconciledFailure, afterFailReserve, s("terminal-accounted", 2n, full, Z, [failed1, success2], 4n, "satisfied"),
      s("no-economic-change", 2n, full, Z, [failed1, success2], 4n, "satisfied"),
      s("operation-blocked", 2n, full, Z, [failed1, success2], 4n, "satisfied")]],
  [trace("authorized-partial", [reserve(1n, A, "request-1", 997n), terminal(1n, "partial", partial, 997n),
    reserve(2n, amounts(500n, 10n))]),
    [first, s("terminal-accounted", 1n, partial, Z, [partial1], 2n, "continuation-required"),
      s("operation-blocked", 1n, partial, Z, [partial1], 2n, "continuation-required")]],
  [trace("omitted-partial", [reserveFirst, terminal(1n, "partial", partial, 997n), reserveSecond]),
    [first, s("incident-accounted", 1n, partial, Z, [incident1], 2n, "frozen"),
      s("operation-blocked", 1n, partial, Z, [incident1], 2n, "frozen")]],
  [trace("partial-minimum-shortfall", [reserve(1n, A, "request-1", 997n), terminal(1n, "partial", partial, 996n)]),
    [first, s("incident-accounted", 1n, partial, Z, [incident1], 2n, "frozen")]],
  [trace("truthful-breach", [reserveFirst, terminal(1n, "success", breach), reserveSecond]),
    [first, s("incident-accounted", 1n, breach, Z, [incident1], 2n, "frozen"),
      s("operation-blocked", 1n, breach, Z, [incident1], 2n, "frozen")]],
  [trace("unlisted-actual", [reserveFirst, terminal(1n, "success", { ...breach, unexpected: 3n })]),
    [first, s("incident-accounted", 1n, { X: 1001n, G: 41n, unexpected: 3n }, Z, [incident1], 2n, "frozen")]],
  [trace("incomplete-breach", [reserveFirst, terminal(1n, "success", breach, null, false)]),
    [first, s("hold-retained", 1n, Z, A, [waiting1], 1n)]],
  [trace("no-dispatch-without-fence", [reserveFirst, terminal(1n, "no-effect", Z, null, true, false)]),
    [first, s("hold-retained", 1n, Z, A, [waiting1], 1n)]],
  [trace("conflicting-receipt", [reserveFirst, failFirst, terminal(1n, "failed", amounts(0n, 11n)), reserveSecond]),
    [first, reconciledFailure, s("receipt-conflict", 1n, gas, Z, [failed1], 2n, "frozen"),
      s("operation-blocked", 1n, gas, Z, [failed1], 2n, "frozen")]],
  [trace("same-request-different-payload", [reserveFirst, reserve(1n, amounts(1000n, 39n))]),
    [first, s("idempotency-conflict", 1n, Z, A, [waiting1], 1n)]],
] as const;

const M = 18446744073709551615n;
const boundSample: RetryBound = {
  maximum: { X: M }, cumulative: { X: 18446744073709551614n }, held: { X: 0n },
  candidate: { X: 1n }, attemptsUsed: 1n, maxAttempts: 2n, unresolved: false,
};
const bound = (id: string, changes: Partial<RetryBound>): OracleVector<F3RetryInput> =>
  vector(id, { kind: "bound", bound: { ...boundSample, ...changes } });
const boundCases = [
  [bound("bound-u64-equality", {}), "fits"],
  [bound("bound-u64-one-over", { candidate: { X: 2n } }), "over-bound"],
  [bound("bound-cumulative-unknown", { cumulative: null, candidate: { X: 0n } }), "unknown"],
  [bound("bound-held-unknown", { held: null, candidate: { X: 0n } }), "unknown"],
  [bound("bound-max-unknown", { maximum: null, candidate: { X: 0n } }), "unknown"],
  [bound("bound-candidate-unknown", { candidate: null }), "unknown"],
  [bound("bound-unlisted-asset", { candidate: { X: 0n, G: 0n } }), "unlisted"],
  [bound("bound-unlisted-payer", { candidate: { X: 0n, "payer-B:X": 0n } }), "unlisted"],
  [bound("bound-unresolved-with-headroom", { cumulative: { X: 0n }, held: { X: 1n }, candidate: { X: 0n } }), "unresolved"],
  [bound("bound-zero-hold-unresolved", { cumulative: { X: 0n }, unresolved: true }), "unresolved"],
  [bound("bound-unresolved-unknown", { unresolved: null }), "unknown"],
  [bound("bound-attempt-limit", { attemptsUsed: 2n, candidate: { X: 0n } }), "attempt-limit"],
  [bound("bound-partial-headroom-equality", { maximum: B, cumulative: partial, held: Z, candidate: amounts(500n, 10n) }), "fits"],
  [bound("bound-partial-headroom-X-over", { maximum: B, cumulative: partial, held: Z, candidate: amounts(501n, 10n) }), "over-bound"],
  [bound("bound-partial-headroom-G-over", { maximum: B, cumulative: partial, held: Z, candidate: amounts(500n, 11n) }), "over-bound"],
] as const;

const sharedCases = [
  [vector("shared-sponsor-first", { kind: "shared", maximum: 100n, existing: [], candidate: 60n }), true],
  [vector("shared-sponsor-second", { kind: "shared", maximum: 100n, existing: [60n], candidate: 60n }), false],
  [vector("shared-payer-first", { kind: "shared", maximum: 100n, existing: [], candidate: 60n }), true],
  [vector("shared-payer-second", { kind: "shared", maximum: 100n, existing: [60n], candidate: 60n }), false],
] as const;

const clockSample: ClockProbe = {
  issue: 100n, grant: 101n, consentExpiry: 190n, quoteExpiry: 200n, operationExpiry: 210n,
  evidenceExpiry: 195n, sheetExpiry: 220n, authorityExpiry: 220n, now: 189n, lastValidHeight: 500n,
  height: 500n, hashValid: true, clockTrusted: true, generationCurrent: true,
};
const clock = (id: string, changes: Partial<ClockProbe>): OracleVector<F3RetryInput> =>
  vector(id, { kind: "clock", clock: { ...clockSample, ...changes } });
const clockCases = [
  [clock("clock-189-height-500", {}), true],
  [clock("clock-false-hash", { hashValid: false }), false],
  [clock("clock-unknown-hash", { hashValid: null }), false],
  [clock("clock-190", { now: 190n }), false],
  [clock("clock-191", { now: 191n }), false],
  [clock("clock-height-501", { height: 501n }), false],
  [clock("clock-height-unknown", { height: null }), false],
  [clock("clock-before-grant", { now: 100n }), false],
  [clock("clock-untrusted", { clockTrusted: false }), false],
  [clock("clock-unknown", { now: null }), false],
  [clock("clock-evidence-minimum", { evidenceExpiry: 189n }), false],
  [clock("clock-sheet-minimum", { sheetExpiry: 189n }), false],
  [clock("clock-authority-minimum", { authorityExpiry: 189n }), false],
  [clock("clock-generation-before-reserve", { generationCurrent: false }), false],
  [clock("clock-generation-before-handoff", { generationCurrent: false }), false],
  [clock("clock-generation-before-observation", { generationCurrent: false }), false],
] as const;

const cases = [...traceCases, ...boundCases, ...sharedCases, ...clockCases] as const;
export const f3RetryVectors = cases.map(([vector]) => vector);
export const f3RetryExpected: Readonly<Record<string, unknown>> = Object.fromEntries(
  cases.map(([vector, expectation]) => [vector.id, expectation]),
);
