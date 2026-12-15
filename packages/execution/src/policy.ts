/**
 * The execution knobs a terminal exposes, modelled from Axiom's documented settings.
 *
 * Axiom documents a priority fee (default 0.001 SOL), a slippage limit, a bribe (default 0.001 SOL)
 * and three MEV modes: Off, Reduced (Jito only) and Secure (waits for a whitelisted validator). This
 * module is a clean-room Bark version: a validated policy object and the warnings a user should see
 * before signing, not a copy of their implementation.
 *
 * Amounts are SOL; slippage is basis points because a percentage in floating point invites rounding
 * arguments at exactly the moment money moves. A SOL amount must be a whole number of lamports within
 * the safe integer range, and the result carries those integer lamports for a transaction builder
 * (CLAUDE-execution-013). The priority fee plus the bribe (the tip) has a per-transaction ceiling and a
 * warn line (owner decision Money 15 A, 11 Dec 2026). They bound network and Jito costs the user pays;
 * they are not Bark fees and set no fee level.
 */

import { LAMPORTS_PER_SOL, assertSafeLamports } from "@bark/solana";

export type MevMode = "off" | "reduced" | "secure";

export interface ExecutionPolicy {
  priorityFeeSol: number;
  bribeSol: number;
  slippageBps: number;
  mev: MevMode;
}

export interface PolicyResult {
  policy: ExecutionPolicy;
  /** The priority fee and bribe as integer lamports, exactly equal to the SOL amounts in `policy`. */
  lamports: { priorityFee: number; bribe: number };
  warnings: string[];
}

export const DEFAULT_POLICY: ExecutionPolicy = {
  priorityFeeSol: 0.001,
  bribeSol: 0.001,
  slippageBps: 50,
  mev: "reduced",
};

/**
 * Ceiling on priority fee plus tip (bribe) per transaction, in lamports: 0.01 SOL. Above it the
 * policy is refused; exactly 0.01 SOL is allowed. Owner decision Money 15 A (Charlie, 11 Dec 2026).
 * A reviewed constant: raising it needs Charlie's sign-off.
 */
export const MAX_PRIORITY_PLUS_TIP_LAMPORTS = 10_000_000;

/**
 * Warn line for priority fee plus tip (bribe) per transaction, in lamports: 0.001 SOL. Above it the
 * policy warns; exactly 0.001 SOL does not. Owner decision Money 15 A (Charlie, 11 Dec 2026).
 * A reviewed constant: raising it needs Charlie's sign-off.
 */
export const WARN_PRIORITY_PLUS_TIP_LAMPORTS = 1_000_000;

const MEV_MODES: MevMode[] = ["off", "reduced", "secure"];

/**
 * Validate and normalise a policy. Unknown MEV modes are refused rather than coerced, because
 * "off" and "secure" are opposite promises and a typo must not silently choose one.
 */
export function parsePolicy(raw: Partial<ExecutionPolicy> = {}): PolicyResult {
  const warnings: string[] = [];
  const priorityFeeSol = raw.priorityFeeSol ?? DEFAULT_POLICY.priorityFeeSol;
  const bribeSol = raw.bribeSol ?? DEFAULT_POLICY.bribeSol;
  const slippageBps = raw.slippageBps ?? DEFAULT_POLICY.slippageBps;
  const mev = raw.mev ?? DEFAULT_POLICY.mev;
  if (!Number.isFinite(priorityFeeSol) || priorityFeeSol < 0) throw new Error("priorityFeeSol must be a non-negative number");
  if (!Number.isFinite(bribeSol) || bribeSol < 0) throw new Error("bribeSol must be a non-negative number");
  const lamports = { priorityFee: wholeLamports(priorityFeeSol, "priorityFeeSol"), bribe: wholeLamports(bribeSol, "bribeSol") };
  // Money 15 A: the bribe is the tip and counts in every MEV mode, "off" included. Both parts are safe
  // integers, so the comparisons are exact: a total up to 2^53 is exact, and a larger one never rounds
  // down to the ceiling.
  const priorityPlusTip = lamports.priorityFee + lamports.bribe;
  if (priorityPlusTip > MAX_PRIORITY_PLUS_TIP_LAMPORTS) {
    throw new RangeError("priorityFeeSol plus bribeSol (the tip) must be at most " + solText(MAX_PRIORITY_PLUS_TIP_LAMPORTS) +
      " SOL per transaction, got " + solText(lamports.priorityFee) + " + " + solText(lamports.bribe) + " SOL");
  }
  // 10000 bps accepts any output down to zero; the order rules use the same ceiling.
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 10_000) throw new Error("slippageBps must be an integer from 0 to 10000");
  if (!MEV_MODES.includes(mev)) throw new Error("mev must be one of off, reduced, secure");
  if (slippageBps >= 2_000) {
    warnings.push("slippage of " + (slippageBps / 100) + "% " + (mev === "off"
      ? "with MEV off is sandwich bait" : "lets the trade fill far below the quote"));
  }
  if (mev === "secure") warnings.push("secure mode waits for a whitelisted validator and can land later than reduced");
  if (priorityFeeSol === 0) warnings.push("no priority fee: on a congested block this transaction may not land");
  if (bribeSol === 0 && mev !== "off") warnings.push("no bribe in a Jito path: included only if the bundle wins without one");
  if (priorityPlusTip > WARN_PRIORITY_PLUS_TIP_LAMPORTS) {
    warnings.push("priority fee plus tip is " + solText(priorityPlusTip) + " SOL per transaction, above " +
      solText(WARN_PRIORITY_PLUS_TIP_LAMPORTS) + " SOL");
  }
  return { policy: { priorityFeeSol, bribeSol, slippageBps, mev }, lamports, warnings };
}

/** The whole lamports a SOL amount names; a fraction of a lamport or an unsafe integer is refused. */
function wholeLamports(sol: number, field: string): number {
  const perSol = Number(LAMPORTS_PER_SOL);
  const lamports = Math.round(sol * perSol);
  assertSafeLamports(lamports, field);
  if (lamports / perSol !== sol) throw new RangeError(field + " must be a whole number of lamports");
  return lamports;
}

/** Whole lamports (a safe integer) as an exact SOL decimal: `%` splits it exactly, with no rounded quotient. */
function solText(lamports: number): string {
  const perSol = Number(LAMPORTS_PER_SOL);
  const fraction = lamports % perSol;
  const whole = (lamports - fraction) / perSol;
  return fraction === 0 ? String(whole) : whole + "." + String(fraction).padStart(9, "0").replace(/0+$/, "");
}

/** One line for the order ticket, in the order a user should read it. */
export function describePolicy(policy: ExecutionPolicy): string {
  return "prio " + policy.priorityFeeSol + " SOL, bribe " + policy.bribeSol + " SOL, slippage " + (policy.slippageBps / 100) + "%, MEV " + policy.mev;
}
