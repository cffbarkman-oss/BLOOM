import { profile } from "@bark/frontier-gates/profile";

import { timerBuckets, verifyPrefixes, verifySealedProgram, type Binding, type Checkpoint, type Prefix } from "./controller.synthetic.js";

// Readiness audit over one synthetic controller evidence set. It runs three gates:
//   sealed-program    verifySealedProgram on the account set of every prefix (bank read);
//   custody-prefixes  verifyPrefixes on the whole checkpoint history;
//   timer-buckets     timerBuckets on the sealed principal at each audited offset.
// The audit adds no money rule of its own. Each verdict is the verifier's own, and each refusal
// names its gate and the element it refused. Every gate runs, so one report shows each failure.
// Missing evidence never passes: an empty list of prefixes, checkpoints or offsets refuses.
// The audit is pure, with no clock, files, network or environment.
// Coverage stays "partial", the scope verifyPrefixes reports for its SPL fixture, even when every gate passes.

export type LiquidityAuditVerdict = "pass" | "fail";
export type LiquidityAuditRefusalCode =
  // sealed-program
  | "no-prefixes" | "program-refused"
  // custody-prefixes
  | "no-checkpoints" | "checkpoint-count-mismatch" | "custody-refused"
  // timer-buckets
  | "no-offsets" | "basis-refused" | "offset-refused";
// `index` is where the refused prefix, checkpoint or offset sits in its input list; null when
// the refusal belongs to a whole list or to the binding.
export type LiquidityAuditRefusal = { code: LiquidityAuditRefusalCode; index: number | null };

export type LiquidityTimerBucketAuditInput = {
  binding: Binding;
  expected: readonly Checkpoint[];
  prefixes: readonly Prefix[];
  // Seconds after migration at which to read the timer partition, in the caller's order.
  secondsFromMigration: readonly bigint[];
};

export type LiquidityTimerSplit = { secondsFromMigration: bigint; timed: bigint; controllerOnly: bigint; restricted: bigint };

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
    basis: bigint; schedule: LiquidityTimerSplit[];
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

// verifyPrefixes checks the binding, then walks the checkpoints in order. Each step reads the binding, its
// own checkpoint and prefix, and what earlier steps carried forward, never a later step. So a history that
// refuses at checkpoint k refuses for every longer slice, and bisection over slices finds the first refused
// checkpoint with the verifier itself. A binding refusal shows as checkpoint 0.
function auditCustody(binding: Binding, expected: readonly Checkpoint[], prefixes: readonly Prefix[]): LiquidityTimerBucketAudit["custody"] {
  const refusals: LiquidityAuditRefusal[] = [];
  if (expected.length === 0) refusals.push({ code: "no-checkpoints", index: null });
  if (prefixes.length !== expected.length) refusals.push({ code: "checkpoint-count-mismatch", index: null });
  const common = Math.min(expected.length, prefixes.length);
  const through = (count: number) => attempt(() => verifyPrefixes(binding, expected.slice(0, count), prefixes.slice(0, count)));
  const whole = common > 0 ? through(common) : undefined;
  let verified = whole ? common : 0;
  if (!whole && common > 0) {
    // Invariant: the first `low` checkpoints verify (vacuously for 0) and the first `high` refuse.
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

function auditTimer(basis: bigint, offsets: readonly bigint[]): LiquidityTimerBucketAudit["timer"] {
  const refusals: LiquidityAuditRefusal[] = [];
  const schedule: LiquidityTimerSplit[] = [];
  if (offsets.length === 0) refusals.push({ code: "no-offsets", index: null });
  // Offset 0 is always in range, so a refusal there belongs to the basis, and every offset would repeat it.
  if (attempt(() => timerBuckets(basis, 0n)) === undefined) refusals.push({ code: "basis-refused", index: null });
  else offsets.forEach((secondsFromMigration, index) => {
    const split = attempt(() => timerBuckets(basis, secondsFromMigration));
    if (split === undefined) refusals.push({ code: "offset-refused", index });
    else schedule.push({ secondsFromMigration, timed: split.timed, controllerOnly: split.controllerOnly, restricted: split.restricted });
  });
  return { gate: "timer-buckets", verdict: verdictOf(refusals), refusals, basis, schedule };
}

export function summarizeLiquidityTimerBucketAudit(input: LiquidityTimerBucketAuditInput): LiquidityTimerBucketAudit {
  const sealed = auditSealed(input.binding, input.prefixes);
  const custody = auditCustody(input.binding, input.expected, input.prefixes);
  const timer = auditTimer(input.binding.principal, input.secondsFromMigration);
  const verdict = [sealed, custody, timer].every(gate => gate.verdict === "pass") ? "pass" : "fail";
  return { synthetic: true, profile, cluster: "localnet", coverage: "partial", verdict, sealed, custody, timer };
}
