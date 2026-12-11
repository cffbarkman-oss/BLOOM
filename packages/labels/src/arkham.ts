import type { LabelKind, LabelRecord } from "./labels.js";

/**
 * An adapter from Bark label records to Arkham's published data model.
 *
 * Arkham's API guide describes addresses, entities, labels and tags. Bark's records carry a kind and a
 * source; the mapping from kind to tag is INFERRED - the guide names the fields but not their enum -
 * so it is kept in one table that a reader can audit and change.
 *
 * Nothing is dropped silently: every Bark label becomes an entry, and duplicates of the same
 * (label, tag) pair on one address merge by keeping the highest confidence and listing the sources.
 */

export type ArkhamTag =
  | "exchange"
  | "creator"
  | "fund"
  | "bot"
  | "team"
  | "person"
  | "contract"
  | "behavioral";

export const KIND_TO_TAG: Record<LabelKind, ArkhamTag> = {
  exchange: "exchange",
  creator: "creator",
  fund: "fund",
  bot: "bot",
  team: "team",
  personal: "person",
  contract: "contract",
  behavior: "behavioral",
};

export interface ArkhamLabelEntry {
  label: string;
  tag: ArkhamTag;
  confidence: number;
  sources: string[];
}

export interface ArkhamEntityRecord {
  address: string;
  labels: ArkhamLabelEntry[];
}

export function toArkhamRecords(records: LabelRecord[]): ArkhamEntityRecord[] {
  const byAddress = new Map<string, Map<string, ArkhamLabelEntry>>();
  for (const record of records) {
    const tag = KIND_TO_TAG[record.kind];
    if (tag === undefined) throw new Error("no Arkham tag for label kind " + record.kind);
    const key = record.address;
    const labels = byAddress.get(key) ?? new Map<string, ArkhamLabelEntry>();
    byAddress.set(key, labels);
    const pair = record.label + "|" + tag;
    const existing = labels.get(pair);
    if (existing === undefined) {
      labels.set(pair, { label: record.label, tag, confidence: record.confidence, sources: [record.source] });
    } else {
      labels.set(pair, {
        label: existing.label,
        tag: existing.tag,
        confidence: Math.max(existing.confidence, record.confidence),
        sources: [...new Set([...existing.sources, record.source])].sort(),
      });
    }
  }
  return [...byAddress.entries()]
    .map(([address, labels]) => ({
      address,
      labels: [...labels.values()].sort((a, b) => b.confidence - a.confidence || a.label.localeCompare(b.label)),
    }))
    .sort((a, b) => a.address.localeCompare(b.address));
}
