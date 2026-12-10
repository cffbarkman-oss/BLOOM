/**
 * @bark/orderentry - the guard rail between a prepared order and a signature.
 *
 * Freshness, cost preview and the rule that an expired quote cannot be signed. Everything after
 * submission is @bark/execution's job.
 */

export * from "./entry.js";
