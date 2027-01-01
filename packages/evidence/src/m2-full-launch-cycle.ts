/**
 * Recorded launch cycle, D5 through D10. No wallet or transport lives here.
 * The operator supplies the current approved plan independently of any recording.
 * Ports enforce preflight, consent, wallet limits and admission on every dispatch.
 * A recorder must serialize writers across restarts. See M2CyclePorts.record.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { isProxy } from "node:util/types";
import {
  m2Driver, replayM2Rehearsal as replayClassic, runM2Rehearsal as runClassic,
  type M2Answer, type M2BuyFacts, type M2Call, type M2Checks, type M2LaunchFacts,
  type M2RecordedStep, type M2Recording, type M2RehearsalOptions,
  type M2RehearsalReport, type M2RehearsalRun, type M2Target,
} from "./m2-recorded-driver.js";

const SCHEMA = "bark.m2-full-launch-cycle.v1";
const SCALED = "devnet-scaled: not Config A";
const NAMES = ["create", "curve-trade", "graduate", "post-graduation-trade", "claim"] as const;
export type M2CycleName = typeof NAMES[number];
type Transaction = Exclude<M2CycleName, "claim">;
const MAX_DEBIT = 500_000_000n;
const MAX_RUN = 1_500_000_000n;

export interface M2CyclePlan {
  /** Digest of the externally approved plan. The port verifies the plan against this pin. */
  readonly approvedSha256: string;
  readonly barkFeeBps: 0;
  readonly graduation?: {
    readonly approved: boolean;
    readonly disclosure: string;
    readonly scaledQuoteTargetLamports: bigint;
  } | null;
}

type Plan = Readonly<{
  approvedSha256: string;
  barkFeeBps: 0;
  graduation: Readonly<{ approved: true; disclosure: typeof SCALED; scaledQuoteTargetLamports: string }> | null;
}>;

export interface M2CycleInput<Name extends M2CycleName = M2CycleName> {
  readonly runId: string;
  readonly cluster: M2Target;
  readonly genesis: string;
  readonly plan: Plan;
  readonly step: Name;
  readonly mint: string | null;
  /** The successor for a post-graduation trade. Otherwise the current pool. */
  readonly pool: string | null;
  /** Binds the run, cluster, plan, step and all preceding receipts. */
  readonly inputsSha256: string;
}

interface Binding {
  readonly cluster: M2Target;
  readonly genesis: string;
  readonly inputsSha256: string;
}
type Trade = Omit<M2BuyFacts, "signature">;
interface Migration {
  readonly successorPool: string;
  readonly quoteRaisedLamports: bigint;
  readonly depositLamports: bigint;
  readonly expectedDepositLamports: bigint;
  readonly lamportsSpent: bigint;
  readonly lamportsBudget: bigint;
  readonly barkFeeLamports: bigint;
}
type Finality = "finalized" | "receipt-matched" | "no-hard-stop";
type TxAnswer<C extends string, F> = Binding & M2Answer<Finality | C, F & {
  /** Digest of the public signature. Raw signatures stay with the operator. */
  readonly signatureSha256: string;
  readonly slot: bigint;
}>;

/** The same evidence is required after a crash as on the initial call. */
export type M2CycleReceipt =
  | TxAnswer<"expected-signers" | "admitted-programs" | "accounts-read-back", Omit<M2LaunchFacts, "signature">>
  | TxAnswer<"one-use-consent", Trade>
  | TxAnswer<"admitted-programs" | "successor-owner", Migration>;
export type M2ClaimRead = Binding & M2Answer<"receipts-matched" | "nothing-signed" | "no-hard-stop", {
  readonly slot: bigint;
  readonly claimableLamports: bigint;
}>;

export interface M2CyclePorts {
  readonly genesisHash: (signal: AbortSignal) => Promise<string>;
  /**
   * Durable compare-and-swap keyed by runId. Null requires exclusive creation.
   * Otherwise require exact equality with the current recording. Never recreate
   * an evicted run or overwrite a newer one. Only literal true acknowledges success.
   * All ports must stop work on abort.
   */
  readonly record: (next: M2CycleRecording, expected: M2CycleRecording | null, signal: AbortSignal) => Promise<boolean>;
  /** One transaction at most. Retain the input digest to resolve a lost reply. */
  readonly dispatch: (input: M2CycleInput<Transaction>, signal: AbortSignal) => Promise<M2CycleReceipt>;
  /** Read-only lookup by input digest, including when no signature was returned. */
  readonly status: (input: M2CycleInput<Transaction> & { readonly signatureSha256: string | null },
    signal: AbortSignal) => Promise<M2CycleReceipt>;
  /** Read-only D9 reconciliation and D10 zero-amount drill. No claim send port exists. */
  readonly readClaim: (input: M2CycleInput<"claim">, signal: AbortSignal) => Promise<M2ClaimRead>;
}

export interface M2FullLaunchOptions extends Omit<M2RehearsalOptions, "ports"> {
  readonly cycle: "full-launch";
  readonly plan?: M2CyclePlan;
  readonly ports?: M2CyclePorts;
  /** The exact last durable recording, for the same run, genesis and approved plan. */
  readonly resume?: unknown;
}

export interface M2CycleStep extends Omit<M2RecordedStep, "step" | "name" | "call" | "result"> {
  readonly name: M2CycleName;
  readonly call: M2Call | "reconciled" | "unsupported";
  readonly result: M2RecordedStep["result"] | "unsupported";
}

export interface M2CycleRecording extends Omit<M2Recording, "schema" | "steps"> {
  readonly schema: typeof SCHEMA;
  readonly genesis: string | null;
  readonly plan: Plan | null;
  readonly steps: readonly M2CycleStep[];
}

export interface M2CycleRun {
  readonly recording: M2CycleRecording;
  /** True if this call saved the returned recording. Reload durable state after any write failure. */
  readonly saved: boolean;
  /** A failed refresh never overwrites previously settled facts. */
  readonly stop: "clock-unusable" | "cluster-not-verified" | "recorder-unavailable" | "reconciliation-unknown"
    | "reconciliation-conflict" | "failed" | "unknown" | "unsupported" | null;
}

export interface M2CycleReport extends Omit<M2RehearsalReport, "stoppedAt" | "steps"> {
  readonly stoppedAt: M2CycleStep | null;
  readonly steps: readonly M2CycleStep[];
  readonly plan: Plan | null;
}

type Run = ReturnType<typeof m2Driver.readRun> & { readonly plan: Plan | null; readonly genesis: string | null };
type Fields = Record<string, unknown>;
function invalid(): never { throw new TypeError("M2 rehearsal: invalid full cycle input or recording"); }

/** Own data only. Do not execute accessors, iterators, proxies or coercions. */
function fields(value: unknown): Fields {
  if (!value || typeof value !== "object" || isProxy(value) || Array.isArray(value)) invalid();
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) invalid();
  const result: Fields = Object.create(null);
  const keys = Reflect.ownKeys(value);
  if (keys.length > 32) invalid();
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || key.length > 64 || !field?.enumerable || !Object.hasOwn(field, "value")) invalid();
    result[key] = field.value;
  }
  return result;
}

/** Bound the entire tree before deep comparison, including hostile sparse arrays. */
function snapshot(value: unknown): unknown {
  let remaining = 512;
  function copy(item: unknown, depth: number): unknown {
    if (--remaining < 0 || depth > 6 || isProxy(item)) invalid();
    if (item === null || item === 0 || typeof item === "boolean" || typeof item === "string" && item.length <= 256) return item;
    if (Array.isArray(item)) {
      if (Object.getPrototypeOf(item) !== Array.prototype) invalid();
      const size = Object.getOwnPropertyDescriptor(item, "length")?.value;
      if (!Number.isSafeInteger(size) || size > 32 || Reflect.ownKeys(item).length !== size + 1) invalid();
      return Array.from({ length: size }, (_, i) => {
        const d = Object.getOwnPropertyDescriptor(item, i);
        if (!d?.enumerable || !Object.hasOwn(d, "value")) invalid();
        return copy(d.value, depth + 1);
      });
    }
    return Object.fromEntries(Object.entries(fields(item)).map(([key, v]) => [key, copy(v, depth + 1)]));
  }
  return copy(value, 0);
}

function planOf(value: unknown, replay = false): Plan {
  const given = fields(value);
  const approvedSha256 = m2Driver.factText("digest", given.approvedSha256);
  if (!approvedSha256 || given.barkFeeBps !== 0 || Object.keys(given).some(k => !["approvedSha256", "barkFeeBps", "graduation"].includes(k))) invalid();
  let graduation: Plan["graduation"] = null;
  if (given.graduation != null) {
    const curve = fields(given.graduation);
    const raw = curve.scaledQuoteTargetLamports;
    const target = m2Driver.factText("amount", raw);
    if (Object.keys(curve).length === 3 && curve.approved === true && curve.disclosure === SCALED &&
        typeof raw === (replay ? "string" : "bigint") && target && BigInt(target) > 0n && BigInt(target) <= MAX_DEBIT) {
      graduation = Object.freeze({ approved: true, disclosure: SCALED, scaledQuoteTargetLamports: target });
    }
  }
  return Object.freeze({ approvedSha256, barkFeeBps: 0, graduation });
}

const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
function inputOf(run: Run, earlier: readonly M2CycleStep[]): M2CycleInput {
  const base = {
    runId: run.runId, cluster: run.target, genesis: run.genesis!, plan: run.plan!, step: NAMES[earlier.length]!,
    mint: earlier[0]?.facts.mint ?? null, pool: earlier[2]?.facts.successorPool ?? earlier[0]?.facts.pool ?? null,
  };
  return Object.freeze({ ...base, inputsSha256: digest({ ...base, receipts: earlier.map(step => step.facts) }) });
}

type Condition = M2Checks["conditions"][number];
const { compare, launch, buy } = m2Driver;
const cap: Condition = {
  id: "within-caps", holds: "Transaction and cumulative debits are within the rehearsal caps.",
  measure: (facts, earlier) => compare(facts.lamportsSpent, facts.lamportsBudget ?? facts.lamportsMaximum,
    (spent, maximum) => maximum <= MAX_DEBIT && spent <= maximum &&
      earlier.reduce((sum, step) => sum + BigInt(step.facts.lamportsSpent!), spent) <= MAX_RUN),
};
const slot: Condition = {
  id: "ordered-slot", holds: "The finalized slot follows the previous receipt.",
  measure: (facts, earlier) => {
    const last = earlier.reduce((prior, step) => step.facts.slot ?? prior, "1");
    return compare(facts.slot, last, (at, previous) => at >= previous);
  },
};
const txFacts = { signatureSha256: ["digest", "Signature digest"], slot: ["amount", "Finalized slot"] } as const;
const receipt: Condition = { id: "receipt-matched", holds: "Finalized deltas match the plan and the step input." };
const finalized: Condition = { id: "finalized", holds: "One distinct transaction finalized successfully.", needs: ["signatureSha256"] };
const hardStop: Condition = { id: "no-hard-stop", holds: "No hard stop was raised." };

function tradeOrCreate(spec: M2Checks, create: boolean): M2Checks {
  const { signature: _raw, ...facts } = spec.facts;
  const check: Condition = create
    ? { id: "distinct-accounts", holds: "The mint and pool are distinct.",
      measure: f => f.mint == null || f.pool == null ? null : f.mint !== f.pool }
    : { id: "nonempty-trade", holds: "The trade exchanged positive amounts.",
      measure: f => compare(f.lamportsSpent, f.tokensReceived, (spent, tokens) => spent > 0n && tokens > 0n) };
  return {
    facts: { ...txFacts, ...facts },
    conditions: [...spec.conditions.map(c => c.id === "finalized" ? finalized : c), receipt, check, cap, slot],
  };
}
const CREATE = tradeOrCreate(launch, true);
const TRADE = tradeOrCreate(buy, false);
const CLAIM: M2Checks = {
  facts: { slot: ["amount", "Finalized slot"], claimableLamports: ["amount", "Bark creator claim"] },
  conditions: [
    { id: "receipts-matched", holds: "Every transaction reconciled." },
    { id: "nothing-signed", holds: "The claim drill only read the balance." },
    { id: "nothing-to-claim", holds: "The balance was exactly zero.",
      measure: f => compare(f.claimableLamports, "0", (amount, zero) => amount === zero) },
    hardStop, slot,
  ],
};
function checks(run: Run, name: M2CycleName): M2Checks {
  if (name === "create") return CREATE;
  if (name === "claim") return CLAIM;
  if (name !== "graduate") return TRADE;
  return {
    facts: {
      ...txFacts, successorPool: ["address", "Successor pool"], quoteRaisedLamports: ["amount", "Net quote"],
      depositLamports: ["amount", "Deposit"], expectedDepositLamports: ["amount", "Planned deposit"],
      lamportsSpent: ["amount", "Debit"], lamportsBudget: ["amount", "Budget"], barkFeeLamports: ["amount", "Bark fee"],
    },
    conditions: [
      finalized, receipt, hardStop, cap, slot,
      { id: "admitted-programs", holds: "Only admitted programs ran." },
      { id: "successor-owner", holds: "The successor has the expected owner.", needs: ["successorPool"] },
      { id: "new-pool", holds: "The successor is a new pool.",
        measure: (f, earlier) => f.successorPool == null ? null :
          f.successorPool !== earlier[0]!.facts.pool && f.successorPool !== earlier[0]!.facts.mint },
      { id: "scaled-target", holds: "The curve reached the approved scaled target.",
        measure: f => compare(f.quoteRaisedLamports, run.plan?.graduation?.scaledQuoteTargetLamports, (raised, target) => raised >= target) },
      { id: "planned-deposit", holds: "The deposit matched the plan exactly.",
        measure: f => compare(f.depositLamports, f.expectedDepositLamports, (actual, planned) => actual > 0n && actual === planned) },
      { id: "zero-bark-fee", holds: "Bark received zero lamports.",
        measure: f => compare(f.barkFeeLamports, "0", (fee, zero) => fee === zero) },
    ],
  };
}

type Answer = ReturnType<typeof m2Driver.readAnswer>;
function answerOf(spec: M2Checks, input: M2CycleInput, value: unknown): Answer | undefined {
  try {
    const { cluster, genesis, inputsSha256, conditions, facts, ...extra } = fields(value);
    if (cluster !== input.cluster || genesis !== input.genesis || inputsSha256 !== input.inputsSha256) return;
    const answer = m2Driver.readAnswer(spec, { conditions: fields(conditions), facts: fields(facts) });
    return Object.keys(extra).length ? { ...answer, whole: false } : answer;
  } catch { return; }
}

function settle(run: Run, earlier: readonly M2CycleStep[], call: M2CycleStep["call"],
  observedAt: string | null, answer?: Answer): M2CycleStep {
  const name = NAMES[earlier.length]!;
  const ran = observedAt !== null;
  const verdict = m2Driver.judge(checks(run, name), earlier, ran,
    call === "reconciled" ? "received" : call === "unsupported" ? "not-reached" : call, answer);
  return Object.freeze({
    name, call, cluster: ran ? run.target : "unknown", observedAt,
    inputsSha256: ran ? inputOf(run, earlier).inputsSha256 : null,
    ...verdict,
    ...(call === "unsupported" ? { result: "unsupported" as const, reasons: Object.freeze(["no approved disclosed devnet-scaled target"]) } : {}),
  });
}

function recordingOf(run: Run, done: readonly M2CycleStep[]): M2CycleRecording {
  const steps = [...done];
  while (steps.length < NAMES.length) {
    // D8 unsupported skips the dependent trade. D9/D10 can still read the curve.
    const claimAfterSkip = steps.length === 4 && steps[2]!.result === "unsupported";
    const call = run.mode === "dry-run" ? "dry-run"
      : claimAfterSkip || steps.every(s => s.result === "passed") ? "not-reached" : "earlier-step-not-passed";
    steps.push(settle(run, steps, call, null));
  }
  return Object.freeze({
    schema: SCHEMA, label: m2Driver.labels[run.target], runId: run.runId, target: run.target,
    mode: run.mode, genesis: run.genesis, plan: run.plan, signedOff: false, steps: Object.freeze(steps),
  });
}

/** Rebuild the only possible prefix and tail from listed evidence. */
function checkedRecording(copy: Fields): M2CycleRecording {
  const base = m2Driver.readRun(copy.runId, copy.target, copy.mode);
  const genesis = base.mode === "dry-run" ? null : m2Driver.expectedGenesis(base, copy.genesis);
  const plan = base.mode === "dry-run" && copy.plan === null ? null : planOf(copy.plan, true);
  const run = { ...base, genesis, plan };
  if (!Array.isArray(copy.steps) || copy.steps.length !== NAMES.length) invalid();
  const done: M2CycleStep[] = [];
  let latest = run.start;
  if (run.mode === "send") for (const name of NAMES) {
    const row = fields(copy.steps[done.length]);
    if (row.call === "not-reached") break;
    if (name === "graduate" && !plan?.graduation) {
      done.push(settle(run, done, "unsupported", null));
      continue;
    }
    if (name === "post-graduation-trade" && !plan?.graduation) {
      done.push(settle(run, done, "earlier-step-not-passed", null));
      continue;
    }
    const call = row.call;
    if (call !== "received" && call !== "started" && call !== "malformed" && call !== "rejected" &&
        call !== "timed-out" && call !== "reconciled") invalid();
    if (!m2Driver.isInstant(row.observedAt) || row.observedAt < latest) invalid();
    latest = row.observedAt;
    const spec = checks(run, name);
    const conditions = Object.fromEntries(Object.entries(fields(row.conditions))
      .filter(([id]) => spec.conditions.some(c => c.id === id && !c.measure)));
    const answer = m2Driver.readAnswer(spec, { conditions, facts: row.facts });
    const step = settle(run, done, call, latest, answer);
    if (call === "reconciled" && (name === "claim" || step.result === "unknown")) invalid();
    done.push(step);
    if (step.result !== "passed") break;
  }
  const checked = recordingOf(run, done);
  if (!isDeepStrictEqual(checked, copy)) invalid();
  return checked;
}

// A measured failure does not establish transaction finality.
function outcomeUnknown(step: M2CycleStep): boolean {
  return step.result === "unknown" || step.observedAt !== null && step.conditions.finalized === "unknown";
}

function report(recording: M2CycleRecording): M2CycleReport {
  const { label, runId, target, mode, steps, plan } = recording;
  const stoppedAt = mode === "dry-run" ? null : steps.find(s => s.result === "unknown" || s.result === "failed")
    ?? steps.find(s => s.result !== "passed") ?? null;
  const status = mode === "dry-run" ? "dry-run" : stoppedAt ? "stopped" : "all-steps-passed";
  const text = [
    "M2 full launch cycle " + runId, label, mode, plan?.graduation?.disclosure ?? "Graduation unsupported without an approved scaled curve.",
    ...steps.map(s => s.name + " " + s.result + (s.reasons.length ? " (" + s.reasons.join(", ") + ")" : "")),
    ...(stoppedAt && outcomeUnknown(stoppedAt) ? ["Outcome unknown. Don't retry."] : []),
    ...(steps.at(-1)?.result === "passed" ? ["Nothing to claim. No claim transaction was sent."] : []),
    "Sign-off pending with Charlie.",
  ].join("\n");
  return Object.freeze({ label, runId, target, mode, status, steps, stoppedAt, plan, text,
    scenarioResults: Object.freeze([]), signOff: m2Driver.signOff });
}

function readPorts(value: unknown): M2CyclePorts {
  const given = fields(value);
  function port<K extends keyof M2CyclePorts>(name: K): M2CyclePorts[K] {
    const fn = given[name];
    if (typeof fn !== "function" || isProxy(fn)) invalid();
    return Function.prototype.bind.call(fn, value);
  }
  return { genesisHash: port("genesisHash"), record: port("record"), dispatch: port("dispatch"),
    status: port("status"), readClaim: port("readClaim") };
}

function contradicts(old: M2CycleStep, refreshed: M2CycleStep): boolean {
  return Object.entries(old.facts).some(([key, value]) => value !== null && value !== refreshed.facts[key])
    || Object.entries(old.conditions).some(([key, value]) => value !== "unknown" && value !== refreshed.conditions[key]);
}

async function fullCycle(options: Fields): Promise<M2CycleRun> {
  const { runId, target, mode = "dry-run", localGenesis, stepTimeoutMs = m2Driver.defaultTimeout, now = Date.now } = options;
  const base = m2Driver.readRun(runId, target, mode);
  if (base.mode === "dry-run") {
    const plan = options.plan === undefined ? null : planOf(options.plan);
    return Object.freeze({ recording: recordingOf({ ...base, genesis: null, plan }, []), saved: false, stop: null });
  }
  if (typeof now !== "function" || typeof stepTimeoutMs !== "number") invalid();
  const genesis = m2Driver.checkSettings(base, localGenesis, stepTimeoutMs, now);
  const run = { ...base, genesis, plan: planOf(options.plan) };
  const prior = Object.hasOwn(options, "resume") ? checkedRecording(snapshot(options.resume) as Fields) : null;
  if (prior && (prior.mode !== "send" || prior.runId !== run.runId || prior.target !== run.target ||
    prior.genesis !== genesis || !isDeepStrictEqual(prior.plan, run.plan))) invalid();
  const ports = readPorts(options.ports);
  const bounded = m2Driver.bounded;
  const housekeeping = Math.min(stepTimeoutMs, m2Driver.housekeeping);
  let latest = prior?.steps.filter(s => s.observedAt !== null).at(-1)?.observedAt ?? run.start;
  const clock = () => {
    try {
      const ms: unknown = now();
      if (typeof ms !== "number" || !Number.isSafeInteger(ms) || ms < Date.parse(latest) || ms > m2Driver.lastInstant) return null;
      return latest = new Date(ms).toISOString();
    } catch { return null; }
  };
  const verified = async () => {
    const result = await bounded(housekeeping, ports.genesisHash);
    return result.call === "received" && result.value === genesis;
  };

  let current = prior;
  let saved = false;
  const result = (stop: M2CycleRun["stop"]): M2CycleRun =>
    Object.freeze({ recording: current ?? recordingOf(run, []), saved, stop });
  const finished = () => result(run.plan.graduation ? null : "unsupported");
  const done: M2CycleStep[] = [];
  const save = async (step: M2CycleStep) => {
    const next = recordingOf(run, [...done, step]);
    const ack = await bounded(housekeeping, signal => ports.record(next, current, signal));
    saved = ack.call === "received" && ack.value === true;
    if (saved) current = next;
    return saved;
  };

  // A dispatch attempt is irrevocable, even if its reply and signature were lost.
  // Read every earlier transaction before opening the first untouched step.
  for (const old of prior?.steps ?? []) {
    if (old.result === "unsupported" || old.name === "post-graduation-trade" && !run.plan.graduation) {
      done.push(old);
      continue;
    }
    if (old.result === "not-run") break;
    if (old.result === "failed" && !outcomeUnknown(old)) return result("failed");
    const claim = old.name === "claim";
    if (claim && old.result === "passed") return finished();
    const input = inputOf(run, done);
    if (!await verified()) return result("cluster-not-verified");
    // A claim is only a read. Never replace its previous facts with a fresh "started".
    const got = await bounded(stepTimeoutMs, signal => claim
      ? ports.readClaim(input as M2CycleInput<"claim">, signal)
      : ports.status(Object.freeze({ ...input as M2CycleInput<Transaction>, signatureSha256: old.facts.signatureSha256 }), signal));
    const answer = got.call === "received" && answerOf(checks(run, old.name), input, got.value);
    if (!answer || !answer.whole) return result("reconciliation-unknown");
    const refreshed = settle(run, done, claim ? "received" : "reconciled", old.observedAt, answer);
    if (refreshed.result === "unknown") return result("reconciliation-unknown");
    const newerClaim = claim && refreshed.facts.slot !== null &&
      (old.facts.slot === null || BigInt(refreshed.facts.slot) > BigInt(old.facts.slot));
    if (refreshed.conditions["ordered-slot"] === "failed" || !newerClaim && contradicts(old, refreshed))
      return result("reconciliation-conflict");
    if (old.result === "passed") {
      done.push(old);
      continue;
    }
    const observedAt = clock();
    if (!observedAt) return result("clock-unusable");
    const resolved = Object.freeze({ ...refreshed, observedAt });
    if (!await save(resolved)) return result("recorder-unavailable");
    if (resolved.result !== "passed") return result(outcomeUnknown(resolved) ? "reconciliation-unknown" : "failed");
    done.push(resolved);
  }

  while (done.length < NAMES.length) {
    const input = inputOf(run, done);
    if (input.step === "graduate" && !run.plan.graduation) {
      const unsupported = settle(run, done, "unsupported", null);
      if (!await save(unsupported)) return result("recorder-unavailable");
      done.push(unsupported);
      done.push(settle(run, done, "earlier-step-not-passed", null));
      continue;
    }
    const started = clock();
    if (!started) return result("clock-unusable");
    if (!await verified()) return result("cluster-not-verified");
    if (!await save(settle(run, done, "started", started))) return result("recorder-unavailable");
    const got = await bounded(stepTimeoutMs, signal => input.step === "claim"
      ? ports.readClaim(input as M2CycleInput<"claim">, signal)
      : ports.dispatch(input as M2CycleInput<Transaction>, signal));
    const answer = got.call === "received" ? answerOf(checks(run, input.step), input, got.value) : undefined;
    const call = got.call === "received" && !answer?.whole ? "malformed" : got.call;
    const step = settle(run, done, call, clock() ?? started, answer);
    if (!await save(step)) return result("recorder-unavailable");
    if (step.result !== "passed") return result(outcomeUnknown(step) ? "unknown" : "failed");
    done.push(step);
  }
  return finished();
}

/** Omit cycle for the original five scenarios. A resume also requires explicit send mode. */
export function runM2Rehearsal(options: M2FullLaunchOptions): Promise<M2CycleRun>;
export function runM2Rehearsal(options: M2RehearsalOptions): Promise<M2RehearsalRun>;
export async function runM2Rehearsal(options: M2RehearsalOptions | M2FullLaunchOptions): Promise<M2RehearsalRun | M2CycleRun> {
  const input = fields(options);
  if (input.cycle === "full-launch") return fullCycle(input);
  if (Object.hasOwn(input, "cycle") || Object.hasOwn(input, "resume")) invalid();
  return runClassic(input as unknown as M2RehearsalOptions);
}

export function replayM2Rehearsal(recording: M2CycleRecording): M2CycleReport;
export function replayM2Rehearsal(recording: M2Recording): M2RehearsalReport;
export function replayM2Rehearsal(recording: unknown): M2RehearsalReport | M2CycleReport;
export function replayM2Rehearsal(recording: unknown): M2RehearsalReport | M2CycleReport {
  const copy = snapshot(recording) as Fields;
  return copy?.schema === SCHEMA ? report(checkedRecording(copy)) : replayClassic(copy);
}
