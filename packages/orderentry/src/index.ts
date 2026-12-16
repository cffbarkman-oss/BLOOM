/**
 * @bark/orderentry - the guard rail between a prepared order and a signature.
 *
 * Freshness, cost preview and the rule that an expired quote cannot be signed. Everything after
 * submission is @bark/execution's job. The all-in fee preview itemises every cost with Bark's fee
 * fixed at 0 bps.
 */

export * from "./entry.js";
export * from "./fee-preview.js";
