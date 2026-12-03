import { isDeepStrictEqual } from "node:util";
import {
  PAPER_QUOTE_ASSET, referenceDisclosure, type PaperAccount,
  type PaperOrder, type PaperResult, type SimulatedResultsDisclosure,
} from "./types.js";

export function validId(value: unknown, prefix: string): boolean {
  return typeof value === "string" && value.startsWith(prefix) && value.slice(prefix.length).trim().length > 0;
}

export function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function validTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Fail closed on forged, non-paper or differently seeded input. */
export function checkContext(value: PaperResult, seed?: number): SimulatedResultsDisclosure {
  if (value == null || value.mode !== "paper" || value.disclosure == null) {
    throw new TypeError("Expected a paper simulation record");
  }
  const canonical = referenceDisclosure(seed ?? value.disclosure.seed);
  if (!isDeepStrictEqual(value.disclosure, canonical)) {
    throw new TypeError("Expected matching canonical paper disclosure");
  }
  return canonical;
}

export function checkAccount(account: PaperAccount): SimulatedResultsDisclosure {
  const disclosure = checkContext(account);
  if (!validId(account.id, "paper:account:") || !nonempty(account.creatorId) ||
      account.quoteAsset !== PAPER_QUOTE_ASSET || !validTime(account.openedAtMs) ||
      (account.resetFrom !== null && !validId(account.resetFrom, "paper:account:"))) {
    throw new TypeError("Invalid paper account");
  }
  return disclosure;
}

export function checkOrder(order: PaperOrder, seed: number): void {
  checkContext(order, seed);
  if (!validId(order.id, "paper:order:") || !validId(order.accountId, "paper:account:") ||
      !nonempty(order.baseAssetId) || order.baseAssetId === PAPER_QUOTE_ASSET ||
      (order.side !== "buy" && order.side !== "sell") ||
      typeof order.baseUnits !== "bigint" || order.baseUnits <= 0n ||
      !nonempty(order.quoteRequestId) || !validTime(order.createdAtMs)) {
    throw new TypeError("Invalid paper order");
  }
}
