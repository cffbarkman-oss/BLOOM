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

/** How final a block was when it was read. The cluster can still drop a confirmed block. */
type Commitment = "confirmed" | "finalized";

/** The commitment is the weaker one of the two reads, confirmation and fill. It alone decides the state. */
export type DevnetTradeReceipt = TradeDetails & { readonly barkFeeBps: 0 } & (
  | { readonly commitment: "finalized"; readonly state: "settled" }
  | { readonly commitment: "confirmed"; readonly state: "awaiting-finality" }
);

export interface DevnetTradeEvidence {
  /** The exact arguments the host supplied to confirmDevnetSend. */
  readonly cluster: "devnet";
  readonly signature: string;
  /**
   * The commitment at which the host read the confirmation. Null when there was no answer.
   * The outcome "confirmed" means success at any commitment, so it never stands in for this field.
   * confirmDevnetSend reads finalized receipts only. Its answers are "finalized".
   */
  readonly commitment: Commitment | null;
  readonly confirmation:
    | { readonly outcome: "confirmed" | "failed"; readonly slot: number; readonly retry: false }
    | { readonly outcome: "unknown"; readonly retry: false; readonly message?: string }
    | null;
  /** Independently observed execution amounts, with their own commitment. A quote cannot establish a fill. */
  readonly fill: (TradeDetails & {
    readonly status: "confirmed"; readonly commitment: Commitment; readonly barkFeeBps: 0 | 0n;
  }) | null;
}

export type DevnetTradeReceiptResult =
  /** The receipt's own state says whether the trade is settled. */
  | { readonly status: "recorded"; readonly receipt: DevnetTradeReceipt }
  /** Only a finalized failure is "failed". Before that, the transaction can still land again and succeed. */
  | { readonly status: "unknown" | "failed" | "failed-awaiting-finality" }
  | { readonly status: "refused"; readonly reason: "not-devnet" | "invalid-confirmation" | "invalid-commitment" |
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

function isCommitment(value: unknown): value is Commitment {
  return value === "confirmed" || value === "finalized";
}

function positiveUnits(value: bigint): boolean {
  return typeof value === "bigint" && value > 0n && value < (1n << 64n);
}

/**
 * The host verifies genesis and supplies the confirmation for this submission.
 * The fill and confirmation must identify the same transaction.
 * No ledger append, retry or inference from a successful send.
 * Nothing is kept here. To settle a trade that awaits finality, read both records again and call again.
 * The host keeps a settled receipt, even if a slower node reports only "confirmed" later on.
 */
export function recordDevnetTradeReceipt(evidence: DevnetTradeEvidence): DevnetTradeReceiptResult {
  // A missing commitment is refused further down, where it cannot hide an unknown outcome.
  const names = ["cluster", "signature", "confirmation", "fill"];
  const hasCommitment = hasFields(evidence, [...names, "commitment"]);
  if (!hasCommitment && !hasFields(evidence, names)) {
    return { status: "refused", reason: "invalid-confirmation" };
  }
  const { cluster, signature, confirmation, fill } = evidence;
  if (cluster !== "devnet") return { status: "refused", reason: "not-devnet" };
  // A stale slot, claimed commitment or ancillary message cannot resolve an unknown outcome.
  if (confirmation === null || (hasFields(confirmation, ["outcome"], "subset") && confirmation.outcome === "unknown")) {
    return { status: "unknown" };
  }
  if (!hasFields(confirmation, ["outcome", "slot", "retry"]) || confirmation.retry !== false ||
      (confirmation.outcome !== "confirmed" && confirmation.outcome !== "failed") ||
      !Number.isSafeInteger(confirmation.slot) || confirmation.slot < 0 || !validId(signature, 64)) {
    return { status: "refused", reason: "invalid-confirmation" };
  }
  const commitment = hasCommitment ? evidence.commitment : null;
  if (!isCommitment(commitment)) return { status: "refused", reason: "invalid-commitment" };
  if (confirmation.outcome === "failed") {
    return { status: commitment === "finalized" ? "failed" : "failed-awaiting-finality" };
  }

  if (!fill || !hasFields(fill, ["status", "commitment", "cluster", "signature", "slot", "side", "tokenMint",
    "quoteMint", "tokenUnits", "quoteUnits", "barkFeeBps", "barkFeeUnits"]) || fill.status !== "confirmed" ||
      !isCommitment(fill.commitment)) {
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
  const finality = commitment === "finalized" && fill.commitment === "finalized"
    ? { commitment: "finalized", state: "settled" } as const
    : { commitment: "confirmed", state: "awaiting-finality" } as const;
  const receipt = Object.freeze({
    cluster, signature, slot, side, tokenMint, quoteMint, tokenUnits, quoteUnits, barkFeeBps: 0, barkFeeUnits,
    ...finality,
  });
  return { status: "recorded", receipt };
}
