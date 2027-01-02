/** Simulation-only paper account records. No custody, signing or live authority. */
export const PAPER_MODE = "paper" as const;
export * from "./types.js";
export * from "./config.js";
export * from "./ledger.js";
export * from "./simulator.js";
export * from "./performance.js";
export * from "./rank.js";
export * from "./records.js";
export * from "./market-fill.js";
export * from "./record-reporting.js";
export * from "./leaderboard.js";
export * from "./slippage.js";
export * from "./trigger-orders.js";
export * from "./hl-order-preview.js";
export {
  comparePaperBridges, PAPER_BRIDGE_NATIVE, PAPER_BRIDGE_OUTCOMES, PAPER_BRIDGE_PROVIDERS, PAPER_BRIDGE_QUOTE_MAX_AGE_MS,
  PaperBridgeError,
} from "./simulated-bridge-choice.js";
export type {
  PaperBridgeAnswer, PaperBridgeAsset, PaperBridgeBalance, PaperBridgeChoice, PaperBridgeComparison, PaperBridgeCosts,
  PaperBridgeDlnResult, PaperBridgeFigure, PaperBridgeHolding, PaperBridgeKnownStatus, PaperBridgeMayanResult,
  PaperBridgeMovement, PaperBridgeNetwork, PaperBridgeOffer, PaperBridgeOfferReason, PaperBridgeOfferStatus,
  PaperBridgeOpening, PaperBridgeOutcome, PaperBridgeProvider, PaperBridgeQuotes, PaperBridgeRefund, PaperBridgeRefusal,
  PaperBridgeRequest, PaperBridgeStatus, PaperBridgeTerms, PaperBridgeTransfer, PaperBridgeTransferId,
  PaperBridgeTransition,
} from "./simulated-bridge-choice.js";
