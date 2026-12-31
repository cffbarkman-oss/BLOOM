/**
 * The compliance gate for previews of marketplace buys and sells.
 *
 * `gateTradeEligibility` asks `evaluate` about one trade of one person. The preview continues only
 * if the policy has a permit row for exactly this scope and time. A refusal is one of two states:
 * - "denied": the policy has a row for this scope, and the row says no.
 * - "unknown": there is no answer. The policy is missing, outside its dates or still in review, or a fact
 *   about the person or the trade is missing, malformed or not covered.
 *
 * Buying and selling are separate services in the matrix, so a permit for one says nothing about the other.
 *
 * The gate is a pure function without a key, port or network access. It cannot sign, send or spend.
 * It also keeps nothing. A result describes one moment and is no token for a later step: ask again, with
 * the current matrix and clock, each time. A missing matrix then ends an earlier permit at once.
 *
 * `evaluate` accepts synthetic contexts only. A real deployment therefore always gets "unknown".
 * An allowed preview is no legal clearance. The operation itself keeps its requireReconCompliance check.
 * A refused sell closes only Bark's own path. The tokens stay under the control of their owner.
 */
import { types } from "node:util";
import { evaluate } from "./evaluate.js";
import { exactRecord } from "./policy.js";
import type { DenialReason, EligibilityContext, Ref, UnixSeconds } from "./types.js";

/** Fictitious scope references, one for each side. Real services are not inputs yet. */
export const MARKETPLACE_TRADE_SERVICES = Object.freeze({
  buy: "synthetic-service-marketplace-buy",
  sell: "synthetic-service-marketplace-sell",
} as const);

/** The terms that identify a previewed trade. A `MarketBuyPreview` from @bark/orderentry fits without a mapping. */
export interface MarketplaceTrade {
  readonly network: "devnet" | "localnet";
  readonly side: "buy" | "sell";
  readonly quoteMint: string;
  readonly tokenMint: string;
  /** What the trade spends, in base units. A buy spends quoteMint, a sell spends tokenMint. */
  readonly amount: bigint;
}

/** Facts about the person, plus the trade. The side of the trade selects the service, never the caller. */
export interface TradeEligibilityInput extends Omit<EligibilityContext, "service"> {
  readonly trade: MarketplaceTrade;
}

export interface AllowedTradePreview {
  readonly ok: true;
  readonly kind: "trade-eligibility-preview";
  readonly state: "allowed";
  readonly reason: "synthetic-match";
  readonly synthetic: true;
  readonly message: string;
  /** A frozen copy of the terms that were judged. Continue with these terms only. */
  readonly trade: MarketplaceTrade;
  readonly matrixId: Ref;
  readonly generation: bigint;
  /** First Unix second at which this answer no longer holds. */
  readonly validUntil: UnixSeconds;
}

/** It carries no trade, so nothing can continue from it. It never repeats facts about the person. */
export interface RefusedTradePreview {
  readonly ok: false;
  readonly kind: "trade-eligibility-preview";
  readonly state: "denied" | "unknown";
  readonly reason: DenialReason | "trade-invalid";
  readonly message: string;
}

export type TradeEligibilityResult = AllowedTradePreview | RefusedTradePreview;

const MESSAGES = Object.freeze({
  allowed: "The test policy allows this preview to continue. It is not legal clearance, and nothing was signed or sent.",
  denied: "The test policy does not allow this trade. Nothing was signed or sent.",
  unknown: "Bark does not know if this trade is allowed, so it is blocked. Nothing was signed or sent.",
});

const U64_MAX = (1n << 64n) - 1n;

/** The shape of a Solana address. The quote and simulation checks decode it. */
function isMint(value: unknown): value is string {
  return typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
}

/** Copies each term once. Accessors, inherited values and proxies count as missing, and extra fields are not read. */
function readTrade(input: unknown): MarketplaceTrade | null {
  if (typeof input !== "object" || input === null || types.isProxy(input)) return null;
  const term = (name: keyof MarketplaceTrade): unknown => {
    const field = Object.getOwnPropertyDescriptor(input, name);
    return field && Object.hasOwn(field, "value") ? field.value : undefined;
  };
  const network = term("network"), side = term("side"), amount = term("amount");
  const quoteMint = term("quoteMint"), tokenMint = term("tokenMint");
  if ((network !== "devnet" && network !== "localnet") || (side !== "buy" && side !== "sell")
      || !isMint(quoteMint) || !isMint(tokenMint) || quoteMint === tokenMint
      || typeof amount !== "bigint" || amount <= 0n || amount > U64_MAX) return null;
  return Object.freeze({ network, side, quoteMint, tokenMint, amount });
}

function refuse(reason: RefusedTradePreview["reason"]): RefusedTradePreview {
  // Only a row that says no is a denial. Any other reason, even a future one, means no answer.
  const state = reason === "row-refused" ? "denied" : "unknown";
  return Object.freeze({ ok: false, kind: "trade-eligibility-preview", state, reason, message: MESSAGES[state] });
}

/**
 * Decides whether the preview of one marketplace trade may continue.
 *
 * @param matrix The current result of `loadEligibilityMatrix`. Pass null when it could not be read.
 * @param input A `TradeEligibilityInput`. A missing, extra or unreadable field refuses the trade.
 * @param now The caller's clock, a bigint of whole Unix seconds.
 */
export function gateTradeEligibility(matrix: unknown, input: unknown, now: unknown): TradeEligibilityResult {
  if (!exactRecord(input, ["synthetic", "deployment", "country", "ageTier", "verificationLevel", "trade"])) {
    return refuse("context-invalid");
  }
  const { trade: previewed, ...person } = input;
  const trade = readTrade(previewed);
  if (!trade) return refuse("trade-invalid");
  const decision = evaluate(matrix, { ...person, service: MARKETPLACE_TRADE_SERVICES[trade.side] }, now);
  if (decision.state !== "allow") return refuse(decision.reason);
  return Object.freeze({
    ok: true, kind: "trade-eligibility-preview", state: "allowed", reason: decision.reason,
    synthetic: decision.synthetic, message: MESSAGES.allowed, trade,
    matrixId: decision.matrixId, generation: decision.generation, validUntil: decision.validUntil,
  });
}
