/**
 * @bark/labels - labels that carry their own justification.
 *
 * The structural rule is that a label without a source is rejected, and a high-confidence label
 * without evidence is rejected too. That is what separates a badge from a rumour.
 */

export * from "./labels.js";
export * from "./store.js";
export * from "./from-launches.js";
export * from "./from-trades.js";
export * from "./arkham.js";
export * from "./entity-merge.js";
export type {
  LabelProvenance,
  LabelStanding,
  ProvenanceClaim,
  ProvenanceConflict,
  ProvenanceConflictReason,
  ProvenancedLabel,
  WalletProvenance,
} from "./merge-conflicting-provenance.js";
export * from "./gate-creator-label-trust.js";
