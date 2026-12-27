import { profile } from "@bark/frontier-gates/profile";

import { timerBuckets, verifyPrefixes, verifySealedProgram, type Binding, type Checkpoint, type Prefix } from "./controller.synthetic.js";

// Readiness audit over one synthetic controller evidence set. It runs three gates:
//   sealed-program    verifySealedProgram on the account set of every prefix (bank read);
//   custody-prefixes  verifyPrefixes on the whole checkpoint history;
//   timer-buckets     timerBuckets on the sealed principal at each audited offset.
// The verifiers decide, and the audit only ever refuses more than they do. It admits primitive bigint
// amounts only. It multiplies every timer split back to the basis, so a rounding error refuses.
// Each refusal names its gate and the element it refused. Every gate runs, so one report shows each failure.
// Missing evidence never passes: a list that is absent, not an array or empty refuses, and so does
// each hole in a list. Refusals about a whole list come first in each gate. The rest follow by position.
// The audit is pure, with no clock, files, network or environment.
// Coverage stays "partial", the scope verifyPrefixes reports for its SPL fixture, even when every gate passes.

export type LiquidityAuditVerdict = "pass" | "fail";
export type LiquidityAuditRefusalCode =
  // sealed-program
  | "no-prefixes" | "program-refused"
  // custody-prefixes
  | "no-checkpoints" | "checkpoint-count-mismatch" | "custody-refused"
  // timer-buckets
  | "no-offsets" | "basis-refused" | "offset-refused" | "split-mismatch";
// `index` is where the refused prefix, checkpoint or offset sits in its input list; null when
// the refusal belongs to a whole list or to the binding.
export type LiquidityAuditRefusal = { code: LiquidityAuditRefusalCode; index: number | null };

export type LiquidityTimerBucketAuditInput = {
  binding: Binding;
  expected: readonly Checkpoint[];
  prefixes: readonly Prefix[];
  // Seconds after migration at which to read the timer partition, in the caller's order.
  // These are query points, not a clock: any order and repeats are valid. Bank slots and the
  // migration time are the timestamps, and the custody gate refuses one that goes back or moves.
  secondsFromMigration: readonly bigint[];
};

// `restricted` is the whole basis, not a third share: timed + controllerOnly === restricted === basis.
export type LiquidityTimerSplit = { secondsFromMigration: bigint; timed: bigint; controllerOnly: bigint; restricted: bigint };
export type TimerSplitter = (units: bigint, secondsFromMigration: bigint) => Omit<LiquidityTimerSplit, "secondsFromMigration">;

export type LiquidityTimerBucketAudit = {
  synthetic: true;
  profile: typeof profile;
  cluster: "localnet";
  coverage: "partial";
  verdict: LiquidityAuditVerdict;
  sealed: {
    gate: "sealed-program"; verdict: LiquidityAuditVerdict; refusals: LiquidityAuditRefusal[];
    // Prefixes whose account set holds the sealed program. The digest is set only when every prefix does.
    sealedPrefixes: number; deployedSha256: string | null;
  };
  custody: {
    gate: "custody-prefixes"; verdict: LiquidityAuditVerdict; refusals: LiquidityAuditRefusal[];
    // Leading checkpoints that verify as a history of their own. The references are set only on a pass.
    verifiedCheckpoints: number; bindingDigest: string | null; evidenceSetRef: string | null; controlSnapshotRef: string | null;
    // Quarantined units in the control snapshot (the last checkpoint): never principal, never fees.
    controlSurplus: { position: bigint; feeReserve: bigint; intake: bigint; retired: bigint } | null;
  };
  timer: {
    gate: "timer-buckets"; verdict: LiquidityAuditVerdict; refusals: LiquidityAuditRefusal[];
    // The timer basis is the sealed principal: the controller state pins principal * 11 / 100 timed units.
    // It is null when the binding holds no bigint principal. The schedule lists conserving splits only.
    basis: bigint | null; schedule: LiquidityTimerSplit[];
  };
};

const verdictOf = (refusals: readonly LiquidityAuditRefusal[]): LiquidityAuditVerdict => refusals.length === 0 ? "pass" : "fail";

// Any throw is a refusal. The verifiers throw one generic message, so the audit keeps no error text.
function attempt<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch {
    return undefined;
  }
}

// Array.from fills holes with undefined, which every verifier refuses. forEach would skip them unseen.
function dense<T>(list: readonly T[]): T[] {
  return Array.isArray(list) ? Array.from(list) : [];
}

function auditSealed(binding: Binding, prefixes: readonly Prefix[]): LiquidityTimerBucketAudit["sealed"] {
  const refusals: LiquidityAuditRefusal[] = [];
  if (prefixes.length === 0) refusals.push({ code: "no-prefixes", index: null });
  let sealedPrefixes = 0;
  let deployedSha256: string | undefined;
  prefixes.forEach((prefix, index) => {
    const digest = attempt(() => verifySealedProgram(binding, prefix.accounts));
    if (digest === undefined) refusals.push({ code: "program-refused", index });
    else {
      sealedPrefixes++;
      deployedSha256 ??= digest;
    }
  });
  const verdict = verdictOf(refusals);
  return { gate: "sealed-program", verdict, refusals, sealedPrefixes,
    deployedSha256: verdict === "pass" && deployedSha256 !== undefined ? deployedSha256 : null };
}

// verifyPrefixes compares most amounts with ===. It only orders and subtracts a later claim or the
// initial fee balance, and there an object that converts to a bigint passes. Admit primitives only.
function exactAmounts(binding: Binding, steps: readonly Checkpoint[]): boolean {
  return [binding.principal, binding.accrued, binding.initialFeeBalance, ...steps.map(step => step.claimed)]
    .every(units => typeof units === "bigint");
}

// verifyPrefixes checks the binding, then walks the checkpoints in order. Each step reads the binding, its
// own checkpoint and prefix, and what earlier steps carried forward, never a later step. So a history that
// refuses at checkpoint k refuses for every longer slice, and bisection over slices finds the first refused
// checkpoint with the verifier itself. A binding refusal shows as checkpoint 0.
function auditCustody(binding: Binding, expected: readonly Checkpoint[], prefixes: readonly Prefix[]): LiquidityTimerBucketAudit["custody"] {
  const refusals: LiquidityAuditRefusal[] = [];
  if (expected.length === 0) refusals.push({ code: "no-checkpoints", index: null });
  if (prefixes.length !== expected.length) refusals.push({ code: "checkpoint-count-mismatch", index: null });
  const common = Math.min(expected.length, prefixes.length);
  const through = (count: number) => attempt(() => {
    const steps = expected.slice(0, count);
    return exactAmounts(binding, steps) ? verifyPrefixes(binding, steps, prefixes.slice(0, count)) : undefined;
  });
  const whole = common > 0 ? through(common) : undefined;
  let verified = whole ? common : 0;
  if (!whole && common > 0) {
    // Invariant: the first `low` checkpoints verify (vacuously for 0) and the first `high` refuse.
    // The rounding below is on checkpoint counts, never on units.
    let low = 0, high = common;
    while (high - low > 1) {
      const middle = low + Math.floor((high - low) / 2);
      if (through(middle)) low = middle;
      else high = middle;
    }
    verified = low;
    refusals.push({ code: "custody-refused", index: low });
  }
  const verdict = verdictOf(refusals);
  const proof = verdict === "pass" ? whole : undefined;
  return { gate: "custody-prefixes", verdict, refusals, verifiedCheckpoints: verified,
    bindingDigest: proof?.bindingDigest ?? null, evidenceSetRef: proof?.evidenceSetRef ?? null,
    controlSnapshotRef: proof?.controlSnapshotRef ?? null, controlSurplus: proof?.quarantinedSurplus.at(-1) ?? null };
}

// The timed share and cliff that verifyPrefixes pins in the controller state, stated again here so
// that a drift in timerBuckets cannot also move the check.
const timedParts = 11n, wholeParts = 100n, cliffSeconds = 90_000n;

// timerBuckets takes controllerOnly as the rest, so a wrong timed amount still adds up to the basis.
// The remainder catches it without dividing: only the floor leaves a remainder of 0 to 99 parts.
// A negative share always breaks the sum or the remainder.
function splitConserves(basis: bigint, secondsFromMigration: bigint, split: ReturnType<TimerSplitter>): boolean {
  const { timed, controllerOnly, restricted } = split;
  if (![timed, controllerOnly, restricted].every(units => typeof units === "bigint")) return false;
  const remainder = (secondsFromMigration < cliffSeconds ? timedParts * basis : 0n) - wholeParts * timed;
  return timed + controllerOnly === restricted && restricted === basis && remainder >= 0n && remainder < wholeParts;
}

// `splitter` is a test seam. The audit always runs timerBuckets, and the package root does not export this.
export function auditTimer(principal: bigint, secondsAfterMigration: readonly bigint[],
  splitter: TimerSplitter = timerBuckets): LiquidityTimerBucketAudit["timer"] {
  const refusals: LiquidityAuditRefusal[] = [];
  const schedule: LiquidityTimerSplit[] = [];
  const basis = typeof principal === "bigint" ? principal : null;
  const offsets = dense(secondsAfterMigration);
  if (offsets.length === 0) refusals.push({ code: "no-offsets", index: null });
  // Offset 0 is always in range, so a refusal there belongs to the basis, and every offset would repeat it.
  if (basis === null || attempt(() => splitter(basis, 0n)) === undefined) refusals.push({ code: "basis-refused", index: null });
  else offsets.forEach((secondsFromMigration, index) => {
    const split = attempt(() => splitter(basis, secondsFromMigration));
    if (split === undefined) refusals.push({ code: "offset-refused", index });
    else if (!splitConserves(basis, secondsFromMigration, split)) refusals.push({ code: "split-mismatch", index });
    else schedule.push({ secondsFromMigration, timed: split.timed, controllerOnly: split.controllerOnly, restricted: split.restricted });
  });
  return { gate: "timer-buckets", verdict: verdictOf(refusals), refusals, basis, schedule };
}

export function summarizeLiquidityTimerBucketAudit(input: LiquidityTimerBucketAuditInput): LiquidityTimerBucketAudit {
  const prefixes = dense(input.prefixes);
  const sealed = auditSealed(input.binding, prefixes);
  const custody = auditCustody(input.binding, dense(input.expected), prefixes);
  // A missing binding has no principal, so it refuses in all three gates.
  const timer = auditTimer(input.binding?.principal, input.secondsFromMigration);
  const verdict = [sealed, custody, timer].every(gate => gate.verdict === "pass") ? "pass" : "fail";
  return { synthetic: true, profile, cluster: "localnet", coverage: "partial", verdict, sealed, custody, timer };
}
