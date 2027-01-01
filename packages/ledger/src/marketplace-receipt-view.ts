import { isProxy } from "node:util/types";
import {
  recordDevnetTradeReceipt, type DevnetTradeEvidence, type DevnetTradeReceipt,
} from "./devnet-trade-receipt.js";

/** Expected terms from the submitted order, independent of the receipt lookup. */
export interface MarketplaceReceiptRequest extends Pick<DevnetTradeReceipt,
  "cluster" | "signature" | "side" | "tokenMint" | "quoteMint"> {
  readonly requestId: string;
}

/** The host keeps the request ID and reported rate alongside the ledger receipt. */
export interface MarketplaceReceiptRecord extends Omit<DevnetTradeEvidence, "fill"> {
  readonly requestId: string;
  readonly receipt: DevnetTradeReceipt | null;
  /** Whole basis points as reported for this trade. Never derived from the two legs. */
  readonly venueFeeBps?: number | null;
}

type Amounts = Pick<DevnetTradeReceipt, "cluster" | "side" | "slot" | "tokenMint" | "quoteMint" |
  "tokenUnits" | "quoteUnits" | "barkFeeBps" | "barkFeeUnits"> & {
  readonly venueFeeBps: number | "unknown";
};

const noAmounts = {
  side: "unknown", tokenUnits: "unknown", quoteUnits: "unknown", venueFeeBps: "unknown",
} as const;

/** With a receipt, finality is the weaker commitment. Otherwise it describes only the transaction. */
export type MarketplaceReceiptView =
  | (Amounts & (
    | { readonly status: "filled"; readonly receiptState: "settled"; readonly finality: "finalized" }
    | { readonly status: "awaiting-finality"; readonly receiptState: "awaiting-finality"; readonly finality: "confirmed" }
  ))
  | (typeof noAmounts & (
    | { readonly status: "missing-receipt"; readonly finality: "confirmed" | "finalized" }
    | { readonly status: "failed"; readonly finality: "finalized" }
    | { readonly status: "failed-awaiting-finality"; readonly finality: "confirmed" }
    | { readonly status: "unknown" | "refused"; readonly finality: "unknown" }
  ));

const refused = Object.freeze({ ...noAmounts, status: "refused", finality: "unknown" } as const);
const unknown = Object.freeze({ ...noAmounts, status: "unknown", finality: "unknown" } as const);

/** Only the named own data fields may supply evidence. Never invoke caller code. */
function snapshot<T extends object>(input: T, required: readonly string[], optional: readonly string[] = []): T | null {
  if (!input || typeof input !== "object" || isProxy(input) || Array.isArray(input)) return null;
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const copy = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== "string" || (!required.includes(key) && !optional.includes(key))) return null;
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (!field?.enumerable || !Object.hasOwn(field, "value")) return null;
    copy[key] = field.value;
  }
  return required.every(key => Object.hasOwn(copy, key)) ? copy : null;
}

// The recorder checks fill mints only on success. Check the request even without a fill.
// Each leading '1' occupies a zero byte. The remaining bytes must fit exactly.
function validMint(value: string): boolean {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  let zeros = 0;
  while (value[zeros] === "1") zeros++;
  if (zeros >= 32) return false;
  const bytes = new Uint8Array(32 - zeros);
  for (let i = zeros; i < value.length; i++) {
    let carry = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(value[i]);
    if (carry < 0) return false;
    for (let j = bytes.length - 1; j >= 0; j--) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 255;
      carry >>= 8;
    }
    if (carry) return false;
  }
  return bytes[0] !== 0;
}

/**
 * Read one host snapshot. The host checks genesis and retains finalized records across restarts.
 * A later, weaker read must never replace them. This view writes nothing.
 */
export function marketplaceReceiptView(
  request: MarketplaceReceiptRequest, record: MarketplaceReceiptRecord | null,
): MarketplaceReceiptView {
  const expected = snapshot(request, ["cluster", "requestId", "signature", "side", "tokenMint", "quoteMint"]);
  if (!expected || expected.cluster !== "devnet" || typeof expected.requestId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(expected.requestId) ||
      (expected.side !== "buy" && expected.side !== "sell") || !validMint(expected.tokenMint) ||
      !validMint(expected.quoteMint) || expected.tokenMint === expected.quoteMint) return refused;
  if (record === null) return unknown;
  const trade = snapshot(record,
    ["cluster", "requestId", "signature", "confirmation", "commitment", "receipt"], ["venueFeeBps"]);
  if (!trade || trade.cluster !== expected.cluster || trade.requestId !== expected.requestId ||
      trade.signature !== expected.signature) return refused;

  const { cluster, signature, commitment, venueFeeBps } = trade;
  const confirmation = trade.confirmation === null ? null :
    snapshot(trade.confirmation, ["outcome", "retry"], ["slot", "message"]);
  if (trade.confirmation !== null && !confirmation) return refused;
  let fill: DevnetTradeEvidence["fill"] = null;
  if (trade.receipt !== null) {
    const receipt = snapshot(trade.receipt, ["cluster", "signature", "slot", "side", "tokenMint", "quoteMint",
      "tokenUnits", "quoteUnits", "barkFeeBps", "barkFeeUnits", "state", "commitment"]);
    if (!receipt || receipt.cluster !== cluster || receipt.signature !== signature || receipt.side !== expected.side ||
        receipt.tokenMint !== expected.tokenMint || receipt.quoteMint !== expected.quoteMint ||
        !Object.is(receipt.barkFeeBps, 0)) return refused;
    const { state, ...details } = receipt;
    if (!((state === "settled" && details.commitment === "finalized") ||
          (state === "awaiting-finality" && details.commitment === "confirmed"))) return refused;
    if (state === "settled" && confirmation?.outcome === "failed") return refused;
    fill = { ...details, status: "confirmed" };
  }

  // Replay against the independent confirmation. The recorder checks the slot,
  // signature, both u64 legs, Bark fees and both commitments.
  const result = recordDevnetTradeReceipt({ cluster, signature, confirmation, commitment, fill });
  if (result.status === "failed") return Object.freeze({ ...noAmounts, status: result.status, finality: "finalized" });
  if (result.status === "failed-awaiting-finality") {
    return Object.freeze({ ...noAmounts, status: result.status, finality: "confirmed" });
  }
  if (result.status === "refused") {
    // The recorder checks transaction success before reporting a missing fill.
    if (result.reason === "invalid-fill" && fill === null && confirmation?.outcome === "confirmed" &&
        (commitment === "confirmed" || commitment === "finalized")) {
      return Object.freeze({ ...noAmounts, status: "missing-receipt", finality: commitment });
    }
    return refused;
  }
  if (result.status !== "recorded") return unknown;

  if (venueFeeBps != null && (!Number.isSafeInteger(venueFeeBps) || Object.is(venueFeeBps, -0) ||
      venueFeeBps < 0 || venueFeeBps > 10_000)) return refused;
  const { receipt } = result;
  const { slot, side, tokenMint, quoteMint, tokenUnits, quoteUnits, barkFeeBps, barkFeeUnits } = receipt;
  const amounts: Amounts = {
    cluster, slot, side, tokenMint, quoteMint, tokenUnits, quoteUnits, barkFeeBps, barkFeeUnits,
    venueFeeBps: venueFeeBps ?? "unknown",
  };
  return receipt.state === "settled"
    ? Object.freeze({ ...amounts, status: "filled", receiptState: receipt.state, finality: receipt.commitment })
    : Object.freeze({ ...amounts, status: "awaiting-finality", receiptState: receipt.state, finality: receipt.commitment });
}
