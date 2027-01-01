/**
 * @bark/indexer - the event contract, implemented once against RPC fixtures.
 *
 * Small on purpose: persistence only through a store the host injects (the resumable checkpoint), and
 * network only through read ports the host injects (the live devnet feeds, for one market or for many, and
 * the live clock that dates what they have confirmed).
 * It proves the contract can be produced from real RPC shapes before any infrastructure is chosen.
 */

export * from "./indexer.js";
export * from "./checkpoint.js";
export * from "./checkpoint-file.js";
export * from "./recovery-report.js";
export * from "./checkpoint-gap-audit.js";
export * from "./indexer-live-devnet.js";
export * from "./indexer-multi-market-feed.js";
export * from "./live-clock.js";
export * from "./replay-gap-dedupe.js";
