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
  /** How many traders per mint get a label. Default 10. */
  earlyBuyers?: number;
  /** Confidence of the first buyer; later ranks decay to a floor. Default 0.9. */
  firstConfidence?: number;
  /** Floor confidence for the last ranked buyer. Default 0.5. */
  lastConfidence?: number;
}

/**
 * Labels the earliest distinct buyers of each mint.
 *
 * First explicit buy per trader, ordered by time then trade id, so the same stream always produces the
 * same ranks - a label set that shuffles between runs is a label set nobody can cite.
 */
export function labelsFromTrades(trades: TradeLike[], options: BehaviourOptions = {}): LabelRecord[] {
  const limit = options.earlyBuyers ?? 10;
  const firstConfidence = options.firstConfidence ?? 0.9;
  const lastConfidence = options.lastConfidence ?? 0.5;

  const byMint = new Map<string, TradeLike[]>();
  for (const trade of trades) {
    if (trade.side !== "buy" || trade.trader === undefined) continue;
    const bucket = byMint.get(trade.mint);
    if (bucket === undefined) byMint.set(trade.mint, [trade]);
    else bucket.push(trade);
  }

  const records: LabelRecord[] = [];
  for (const [mint, mintTrades] of byMint) {
    const ordered = [...mintTrades].sort((a, b) => (a.at === b.at ? a.id.localeCompare(b.id) : a.at - b.at));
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
