import { isProxy } from "node:util/types";

/** One native perpetual limit order. Supply asset and sizeDecimals from the same
 * Hyperliquid testnet meta.universe entry. The caller checks listing and margin. */
export interface HyperliquidTestnetOrderDraft {
  readonly venue: "hyperliquid";
  readonly network: "testnet";
  readonly realFunds: false;
  /** Index in the native perpetual universe. Spot IDs start at 10000. */
  readonly asset: number;
  readonly sizeDecimals: number;
  readonly side: "buy" | "sell";
  /** Plain decimal strings in coins and USDC per coin, respectively. */
  readonly size: string;
  readonly limitPrice: string;
  readonly reduceOnly: boolean;
  readonly timeInForce: "Alo" | "Ioc" | "Gtc";
}

export interface HyperliquidTestnetOrderIntent extends HyperliquidTestnetOrderDraft {
  readonly kind: "perp-limit";
  readonly unsigned: true;
  readonly barkFeeBps: 0n;
}

export type HyperliquidOrderRefusal =
  | "gate-closed" | "network-not-allowed" | "funds-not-allowed"
  | "invalid-order" | "invalid-size" | "invalid-price";

export class HyperliquidOrderRefused extends Error {
  constructor(readonly reason: HyperliquidOrderRefusal) {
    super(reason);
    this.name = "HyperliquidOrderRefused";
  }
}

const fields = [
  "venue", "network", "realFunds", "asset", "sizeDecimals",
  "side", "size", "limitPrice", "reduceOnly", "timeInForce",
] as const satisfies readonly (keyof HyperliquidTestnetOrderDraft)[];

// Require plain data. Reject extra instructions, including hidden fields and symbols.
function hasExactFields(value: unknown): boolean {
  if (typeof value !== "object" || value === null || isProxy(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  if (Reflect.ownKeys(value).length !== fields.length) return false;
  return fields.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable && Object.hasOwn(descriptor, "value");
  });
}

// Match the preview's decimal bounds. Keep every significant digit as text.
// Native perps share six decimal places between price and size.
const PERP_DECIMALS = 6;

function positiveDecimal(value: string, places: number, reason: "invalid-size" | "invalid-price"): string {
  const match = typeof value === "string" && value.length <= 40
    ? /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/.exec(value) : null;
  if (!match) throw new HyperliquidOrderRefused(reason);
  const whole = match[1], fraction = (match[2] ?? "").replace(/0+$/, "");
  const significant = (whole + fraction).replace(/^0+/, "");
  // Only fractional prices have a five-significant-figure limit.
  if (!significant || fraction.length > places ||
      (reason === "invalid-price" && fraction.length > 0 && significant.length > 5)) {
    throw new HyperliquidOrderRefused(reason);
  }
  return fraction ? whole + "." + fraction : whole;
}

/**
 * The host supplies its Hyperliquid testnet switch separately on every call.
 * The Solana cluster guard grants no authority here. No signer or transport is involved.
 */
export function buildHyperliquidTestnetOrder(
  testnetEnabled: boolean, draft: HyperliquidTestnetOrderDraft,
): HyperliquidTestnetOrderIntent {
  if (testnetEnabled !== true) throw new HyperliquidOrderRefused("gate-closed");
  if (!hasExactFields(draft)) throw new HyperliquidOrderRefused("invalid-order");
  const { venue, network, realFunds, asset, sizeDecimals, side, size, limitPrice, reduceOnly, timeInForce } = draft;
  if (venue !== "hyperliquid" || network !== "testnet") throw new HyperliquidOrderRefused("network-not-allowed");
  if (realFunds !== false) throw new HyperliquidOrderRefused("funds-not-allowed");
  if (!Number.isSafeInteger(asset) || asset < 0 || asset >= 10_000 ||
      !Number.isSafeInteger(sizeDecimals) || sizeDecimals < 0 || sizeDecimals > PERP_DECIMALS ||
      (side !== "buy" && side !== "sell") || typeof reduceOnly !== "boolean" ||
      (timeInForce !== "Alo" && timeInForce !== "Ioc" && timeInForce !== "Gtc")) {
    throw new HyperliquidOrderRefused("invalid-order");
  }

  return Object.freeze({
    kind: "perp-limit", unsigned: true, venue, network, realFunds, asset, sizeDecimals, side,
    size: positiveDecimal(size, sizeDecimals, "invalid-size"),
    limitPrice: positiveDecimal(limitPrice, PERP_DECIMALS - sizeDecimals, "invalid-price"),
    reduceOnly, timeInForce, barkFeeBps: 0n,
  });
}
