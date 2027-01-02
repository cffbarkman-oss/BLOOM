/**
 * @bark/stream - the indexer event contract.
 *
 * Identity, ordering, deduplication, validation and the bridge into the chart. Everything a
 * persistence layer needs to be idempotent and replayable, and everything a debugger needs to trace
 * a bad number back to one program and one transaction.
 */

export * from "./events.js";
export * from "./trades.js";
export * from "./benchmark.js";
export * from "./backfill.js";
export * from "./backfill-progress.js";
export * from "./backfill-run.js";
export * from "./replay-merge.js";
export * from "./gaps.js";
export * from "./rollback.js";
export * from "./commitment.js";
export * from "./stream-live-tape.js";
export {
  ageLiveTapeFreshness, liveTapeLabels, type LiveTapeFreshness, type LiveTapeLabel, type LiveTapeRowLabel,
} from "./stream-tape-freshness-label.js";
export * from "./marketplace-fill-tape.js";
