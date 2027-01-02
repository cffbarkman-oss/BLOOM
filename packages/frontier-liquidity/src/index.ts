import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";
if (profile !== "test" || flagEnabled("F07")) requireDecision(requireAssumption("DECISION-Q01-FUNDED-LAUNCH").question);

export type { Account, Binding, Checkpoint, Prefix } from "./controller.synthetic.js";
// The root stays free of runtime exports. Import `guardMarketplaceSell` from "@bark/frontier-liquidity/marketplace-sell-guard".
export type {
  AllowedMarketplaceSell, GuardedSell, GuardedSellPreview, MarketplaceSellCheck, MarketplaceSellGuardInput, RefusedMarketplaceSell,
  SellGuardReason, SellLiquidityLabel, SellLiquidityReading, SellMarket, SellPoolFacts,
} from "./marketplace-sell-guard.js";
