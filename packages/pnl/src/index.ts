/**
 * @bark/pnl - FIFO cost basis from fills, in integer quote units.
 *
 * PnL from balance deltas rather than a provider's number, because a provider computes against its
 * own fee assumptions and the difference is unauditable.
 */

export {
  IncrementalFifo, PnlError, computePosition, portfolio, valuePosition,
  type Fill, type Lot, type Portfolio, type Position, type Valuation,
} from "./pnl.js";
export * from "./fills.js";
export * from "./leaderboard.js";
export * from "./card.js";
// Separate reporting-only analytics.
export * from "./reporting-cost.js";
export * from "./xirr.js";
export * from "./fee-breakdown.js";
export * from "./period.js";
// The snapshot's input and output name the drawdown types, and its callers catch DrawdownInputError.
export * from "./drawdown.js";
export * from "./portfolio-summary.js";
// Read-only views of Hyperliquid perpetuals, with the figures of the venue instead of the FIFO records.
export {
  hyperliquidPositionsView,
  type HyperliquidFigure, type HyperliquidLeverageFigure, type HyperliquidMarkFigure, type HyperliquidMarkProblem,
  type HyperliquidPositionMark, type HyperliquidPositionView, type HyperliquidPositionsSnapshot,
  type HyperliquidPositionsView, type HyperliquidTimeProblem,
} from "./hyperliquid-positions.js";
export type { HyperliquidPositionFunding, HyperliquidPositionFundingProblem } from "./hl-position-funding.js";
export {
  hyperliquidAccountHistory,
  type HyperliquidAccountHistory, type HyperliquidAccountHistoryOptions, type HyperliquidAccountReader,
  type HyperliquidAccountRequest, type HyperliquidCoinResult, type HyperliquidFill, type HyperliquidFundingPayment,
  type HyperliquidHistoryPart, type HyperliquidHistoryProblem, type HyperliquidHistoryTotal, type HyperliquidOpenOrder,
} from "./hl-fills-funding.js";
export * from "./hl-live-account-portfolio.js";
