import { isDeepStrictEqual } from "node:util";
import {
  PAPER_QUOTE_ASSET, referenceDisclosure, type PaperAccount,
  type PaperOrder, type PaperResult, type SimulatedResultsDisclosure,
} from "./types.js";

/** ASCII C0 controls and DEL; an identifier holding one is refused, never cleaned. */
const ASCII_CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * A paper identifier is `prefix` plus a non-blank opaque tail, stored exactly as given.
 * Surrounding whitespace and control characters are refused rather than trimmed, so two
 * spellings of one identifier can never both pass. An empty or non-string prefix
 * matches nothing (fail closed), since `startsWith("")` accepts every namespace.
 */
export function validId(value: unknown, prefix: string): boolean {
  return typeof prefix === "string" && prefix.length > 0 &&
    typeof value === "string" && value === value.trim() && !ASCII_CONTROL.test(value) &&
    value.startsWith(prefix) && value.slice(prefix.length).trim().length > 0;
}

export function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function validTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Fail closed on forged, non-paper or differently seeded input. Each refusal is a
 * `TypeError`, a forged disclosure seed outside the reference range included.
 */
export function checkContext(value: PaperResult, seed?: number): SimulatedResultsDisclosure {
  const record: unknown = value;
  if (!isRecord(record) || record.mode !== "paper" || !isRecord(record.disclosure)) {
    throw new TypeError("Expected a paper simulation record");
  }
  if (seed !== undefined && !Number.isSafeInteger(seed)) {
    throw new TypeError("Expected a safe-integer paper simulation seed");
  }
  let canonical: SimulatedResultsDisclosure;
  try {
    canonical = referenceDisclosure((seed ?? record.disclosure.seed) as number);
  } catch (cause) {
    throw new TypeError("Expected matching canonical paper disclosure", { cause });
  }
  if (!isDeepStrictEqual(record.disclosure, canonical)) {
    throw new TypeError("Expected matching canonical paper disclosure");
  }
  return canonical;
}

export function checkAccount(account: PaperAccount): SimulatedResultsDisclosure {
  if (!isRecord(account)) throw new TypeError("Invalid paper account");
  const disclosure = checkContext(account);
  if (!validId(account.id, "paper:account:") || !nonempty(account.creatorId) ||
      account.quoteAsset !== PAPER_QUOTE_ASSET || !validTime(account.openedAtMs) ||
      (account.resetFrom !== null && !validId(account.resetFrom, "paper:account:"))) {
    throw new TypeError("Invalid paper account");
  }
  return disclosure;
}

/** The seed is required: without it an order would bind only to its own claimed seed. */
export function checkOrder(order: PaperOrder, seed: number): void {
  if (!isRecord(order)) throw new TypeError("Invalid paper order");
  if (!Number.isSafeInteger(seed)) throw new TypeError("Expected a safe-integer paper simulation seed");
  checkContext(order, seed);
  if (!validId(order.id, "paper:order:") || !validId(order.accountId, "paper:account:") ||
      !nonempty(order.baseAssetId) || order.baseAssetId === PAPER_QUOTE_ASSET ||
      (order.side !== "buy" && order.side !== "sell") ||
      typeof order.baseUnits !== "bigint" || order.baseUnits <= 0n ||
      !nonempty(order.quoteRequestId) || !validTime(order.createdAtMs)) {
    throw new TypeError("Invalid paper order");
  }
}
