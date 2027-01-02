/**
 * Score one saved M2Recording from packages/evidence/src/m2-recorded-driver.ts.
 * The v1 driver stops at the first unproven step. Only the consecutive passes count.
 * The score describes recorded steps only. It cannot authenticate the writer or grant sign-off.
 * Eval cannot import the driver directly because evidence already references eval.
 */
import { isProxy } from "node:util/types";
import { sha256 } from "./protocol.js";

// Keep the required steps independent of the supplied list. Every step also requires no-hard-stop.
const REQUIRED = [
  {
    name: "launch", step: "D5",
    conditions: ["finalized", "expected-signers", "admitted-programs", "within-budget", "accounts-read-back", "zero-bark-fee"],
    facts: ["mint", "pool", "signature", "lamportsSpent", "lamportsBudget", "barkFeeLamports"],
  },
  {
    name: "discover-listing", step: null,
    conditions: ["listed", "launched-mint", "nothing-signed"],
    facts: ["listedMint"],
  },
  {
    name: "buy", step: "D6",
    conditions: ["one-use-consent", "finalized", "minimum-received", "within-quoted-maximum", "zero-bark-fee"],
    facts: ["signature", "tokensReceived", "tokensMinimum", "lamportsSpent", "lamportsMaximum", "barkFeeLamports"],
  },
  {
    name: "sell", step: "D7",
    conditions: ["within-bought-amount", "one-use-consent", "finalized", "minimum-received", "exact-token-debit", "zero-bark-fee"],
    facts: ["signature", "tokensSold", "tokensDebited", "lamportsReceived", "lamportsMinimum", "barkFeeLamports"],
  },
  {
    name: "recovery-drill", step: "D11",
    conditions: ["dont-retry-shown", "expiry-proven", "execution-proven", "unsent-not-executed",
      "lost-response-executed", "no-resend", "fresh-consent"],
    facts: ["signature"],
  },
] as const;
const LAUNCH = 0, BUY = 2;
type Rule = typeof REQUIRED[number];
type Reason = "missing" | "unknown" | "failed" | "not-run" | "invalid-recording" | "invalid-step";

export interface M2RehearsalScore {
  readonly status: "passed" | "incomplete";
  readonly runId: string | null;
  readonly requiredSteps: number;
  /** Count of consecutive, consistent devnet passes from launch onward. */
  readonly passedSteps: number;
  /** First required step without a pass. Null for a pass or an unusable recording. */
  readonly stoppedAt: Rule["name"] | null;
  readonly reason: Reason | null;
  readonly signedOff: false;
}

const HEADER = ["schema", "label", "runId", "target", "mode", "signedOff", "steps"];
const STEP = ["step", "name", "cluster", "call", "inputsSha256", "observedAt", "conditions", "facts", "result", "reasons"];
type Fields = Record<string, unknown>;

/** Snapshot exactly the own JSON fields. Never invoke a getter or proxy trap. */
function fields(value: unknown, keys: readonly string[]): Fields | null {
  if (value === null || typeof value !== "object" || isProxy(value) || Array.isArray(value)) return null;
  const proto = Object.getPrototypeOf(value);
  if ((proto !== Object.prototype && proto !== null) || Reflect.ownKeys(value).length !== keys.length) return null;
  const copy: Fields = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) return null;
    copy[key] = descriptor.value;
  }
  return copy;
}

/** Only ordinary dense arrays. The fixed plan bounds every loop, including for sparse inputs. */
function list(value: unknown, limit: number): unknown[] | null {
  if (isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  const size = value.length;
  if (size > limit || Reflect.ownKeys(value).length !== size + 1) return null;
  const copy: unknown[] = [];
  for (let i = 0; i < size; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, i);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) return null;
    copy.push(descriptor.value);
  }
  return copy;
}

function instant(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function runStart(id: string): string | null {
  const part = /^devnet-e2e-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)Z$/.exec(id);
  const start = part && `${part[1]}-${part[2]}-${part[3]}T${part[4]}:${part[5]}:00.000Z`;
  return instant(start) ? start : null;
}

/** Check the recorded base58 width only. No signature or address leaves this view. */
function hasWidth(text: string, bytes: 32 | 64): boolean {
  if (text.length < bytes || text.length > (bytes === 32 ? 44 : 88)) return false;
  let number = 0n;
  for (const char of text) {
    const digit = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(char);
    if (digit < 0) return false;
    number = number * 58n + BigInt(digit);
  }
  const leadingZeros = text.length - text.replace(/^1+/, "").length;
  return number > 0n && leadingZeros + Math.ceil(number.toString(16).length / 2) === bytes;
}

type Facts = Readonly<Record<string, string>>;

function readFacts(rule: Rule, value: unknown): Facts | null {
  const data = fields(value, rule.facts);
  if (!data) return null;
  const facts: Record<string, string> = Object.create(null);
  for (const key of rule.facts) {
    const text = data[key];
    if (typeof text !== "string") return null;
    if (key === "signature" || key === "mint" || key === "pool" || key === "listedMint") {
      if (!hasWidth(text, key === "signature" ? 64 : 32)) return null;
    } else if (!/^(0|[1-9]\d{0,19})$/.test(text) || BigInt(text) >= (1n << 64n)) return null;
    facts[key] = text;
  }
  return facts;
}

/** A claimed pass must agree with the recorded measurements, down to one base unit. */
function consistent(name: Rule["name"], facts: Facts, prior: readonly Facts[]): boolean {
  if (name === "discover-listing") return facts.listedMint === prior[LAUNCH]!.mint;
  if (prior.some(other => other.signature === facts.signature)) return false;
  if (name === "recovery-drill") return true;
  if (facts.barkFeeLamports !== "0") return false;
  switch (name) {
    case "launch": return BigInt(facts.lamportsSpent) <= BigInt(facts.lamportsBudget);
    case "buy": return BigInt(facts.tokensReceived) >= BigInt(facts.tokensMinimum)
      && BigInt(facts.lamportsSpent) <= BigInt(facts.lamportsMaximum);
    case "sell": return BigInt(facts.tokensSold) <= BigInt(prior[BUY]!.tokensReceived)
      && facts.tokensDebited === facts.tokensSold && BigInt(facts.lamportsReceived) >= BigInt(facts.lamportsMinimum);
  }
}

/** The v1 input digest binds each result to this run and the preceding launch and buy. */
function inputDigest(runId: string, step: Rule["name"], prior: readonly Facts[]): string {
  const base = { runId, cluster: "devnet", step };
  if (step === "launch") return sha256(JSON.stringify(base));
  const { mint, pool } = prior[LAUNCH]!;
  const token = { ...base, mint, pool };
  return sha256(JSON.stringify(step === "sell" ? { ...token, tokensBought: prior[BUY]!.tokensReceived } : token));
}

/** Read a saved devnet recording, including a JSON round trip or an interrupted run. */
export function m2RehearsalScore(recording: unknown): M2RehearsalScore {
  const requiredSteps = REQUIRED.length;
  const invalid = Object.freeze({
    status: "incomplete", runId: null, requiredSteps, passedSteps: 0, stoppedAt: null, reason: "invalid-recording", signedOff: false,
  } as const);
  const run = fields(recording, HEADER);
  if (!run || run.schema !== "bark.m2-rehearsal-recording.v1" || run.target !== "devnet" || run.mode !== "send"
    || run.label !== "devnet rehearsal: not production, not qualification evidence" || run.signedOff !== false
    || typeof run.runId !== "string") return invalid;
  const runId = run.runId;
  let latest = runStart(runId);
  const steps = list(run.steps, requiredSteps);
  if (latest === null || !steps) return invalid;

  const prior: Facts[] = [];
  for (const rule of REQUIRED) {
    const passedSteps = prior.length;
    const stop = (reason: Reason): M2RehearsalScore => Object.freeze({
      status: "incomplete", runId, requiredSteps, passedSteps, stoppedAt: rule.name, reason, signedOff: false,
    });
    if (passedSteps >= steps.length) return stop("missing");
    const row = fields(steps[passedSteps], STEP);
    if (!row) return stop("invalid-step");
    if (row.name !== rule.name || row.step !== rule.step) {
      const gap = steps.length < requiredSteps && REQUIRED.some((later, index) =>
        index > passedSteps && later.name === row.name && later.step === row.step);
      return stop(gap ? "missing" : "invalid-step");
    }
    if (row.result === "not-run" && row.cluster === "unknown") return stop("not-run");
    if (row.cluster !== "devnet" || !instant(row.observedAt) || row.observedAt < latest
      || row.inputsSha256 !== inputDigest(runId, rule.name, prior)) return stop("invalid-step");
    if (row.result === "unknown" || row.result === "failed") return stop(row.result);
    if (row.result !== "passed" || row.call !== "received" || list(row.reasons, 0) === null) return stop("invalid-step");

    const conditions = fields(row.conditions, [...rule.conditions, "no-hard-stop"]);
    if (!conditions || !Object.values(conditions).every(value => value === "held")) return stop("invalid-step");
    const facts = readFacts(rule, row.facts);
    if (!facts || !consistent(rule.name, facts, prior)) return stop("invalid-step");
    prior.push(facts);
    latest = row.observedAt;
  }
  return Object.freeze({ status: "passed", runId, requiredSteps, passedSteps: prior.length, stoppedAt: null, reason: null, signedOff: false });
}
