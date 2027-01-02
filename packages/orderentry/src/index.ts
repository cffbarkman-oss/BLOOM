/**
 * @bark/orderentry - the guard rail between a prepared order and a signature.
 *
 * Freshness, cost preview and the rule that an expired quote cannot be signed. Everything after
 * submission is @bark/execution's job. Only the marketplace order session follows its one order to the
 * final result. The all-in fee preview itemises every cost with Bark's fee fixed at 0 bps. The Hyperliquid
 * order preview is for testnet only. It is text and numbers to show, and nothing here signs or sends it.
 */

export * from "./entry.js";
export * from "./fee-preview.js";
export * from "./hyperliquid-order-preview.js";
export * from "./marketplace-order-session.js";
