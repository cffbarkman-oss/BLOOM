/**
 * Behavioural labels from the trade stream.
 *
 * A second source, and the first that is not an identity claim: "early buyer of <mint>" says what a
 * wallet did, not who it is. Keeping those separate matters - the resolver reports disagreements
 * only within a kind, because a creator label and an early-buyer label describe different facts and
 * surfacing them as a conflict would invent a controversy.
 *
 * Rank-based confidence: the first buyer is certain to be first, the twentieth is still early but
 * the claim is weaker, and the decay is stated rather than tuned to look good.
 *
 * Inputs fail fast. A malformed option or buy trade throws (TypeError for a wrong type, RangeError
 * for a wrong value) instead of producing a NaN confidence, an unranked label or a blank address:
 * a label built from bad input is worse than no label, because it still looks like evidence.
 */

import type { LabelRecord } from "./labels.js";

export interface TradeLike {
  id: string;
  mint: string;
  trader?: string;
  /** Which side the trader took. Absent means unknown, not buy. */
  side?: "buy" | "sell";
  at: number;
}

export interface BehaviourOptions {
  /** How many traders per mint get a label: a nonnegative safe integer. 0 labels nobody. Default 10. */
  earlyBuyers?: number;
  /** Confidence of the first buyer, in [0, 1]; later ranks decay to a floor. Default 0.9. */
  firstConfidence?: number;
  /** Floor confidence for the last ranked buyer, in [0, firstConfidence]. Default 0.5. */
  lastConfidence?: number;
}

const DEFAULT_EARLY_BUYERS = 10;
const DEFAULT_FIRST_CONFIDENCE = 0.9;
const DEFAULT_LAST_CONFIDENCE = 0.5;

/**
 * Labels the earliest distinct buyers of each mint.
 *
 * First explicit buy per trader, ordered by time, then trade id, then trader, so the same stream always
 * produces the same ranks - a label set that shuffles between runs is a label set nobody can cite.
 * Ties compare UTF-16 code units, never `localeCompare`: collation differs between ICU builds and
 * locales, and a rank must not depend on the host that computed it.
 *
 * A buy without a trader is ignored, as before (there is nobody to label). Every other buy is checked:
 * `id`, `mint` and `trader` must be non-blank strings and `at` a finite number. Sells and trades of
 * unknown side are not ranked, so only their shape (an object) is checked.
 *
 * @throws {TypeError} if `trades` is not an array, `options` or a trade is not an object, or a field
 *   has the wrong type.
 * @throws {RangeError} if `earlyBuyers` is not a nonnegative safe integer, a confidence is outside
 *   [0, 1], `lastConfidence` exceeds `firstConfidence`, a considered buy has a non-finite `at`, or a
 *   considered buy has a blank `id`, `mint` or `trader`.
 */
export function labelsFromTrades(trades: TradeLike[], options: BehaviourOptions = {}): LabelRecord[] {
  if (!Array.isArray(trades)) throw new TypeError("labelsFromTrades: trades must be an array");
  if (typeof options !== "object" || options === null) throw new TypeError("labelsFromTrades: options must be an object");
  const limit = requireCount("earlyBuyers", options.earlyBuyers, DEFAULT_EARLY_BUYERS);
  const firstConfidence = requireUnitInterval("firstConfidence", options.firstConfidence, DEFAULT_FIRST_CONFIDENCE);
  const lastConfidence = requireUnitInterval("lastConfidence", options.lastConfidence, DEFAULT_LAST_CONFIDENCE);
  if (lastConfidence > firstConfidence) {
    throw new RangeError("labelsFromTrades: lastConfidence must not exceed firstConfidence");
  }

  const byMint = new Map<string, TradeLike[]>();
  for (let index = 0; index < trades.length; index += 1) {
    const trade: unknown = trades[index];
    if (typeof trade !== "object" || trade === null) {
      throw new TypeError("labelsFromTrades: trades[" + index + "] must be an object");
    }
    const candidate = trade as TradeLike;
    if (candidate.side !== "buy" || candidate.trader === undefined) continue;
    requireText(index, "id", candidate.id);
    requireText(index, "mint", candidate.mint);
    requireText(index, "trader", candidate.trader);
    requireTime(index, candidate.at);
    const bucket = byMint.get(candidate.mint);
    if (bucket === undefined) byMint.set(candidate.mint, [candidate]);
    else bucket.push(candidate);
  }

  const records: LabelRecord[] = [];
  for (const [mint, mintTrades] of byMint) {
    const ordered = [...mintTrades].sort(byTimeThenId);
    const seen = new Map<string, TradeLike>();
    for (const trade of ordered) {
      if (trade.trader === undefined) continue;
      if (!seen.has(trade.trader)) seen.set(trade.trader, trade);
    }

    let rank = 0;
    for (const [trader, first] of seen) {
      if (rank >= limit) break;
      const span = Math.max(0, limit - 1);
      const confidence = span === 0 ? firstConfidence : firstConfidence - ((firstConfidence - lastConfidence) * rank) / span;
      records.push({
        address: trader,
        label: "early buyer of " + mint.slice(0, 6) + "... (rank " + (rank + 1) + ")",
        kind: "behavior",
        source: "trade-rank",
        confidence: Math.round(confidence * 100) / 100,
        observedAt: first.at,
        evidence: "trade:" + first.id,
      });
      rank += 1;
    }
  }
  return records;
}

/** Earlier first; equal times by trade id, then trader, in UTF-16 code-unit order (host independent). */
function byTimeThenId(a: TradeLike, b: TradeLike): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1;
  return codeUnitOrder(a.id, b.id) || codeUnitOrder(a.trader ?? "", b.trader ?? "");
}

function codeUnitOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function requireCount(name: string, value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number") throw new TypeError("labelsFromTrades: " + name + " must be a number");
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("labelsFromTrades: " + name + " must be a nonnegative safe integer");
  }
  return value;
}

function requireUnitInterval(name: string, value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number") throw new TypeError("labelsFromTrades: " + name + " must be a number");
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError("labelsFromTrades: " + name + " must be a finite number in [0, 1]");
  }
  return value;
}

function requireText(index: number, field: "id" | "mint" | "trader", value: unknown): void {
  if (typeof value !== "string") {
    throw new TypeError("labelsFromTrades: trades[" + index + "]." + field + " must be a string");
  }
  if (value.trim() === "") throw new RangeError("labelsFromTrades: trades[" + index + "]." + field + " must not be blank");
}

function requireTime(index: number, value: unknown): void {
  if (typeof value !== "number") throw new TypeError("labelsFromTrades: trades[" + index + "].at must be a number");
  if (!Number.isFinite(value)) throw new RangeError("labelsFromTrades: trades[" + index + "].at must be finite");
}
