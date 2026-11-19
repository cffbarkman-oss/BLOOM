/**
 * @bark/indexer - the event contract, implemented once against RPC fixtures.
 *
 * Small on purpose: no persistence, no scheduler, no network. It proves the contract can be
 * produced from real RPC shapes before any infrastructure is chosen.
 */

export * from "./indexer.js";
