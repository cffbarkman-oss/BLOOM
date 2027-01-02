/**
 * The recorded M2 rehearsal: launch a token, find its listing, buy it, sell it and drill the recovery.
 * Spec: docs/bark/backend/DEVNET-E2E-REHEARSAL.md. Devnet and localnet only.
 *
 * `runM2Rehearsal` runs the five steps through injected ports and records each.
 * `replayM2Rehearsal` checks a recording and says in plain words where the run stopped.
 *
 * - The default is a dry run. It calls no port, not even the clock.
 * - A real run needs `mode: "send"`, every port, and a genesis hash that proves the target before each step.
 * - This module has no key, no network and no transaction code. The ports own the wallet rules, the plan
 *   approval and consent. Nothing here grants them.
 * - Each step calls its port at most once per run. A step that is not `passed` ends the run (spec 3.1).
 * - A step is `passed` only when every condition of its exit check held. Amounts are compared here, exactly.
 *   No evidence means `unknown`, never a pass and never zero.
 * - Only listed public facts are recorded, each checked for its form. The rest is dropped: signed bytes, URLs,
 *   error texts and unlisted fields.
 * - Every recording and report is unsigned. The sign-off is Charlie's, outside this code.
 *
 * Step ids, exit checks and condition ids are those of packages/harness/src/devnet-rehearsal-scenarios.ts,
 * so its `assessDevnetRehearsal` can judge `scenarioResults` of a report. A test runs that judge.
 */
import { createHash, createPrivateKey, createPublicKey } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { isProxy } from "node:util/types";

export type M2Target = "devnet" | "localnet";
export type M2Mode = "dry-run" | "send";
export type M2Outcome = "held" | "failed" | "unknown";
/** `failed` is a hard stop. `unknown` ran without proof of its outcome, so nobody may read it as repeatable. */
export type M2StepResult = "passed" | "failed" | "unknown" | "not-run";
export type M2StepName = "launch" | "discover-listing" | "buy" | "sell" | "recovery-drill";

/** What happened to the call of a step's port. The step ran only for the calls in `RAN`. */
const NOT_RUN = ["dry-run", "not-reached", "earlier-step-not-passed", "clock-unusable", "cluster-not-verified", "recorder-unavailable"] as const;
const RAN = ["started", "received", "malformed", "rejected", "timed-out"] as const;
export type M2Call = typeof NOT_RUN[number] | typeof RAN[number];

/**
 * A port's answer. A condition or fact that is left out counts as unknown.
 * The driver works out the other conditions from the facts. A port must not claim those.
 */
export interface M2Answer<Condition extends string, Facts> {
  readonly conditions: { readonly [Id in Condition]?: M2Outcome };
  readonly facts: { readonly [Name in keyof Facts]?: Facts[Name] | null };
}
/**
 * Addresses and transaction signatures are base58 text. Amounts are base units: lamports or token units.
 * A 32-byte secret has the form of an address, and nothing here can tell them apart. A port must never pass one.
 */
export interface M2LaunchFacts {
  readonly mint: string; readonly pool: string; readonly signature: string;
  readonly lamportsSpent: bigint; readonly lamportsBudget: bigint; readonly barkFeeLamports: bigint;
}
export interface M2ListingFacts { readonly listedMint: string }
export interface M2BuyFacts {
  readonly signature: string; readonly tokensReceived: bigint; readonly tokensMinimum: bigint;
  readonly lamportsSpent: bigint; readonly lamportsMaximum: bigint; readonly barkFeeLamports: bigint;
}
export interface M2SellFacts {
  readonly signature: string; readonly tokensSold: bigint; readonly tokensDebited: bigint;
  readonly lamportsReceived: bigint; readonly lamportsMinimum: bigint; readonly barkFeeLamports: bigint;
}
/** The signature is that of drill B, the transaction whose response was dropped. */
export interface M2RecoveryFacts { readonly signature: string }

export interface M2StepInput { readonly runId: string; readonly cluster: M2Target; readonly step: M2StepName }
export interface M2TokenInput extends M2StepInput { readonly mint: string; readonly pool: string }

type Port<Input, Condition extends string, Facts> = (input: Input, signal: AbortSignal) => Promise<M2Answer<Condition, Facts>>;
/** A signal is aborted when the driver stops waiting. A port must then send or store nothing further. */
export interface M2RehearsalPorts {
  /** `getGenesisHash` of the connection that every other port uses. */
  readonly genesisHash: (signal: AbortSignal) => Promise<string>;
  /**
   * Stores the whole recording so far. It is called before each step (which then reads as `started`) and after it.
   * `first` is true until one save of this call has succeeded. A first save must create the recording exclusively:
   * it fails, and changes nothing, if the run id already has one. Without this, a reused run id would send again and
   * erase the evidence of an unknown outcome (spec 3.1). A later save replaces the recording that this call stored.
   * If a save fails, no further step runs (S10).
   */
  readonly record: (recording: M2Recording, first: boolean, signal: AbortSignal) => Promise<void>;
  readonly launch: Port<M2StepInput, "finalized" | "expected-signers" | "admitted-programs" | "accounts-read-back" | "no-hard-stop", M2LaunchFacts>;
  /** Read-only. */
  readonly discoverListing: Port<M2TokenInput, "listed" | "nothing-signed" | "no-hard-stop", M2ListingFacts>;
  readonly buy: Port<M2TokenInput, "one-use-consent" | "finalized" | "no-hard-stop", M2BuyFacts>;
  readonly sell: Port<M2TokenInput & { readonly tokensBought: bigint }, "one-use-consent" | "finalized" | "no-hard-stop", M2SellFacts>;
  readonly recoveryDrill: Port<M2TokenInput, "dont-retry-shown" | "expiry-proven" | "execution-proven" | "unsent-not-executed"
    | "lost-response-executed" | "no-resend" | "fresh-consent" | "no-hard-stop", M2RecoveryFacts>;
}

export interface M2RehearsalOptions {
  /** `devnet-e2e-<UTC yyyymmddThhmmZ>`, the minute the run starts. */
  readonly runId: string;
  readonly target: M2Target;
  readonly mode?: M2Mode;
  /** Required for `send`. Ignored, and never touched, in a dry run. */
  readonly ports?: M2RehearsalPorts;
  /** Required for a localnet `send`. It comes from the operator's validator bootstrap, never from the RPC. */
  readonly localGenesis?: string;
  /** The longest wait for one step, in milliseconds. Five minutes by default, one hour at most. */
  readonly stepTimeoutMs?: number;
  /** Milliseconds since the epoch. */
  readonly now?: () => number;
}

export interface M2RecordedStep {
  /** The step id of the spec. Null for the listing, which the spec does not have. */
  readonly step: string | null;
  readonly name: M2StepName;
  /** The cluster that was proven right before the step, or `unknown` when it did not run. */
  readonly cluster: M2Target | "unknown";
  readonly call: M2Call;
  /** SHA-256 of the step input as JSON. Null when the step did not run. */
  readonly inputsSha256: string | null;
  /** When the step ended, or when it began if it is only `started`. Null when it did not run. */
  readonly observedAt: string | null;
  readonly conditions: Readonly<Record<string, M2Outcome>>;
  /** Amounts are decimal text. Null means not observed. */
  readonly facts: Readonly<Record<string, string | null>>;
  readonly result: M2StepResult;
  /** Why the step is not passed. Empty only for `passed`. */
  readonly reasons: readonly string[];
}
/** Plain JSON. It always lists all five steps, in run order. */
export interface M2Recording {
  readonly schema: "bark.m2-rehearsal-recording.v1";
  readonly label: string;
  readonly runId: string;
  readonly target: M2Target;
  readonly mode: M2Mode;
  readonly signedOff: false;
  readonly steps: readonly M2RecordedStep[];
}
export interface M2RehearsalRun {
  readonly recording: M2Recording;
  /**
   * False when the recorder did not take this final recording, and always false for a dry run.
   * Then store it yourself, but never over an existing recording: the run id may be reused.
   */
  readonly saved: boolean;
}
/** Shaped like DevnetRehearsalResult of the harness. */
export interface M2ScenarioResult {
  readonly scenario: string;
  readonly runId: string;
  readonly cluster: M2Target;
  readonly mode: "send";
  readonly exitCheck: string;
  readonly conditions: Readonly<Record<string, M2Outcome>>;
}
export interface M2RehearsalReport {
  readonly label: string;
  readonly runId: string;
  readonly target: M2Target;
  readonly mode: M2Mode;
  /** `all-steps-passed` speaks for these five steps only. It is not a passed run and not a sign-off. */
  readonly status: "dry-run" | "stopped" | "all-steps-passed";
  /** The first step that did not pass. Null when none is short, and for a dry run. */
  readonly stoppedAt: M2RecordedStep | null;
  readonly steps: readonly M2RecordedStep[];
  /** The steps that ran and are a scenario of the harness. */
  readonly scenarioResults: readonly M2ScenarioResult[];
  /** Always pending. No input changes it. */
  readonly signOff: { readonly by: "Charlie"; readonly status: "pending" };
  /** The same report for people to read. */
  readonly text: string;
}

type Facts = M2RecordedStep["facts"];
type FactForm = "address" | "signature" | "amount" | "digest";
type FactSpec = readonly [form: FactForm, label: string];
interface Condition {
  readonly id: string;
  readonly holds: string;
  /** Facts without which the port's `held` is no proof. One transaction cannot prove two steps. */
  readonly needs?: readonly string[];
  /** Works the condition out from the facts. Null means a fact is missing. */
  readonly measure?: (facts: Facts, earlier: readonly Pick<M2RecordedStep, "facts">[]) => boolean | null;
}
interface StepSpec {
  readonly step: string | null;
  readonly name: M2StepName;
  readonly port: Exclude<keyof M2RehearsalPorts, "genesisHash" | "record">;
  readonly title: string;
  readonly sends: boolean;
  /** The harness's name for the step. Null for the listing. */
  readonly scenario: string | null;
  readonly exitCheck: string;
  readonly conditions: readonly Condition[];
  readonly facts: Readonly<Record<string, FactSpec>>;
}

const compare = (left: string | null | undefined, right: string | null | undefined, holds: (left: bigint, right: bigint) => boolean) =>
  left == null || right == null ? null : holds(BigInt(left), BigInt(right));
const MAX_TRANSACTION_LAMPORTS = 500_000_000n;
const withinLimit = (spent: bigint, limit: bigint) => 0n < spent && spent <= limit && limit <= MAX_TRANSACTION_LAMPORTS;
const meetsMinimum = (received: bigint, minimum: bigint) => minimum > 0n && received >= minimum;
const FINALIZED: Condition = { id: "finalized", holds: "The transaction is finalized without an error.", needs: ["signature"] };
const CONSENT: Condition = { id: "one-use-consent", holds: "The operator saw the bound quote and confirmed it once." };
const ZERO_BARK_FEE: Condition = { id: "zero-bark-fee", holds: "The Bark fee was read and is exactly 0.",
  measure: facts => compare(facts.barkFeeLamports, "0", (fee, zero) => fee === zero) };
const NO_HARD_STOP: Condition = { id: "no-hard-stop", holds: "None of the hard stops S1 to S12 was raised." };
const LAUNCH = 0, BUY = 2;

/** In run order. Every step depends on all the steps before it. */
const STEPS: readonly StepSpec[] = [
  {
    step: "D5", name: "launch", port: "launch", title: "Launch the token and its pool", sends: true,
    scenario: "launch", exitCheck: "launch-finalized-within-budget",
    conditions: [
      FINALIZED,
      { id: "expected-signers", holds: "Only the approved address and the fresh mint key signed." },
      { id: "admitted-programs", holds: "Every invoked program is on the allowlist." },
      { id: "within-budget", holds: "The debit is positive and within budget. The launch budget cannot exceed 0.5 SOL.",
        measure: facts => compare(facts.lamportsSpent, facts.lamportsBudget, withinLimit) },
      { id: "accounts-read-back", holds: "The mint and pool read back as distinct accounts with the expected owners.", needs: ["mint", "pool"] },
      ZERO_BARK_FEE, NO_HARD_STOP,
    ],
    facts: {
      mint: ["address", "Mint"], pool: ["address", "Pool"], signature: ["signature", "Transaction"],
      lamportsSpent: ["amount", "Lamports spent"], lamportsBudget: ["amount", "Lamport budget"],
      barkFeeLamports: ["amount", "Bark fee in lamports"],
    } satisfies Record<keyof M2LaunchFacts, FactSpec>,
  },
  {
    step: null, name: "discover-listing", port: "discoverListing", title: "Find the token in the marketplace", sends: false,
    scenario: null, exitCheck: "launched-token-listed",
    conditions: [
      { id: "listed", holds: "The marketplace shows the token as listed." },
      { id: "launched-mint", holds: "The listing names exactly the launched mint.",
        measure: (facts, earlier) => facts.listedMint == null ? null : facts.listedMint === earlier[LAUNCH]?.facts.mint },
      { id: "nothing-signed", holds: "The step produced no signature." },
      NO_HARD_STOP,
    ],
    facts: { listedMint: ["address", "Listed mint"] } satisfies Record<keyof M2ListingFacts, FactSpec>,
  },
  {
    step: "D6", name: "buy", port: "buy", title: "Buy the token", sends: true,
    scenario: "buy", exitCheck: "buy-finalized-within-quote",
    conditions: [
      CONSENT, FINALIZED,
      { id: "minimum-received", holds: "The tokens received meet a positive quoted minimum.",
        measure: facts => compare(facts.tokensReceived, facts.tokensMinimum, meetsMinimum) },
      { id: "within-quoted-maximum", holds: "The debit is positive and within the quote. The quoted maximum cannot exceed 0.5 SOL.",
        measure: facts => compare(facts.lamportsSpent, facts.lamportsMaximum, withinLimit) },
      ZERO_BARK_FEE, NO_HARD_STOP,
    ],
    facts: {
      signature: ["signature", "Transaction"],
      tokensReceived: ["amount", "Token units received"], tokensMinimum: ["amount", "Minimum token units"],
      lamportsSpent: ["amount", "Lamports spent"], lamportsMaximum: ["amount", "Maximum lamports"],
      barkFeeLamports: ["amount", "Bark fee in lamports"],
    } satisfies Record<keyof M2BuyFacts, FactSpec>,
  },
  {
    step: "D7", name: "sell", port: "sell", title: "Sell the token", sends: true,
    scenario: "sell", exitCheck: "sell-finalized-within-quote",
    conditions: [
      { id: "within-bought-amount", holds: "The sale is positive and within the amount bought.",
        measure: (facts, earlier) => compare(facts.tokensSold, earlier[BUY]?.facts.tokensReceived, (sold, bought) => 0n < sold && sold <= bought) },
      CONSENT, FINALIZED,
      { id: "minimum-received", holds: "The lamports received meet a positive quoted minimum.",
        measure: facts => compare(facts.lamportsReceived, facts.lamportsMinimum, meetsMinimum) },
      { id: "exact-token-debit", holds: "The token balance fell by exactly the amount sold.",
        measure: facts => compare(facts.tokensDebited, facts.tokensSold, (debited, sold) => debited === sold) },
      ZERO_BARK_FEE, NO_HARD_STOP,
    ],
    facts: {
      signature: ["signature", "Transaction"],
      tokensSold: ["amount", "Token units sold"], tokensDebited: ["amount", "Token units debited"],
      lamportsReceived: ["amount", "Lamports received"], lamportsMinimum: ["amount", "Minimum lamports"],
      barkFeeLamports: ["amount", "Bark fee in lamports"],
    } satisfies Record<keyof M2SellFacts, FactSpec>,
  },
  {
    step: "D11", name: "recovery-drill", port: "recoveryDrill", title: "Recover two lost outcomes", sends: true,
    scenario: "outcome-unknown-recovery", exitCheck: "verdict-proven-without-resend",
    conditions: [
      { id: "dont-retry-shown", holds: "Both drills showed \"Outcome unknown. Don't retry.\" and blocked a resend." },
      { id: "expiry-proven", holds: "Neither transaction can land any more." },
      { id: "execution-proven", holds: "The finalized status and the balances agree on what executed." },
      { id: "unsent-not-executed", holds: "The transaction that was never sent did not execute." },
      { id: "lost-response-executed", holds: "The transaction with the lost response executed and reconciles.", needs: ["signature"] },
      { id: "no-resend", holds: "Neither drill sent a transaction again." },
      { id: "fresh-consent", holds: "A new attempt needs fresh consent." },
      NO_HARD_STOP,
    ],
    facts: { signature: ["signature", "Transaction with the lost response"] } satisfies Record<keyof M2RecoveryFacts, FactSpec>,
  },
];

const SCHEMA = "bark.m2-rehearsal-recording.v1";
const LABELS = {
  devnet: "devnet rehearsal: not production, not qualification evidence",
  localnet: "localnet rehearsal: synthetic",
} as const;
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
/** No public cluster can be named as a local one. */
const PUBLIC_CLUSTERS: readonly string[] = [
  DEVNET, "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY", "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
];
const U64_MAX = 2n ** 64n - 1n;
const DEFAULT_STEP_MS = 300_000, MAX_STEP_MS = 3_600_000;
/** The longest wait for one genesis read or one save. */
const HOUSEKEEPING_MS = 30_000;
const SIGN_OFF = Object.freeze({ by: "Charlie", status: "pending" } as const);

// ---- Reading values that this module did not make ----

/** Copies own data fields. `plain` is false when there was anything else; accessors and proxies are never run. */
function fieldsOf(value: unknown): { readonly copy: Readonly<Record<string, unknown>>; readonly plain: boolean } {
  const copy: Record<string, unknown> = Object.create(null);
  if (value === null || typeof value !== "object" || isProxy(value)) return { copy, plain: false };
  const prototype: unknown = Object.getPrototypeOf(value);
  let plain = prototype === Object.prototype || prototype === null;
  for (const key of Reflect.ownKeys(value)) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key === "string" && property && Object.hasOwn(property, "value")) copy[key] = property.value;
    else plain = false;
  }
  return { copy, plain };
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** The bytes of base58 text. Null unless there are exactly `size` of them and one is not zero. */
function base58Bytes(text: string, size: 32 | 64): Buffer | null {
  if (text.length > (size === 32 ? 44 : 88)) return null;
  let number = 0n;
  for (const letter of text) {
    const digit = BASE58.indexOf(letter);
    if (digit < 0) return null;
    number = number * 58n + BigInt(digit);
  }
  const hex = number.toString(16);
  // Each leading "1" is one zero byte.
  const length = text.length - text.replace(/^1+/, "").length + Math.ceil(hex.length / 2);
  return number > 0n && length === size ? Buffer.from(hex.padStart(size * 2, "0"), "hex") : null;
}

/** An exported key pair has the form of a signature: 32 secret bytes, then the public key that belongs to them. */
function isKeyPair(bytes: Buffer): boolean {
  const key = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), bytes.subarray(0, 32)]);
  const owner = createPublicKey(createPrivateKey({ key, format: "der", type: "pkcs8" })).export({ format: "der", type: "spki" });
  return owner.subarray(-32).equals(bytes.subarray(32));
}

/** The recorded text of a fact, or null when the value does not have the form. */
function factText(form: FactForm, value: unknown): string | null {
  if (form === "digest") return typeof value === "string" && /^[a-f0-9]{64}$/.test(value) && value !== "0".repeat(64) ? value : null;
  if (form === "amount") {
    if (typeof value === "bigint" && (value < 0n || value > U64_MAX)) return null;
    const text = typeof value === "bigint" ? String(value) : value;
    return typeof text === "string" && /^(?:0|[1-9]\d{0,19})$/.test(text) && BigInt(text) <= U64_MAX ? text : null;
  }
  if (typeof value !== "string") return null;
  const bytes = base58Bytes(value, form === "address" ? 32 : 64);
  return bytes === null || form === "signature" && isKeyPair(bytes) ? null : value;
}

interface Answer {
  /** False when a part was missing or unusable, or something unlisted was there. */
  readonly whole: boolean;
  readonly conditions: Readonly<Record<string, M2Outcome>>;
  readonly facts: Facts;
}
const OUTCOMES: readonly M2Outcome[] = ["held", "failed", "unknown"];
/** @internal Both drivers judge the same public facts. */
export type M2Checks = Pick<StepSpec, "conditions" | "facts">;
/** Keeps what has a listed name and form, so the signature of a sent transaction survives a bad answer. */
function readAnswer(spec: M2Checks, value: unknown): Answer {
  const answer = fieldsOf(value), given = fieldsOf(answer.copy.conditions), observed = fieldsOf(answer.copy.facts);
  const reported = spec.conditions.filter(condition => condition.measure === undefined).map(condition => condition.id);
  const only = (copy: object, names: readonly string[]) => Object.keys(copy).every(name => names.includes(name));
  let whole = answer.plain && given.plain && observed.plain && only(answer.copy, ["conditions", "facts"])
    && only(given.copy, reported) && only(observed.copy, Object.keys(spec.facts));
  const conditions: Record<string, M2Outcome> = {}, facts: Record<string, string | null> = {};
  for (const id of reported) {
    const outcome = OUTCOMES.find(known => known === given.copy[id]);
    if (outcome === undefined && given.copy[id] !== undefined) whole = false;
    conditions[id] = outcome ?? "unknown";
  }
  for (const [name, [form]] of Object.entries(spec.facts)) {
    const raw = observed.copy[name] ?? null;
    facts[name] = raw === null ? null : factText(form, raw);
    if (raw !== null && facts[name] === null) whole = false;
  }
  return { whole, conditions, facts };
}

const LAST_INSTANT = Date.parse("9999-12-31T23:59:59.999Z");
function isInstant(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

interface Run { readonly runId: string; readonly target: M2Target; readonly mode: M2Mode; readonly start: string }
function readRun(runId: unknown, target: unknown, mode: unknown): Run {
  const part = typeof runId === "string" ? /^devnet-e2e-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})Z$/.exec(runId) : null;
  const start = part && `${part[1]}-${part[2]}-${part[3]}T${part[4]}:${part[5]}:00.000Z`;
  if (part === null || !isInstant(start)) throw new TypeError("M2 rehearsal: a run id looks like devnet-e2e-20261230T0930Z");
  if (target !== "devnet" && target !== "localnet") throw new TypeError("M2 rehearsal: the target is devnet or localnet");
  if (mode !== "dry-run" && mode !== "send") throw new TypeError("M2 rehearsal: the mode is dry-run or send");
  return { runId: part[0], target, mode, start };
}

// ---- The one place a step is judged, for a live run and for a replay alike ----

/** The listed input of a step. It comes from the run and from facts that earlier steps have recorded. */
function inputOf(run: Run, earlier: readonly M2RecordedStep[]): Readonly<Record<string, string | bigint | null | undefined>> {
  const { name } = STEPS[earlier.length]!;
  const base = { runId: run.runId, cluster: run.target, step: name };
  if (name === "launch") return base;
  const { mint, pool } = earlier[LAUNCH]!.facts;
  return name === "sell" ? { ...base, mint, pool, tokensBought: BigInt(earlier[BUY]!.facts.tokensReceived!) } : { ...base, mint, pool };
}

/** Records the next step. Only the call, the time and the answer come from outside. */
function settle(run: Run, earlier: readonly M2RecordedStep[], call: M2Call, observedAt: string | null, given?: Answer): M2RecordedStep {
  const spec = STEPS[earlier.length]!;
  const ran = (RAN as readonly M2Call[]).includes(call);
  return Object.freeze({
    step: spec.step, name: spec.name, cluster: ran ? run.target : "unknown", call,
    inputsSha256: ran ? createHash("sha256").update(JSON.stringify(inputOf(run, earlier),
      (_key, value: unknown) => typeof value === "bigint" ? String(value) : value)).digest("hex") : null,
    observedAt: ran ? observedAt : null,
    ...judge(spec, earlier, ran, call, given),
  });
}

function judge(spec: M2Checks, earlier: readonly Pick<M2RecordedStep, "facts">[], ran: boolean, call: M2Call, given?: Answer) {
  // Only an answer that arrived can hold evidence.
  const answer = given && (call === "received" || call === "malformed") ? given : readAnswer(spec, { conditions: {}, facts: {} });
  const conditions: Record<string, M2Outcome> = {};
  for (const { id, needs = [], measure } of spec.conditions) {
    let measured = measure?.(answer.facts, earlier);
    // Graduation has no separate debit check beyond the full cycle's caps.
    if (id === "within-caps" && measured === true)
      measured = compare(answer.facts.lamportsSpent, "0", (spent, zero) => spent > zero);
    const outcome = measure === undefined ? answer.conditions[id]! : measured === null ? "unknown" : measured ? "held" : "failed";
    const required = needs.map(name => answer.facts[name]);
    // Full-cycle creation measures mint/pool distinctness separately. A collision there is a known failure.
    const distinct = required.length < 2 || new Set(required).size === needs.length;
    const separateCheck = id === "accounts-read-back" && spec.conditions.some(c => c.id === "distinct-accounts" && c.measure !== undefined);
    const proven = call === "received" && (distinct || separateCheck) && required.every((value, i) =>
      value != null && !earlier.some(step => step.facts[needs[i]!] === value));
    conditions[id] = outcome === "held" && !proven ? "unknown" : outcome;
  }
  const outcomes = Object.values(conditions);
  const result = !ran ? "not-run" : outcomes.includes("failed") ? "failed" : outcomes.every(outcome => outcome === "held") ? "passed" : "unknown";
  const short = Object.entries(conditions).filter(([, outcome]) => outcome === "failed" || call === "received" && outcome === "unknown");
  return Object.freeze({
    conditions: Object.freeze(conditions), facts: Object.freeze(answer.facts), result,
    reasons: Object.freeze([...(call === "received" ? [] : [call]), ...short.map(([id, outcome]) => id + ": " + outcome)]),
  });
}

const allPassed = (steps: readonly M2RecordedStep[]) => steps.every(step => step.result === "passed");

/** A recording always lists five steps. The ones after `done` did not run, and each says why. */
function recordingOf(run: Run, done: readonly M2RecordedStep[]): M2Recording {
  const steps = [...done];
  while (steps.length < STEPS.length)
    steps.push(settle(run, steps, run.mode === "dry-run" ? "dry-run" : allPassed(steps) ? "not-reached" : "earlier-step-not-passed", null));
  return Object.freeze({
    schema: SCHEMA, label: LABELS[run.target], runId: run.runId, target: run.target, mode: run.mode, signedOff: false,
    steps: Object.freeze(steps),
  });
}

// ---- Running ----

type Bounded = { readonly call: "received"; readonly value: unknown } | { readonly call: "rejected" | "timed-out" };
/** Makes one call and waits at most `limit` milliseconds. It drops an error or a late answer, and never repeats the call. */
async function bounded(limit: number, call: (signal: AbortSignal) => unknown): Promise<Bounded> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<Bounded>(resolve => {
    timer = setTimeout(() => { resolve({ call: "timed-out" }); controller.abort(); }, limit);
  });
  const answer = async (): Promise<Bounded> => ({ call: "received", value: await call(controller.signal) });
  try { return await Promise.race([answer(), deadline]); }
  catch { return { call: "rejected" }; }
  finally { clearTimeout(timer); }
}

function expectedGenesis(run: Run, localGenesis: unknown) {
  const expected = run.target === "devnet" ? DEVNET : localGenesis;
  if (typeof expected !== "string" || run.target === "localnet" && (PUBLIC_CLUSTERS.includes(expected) || base58Bytes(expected, 32) === null))
    throw new TypeError("M2 rehearsal: localnet needs the genesis hash of the operator's own validator");
  return expected;
}

function checkSettings(run: Run, localGenesis: unknown, stepTimeoutMs: number, now: unknown) {
  const expected = expectedGenesis(run, localGenesis);
  if (!Number.isSafeInteger(stepTimeoutMs) || stepTimeoutMs < 1 || stepTimeoutMs > MAX_STEP_MS)
    throw new TypeError("M2 rehearsal: stepTimeoutMs is a whole number from 1 to " + MAX_STEP_MS);
  if (typeof now !== "function") throw new TypeError("M2 rehearsal: now is a function");
  return expected;
}

/** @internal Shared driver rules. Kept off the package surface. */
export const m2Driver = Object.freeze({
  readRun, isInstant, expectedGenesis, checkSettings, bounded, readAnswer, judge, factText, compare,
  launch: STEPS[LAUNCH]!, buy: STEPS[BUY]!, labels: LABELS, signOff: SIGN_OFF,
  defaultTimeout: DEFAULT_STEP_MS, housekeeping: HOUSEKEEPING_MS, lastInstant: LAST_INSTANT,
});

const PORTS = ["genesisHash", "record", ...STEPS.map(spec => spec.port)] as const;
type AnyPort = (...given: unknown[]) => unknown;
/** Reads each port once, before anything runs. */
function readPorts(ports: M2RehearsalPorts | undefined): Readonly<Record<string, AnyPort>> {
  if (ports === null || typeof ports !== "object") throw new TypeError("M2 rehearsal: a send needs injected ports");
  return Object.fromEntries(PORTS.map(name => {
    const port: unknown = ports[name];
    if (typeof port !== "function") throw new TypeError("M2 rehearsal: the port " + name + " is missing");
    return [name, port.bind(ports) as AnyPort];
  }));
}

/**
 * Runs the rehearsal and returns its recording. A dry run lists the steps and calls nothing.
 *
 * Unusable options throw a TypeError before any port is called. After that it always returns
 * the recording: what a port throws, returns or fails to return becomes part of it.
 */
export async function runM2Rehearsal(options: M2RehearsalOptions): Promise<M2RehearsalRun> {
  const { runId, target, mode = "dry-run", localGenesis, stepTimeoutMs = DEFAULT_STEP_MS, now = Date.now } = options;
  const run = readRun(runId, target, mode);
  if (run.mode === "dry-run") return Object.freeze({ recording: recordingOf(run, []), saved: false });
  const expected = checkSettings(run, localGenesis, stepTimeoutMs, now);
  const ports = readPorts(options.ports);

  let latest = run.start;
  /** The time now, or null when the clock is unusable. A clock that steps back repeats the latest time. */
  const read = (): string | null => {
    let time: unknown;
    try { time = now(); } catch { return null; }
    if (typeof time !== "number" || !Number.isSafeInteger(time) || time < Date.parse(run.start) || time > LAST_INSTANT) return null;
    const instant = new Date(time).toISOString();
    return latest = instant > latest ? instant : latest;
  };
  let first = true;
  const save = async (steps: readonly M2RecordedStep[]) => {
    const taken = (await bounded(HOUSEKEEPING_MS, signal => ports.record!(recordingOf(run, steps), first, signal))).call === "received";
    if (taken) first = false;
    return taken;
  };

  /** Runs the step after `done`, or records why it cannot run. */
  const next = async (done: readonly M2RecordedStep[]): Promise<M2RecordedStep> => {
    const spec = STEPS[done.length]!;
    const startedAt = read();
    if (startedAt === null) return settle(run, done, "clock-unusable", null);
    const genesis = await bounded(HOUSEKEEPING_MS, signal => ports.genesisHash!(signal));
    if (genesis.call !== "received" || genesis.value !== expected) return settle(run, done, "cluster-not-verified", null);
    // Stored first, so a crash during the step leaves `started`, which reads as an unknown outcome.
    if (!await save([...done, settle(run, done, "started", startedAt)])) return settle(run, done, "recorder-unavailable", null);
    const got = await bounded(stepTimeoutMs, signal => ports[spec.port]!(Object.freeze(inputOf(run, done)), signal));
    // A clock that breaks during the step must not cost the record of a sent transaction.
    const observedAt = read() ?? startedAt;
    if (got.call !== "received") return settle(run, done, got.call, observedAt);
    const answer = readAnswer(spec, got.value);
    return settle(run, done, answer.whole ? "received" : "malformed", observedAt, answer);
  };

  const done: M2RecordedStep[] = [];
  let saved = false;
  while (done.length < STEPS.length && allPassed(done)) {
    done.push(await next(done));
    saved = await save(done);
    if (saved || done.length === STEPS.length || !allPassed(done)) continue;
    done.push(settle(run, done, "recorder-unavailable", null));
    saved = await save(done);
  }
  return Object.freeze({ recording: recordingOf(run, done), saved });
}

// ---- Replaying ----

/**
 * Checks a recording, such as `JSON.parse` of a stored one, and reports where the run stopped.
 *
 * It puts the recorded answers through the same rules as the live run and refuses a recording that does
 * not come out the same, so an edited result, amount or order is noticed. It calls no port and reads no
 * clock: the same recording always gives the same report. It cannot prove who wrote the recording.
 */
export function replayM2Rehearsal(recording: unknown): M2RehearsalReport {
  const { copy } = fieldsOf(recording);
  if (copy.signedOff !== false) throw new TypeError("M2 rehearsal: no recording is signed off. That decision is Charlie's");
  const run = readRun(copy.runId, copy.target, copy.mode);
  if (!Array.isArray(copy.steps) || copy.steps.length !== STEPS.length) throw new TypeError("M2 rehearsal: a recording lists all five steps");
  const steps: M2RecordedStep[] = [];
  let latest = run.start;
  for (const [at, spec] of STEPS.entries()) {
    const row = fieldsOf(copy.steps[at]).copy;
    const call = [...NOT_RUN, ...RAN].find(known => known === row.call);
    const fits = run.mode === "dry-run" ? call === "dry-run"
      : call !== "dry-run" && (call === "earlier-step-not-passed") === !allPassed(steps);
    if (call === undefined || !fits) throw new TypeError("M2 rehearsal: a step is out of order");
    const ran = (RAN as readonly M2Call[]).includes(call);
    if (ran && !(isInstant(row.observedAt) && row.observedAt >= latest)) throw new TypeError("M2 rehearsal: a time is unusable or out of order");
    if (ran) latest = row.observedAt as string;
    const claimed = fieldsOf(row.conditions).copy;
    const reported = Object.entries(claimed).filter(([id]) => !spec.conditions.some(known => known.id === id && known.measure));
    steps.push(settle(run, steps, call, ran ? latest : null, readAnswer(spec, { conditions: Object.fromEntries(reported), facts: row.facts })));
  }
  const checked = recordingOf(run, steps);
  if (!isDeepStrictEqual(recording, checked)) throw new TypeError("M2 rehearsal: the recording contradicts itself or has an unlisted field");

  const stoppedAt = run.mode === "dry-run" ? null : steps.find(step => step.result !== "passed") ?? null;
  const status = run.mode === "dry-run" ? "dry-run" : stoppedAt ? "stopped" : "all-steps-passed";
  const scenarioResults = steps.flatMap((step, at): M2ScenarioResult[] => {
    const { scenario, exitCheck } = STEPS[at]!;
    return scenario === null || step.result === "not-run" ? []
      : [Object.freeze({ scenario, runId: run.runId, cluster: run.target, mode: "send" as const, exitCheck, conditions: step.conditions })];
  });
  return Object.freeze({
    label: checked.label, runId: run.runId, target: run.target, mode: run.mode, status, stoppedAt,
    steps: checked.steps, scenarioResults: Object.freeze(scenarioResults), signOff: SIGN_OFF,
    text: describe(checked, status, stoppedAt),
  });
}

const CALL_TEXT: Readonly<Record<M2Call, string>> = {
  "dry-run": "This was a dry run.",
  "not-reached": "The recording ends before this step.",
  "earlier-step-not-passed": "An earlier step did not pass.",
  "clock-unusable": "The clock gave no usable time since the run began.",
  "cluster-not-verified": "The genesis hash did not prove the target cluster.",
  "recorder-unavailable": "The recorder did not take this step. No step runs unrecorded.",
  "started": "The step started, and the recording ends there.",
  "received": "The step answered.",
  "malformed": "The answer had an unusable or unlisted part. Nothing in it counts as proof.",
  "rejected": "The step raised an error. Its text is left out, because it can hold private data.",
  "timed-out": "The step gave no answer in time.",
};

/** What to do about the step that stopped the run. */
function advice(step: M2RecordedStep, sends: boolean): string {
  if (step.result === "not-run") return "This step sent nothing. Fix the cause, then start a new run id.";
  // A step that should only read is believed only when it proved that it signed nothing.
  if (!sends && step.conditions["nothing-signed"] === "held") return "This step only reads, so it sent nothing. Fix the cause, then start a new run id.";
  if (step.conditions.finalized === "held") return "The transaction is final. Don't send it again. Settle the open checks first.";
  if (step.call === "received" && step.result === "failed" && step.conditions.finalized !== "unknown")
    return "Don't retry. Prove what happened to each transaction first. A new attempt needs fresh consent.";
  return "Outcome unknown. Don't retry. Prove that it can no longer land, and whether it executed. A new attempt needs fresh consent.";
}

function describe(recording: M2Recording, status: M2RehearsalReport["status"], stoppedAt: M2RecordedStep | null): string {
  const at = stoppedAt === null ? -1 : recording.steps.indexOf(stoppedAt);
  const lines = [
    "M2 rehearsal " + recording.runId,
    "Label: " + recording.label,
    "Mode: " + recording.mode + ". Target: " + recording.target + ".",
    status === "dry-run" ? "Result: dry run. Nothing was contacted, signed or sent."
      : at < 0 ? "Result: all " + STEPS.length + " steps passed."
      : "Result: stopped at step " + (at + 1) + " of " + STEPS.length + " (" + STEPS[at]!.title + "): " + stoppedAt!.result + ".",
    ...(at < 0 ? [] : ["Next: " + advice(stoppedAt!, STEPS[at]!.sends)]),
  ];
  for (const [index, step] of recording.steps.entries()) {
    const spec = STEPS[index]!;
    lines.push("", (index + 1) + ". " + spec.title + ": " + step.result + (step.observedAt === null ? "" : " at " + step.observedAt));
    if (step.call !== "received") lines.push("   " + CALL_TEXT[step.call]);
    for (const { id, holds } of spec.conditions) {
      const outcome = step.conditions[id];
      if (outcome === "failed" || outcome === "unknown" && step.call === "received") lines.push("   " + (outcome === "failed" ? "Not met: " : "Unknown: ") + holds);
    }
    for (const [name, [, label]] of Object.entries(spec.facts))
      if (step.facts[name] !== null) lines.push("   " + label + ": " + step.facts[name]);
  }
  return [...lines, "", "Sign-off: pending. Only Charlie signs off, and this report is no approval."].join("\n");
}
