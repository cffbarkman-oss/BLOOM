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
 *
 * Inputs fail fast. A malformed list, record or field throws (TypeError for a wrong type, RangeError
 * for a wrong value) rather than producing an entry. A NaN confidence would poison the merge; a
 * padded address would split one wallet in two; a kind known only to `Object.prototype`
 * (`toString`, `constructor`) would come back with a function as its tag.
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

/**
 * Groups Bark label records by address into Arkham entity records.
 *
 * Output order depends only on the data: addresses ascending; each address's labels by confidence
 * descending, then label, then tag; sources ascending. Strings compare by UTF-16 code unit, never
 * `localeCompare`, whose collation differs between ICU builds and locales, so the same records give
 * the same export on every host and in every input order.
 *
 * Each record must be an object with `address`, `label` and `source` as non-blank strings
 * without leading or trailing whitespace (the merge compares them exactly, so a padded
 * copy would split one wallet or one label in two), a `kind` that is an own key
 * of {@link KIND_TO_TAG}, and a `confidence` that is a finite number in [0, 1].
 * Each field is read once; only the checked copy is merged. Arkham's model has
 * no `observedAt` or `evidence`, so they are not read here (`validateLabel` covers them).
 *
 * @throws {TypeError} if `records` is not an array or has a hole, an element is not an object, or a
 *   field has the wrong type.
 * @throws {RangeError} if a string field is blank or padded, `kind` has no Arkham tag, or `confidence`
 *   is not finite or lies outside [0, 1].
 */
export function toArkhamRecords(records: LabelRecord[]): ArkhamEntityRecord[] {
  if (!Array.isArray(records)) throw new TypeError("toArkhamRecords: records must be an array");
  const byAddress = new Map<string, Map<string, ArkhamLabelEntry>>();
  for (let index = 0; index < records.length; index += 1) {
    const record = checkedRecord(records, index);
    const labels = byAddress.get(record.address) ?? new Map<string, ArkhamLabelEntry>();
    byAddress.set(record.address, labels);
    // No tag contains "|", so the last "|" splits label from tag and distinct pairs never share a key.
    const pair = record.label + "|" + record.tag;
    const existing = labels.get(pair);
    if (existing === undefined) {
      labels.set(pair, { label: record.label, tag: record.tag, confidence: record.confidence, sources: [record.source] });
    } else {
      labels.set(pair, {
        label: existing.label,
        tag: existing.tag,
        confidence: Math.max(existing.confidence, record.confidence),
        sources: [...new Set([...existing.sources, record.source])].sort(codeUnitOrder),
      });
    }
  }
  return [...byAddress.entries()]
    .map(([address, labels]) => ({
      address,
      // (label, tag) is unique per address, so this order is total and input order cannot show through.
      labels: [...labels.values()].sort(
        (a, b) => b.confidence - a.confidence || codeUnitOrder(a.label, b.label) || codeUnitOrder(a.tag, b.tag),
      ),
    }))
    .sort((a, b) => codeUnitOrder(a.address, b.address));
}

/** One input record after its checks: the fields the Arkham model uses, each read exactly once. */
interface CheckedLabel {
  address: string;
  label: string;
  tag: ArkhamTag;
  source: string;
  confidence: number;
}

function checkedRecord(records: readonly unknown[], index: number): CheckedLabel {
  // A hole is a missing record, not an empty one; `Object.hasOwn` also ignores indices inherited from Array.prototype.
  if (!Object.hasOwn(records, index)) {
    throw new TypeError("toArkhamRecords: records[" + index + "] is a hole; sparse arrays are refused");
  }
  const record: unknown = records[index];
  if (typeof record !== "object" || record === null) {
    throw new TypeError("toArkhamRecords: records[" + index + "] must be an object");
  }
  const fields = record as Partial<Record<keyof LabelRecord, unknown>>;
  const address = requireText(index, "address", fields.address);
  const label = requireText(index, "label", fields.label);
  const tag = requireTag(index, fields.kind);
  const source = requireText(index, "source", fields.source);
  const confidence = requireConfidence(index, fields.confidence);
  return { address, label, tag, source, confidence };
}

function requireText(index: number, field: "address" | "label" | "source", value: unknown): string {
  const name = "toArkhamRecords: records[" + index + "]." + field;
  if (typeof value !== "string") throw new TypeError(name + " must be a string");
  const trimmed = value.trim();
  if (trimmed === "") throw new RangeError(name + " must not be blank");
  if (trimmed !== value) throw new RangeError(name + " must not have leading or trailing whitespace");
  return value;
}

function requireTag(index: number, kind: unknown): ArkhamTag {
  if (typeof kind !== "string") throw new TypeError("toArkhamRecords: records[" + index + "].kind must be a string");
  // An own-key check: `KIND_TO_TAG["toString"]` is Object.prototype.toString, not a missing tag.
  if (!Object.hasOwn(KIND_TO_TAG, kind)) {
    throw new RangeError('toArkhamRecords: no Arkham tag for label kind "' + kind + '" at records[' + index + "]");
  }
  return KIND_TO_TAG[kind as LabelKind];
}

function requireConfidence(index: number, value: unknown): number {
  const name = "toArkhamRecords: records[" + index + "].confidence";
  if (typeof value !== "number") throw new TypeError(name + " must be a number");
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(name + " must be a finite number in [0, 1]");
  return value;
}

/** UTF-16 code-unit order, the same on every host; `localeCompare` follows the runtime's ICU data and locale. */
function codeUnitOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
