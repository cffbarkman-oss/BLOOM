import { isProxy } from "node:util/types";

/** Actual marketplace amounts, in base units. A buy spends quote and receives tokens.
 * A sell spends tokens and receives quote. Neither leg includes network charges. */
interface TradeDetails {
  readonly cluster: "devnet";
  readonly signature: string;
  readonly slot: number;
  readonly side: "buy" | "sell";
  readonly tokenMint: string;
  readonly quoteMint: string;
  readonly tokenUnits: bigint;
  readonly quoteUnits: bigint;
  readonly barkFeeUnits: 0n;
}

export interface DevnetTradeReceipt extends TradeDetails {
  readonly barkFeeBps: 0;
}

export interface DevnetTradeEvidence {
  /** The exact arguments the host supplied to confirmDevnetSend. */
  readonly cluster: "devnet";
  readonly signature: string;
  readonly confirmation:
    | { readonly outcome: "confirmed" | "failed"; readonly slot: number; readonly retry: false }
    | { readonly outcome: "unknown"; readonly retry: false; readonly message?: string }
    | null;
  /** Independently observed execution amounts. A quote cannot establish a fill. */
  readonly fill: (TradeDetails & { readonly status: "confirmed"; readonly barkFeeBps: 0 | 0n }) | null;
}

export type DevnetTradeReceiptResult =
  | { readonly status: "recorded"; readonly receipt: DevnetTradeReceipt }
  | { readonly status: "unknown" | "failed" }
  | { readonly status: "refused"; readonly reason: "not-devnet" | "invalid-confirmation" |
      "invalid-fill" | "fill-mismatch" | "invalid-bark-fee" };

// Read only own data properties. Never consult a getter or proxy.
function hasFields(value: unknown, names: readonly string[], match: "exact" | "subset" = "exact"): boolean {
  if (value === null || typeof value !== "object" || isProxy(value) || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  if (match === "exact" && Reflect.ownKeys(value).length !== names.length) return false;
  return names.every(name => {
    const field = Object.getOwnPropertyDescriptor(value, name);
    return field?.enumerable === true && Object.hasOwn(field, "value");
  });
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

// Check decoded width without accepting an all-zero placeholder. Each leading '1' adds a zero byte.
function validId(text: string, width: 32 | 64): boolean {
  if (typeof text !== "string" || text.length < width || text.length > (width === 32 ? 44 : 88)) return false;
  let zeros = 0;
  const magnitude: number[] = [];
  for (const character of text) {
    let carry = BASE58.indexOf(character);
    if (carry < 0) return false;
    if (magnitude.length === 0 && carry === 0) { zeros++; continue; }
    for (let i = 0; i < magnitude.length; i++) {
      carry += magnitude[i] * 58;
      magnitude[i] = carry & 255;
      carry >>= 8;
    }
    if (carry > 0) magnitude.push(carry);
  }
  return magnitude.length > 0 && zeros + magnitude.length === width;
}

function positiveUnits(value: bigint): boolean {
  return typeof value === "bigint" && value > 0n && value < (1n << 64n);
}

/**
 * The host verifies genesis and supplies the confirmation for this submission.
 * The fill and confirmation must identify the same transaction.
 * No ledger append, retry or inference from a successful send.
 */
export function recordDevnetTradeReceipt(evidence: DevnetTradeEvidence): DevnetTradeReceiptResult {
  if (!hasFields(evidence, ["cluster", "signature", "confirmation", "fill"])) {
    return { status: "refused", reason: "invalid-confirmation" };
  }
  const { cluster, signature, confirmation, fill } = evidence;
  if (cluster !== "devnet") return { status: "refused", reason: "not-devnet" };
  // A stale slot or ancillary message cannot resolve an unknown outcome.
  if (confirmation === null || (hasFields(confirmation, ["outcome"], "subset") && confirmation.outcome === "unknown")) {
    return { status: "unknown" };
  }
  if (!hasFields(confirmation, ["outcome", "slot", "retry"]) || confirmation.retry !== false ||
      (confirmation.outcome !== "confirmed" && confirmation.outcome !== "failed") ||
      !Number.isSafeInteger(confirmation.slot) || confirmation.slot < 0 || !validId(signature, 64)) {
    return { status: "refused", reason: "invalid-confirmation" };
  }
  if (confirmation.outcome === "failed") return { status: "failed" };

  if (!fill || !hasFields(fill, ["status", "cluster", "signature", "slot", "side", "tokenMint",
    "quoteMint", "tokenUnits", "quoteUnits", "barkFeeBps", "barkFeeUnits"]) || fill.status !== "confirmed") {
    return { status: "refused", reason: "invalid-fill" };
  }
  if (fill.cluster !== "devnet") return { status: "refused", reason: "not-devnet" };
  const { slot } = confirmation;
  if (fill.signature !== signature || fill.slot !== slot) return { status: "refused", reason: "fill-mismatch" };
  const { side, tokenMint, quoteMint, tokenUnits, quoteUnits, barkFeeBps, barkFeeUnits } = fill;
  if ((!Object.is(barkFeeBps, 0) && barkFeeBps !== 0n) || barkFeeUnits !== 0n) {
    return { status: "refused", reason: "invalid-bark-fee" };
  }
  if ((side !== "buy" && side !== "sell") || !validId(tokenMint, 32) || !validId(quoteMint, 32) ||
      tokenMint === quoteMint || !positiveUnits(tokenUnits) || !positiveUnits(quoteUnits)) {
    return { status: "refused", reason: "invalid-fill" };
  }
  const receipt = Object.freeze({
    cluster, signature, slot, side, tokenMint, quoteMint, tokenUnits, quoteUnits, barkFeeBps: 0, barkFeeUnits,
  });
  return { status: "recorded", receipt };
}
