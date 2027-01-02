/**
 * @bark/launch - launch configuration, fee schedules and fee splitting.
 *
 * The research map (docs/research/bark-map.md, F25/F26/F30) established what competitors
 * expose and what they charge. This package is the part of that research that should be
 * code rather than prose: bounds that reject unsafe configurations, a decaying schedule
 * that makes sniping unprofitable without an allowlist, and an exact fee split.
 */

export * from "./config.js";
export * from "./reserved.js";
export * from "./migration.js";
export * from "./claims.js";
export * from "./launch-claim-readiness-view.js";
export * from "./market-sell-ticket.js";
export * from "./routes.js";
export * from "./risk.js";
export * from "./fee-schedule.js";
export * from "./fees.js";
