/**
 * @bark/telemetry - the numbers users feel.
 *
 * Three of the six latency questions in F42 cannot be answered from outside: tap to signature,
 * submission to confirmation, and indexer lag. They can only be measured from inside a running
 * order, which is what this package exists to make routine.
 */

export * from "./spans.js";
export * from "./percentiles.js";
export * from "./histogram.js";
export * from "./operation-latency.js";
export * from "./logger.js";
export { redactLogFields, redactLogUrl, type RedactedLogValue } from "./gate-log-redaction.js";
export * from "./observability.js";
export * from "./product-events.js";
export {
  MARKETPLACE_STATUSES, marketplaceEventData, type MarketplaceEventData, type MarketplaceStatus,
} from "./private-product-event-fields.js";
export * from "./product-analytics.js";
export * from "./product-metrics.js";
export * from "./alpha-metrics.js";
export * from "./product-sinks.js";
export * from "./sliding-rate.js";
export * from "./slo-snapshot.js";
