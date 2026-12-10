import { PAPER_QUOTE_ASSET, referenceDisclosure, type PaperAccount, type PaperOrder, type PaperQuote } from "../../src/index.js";
import { orderFixture } from "./ledger.synthetic.js";

export const simulatorFixture = {
  synthetic: true,
  creatorId: "synthetic-sim-creator",
  openedAtMs: 1000,
  quoteUnits: 12345678901234567890n,
  baseUnits: 100000000000000000000n,
} as const;

export function simulationOrder(seed: number, side: "buy" | "sell" = "buy"): PaperOrder {
  const account: PaperAccount = {
    mode: "paper", id: "paper:account:synthetic-simulator", creatorId: simulatorFixture.creatorId,
    openedAtMs: simulatorFixture.openedAtMs, resetFrom: null,
    quoteAsset: PAPER_QUOTE_ASSET, disclosure: referenceDisclosure(seed),
  };
  return orderFixture(account, side, { side, baseUnits: simulatorFixture.baseUnits });
}

export function simulationQuote(order: PaperOrder, quoteUnits: bigint = simulatorFixture.quoteUnits): PaperQuote {
  return {
    mode: "paper", orderId: order.id, accountId: order.accountId, requestId: order.quoteRequestId,
    baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits,
    allInQuoteUnits: quoteUnits, quotedAtMs: order.createdAtMs + 1,
  };
}
