/**
 * @bark/pnl - FIFO cost basis from fills, in integer quote units.
 *
 * PnL from balance deltas rather than a provider's number, because a provider computes against its
 * own fee assumptions and the difference is unauditable.
 */

export * from "./pnl.js";
export * from "./fills.js";
export * from "./leaderboard.js";
export * from "./card.js";
// Separate reporting-only analytics; the legacy FIFO paths are unchanged.
export * from "./reporting-cost.js";
export * from "./xirr.js";
export * from "./fee-breakdown.js";
export * from "./period.js";
