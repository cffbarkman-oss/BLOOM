/**
 * `bark-recon replay m2-rehearsal <recording.json>`: checks a saved M2 rehearsal recording.
 *
 * The recording is the plain JSON made by `runM2Rehearsal` in packages/evidence/src/m2-recorded-driver.ts.
 * The CLI does not depend on that package, so this file restates the format and its rules. The tests compare it
 * with the real driver and with the scenario table of the harness. A change on either side fails there.
 *
 * - Offline and read-only. It opens one file for reading. It has no network, wallet or transaction code.
 * - A recording is only a claim. Each step is worked out again from its recorded answer and the earlier steps.
 *   The first step that does not come out the same is named, and nothing of the recording counts as passed.
 * - Only five passed steps exit 0. A stopped run, a dry run and a file that cannot be checked all exit 1.
 * - A secret can have the form of an address. So no address, signature, path or unchecked text is ever printed.
 * - A recording is unsigned. This check cannot tell who wrote it, and it is not an approval.
 */
import { createHash, createPrivateKey, createPublicKey } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { decodeBase58, isBase58 } from "@bark/solana";
import { serializeJson } from "./commands/shared.js";
import { readStableFile } from "./replay.js";

/** A real recording has about 6 KB. */
export const MAX_RECORDING_BYTES = 256 * 1024;

type Outcome = "held" | "failed" | "unknown";
type Result = "passed" | "failed" | "unknown" | "not-run";
type Facts = Readonly<Record<string, string | null>>;

/** One step of a recording, field for field as the driver writes it. */
interface RecordedStep {
  readonly step: string | null;
  readonly name: string;
  readonly cluster: string;
  readonly call: string;
  readonly inputsSha256: string | null;
  readonly observedAt: string | null;
  readonly conditions: Readonly<Record<string, Outcome>>;
  readonly facts: Facts;
  readonly result: Result;
  readonly reasons: readonly string[];
}
interface Run {
  readonly runId: string;
  readonly target: "devnet" | "localnet";
  readonly mode: "send" | "dry-run";
  readonly label: string;
}

interface Condition {
  readonly id: string;
  /** Without these facts `held` is no proof. One transaction cannot prove two steps, so none may repeat. */
  readonly needs?: readonly string[];
  /** Works the outcome out from the facts, so the recorded one is never trusted. Null means a fact is missing. */
  readonly measure?: (facts: Facts, earlier: readonly RecordedStep[]) => boolean | null;
}
interface StepRule {
  /** The step id of the rehearsal spec. Null for the listing, which the spec does not have. */
  readonly step: string | null;
  readonly name: string;
  readonly conditions: readonly Condition[];
  readonly facts: Readonly<Record<string, "address" | "signature" | "amount">>;
}

const amounts = (left: string | null | undefined, right: string | null | undefined, holds: (left: bigint, right: bigint) => boolean) =>
  left == null || right == null ? null : holds(BigInt(left), BigInt(right));
const MAX_TRANSACTION_LAMPORTS = 500_000_000n;
const withinLimit = (spent: bigint, limit: bigint) => 0n < spent && spent <= limit && limit <= MAX_TRANSACTION_LAMPORTS;
const meetsMinimum = (received: bigint, minimum: bigint) => minimum > 0n && received >= minimum;
const FINALIZED: Condition = { id: "finalized", needs: ["signature"] };
const CONSENT: Condition = { id: "one-use-consent" };
const ZERO_BARK_FEE: Condition = { id: "zero-bark-fee", measure: facts => amounts(facts.barkFeeLamports, "0", (fee, zero) => fee === zero) };
const NO_HARD_STOP: Condition = { id: "no-hard-stop" };
const LAUNCH = 0, BUY = 2;

/** In run order. The conditions are in the order in which a step records its reasons. */
export const REHEARSAL_STEPS: readonly StepRule[] = [
  {
    step: "D5", name: "launch",
    conditions: [
      FINALIZED, { id: "expected-signers" }, { id: "admitted-programs" },
      { id: "within-budget", measure: facts => amounts(facts.lamportsSpent, facts.lamportsBudget, withinLimit) },
      { id: "accounts-read-back", needs: ["mint", "pool"] },
      ZERO_BARK_FEE, NO_HARD_STOP,
    ],
    facts: { mint: "address", pool: "address", signature: "signature", lamportsSpent: "amount", lamportsBudget: "amount", barkFeeLamports: "amount" },
  },
  {
    step: null, name: "discover-listing",
    conditions: [
      { id: "listed" },
      { id: "launched-mint", measure: (facts, earlier) => facts.listedMint == null ? null : facts.listedMint === earlier[LAUNCH]?.facts.mint },
      { id: "nothing-signed" }, NO_HARD_STOP,
    ],
    facts: { listedMint: "address" },
  },
  {
    step: "D6", name: "buy",
    conditions: [
      CONSENT, FINALIZED,
      { id: "minimum-received", measure: facts => amounts(facts.tokensReceived, facts.tokensMinimum, meetsMinimum) },
      { id: "within-quoted-maximum", measure: facts => amounts(facts.lamportsSpent, facts.lamportsMaximum, withinLimit) },
      ZERO_BARK_FEE, NO_HARD_STOP,
    ],
    facts: { signature: "signature", tokensReceived: "amount", tokensMinimum: "amount", lamportsSpent: "amount", lamportsMaximum: "amount", barkFeeLamports: "amount" },
  },
  {
    step: "D7", name: "sell",
    conditions: [
      { id: "within-bought-amount", measure: (facts, earlier) => amounts(facts.tokensSold, earlier[BUY]?.facts.tokensReceived, (sold, bought) => 0n < sold && sold <= bought) },
      CONSENT, FINALIZED,
      { id: "minimum-received", measure: facts => amounts(facts.lamportsReceived, facts.lamportsMinimum, meetsMinimum) },
      { id: "exact-token-debit", measure: facts => amounts(facts.tokensDebited, facts.tokensSold, (debited, sold) => debited === sold) },
      ZERO_BARK_FEE, NO_HARD_STOP,
    ],
    facts: { signature: "signature", tokensSold: "amount", tokensDebited: "amount", lamportsReceived: "amount", lamportsMinimum: "amount", barkFeeLamports: "amount" },
  },
  {
    step: "D11", name: "recovery-drill",
    conditions: [
      { id: "dont-retry-shown" }, { id: "expiry-proven" }, { id: "execution-proven" }, { id: "unsent-not-executed" },
      { id: "lost-response-executed", needs: ["signature"] }, { id: "no-resend" }, { id: "fresh-consent" }, NO_HARD_STOP,
    ],
    facts: { signature: "signature" },
  },
];

const SCHEMA = "bark.m2-rehearsal-recording.v1";
const LABELS = {
  devnet: "devnet rehearsal: not production, not qualification evidence",
  localnet: "localnet rehearsal: synthetic",
} as const;
const RUN_FIELDS = ["schema", "label", "runId", "target", "mode", "signedOff", "steps"];
const STEP_FIELDS = ["step", "name", "cluster", "call", "inputsSha256", "observedAt", "conditions", "facts", "result", "reasons"] as const;
/** What the driver records about the call of a step. A step ran only for the calls in `RAN`. */
const NOT_RUN: readonly unknown[] = ["dry-run", "not-reached", "earlier-step-not-passed", "clock-unusable", "cluster-not-verified", "recorder-unavailable"];
const RAN: readonly unknown[] = ["started", "received", "malformed", "rejected", "timed-out"];
const OUTCOMES: readonly unknown[] = ["held", "failed", "unknown"];
const U64_MAX = 2n ** 64n - 1n;

export interface StepReference { readonly number: number; readonly name: string; readonly step: string | null }
export interface RehearsalVerdict {
  /**
   * `passed`: the recording is consistent and all five steps passed.
   * `stopped`: it is consistent, and the run ended early. `dry-run`: it is consistent, and nothing ran.
   * `invalid`: it is damaged, incomplete or contradicts itself. `unreadable`: the file could not be read.
   */
  readonly status: "passed" | "stopped" | "dry-run" | "invalid" | "unreadable";
  /** The step that stopped the run or failed the check. Null when no single step did. */
  readonly failingStep: StepReference | null;
  /** What is wrong, in fixed words. Null only for `passed`. */
  readonly problem: string | null;
  /** What the operator should do about a stopped run. */
  readonly next: string | null;
  /** Null, like an empty `steps`, unless the whole recording is consistent. */
  readonly run: Run | null;
  readonly steps: readonly (StepReference & Pick<RecordedStep, "call" | "result" | "observedAt" | "reasons">)[];
}

/** Ends the check. The message is fixed text, never a value from the file. */
class Refused extends Error {
  constructor(readonly problem: string, readonly at: number | null = null) { super(problem); }
}

const reference = (at: number): StepReference => ({ number: at + 1, name: REHEARSAL_STEPS[at]!.name, step: REHEARSAL_STEPS[at]!.step });
const title = (at: number) => "Step " + (at + 1) + " of " + REHEARSAL_STEPS.length + " (" + REHEARSAL_STEPS[at]!.name + ")";

// ---- The text of the file ----

/** Where each step object begins and ends. In damaged text the last one can run to the end of the file. */
function stepSpans(text: string): { readonly start: number; readonly end: number }[] {
  const spans: { start: number; end: number }[] = [];
  let depth = 0, start = -1;
  for (const { 0: token, index } of text.matchAll(/"(?:[^"\\]|\\[^])*"?|[[\]{}]/g)) {
    if (token === "{" || token === "[") {
      if (depth === 2 && token === "{") start = index;
      depth++;
    } else if (token === "}" || token === "]") {
      depth--;
      if (depth !== 2 || start < 0) continue;
      spans.push({ start, end: index + 1 });
      start = -1;
    }
  }
  if (start >= 0) spans.push({ start, end: text.length });
  return spans;
}

function parses(text: string): boolean {
  try { JSON.parse(text); return true; } catch { return false; }
}

/** Finds the first step at which text that is not JSON is cut off or damaged. */
function damage(text: string): Refused {
  const spans = stepSpans(text), count = REHEARSAL_STEPS.length;
  if (spans.length > 0 && !parses(text.slice(0, spans[0]!.start) + "]}"))
    return new Refused("The file is damaged in the run header, before step 1.");
  for (let at = 0; at < count; at++) {
    const span = spans[at];
    if (span === undefined || !parses(text.slice(0, span.end) + "]}"))
      return new Refused(title(at) + ": the file is cut off or damaged here.", at);
  }
  return new Refused(title(count - 1) + ": the file is cut off or damaged after it.", count - 1);
}

/** The text without the space between its parts. Unless a field is repeated, this is the `JSON.stringify` of the parsed text. */
const compact = (text: string) => text.replace(/"(?:[^"\\]|\\[^])*"|[ \t\r\n]+/g, part => part.startsWith("\"") ? part : "");

// ---- The rules of the driver ----

/** The object, when it has exactly these fields. */
function fieldsOf(value: unknown, names: readonly string[]): Readonly<Record<string, unknown>> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name)) ? value as Record<string, unknown> : null;
}

function isInstant(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

/** An exported key pair has the form of a signature. It is 32 secret bytes and then their public key. */
function isKeyPair(bytes: Uint8Array): boolean {
  const key = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), bytes.subarray(0, 32)]);
  const owner = createPublicKey(createPrivateKey({ key, format: "der", type: "pkcs8" })).export({ format: "der", type: "spki" });
  return owner.subarray(-32).equals(bytes.subarray(32));
}

/** Says why a recorded fact is unusable. Null means that it is fine. The recording has null for a fact that was not observed. */
function factProblem(name: string, form: "address" | "signature" | "amount", value: unknown): string | null {
  if (value === null) return null;
  const malformed = "the fact " + name + " does not have the form of " + (form === "address" ? "an " : form === "amount" ? "an exact " : "a ") + form + ".";
  if (typeof value !== "string") return malformed;
  if (form === "amount") return /^(?:0|[1-9]\d{0,19})$/.test(value) && BigInt(value) <= U64_MAX ? null : malformed;
  const size = form === "address" ? 32 : 64;
  if (value.length > (size === 32 ? 44 : 88) || !isBase58(value)) return malformed;
  const bytes = decodeBase58(value);
  if (bytes.length !== size || bytes.every(byte => byte === 0)) return malformed;
  return form === "signature" && isKeyPair(bytes)
    ? "the fact " + name + " holds a private key instead of a signature. Treat that key as leaked." : null;
}

function readRun(fields: Readonly<Record<string, unknown>>): Run & { readonly start: string } {
  const { runId, target, mode, label } = fields;
  if (fields.schema !== SCHEMA) throw new Refused("The file is not a recording of the format " + SCHEMA + ".");
  if (fields.signedOff !== false) throw new Refused("The recording claims a sign-off. Only Charlie signs off, and never in this file.");
  const part = typeof runId === "string" ? /^devnet-e2e-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})Z$/.exec(runId) : null;
  const start = part && `${part[1]}-${part[2]}-${part[3]}T${part[4]}:${part[5]}:00.000Z`;
  if (part === null || !isInstant(start)) throw new Refused("The run id does not look like devnet-e2e-20261230T0930Z.");
  if (target !== "devnet" && target !== "localnet") throw new Refused("The target is not devnet or localnet.");
  if (mode !== "send" && mode !== "dry-run") throw new Refused("The mode is not send or dry-run.");
  if (label !== LABELS[target]) throw new Refused("The label is not the one of a " + target + " rehearsal.");
  return { runId: part[0], target, mode, label: LABELS[target], start };
}

const allPassed = (steps: readonly RecordedStep[]) => steps.every(step => step.result === "passed");

/** The digest of what the driver gave to a step: the run, and facts that the steps before it recorded. */
function inputsDigest(run: Run, name: string, earlier: readonly RecordedStep[]): string {
  const launched = earlier[LAUNCH]?.facts;
  return createHash("sha256").update(JSON.stringify({
    runId: run.runId, cluster: run.target, step: name,
    ...(launched === undefined ? {} : { mint: launched.mint, pool: launched.pool }),
    ...(name === "sell" ? { tokensBought: earlier[BUY]?.facts.tokensReceived } : {}),
  })).digest("hex");
}

/** The step as the driver records it. Only the call, the time, the port's own outcomes and the facts come from the file. */
function settle(run: Run, rule: StepRule, earlier: readonly RecordedStep[], claimed: RecordedStep): RecordedStep {
  const { call } = claimed, ran = RAN.includes(call);
  // Only an answer that arrived can hold evidence.
  const answered = call === "received" || call === "malformed";
  const facts: Facts = answered ? claimed.facts : Object.fromEntries(Object.keys(rule.facts).map(name => [name, null]));
  const conditions: Record<string, Outcome> = {};
  for (const { id, needs = [], measure } of rule.conditions) {
    const measured = measure?.(facts, earlier);
    const outcome = measured === undefined ? (answered ? claimed.conditions[id]! : "unknown") : measured === null ? "unknown" : measured ? "held" : "failed";
    const required = needs.map(name => facts[name]);
    const distinct = required.length < 2 || new Set(required).size === needs.length;
    const proven = call === "received" && distinct && required.every((value, i) =>
      value != null && !earlier.some(step => step.facts[needs[i]!] === value));
    conditions[id] = outcome === "held" && !proven ? "unknown" : outcome;
  }
  const outcomes = Object.values(conditions);
  const short = Object.entries(conditions).filter(([, outcome]) => outcome === "failed" || call === "received" && outcome === "unknown");
  return {
    step: rule.step, name: rule.name, cluster: ran ? run.target : "unknown", call,
    inputsSha256: ran ? inputsDigest(run, rule.name, earlier) : null, observedAt: ran ? claimed.observedAt : null, conditions, facts,
    result: !ran ? "not-run" : outcomes.includes("failed") ? "failed" : outcomes.every(outcome => outcome === "held") ? "passed" : "unknown",
    reasons: [...(call === "received" ? [] : [call]), ...short.map(([id, outcome]) => id + ": " + outcome)],
  };
}

/** Returns what is wrong with the step after `earlier`, or the step itself once every field of it is proven. */
function checkStep(run: Run, earlier: readonly RecordedStep[], latest: string, value: unknown): string | RecordedStep {
  const rule = REHEARSAL_STEPS[earlier.length]!;
  const row = fieldsOf(value, STEP_FIELDS);
  if (row === null) return "a field is missing or not in the format.";
  if (row.name !== rule.name || row.step !== rule.step) return "another step is recorded here.";
  const facts = fieldsOf(row.facts, Object.keys(rule.facts)), conditions = fieldsOf(row.conditions, rule.conditions.map(({ id }) => id));
  if (facts === null) return "a fact is missing or not in the format.";
  for (const [name, form] of Object.entries(rule.facts)) {
    const problem = factProblem(name, form, facts[name]);
    if (problem !== null) return problem;
  }
  if (conditions === null) return "a condition is missing or not in the format.";
  const odd = rule.conditions.find(({ id }) => !OUTCOMES.includes(conditions[id]));
  if (odd !== undefined) return "the outcome of the condition " + odd.id + " is not valid.";
  if (!RAN.includes(row.call) && !NOT_RUN.includes(row.call)) return "its call is not part of the format.";
  if (run.mode === "dry-run" ? row.call !== "dry-run"
    : row.call === "dry-run" || (row.call === "earlier-step-not-passed") === allPassed(earlier))
    return "its call contradicts the earlier steps.";
  if (RAN.includes(row.call) && !(isInstant(row.observedAt) && row.observedAt >= latest))
    return "its time is unusable or earlier than the step before it.";
  const settled = settle(run, rule, earlier, row as unknown as RecordedStep);
  const wrong = STEP_FIELDS.find(name => !isDeepStrictEqual(row[name], settled[name]));
  return wrong === undefined ? settled : "the recorded " + wrong + " cannot follow from the recorded evidence.";
}

/** What to do about the step that stopped the run. The words are those of the driver's own report. */
function advice(step: RecordedStep): string {
  if (step.result === "not-run") return "This step sent nothing. Fix the cause, then start a new run id.";
  // The listing should only read. It is believed only when it proved that it signed nothing.
  if (step.conditions["nothing-signed"] === "held") return "This step only reads, so it sent nothing. Fix the cause, then start a new run id.";
  if (step.conditions.finalized === "held") return "The transaction is final. Don't send it again. Settle the open checks first.";
  if (step.call === "received" && step.result === "failed" && step.conditions.finalized !== "unknown")
    return "Don't retry. Prove what happened to each transaction first. A new attempt needs fresh consent.";
  return "Outcome unknown. Don't retry. Prove that it can no longer land, and whether it executed. A new attempt needs fresh consent.";
}

function check(text: string): RehearsalVerdict {
  let recording: unknown;
  try { recording = JSON.parse(text); } catch { throw damage(text); }
  const fields = fieldsOf(recording, RUN_FIELDS);
  if (fields === null) throw new Refused("The file is not a rehearsal recording: a field is missing or not in the format.");
  const { start, ...run } = readRun(fields);
  if (!Array.isArray(fields.steps)) throw new Refused("The recording has no list of steps.");
  const rows: readonly unknown[] = fields.steps, spans = stepSpans(text), steps: RecordedStep[] = [];
  let latest = start;
  for (let at = 0; at < REHEARSAL_STEPS.length; at++) {
    if (at >= rows.length) throw new Refused(title(at) + ": the recording ends before this step.", at);
    const step = checkStep(run, steps, latest, rows[at]);
    if (typeof step === "string") throw new Refused(title(at) + ": " + step, at);
    if (compact(text.slice(spans[at]?.start, spans[at]?.end)) !== JSON.stringify(rows[at]))
      throw new Refused(title(at) + ": a field is repeated or has unusual text.", at);
    latest = step.observedAt ?? latest;
    steps.push(step);
  }
  if (rows.length > steps.length) throw new Refused("The recording lists more than the " + steps.length + " steps of a rehearsal.");
  if (compact(text) !== JSON.stringify(recording)) throw new Refused("The run header has a field that is repeated or has unusual text.");

  // No step runs after one that did not pass, so the passed steps are the first ones.
  const at = steps.filter(step => step.result === "passed").length;
  const stopped = run.mode === "send" ? steps[at] : undefined;
  return {
    status: run.mode === "dry-run" ? "dry-run" : stopped ? "stopped" : "passed",
    failingStep: stopped ? reference(at) : null,
    problem: run.mode === "dry-run" ? "This was a dry run. No step ran, so nothing is proven."
      : stopped ? title(at) + ": the run stopped here. The result is " + stopped.result + "." : null,
    next: stopped ? advice(stopped) : null,
    run,
    steps: steps.map((step, index) => ({ ...reference(index), call: step.call, result: step.result, observedAt: step.observedAt, reasons: step.reasons })),
  };
}

const refusal = (status: "invalid" | "unreadable", problem: string, at: number | null = null): RehearsalVerdict =>
  ({ status, failingStep: at === null ? null : reference(at), problem, next: null, run: null, steps: [] });

/** Checks the text of a recording. The same text always gives the same verdict, and no input makes it throw. */
export function verifyRehearsalRecording(text: string): RehearsalVerdict {
  try { return check(text); } catch (error) {
    return error instanceof Refused ? refusal("invalid", error.problem, error.at) : refusal("invalid", "The recording could not be checked.");
  }
}

// ---- The command ----

const HEADLINE: Readonly<Record<RehearsalVerdict["status"], string>> = {
  "passed": "all " + REHEARSAL_STEPS.length + " steps passed",
  "stopped": "INCOMPLETE, the run stopped early",
  "dry-run": "INCOMPLETE, a dry run",
  "invalid": "REFUSED, nothing in it counts as proof",
  "unreadable": "UNREADABLE, nothing was checked",
};

function describe(verdict: RehearsalVerdict, sha256: string | null): string {
  const { run } = verdict;
  return [
    "M2 rehearsal recording: " + HEADLINE[verdict.status],
    ...(verdict.problem === null ? [] : [verdict.problem]),
    ...(verdict.next === null ? [] : ["Next: " + verdict.next]),
    ...(run === null ? [] : ["Run: " + run.runId + ". Target: " + run.target + ". Mode: " + run.mode + ".", "Label: " + run.label]),
    ...(sha256 === null ? [] : ["File SHA-256: " + sha256]),
    ...verdict.steps.map(step => step.number + ". " + step.name + ": " + step.result
      + (step.observedAt === null ? "" : " at " + step.observedAt) + (step.reasons.length === 0 ? "" : " (" + step.reasons.join(", ") + ")")),
    "Sign-off: pending. The recording is unsigned, and this check is no approval.",
  ].join("\n") + "\n";
}

/** Reads and checks one recording and prints the verdict. Returns 0 only when all five steps passed. */
export function runGateRehearsalReplay(path: string, json: boolean): number {
  let sha256: string | null = null, verdict: RehearsalVerdict;
  try {
    const bytes = readStableFile(path, MAX_RECORDING_BYTES);
    sha256 = createHash("sha256").update(bytes).digest("hex");
    verdict = verifyRehearsalRecording(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    // The error text can hold the path. Only the kind of error is used.
    verdict = refusal("unreadable", sha256 !== null ? "The file is not UTF-8 text."
      : (error as NodeJS.ErrnoException | null)?.code === "ENOENT" ? "The file does not exist."
      : "The file must be a readable, regular file of at most " + MAX_RECORDING_BYTES / 1024 + " KiB that nothing is writing.");
  }
  process.stdout.write(json
    ? serializeJson({ version: 1, check: "m2-rehearsal-recording", ...verdict, sha256, signOff: "pending", networkReads: 0 })
    : describe(verdict, sha256));
  return verdict.status === "passed" ? 0 : 1;
}
