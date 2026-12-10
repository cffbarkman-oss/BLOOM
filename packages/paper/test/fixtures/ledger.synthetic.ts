import type { PaperAccount, PaperFill, PaperOrder } from "../../src/index.js";

export const ledgerFixture = {
  synthetic: true,
  creatorId: "synthetic-creator",
  seed: 42,
  openedAtMs: 1000,
  baseAssetId: "synthetic-base",
  foundingAllocationUnits: 1_000_000n,
} as const;

export function orderFixture(account: PaperAccount, suffix = "buy", overrides: Partial<PaperOrder> = {}): PaperOrder {
  return {
    id: `paper:order:${suffix}`, mode: "paper", disclosure: account.disclosure,
    accountId: account.id, baseAssetId: ledgerFixture.baseAssetId,
    side: "buy", baseUnits: 10n, quoteRequestId: `synthetic-quote-${suffix}`, createdAtMs: 1100,
    ...overrides,
  };
}

export function fillFixture(order: PaperOrder, overrides: Partial<PaperFill> = {}): PaperFill {
  return {
    id: `paper:fill:${order.id}`, mode: "paper", disclosure: order.disclosure,
    accountId: order.accountId, orderId: order.id,
    baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits,
    quoteUnits: 123n, quoteRequestId: order.quoteRequestId,
    filledAtMs: order.createdAtMs + order.disclosure.latencyModel.delayMs,
    ...overrides,
  };
}
