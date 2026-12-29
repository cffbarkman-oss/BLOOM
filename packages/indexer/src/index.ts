/**
 * @bark/indexer - the event contract, implemented once against RPC fixtures.
 *
 * Small on purpose: no scheduler, no network, and persistence only through a store the host
 * injects (the resumable checkpoint). It proves the contract can be produced from real RPC shapes
 * before any infrastructure is chosen.
 */

export * from "./indexer.js";
export * from "./checkpoint.js";
export * from "./checkpoint-file.js";
export * from "./recovery-report.js";
export * from "./checkpoint-gap-audit.js";
