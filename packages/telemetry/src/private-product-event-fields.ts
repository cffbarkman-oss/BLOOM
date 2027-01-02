/**
 * The `marketplace` part of a product event: what may be kept, and nothing else.
 *
 * It is an allowlist. Only the names below are ever looked up. An unknown field, a wallet, a balance or
 * a message is not read, copied or counted, however deep it is. No getter, proxy trap or toJSON runs.
 */
import { isProxy } from "node:util/types";

/** How well the marketplace data was known when the event happened. The live launch feed uses the same words. */
export const MARKETPLACE_STATUSES = Object.freeze(["live", "partial", "stale", "unknown", "unavailable"] as const);
export type MarketplaceStatus = typeof MARKETPLACE_STATUSES[number];

export interface MarketplaceEventData {
  readonly status: MarketplaceStatus;
  /** Listings on the page, and listings that matched the search. Null means not known, and is never written as zero. */
  readonly counts: { readonly shown: number | null; readonly matching: number | null };
}

/** An own enumerable data field. Everything else, such as a getter or a proxy, reads as undefined and does not run. */
export function ownField(input: unknown, name: string): unknown {
  if (typeof input !== "object" || input === null || isProxy(input)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(input, name);
  return descriptor?.enumerable && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

/**
 * Copies the allowed fields. What is missing or cannot be read becomes unknown:
 *
 * - A status outside the list is "unknown".
 * - A count that is not a whole number from zero up is null.
 * - Zero is null when the status is "unknown" or "unavailable", because a read that failed also looks like zero.
 * - "live" with an unknown count becomes "partial".
 */
export function marketplaceEventData(input: unknown): MarketplaceEventData {
  const claimed = ownField(input, "status");
  const status = MARKETPLACE_STATUSES.find(known => known === claimed) ?? "unknown";
  const wasRead = status !== "unknown" && status !== "unavailable";
  const source = ownField(input, "counts");
  const count = (name: keyof MarketplaceEventData["counts"]): number | null => {
    const value = ownField(source, name);
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) return null;
    return value > 0 || wasRead ? value : null;
  };
  const counts = Object.freeze({ shown: count("shown"), matching: count("matching") });
  const gap = counts.shown === null || counts.matching === null;
  return Object.freeze({ status: status === "live" && gap ? "partial" : status, counts });
}

/** Accepts only the exact form that `marketplaceEventData` returns. A stored record that holds more, or claims more, is null. */
export function storedMarketplaceEventData(input: unknown): MarketplaceEventData | null {
  const data = marketplaceEventData(input);
  const counts = ownField(input, "counts");
  // An equal field proves that its parent is an object and not a proxy, so its keys can be listed.
  return ownField(input, "status") === data.status &&
    ownField(counts, "shown") === data.counts.shown && ownField(counts, "matching") === data.counts.matching &&
    Reflect.ownKeys(input as object).length === 2 && Reflect.ownKeys(counts as object).length === 2 ? data : null;
}
