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

/**
 * Builds a simulateTransaction call for an already-built sell transaction.
 *
 * sigVerify is false so an unsigned probe (placeholder signatures) can be simulated: no signer is
 * needed and no key ever touches the path. It is sent explicitly rather than left to the RPC
 * default. replaceRecentBlockhash is deliberately false: the point is to test the transaction the
 * user would actually send, not a repaired version of it.
 */
export function buildSellSimulation(transactionBase64: string, commitment: "processed" | "confirmed" = "confirmed"): SimulationRequest {
  if (transactionBase64.length === 0) {
    throw new Error("a simulation needs a serialized transaction");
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

export type Verdict = "sellable" | "reverts" | "unknown";

export interface VerdictDetail {
  verdict: Verdict;
  /** True only when the revert is the token program rejecting the transfer. */
  honeypot: boolean | "unattributed";
  sellable: boolean;
  reasons: string[];
}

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

/** Mint owner and top-level program IDs resolved from the actual simulated transaction. */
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

export function classifySimulation(response: SimulationResponse, context?: SellSimulationContext): VerdictDetail {
  const value = response?.value;
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    return { verdict: "unknown", sellable: false, honeypot: false, reasons: ["no simulation value in response"] };
  }

  if (!Object.hasOwn(value, "err") || value.err === undefined) {
    return { verdict: "unknown", sellable: false, honeypot: false, reasons: ["simulation execution result is missing"] };
  }
  if (value.err === null) {
    // Success means the runtime did not reject the sell. Proceeds, fees and balance changes are not
    // checked here, so this is not evidence that the sale returns anything.
    return { verdict: "sellable", sellable: true, honeypot: false, reasons: ["sell path executed without error; proceeds were not checked"] };
  }

  const reasons: string[] = [];
  const err = value.err as Record<string, unknown>;
  // JSON-RPC sends unit transaction errors as bare strings ("BlockhashNotFound") and the rest as
  // single-key objects ({"InstructionError": [...]}); both name the error the same way.
  const keys = typeof err === "string" ? [err] : typeof err === "object" && err !== null ? Object.keys(err) : [];

  if (keys.includes("BlockhashNotFound")) {
    return { verdict: "unknown", sellable: false, honeypot: false, reasons: ["blockhash expired before simulation"] };
  }
  if (keys.includes("InsufficientFundsForFee") || keys.includes("InsufficientFundsForRent")) {
    return { verdict: "unknown", sellable: false, honeypot: false, reasons: ["the test wallet cannot pay fees or rent"] };
  }
  if (keys.includes("AccountNotFound")) {
    return { verdict: "unknown", sellable: false, honeypot: false, reasons: ["an account in the transaction does not exist"] };
  }

  const code = customCode(value.err);
  if (code !== null) {
    const index = (err.InstructionError as unknown[])[0];
    const attributed = typeof index === "number" && Number.isSafeInteger(index) && index >= 0
      && Number.isSafeInteger(code) && code >= 0 && Array.isArray(value.logs)
      && directTokenFailure(value.logs, index, code, context);
    reasons.push((attributed ? "token program rejected the transfer" : "sell simulation reverted for an unattributed reason") + " with custom code " + code);
    return { verdict: "reverts", sellable: false, honeypot: attributed || "unattributed", reasons };
  }

  reasons.push("simulation failed for an unclassified reason: " + JSON.stringify(value.err).slice(0, 120));
  return { verdict: "unknown", sellable: false, honeypot: false, reasons };
}

/** A risk-factor shaped result, so it can join the page without a translation layer. */
export function honeypotFactor(detail: VerdictDetail): {
  id: string;
  severity: "low" | "medium" | "high" | null;
  sentence: string;
} {
  if (detail.honeypot === "unattributed") {
    return { id: "honeypot", severity: "high", sentence: "the sell simulation reverted for an unattributed reason" };
  }
  if (detail.verdict === "sellable") {
    return { id: "honeypot", severity: "low", sentence: "a sell of this size simulated successfully; proceeds were not checked" };
  }
  if (detail.honeypot) {
    return { id: "honeypot", severity: "high", sentence: "a sell of this size reverted in simulation" };
  }
  return { id: "honeypot", severity: null, sentence: "the sell path could not be simulated: " + detail.reasons.join("; ") };
}

/**
 * How many simulations a minute Bark can afford at a given RPC rate limit.
 *
 * Simulation is one call per token, so this is the constraint that decides whether the check runs
 * on every token page or only on demand.
 */
export function simulationCapacity(requestsPerSecond: number): number {
  if (requestsPerSecond <= 0) return 0;
  return Math.floor(requestsPerSecond * 60 * 0.2);
}
