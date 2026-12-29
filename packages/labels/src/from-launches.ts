/**
 * Labels derived from launches.
 *
 * The launch is the one event where a wallet's role is unambiguous: the account that created the
 * mint is the creator. That makes it the cheapest real source of labels Bark has, and it is derived
 * from data the indexer already stores rather than from a heuristic.
 *
 * Confidence is 1: the evidence is the mint itself.
 */

import { EVIDENCE_THRESHOLD, type LabelRecord } from "./labels.js";

export interface LaunchRecord {
  mint: string;
  /** Symbol when known; used in the label text, never as identity. Null or blank text reads as unknown. */
  symbol?: string;
  /** The wallet that created the mint, base58. */
  creator: string;
  /** Unix seconds when the launch was observed. */
  observedAt: number;
}

/**
 * One creator label per launch.
 *
 * The label names the token because a creator with thirty launches needs to be distinguishable from
 * one with thirty clones of the same name - the mint in the evidence is what makes it checkable.
 */
export function labelsFromLaunches(launches: LaunchRecord[]): LabelRecord[] {
  const records: LabelRecord[] = [];
  for (const launch of launches) {
    if (launch.creator.length === 0 || launch.mint.length === 0) continue;
    // A JSON null or a blank symbol names nothing, so it adds no suffix. Other text stays as given.
    const symbol = "" + (launch.symbol ?? "");
    const suffix = symbol.trim() === "" ? "" : " (" + symbol + ")";
    records.push({
      address: launch.creator,
      label: "creator of " + launch.mint.slice(0, 6) + "..." + suffix,
      kind: "creator",
      source: "launch-index",
      confidence: 1,
      observedAt: launch.observedAt,
      evidence: "mint:" + launch.mint,
    });
  }
  return records;
}

export { EVIDENCE_THRESHOLD };
