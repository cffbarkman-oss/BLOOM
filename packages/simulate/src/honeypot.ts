import { isTokenProgram } from "@bark/solana";

/**
 * Honeypot detection by simulating the sell path.
 *
 * Every static check in this market can be faked: authorities can be revoked and re-enabled,
 * transfer hooks can special-case addresses, and a token can permit buys while rejecting sells.
 * The only check that cannot be faked is asking the runtime to execute the sell and reading the
 * answer.
 *
 * This module builds the simulation request and, more importantly, classifies the result
 * honestly - because a simulation that fails for an unrelated reason must not be reported as a
 * honeypot. A false accusation of theft is worse than no check at all.
 */

export interface SimulationRequest {
  jsonrpc: "2.0";
  id: number;
  method: "simulateTransaction";
  params: [string, Record<string, unknown>];
}

/** Padded base64 in the standard alphabet. It also matches "", which has its own refusal. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;

/**
 * Builds a simulateTransaction call for an already-built sell transaction.
 *
 * sigVerify is false so an unsigned probe (placeholder signatures) can be simulated: no signer is
 * needed and no key ever touches the path. It is sent explicitly rather than left to the RPC
 * default. replaceRecentBlockhash is deliberately false: the point is to test the transaction the
 * user would actually send, not a repaired version of it.
 *
 * The input is not trusted: it throws on anything but non-empty padded base64 and one of the two
 * commitments. The transaction is not decoded here.
 */
export function buildSellSimulation(transactionBase64: string, commitment: "processed" | "confirmed" = "confirmed"): SimulationRequest {
  if (transactionBase64 === "") {
    throw new Error("a simulation needs a serialized transaction");
  }
  if (typeof transactionBase64 !== "string" || !BASE64.test(transactionBase64)) {
    throw new Error("a simulation needs a padded base64 transaction");
  }
  if (commitment !== "processed" && commitment !== "confirmed") {
    throw new Error("a simulation runs at processed or confirmed commitment");
  }
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "simulateTransaction",
    params: [
      transactionBase64,
      {
        encoding: "base64",
        sigVerify: false,
        replaceRecentBlockhash: false,
        commitment,
      },
    ],
  };
}

export interface SimulationResponse {
  context?: { slot?: number };
  value?: {
    err?: unknown;
    logs?: string[];
    unitsConsumed?: number;
  };
}

/**
 * Three states, kept apart:
 * - "ran-proceeds-unchecked" (observed): the runtime executed the sell without error. Proceeds, fees
 *   and balance changes are not checked, so this is no sellability or honeypot verdict (Q28 A).
 * - "reverts" (observed): an instruction of the sell failed while the runtime executed it (N9).
 * - "unknown": the check gave no usable answer: no reply, a partial reply, a failure before
 *   execution, or a probe whose own transfer ran short of tokens.
 */
export type Verdict = "ran-proceeds-unchecked" | "reverts" | "unknown";

/**
 * `honeypot` is true only when the revert is the token program rejecting the transfer, and
 * "unattributed" for every other revert (high, never safe). It is null when there is no honeypot
 * verdict. `sellable` is true only for a sale shown to pay out; proceeds are not checked yet, so no
 * result sets it. `slot` is the slot the sell ran at, from the reply's context, or null if the reply
 * gave none.
 */
export type VerdictDetail =
  | { verdict: "ran-proceeds-unchecked"; honeypot: null; sellable: false; slot: number | null; reasons: string[] }
  | { verdict: "reverts"; honeypot: true | "unattributed"; sellable: false; reasons: string[] }
  | { verdict: "unknown"; honeypot: null; sellable: false; reasons: string[] };

function customCode(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const record = error as Record<string, unknown>;
  const instruction = record["InstructionError"];
  if (!Array.isArray(instruction) || instruction.length < 2) return null;
  const detail = instruction[1];
  if (typeof detail === "string") return detail === "Custom" ? -1 : null;
  if (typeof detail === "object" && detail !== null) {
    const custom = (detail as Record<string, unknown>).Custom;
    if (typeof custom === "number") return custom;
  }
  return null;
}

/**
 * Mint owner and top-level program IDs resolved from the actual simulated transaction. A
 * successful run counts only when its logs show exactly these programs, in this order, as the
 * top-level invocations.
 */
export interface SellSimulationContext {
  tokenProgram: string;
  instructionPrograms: readonly string[];
}

function directTokenFailure(logs: readonly string[], index: number, code: number, context?: SellSimulationContext): boolean {
  if (!context || !isTokenProgram(context.tokenProgram) || context.instructionPrograms[index] !== context.tokenProgram) return false;
  const roots = logs.filter(line => /^Program [1-9A-HJ-NP-Za-km-z]+ invoke \[1\]$/.test(line));
  if (roots.length !== index + 1 || !roots.every((line, i) => line === "Program " + context.instructionPrograms[i] + " invoke [1]")) return false;
  const start = logs.lastIndexOf(roots[index]!);
  const trace = logs.slice(start + 1);
  // A nested failure can propagate through the outer instruction with the same code.
  return !trace.some(line => /^Program \S+ invoke /.test(line))
    && trace.at(-1) === "Program " + context.tokenProgram + " failed: custom program error: 0x" + code.toString(16);
}

/**
 * Custom error 1 of SPL Token and Token-2022 is InsufficientFunds. The transfer asked for more
 * than its source account holds, or more than a delegate may move. On the probe's own direct
 * transfer, the probe wallet is short. It says nothing about the token.
 */
const INSUFFICIENT_FUNDS = 1;

/** Program IDs of the top-level instructions, in order. Only the runtime writes invoke lines. */
function rootPrograms(logs: readonly string[]): string[] {
  const programs: string[] = [];
  for (const line of logs) {
    const match = /^Program ([1-9A-HJ-NP-Za-km-z]+) invoke \[1\]$/.exec(line);
    if (match) programs.push(match[1]!);
  }
  return programs;
}

/** A slot is reported only when the reply gave a nonnegative safe integer. */
function slotOrNull(slot: unknown): number | null {
  return typeof slot === "number" && Number.isSafeInteger(slot) && slot >= 0 ? slot : null;
}

function ranSentence(slot: number | null): string {
  return "the sell ran in simulation at " + (slot === null ? "an unknown slot" : "slot " + slot) + "; proceeds not checked";
}

function shapeOf(value: unknown): string {
  try {
    return String(JSON.stringify(value)).slice(0, 120);
  } catch {
    return "an unreadable value";
  }
}

const unknownVerdict = (reason: string): VerdictDetail => ({ verdict: "unknown", sellable: false, honeypot: null, reasons: [reason] });

export function classifySimulation(response: SimulationResponse, context?: SellSimulationContext): VerdictDetail {
  const value = response?.value;
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    return unknownVerdict("no simulation value in response");
  }

  if (!Object.hasOwn(value, "err") || value.err === undefined) {
    return unknownVerdict("simulation execution result is missing");
  }
  if (value.err === null) {
    // The runtime did not reject the sell. Proceeds, fees and balance changes are not checked here,
    // so this is no evidence that the sale returns anything, and it gets no verdict (Q28 A). The
    // logs show what ran; a reply without them is partial.
    const logs: unknown = value.logs;
    if (!Array.isArray(logs) || !logs.every(line => typeof line === "string")) {
      return unknownVerdict("simulation reported success without program logs");
    }
    const roots = rootPrograms(logs);
    if (roots.length === 0) {
      return unknownVerdict("simulation reported success but its logs show no program run");
    }
    if (context != null) {
      const programs: unknown = context.instructionPrograms;
      if (!Array.isArray(programs) || programs.length !== roots.length || !roots.every((program, i) => program === programs[i])) {
        return unknownVerdict("the simulated programs do not match the sell transaction");
      }
    }
    const slot = slotOrNull(response.context?.slot);
    return { verdict: "ran-proceeds-unchecked", sellable: false, honeypot: null, slot, reasons: [ranSentence(slot)] };
  }

  const err = value.err as Record<string, unknown>;
  // JSON-RPC sends unit transaction errors as bare strings ("BlockhashNotFound") and the rest as
  // single-key objects ({"InstructionError": [...]}); both name the error the same way.
  const keys = typeof err === "string" ? [err] : typeof err === "object" && err !== null ? Object.keys(err) : [];

  // Failures of the test setup: the test failed, not the token.
  if (keys.includes("BlockhashNotFound")) {
    return unknownVerdict("blockhash expired before simulation");
  }
  if (keys.includes("InsufficientFundsForFee") || keys.includes("InsufficientFundsForRent")) {
    return unknownVerdict("the test wallet cannot pay fees or rent");
  }
  if (keys.includes("AccountNotFound")) {
    return unknownVerdict("an account in the transaction does not exist");
  }

  // An instruction error means the runtime executed the sell and an instruction failed: an observed
  // revert, whatever error the failing program chose. Only a verified direct token-program failure
  // is attributed; every other revert stays "unattributed", high, never safe (N9). The probe's own
  // transfer failing with code 1 is unknown instead.
  if (keys.includes("InstructionError")) {
    const instruction = err.InstructionError;
    const code = customCode(value.err);
    const index = Array.isArray(instruction) ? instruction[0] : undefined;
    const attributed = code !== null && typeof index === "number" && Number.isSafeInteger(index) && index >= 0
      && Number.isSafeInteger(code) && code >= 0 && Array.isArray(value.logs)
      && directTokenFailure(value.logs, index, code, context);
    if (attributed) {
      // Code 1 here means the probe's own transfer ran short. The test failed, not the token.
      // Anywhere else, code 1 stays an unattributed revert (N9).
      if (code === INSUFFICIENT_FUNDS) return unknownVerdict("probe wallet short of tokens");
      return { verdict: "reverts", sellable: false, honeypot: true, reasons: ["token program rejected the transfer with custom code " + code] };
    }
    const detail = code !== null ? "custom code " + code : "instruction error " + shapeOf(instruction ?? err);
    return { verdict: "reverts", sellable: false, honeypot: "unattributed", reasons: ["sell simulation reverted for an unattributed reason with " + detail] };
  }

  // No instruction failed: the transaction was refused before or around execution. Unknown, with its shape.
  return unknownVerdict("simulation failed for an unclassified reason: " + shapeOf(value.err));
}

/**
 * The page-facing result. A revert is a risk factor (severity high), shaped to fit the token page's
 * `RiskFactor`. Anything else has no rating (severity null): a sell that ran with proceeds unchecked
 * (Q28 A) or a check without an answer. Such a result is not a risk factor and never reads as safe.
 * The input is not trusted: any sign of a revert is high, and attribution needs both fields.
 */
export function honeypotFactor(detail: VerdictDetail):
  | { id: "honeypot"; severity: "high"; sentence: string }
  | { id: "honeypot"; severity: null; sentence: string } {
  const verdict: unknown = detail?.verdict;
  const honeypot: unknown = detail?.honeypot;
  if (verdict === "reverts" || honeypot === true || honeypot === "unattributed") {
    return verdict === "reverts" && honeypot === true
      ? { id: "honeypot", severity: "high", sentence: "a sell of this size reverted in simulation" }
      : { id: "honeypot", severity: "high", sentence: "the sell simulation reverted for an unattributed reason" };
  }
  if (verdict === "ran-proceeds-unchecked") {
    return { id: "honeypot", severity: null, sentence: ranSentence(slotOrNull((detail as { slot?: unknown }).slot)) };
  }
  if (verdict !== "unknown") {
    return { id: "honeypot", severity: null, sentence: "the sell simulation result is in no known state" };
  }
  const reasons: unknown = detail.reasons;
  return { id: "honeypot", severity: null,
    sentence: "the sell path could not be simulated: " + (Array.isArray(reasons) ? reasons.join("; ") : "no reason given") };
}

/** A shortfall under this many simulations is taken as rounding in the rate. */
const RATE_ROUNDING = 2 ** -20;

/**
 * How many simulations a minute Bark can afford at a given RPC rate limit: 20% of 60 seconds of
 * calls, so 12 times the rate, rounded down.
 *
 * Simulation is one call per token, so this is the constraint that decides whether the check runs
 * on every token page or only on demand.
 *
 * NaN, zero and negative rates give 0. Up to `Number.MAX_SAFE_INTEGER` the floor is exact, with one
 * allowance. k / 12 is rarely a double. The nearest one can fall just short of k simulations. A
 * shortfall under `RATE_ROUNDING` is ignored. That way k / 12 gives k for every k below 12 billion.
 *
 * A result past the safe integers, or Infinity, is no budget. The risk matrix refuses it.
 */
export function simulationCapacity(requestsPerSecond: number): number {
  if (!(requestsPerSecond > 0)) return 0;
  const budget = Math.floor(requestsPerSecond * 12);
  // The product is rounded, so it can reach a whole number that 12 times the rate does not. When it
  // does, both subtractions are exact: 8 and 4 are powers of two and the operands lie close together.
  const overshoot = budget - 8 * requestsPerSecond - 4 * requestsPerSecond;
  return overshoot >= RATE_ROUNDING ? budget - 1 : budget;
}
