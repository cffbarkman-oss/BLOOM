/**
 * The step record of one devnet end-to-end rehearsal (docs/bark/backend/DEVNET-E2E-REHEARSAL.md).
 *
 * It records what a caller observed: step, cluster, inputs digest, result and time. It never runs a
 * step, signs, sends or writes a file. Every function returns a new frozen record, plain enough for
 * JSON.stringify, and leaves the one it was given unchanged.
 *
 * - Devnet and localnet only. requireCluster checks the genesis hash behind every report, so a
 *   mainnet endpoint labelled "devnet" is refused too.
 * - Every step starts as `not-run`, and a report without a result stays `not-run`. Only the exact
 *   word `passed` is a pass.
 * - There is no way to sign off. That decision is Charlie's, outside this code (8 Dec 2026, R6-R11).
 */
import { createHash } from "node:crypto";
import { ClusterNotAllowed, requireCluster, type GenesisProvider } from "@bark/frontier-gates/cluster";
import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";

export type RehearsalCluster = "devnet" | "localnet";
/**
 * `failed` is the spec's hard stop. `unknown` is a step that ran without a proven outcome, so nobody
 * may read it as safe to repeat. The spec's `blocked`, `skipped` and `unsupported` steps did not run:
 * report them as `not-run`.
 */
export type StepResult = "passed" | "failed" | "unknown" | "not-run";
const RESULTS: readonly unknown[] = ["passed", "failed", "unknown", "not-run"];

const LABELS = {
  devnet: "devnet rehearsal: not production, not qualification evidence",
  localnet: "localnet rehearsal: synthetic",
} as const;

const step = (id: string, name: string, cluster: RehearsalCluster) => Object.freeze({ step: id, name, cluster });
/** Spec section 3, in run order. Each step belongs to one cluster: a localnet pass never fills a devnet step. */
export const REHEARSAL_STEPS = Object.freeze([
  step("L1", "test-localnet", "localnet"),
  step("L2", "localnet-wallet", "localnet"),
  step("L3", "localnet-dress", "localnet"),
  step("D0", "preflight", "devnet"),
  step("D1", "r1-smoke", "devnet"),
  step("D2", "wallet-fence", "devnet"),
  step("D3", "venue-idl", "devnet"),
  step("D4", "program-drift", "devnet"),
  step("D5", "launch", "devnet"),
  step("D6", "buy", "devnet"),
  step("D7", "sell", "devnet"),
  step("D8", "migrate", "devnet"),
  step("D9", "receipt", "devnet"),
  step("D10", "claim", "devnet"),
  step("D11", "recovery-drill", "devnet"),
  step("D12", "closeout", "devnet"),
]);
/** Runs after a stop too, so its own result says that the close-out was done and nothing about the run. */
const CLOSE_OUT = "D12";

export interface RehearsalStep {
  readonly step: string;
  readonly name: string;
  readonly cluster: RehearsalCluster;
  readonly label: string;
  /** SHA-256 of the exact input bytes. Null until the step is reported. */
  readonly inputsSha256: string | null;
  readonly result: StepResult;
  /** UTC time of the observation. Null until the step is reported. */
  readonly observedAt: string | null;
}
export interface Rehearsal {
  readonly schema: "bark.devnet-rehearsal-record.v1";
  readonly runId: string;
  readonly signedOff: false;
  /** All of REHEARSAL_STEPS, always complete and in that order. */
  readonly steps: readonly RehearsalStep[];
}
export interface StepReport {
  /** A step id of REHEARSAL_STEPS, for example "D6". */
  readonly step: string;
  readonly cluster: RehearsalCluster;
  /** The exact bytes the step was given. Only their digest is kept. Never pass key bytes or a key path. */
  readonly inputs: Uint8Array;
  readonly result?: StepResult;
  /** As `Date.prototype.toISOString` writes it. */
  readonly observedAt: string;
}

/** One read of each own field, and exactly the named ones: an unlisted field such as `signedOff` is refused. */
function fields(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (typeof value !== "object" || value === null) throw new TypeError("Rehearsal: an object is required");
  const copy: Record<string, unknown> = { ...value };
  if (required.some(key => !Object.hasOwn(copy, key))) throw new TypeError("Rehearsal: a required field is missing");
  if (Object.keys(copy).some(key => !required.includes(key) && !optional.includes(key))) throw new TypeError("Rehearsal: an unlisted field is refused");
  return copy;
}

function isInstant(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

/** The run id carries the UTC minute the run started (spec 3.1). */
function runStart(runId: unknown): string {
  const part = typeof runId === "string" ? /^devnet-e2e-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})Z$/.exec(runId) : null;
  const start = part && `${part[1]}-${part[2]}-${part[3]}T${part[4]}:${part[5]}:00.000Z`;
  if (!isInstant(start)) throw new RangeError("Rehearsal: a run id looks like devnet-e2e-20261229T0930Z");
  return start;
}

/** Starts a record in which every step is `not-run`. */
export function openRehearsal(runId: string): Rehearsal {
  runStart(runId);
  return Object.freeze({
    schema: "bark.devnet-rehearsal-record.v1", runId, signedOff: false,
    steps: Object.freeze(REHEARSAL_STEPS.map(known => Object.freeze({ ...known, label: LABELS[known.cluster],
      inputsSha256: null, result: "not-run" as const, observedAt: null }))),
  });
}

/** The one place a step is filled in, for a new report and for a record read back alike. */
function fill(rehearsal: Rehearsal, index: number, seen: { inputsSha256: unknown; result: unknown; observedAt: unknown }): Rehearsal {
  const { inputsSha256, result, observedAt } = seen;
  if (typeof inputsSha256 !== "string" || !/^[0-9a-f]{64}$/.test(inputsSha256)) throw new TypeError("Rehearsal: a reported step needs an inputs digest");
  if (!RESULTS.includes(result)) throw new TypeError("Rehearsal: a result is passed, failed, unknown or not-run");
  if (!isInstant(observedAt)) throw new TypeError("Rehearsal: a time is a UTC instant such as 2026-12-29T09:30:00.000Z");
  if (rehearsal.steps.slice(index).some(row => row.observedAt !== null))
    throw new Error("Rehearsal: this step or a later one is already recorded. Records are never overwritten; start a new run id");
  // Spec 3.1: a stop ends the run and only the close-out follows. An unknown outcome is such a stop (S5).
  if (REHEARSAL_STEPS[index].step !== CLOSE_OUT && rehearsal.steps.some(row => row.result === "failed" || row.result === "unknown"))
    throw new Error("Rehearsal: the run ended at a failed or unknown step. Only the close-out may follow");
  // Both are canonical UTC text, which sorts by time. An older time is a result carried over from another run.
  const earliest = rehearsal.steps.filter(row => row.observedAt !== null).at(-1)?.observedAt ?? runStart(rehearsal.runId);
  if (observedAt < earliest) throw new RangeError("Rehearsal: the time is before the run or the previous step");
  return Object.freeze({ ...rehearsal, steps: Object.freeze(rehearsal.steps.map((row, at) =>
    at === index ? Object.freeze({ ...row, inputsSha256, result: result as StepResult, observedAt }) : row)) });
}

/**
 * Checks a record from elsewhere, such as `JSON.parse` of a saved one, and returns a frozen copy.
 * The rules are those its steps were recorded under. They cannot prove who wrote it.
 */
export function readRehearsal(value: unknown): Rehearsal {
  const { schema, runId, signedOff, steps } = fields(value, ["schema", "runId", "signedOff", "steps"]);
  if (signedOff !== false) throw pendingSignOff();
  let rehearsal = openRehearsal(runId as string);
  if (schema !== rehearsal.schema) throw new TypeError("Rehearsal: unknown schema");
  if (!Array.isArray(steps) || steps.length !== rehearsal.steps.length) throw new TypeError("Rehearsal: a record lists every step once");
  for (const [index, fresh] of rehearsal.steps.entries()) {
    const row = fields(steps[index], ["step", "name", "cluster", "label", "inputsSha256", "result", "observedAt"]);
    if (row.cluster !== fresh.cluster) throw wrongCluster();
    if (row.step !== fresh.step || row.name !== fresh.name || row.label !== fresh.label) throw new TypeError("Rehearsal: a step is out of place or relabelled");
    if (row.observedAt === null && row.inputsSha256 === null && row.result === "not-run") continue;
    rehearsal = fill(rehearsal, index, { inputsSha256: row.inputsSha256, result: row.result, observedAt: row.observedAt });
  }
  return rehearsal;
}

/**
 * Records one observed step and returns the new record. `provider` must be the connection the step
 * used; its genesis hash is read for every report. A localnet step also needs `localGenesis`, the hash
 * from the operator's own validator bootstrap. A refusal records nothing.
 *
 * requireCluster also applies the frontier profile, so the devnet profile records no localnet step. A
 * run with both phases saves the record as JSON, and the next process reads it back.
 */
export async function recordStep(rehearsal: Rehearsal, report: StepReport, provider: GenesisProvider,
  localGenesis?: string): Promise<Rehearsal> {
  // Everything is read, digested and checked before the provider is awaited, so a later change to the
  // caller's objects cannot reach the record.
  const current = readRehearsal(rehearsal);
  const { step: id, cluster, inputs, result, observedAt } = fields(report, ["step", "cluster", "inputs", "observedAt"], ["result"]);
  const index = current.steps.map(row => row.step).indexOf(id as string);
  if (index < 0) throw new RangeError("Rehearsal: unknown step");
  const known = REHEARSAL_STEPS[index];
  if (cluster !== known.cluster) throw wrongCluster();
  if (!(inputs instanceof Uint8Array) || inputs.byteLength === 0) throw new TypeError("Rehearsal: the step's input bytes are required");
  const next = fill(current, index, { inputsSha256: createHash("sha256").update(inputs).digest("hex"), result: result ?? "not-run", observedAt });
  await requireCluster(provider, known.cluster, localGenesis);
  return next;
}

/** Always refuses, whatever the record says: a complete set of passes is evidence, not a sign-off. */
export function signOffRehearsal(_rehearsal: Rehearsal): never {
  throw pendingSignOff();
}

const pendingSignOff = () => new OwnerDecisionPending("Rehearsal sign-off belongs to Charlie; the harness only records steps");
const wrongCluster = () => new ClusterNotAllowed("Rehearsal steps are recorded on devnet or localnet only, each on its own cluster");
