/**
 * Labels derived from launches.
 *
 * The launch is the one event where a wallet's role is unambiguous: the account that created the
 * mint is the creator. That makes it the cheapest real source of labels Bark has, and it is derived
 * from data the indexer already stores rather than from a heuristic.
 *
 * Confidence is 1: the evidence is the mint itself.
 */

import { creatorLabelEvidence, type CreatorNetwork } from "./gate-creator-label-trust.js";
import { EVIDENCE_THRESHOLD, type LabelRecord } from "./labels.js";

export interface LaunchRecord {
  mint: string;
  /** Symbol when known; used in the label text, never as identity. Null or blank text reads as unknown. */
  symbol?: string;
  /** The wallet that created the mint, base58. */
  creator: string;
  /** Unix seconds when the launch was observed. */
  observedAt: number;
  /**
   * The network the launch was seen on, taken from the indexer's own setup. Give it with
   * `genesisHash`, or give neither. Without them the label names no network and cannot back a
   * verified creator.
   */
  network?: CreatorNetwork;
  /** The genesis hash of `network`, base58. */
  genesisHash?: string;
}

/**
 * One creator label per launch.
 *
 * The label names the token because a creator with thirty launches needs to be distinguishable from
 * one with thirty clones of the same name - the mint in the evidence is what makes it checkable.
 *
 * A launch with a network gets evidence that names it too, and the source `launch-index:<network>`.
 * That source keeps it apart from an older label of the same launch without a network. The store
 * holds both, and `resolve` sees equal texts and reports no conflict.
 *
 * @throws {TypeError} if only one of `network` and `genesisHash` is given, or both come with a mint
 *   that is not valid base58.
 * @throws {RangeError} if the network is not supported or the genesis hash does not fit it.
 */
export function labelsFromLaunches(launches: LaunchRecord[]): LabelRecord[] {
  const records: LabelRecord[] = [];
  for (const launch of launches) {
    if (launch.creator.length === 0 || launch.mint.length === 0) continue;
    // A JSON null or a blank symbol names nothing, so it adds no suffix. Other text stays as given.
    const symbol = "" + (launch.symbol ?? "");
    const suffix = symbol.trim() === "" ? "" : " (" + symbol + ")";
    // A JSON null names no network, like an absent field.
    const network = launch.network ?? null;
    const genesisHash = launch.genesisHash ?? null;
    if ((network === null) !== (genesisHash === null)) {
      throw new TypeError("labelsFromLaunches: network and genesisHash must be given together");
    }
    const bound = network !== null && genesisHash !== null;
    records.push({
      address: launch.creator,
      label: "creator of " + launch.mint.slice(0, 6) + "..." + suffix,
      kind: "creator",
      source: bound ? "launch-index:" + network : "launch-index",
      confidence: 1,
      observedAt: launch.observedAt,
      evidence: bound ? creatorLabelEvidence({ network, genesisHash, mint: launch.mint }) : "mint:" + launch.mint,
    });
  }
  return records;
}

export { EVIDENCE_THRESHOLD };
