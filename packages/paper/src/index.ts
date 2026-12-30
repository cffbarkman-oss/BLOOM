/** Simulation-only paper account records. No custody, signing or live authority. */
export const PAPER_MODE = "paper" as const;
export * from "./types.js";
export * from "./config.js";
export * from "./ledger.js";
export * from "./simulator.js";
export * from "./performance.js";
export * from "./rank.js";
export * from "./records.js";
export * from "./record-reporting.js";
export * from "./leaderboard.js";
export * from "./slippage.js";
export * from "./trigger-orders.js";
export * from "./hl-order-preview.js";
