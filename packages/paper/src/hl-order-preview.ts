/** A preview of a Hyperliquid perpetual order, kept as a paper record.
 *
 * Nothing here places, signs or sends an order, and a record never fills. There is no connection, key or
 * clock.
 *
 * The figures come from the caller. `previewHyperliquidOrder` in `packages/orderentry` applies the venue's
 * rules for each coin and estimates the fee, and its result can be passed on unchanged. This module does
 * not repeat that work. It checks that the figures are well formed and belong to the expected coin.
 *
 * - Only testnet is recorded, or "paper" for a preview that has no venue behind it. Mainnet is refused.
 * - A size, price or fee that is not known keeps its reason. It is never stored as zero.
 * - A malformed decimal is refused, never repaired or rounded. */
import { randomUUID } from "node:crypto";
import { referenceDisclosure, type PaperAccountId, type PaperOrder, type PaperResult } from "./types.js";
import { nonempty, validId, validTime } from "./validation.js";

export type PaperHyperliquidPreviewId = `paper:hyperliquid-preview:${string}`;

/** Stands in for a figure without a value. "unknown": it could not be used. "unavailable": there was no
 * way to ask for it. */
export interface PaperHyperliquidMissing {
  readonly status: "unknown" | "unavailable";
  readonly reason: string;
}

/** Estimate in USDC: `taker` if the order fills at once, `maker` if it rests in the book first. A negative
 * `maker` is a rebate. */
export type PaperHyperliquidFee =
  | { readonly status: "estimated"; readonly taker: string; readonly maker: string }
  | PaperHyperliquidMissing;

/** What the user is shown before an order. A `HyperliquidOrderPreview` of order entry fits this type. */
export interface PaperHyperliquidPreview {
  readonly network: "testnet" | "paper";
  /** Name of a perpetual on the venue's main dex, such as `BTC` or `kPEPE`. */
  readonly coin: string;
  readonly side: PaperOrder["side"];
  /** In coins, as a plain decimal. */
  readonly size: string | PaperHyperliquidMissing;
  /** In USDC per coin, as a plain decimal. */
  readonly limitPrice: string | PaperHyperliquidMissing;
  readonly venueFee: PaperHyperliquidFee;
}

export interface PaperHyperliquidPreviewRequest {
  readonly mode: "paper";
  readonly accountId: PaperAccountId;
  /** The perpetual the record is meant for. A preview of any other coin is refused. */
  readonly coin: string;
  readonly preview: PaperHyperliquidPreview;
  /** Unix milliseconds. */
  readonly recordedAtMs: number;
}

/** A frozen record. Its decimals are plain, without trailing zeros. */
export interface PaperHyperliquidPreviewRecord extends PaperResult, PaperHyperliquidPreview {
  readonly id: PaperHyperliquidPreviewId;
  readonly accountId: PaperAccountId;
  readonly venue: "hyperliquid";
  /** The only status there is. No order exists, so there is nothing to open, fill or cancel. */
  readonly status: "preview-only";
  /** Always 0. A different fee needs a decision of the owner. */
  readonly barkFeeBps: 0;
  readonly recordedAtMs: number;
}

export type PaperHyperliquidPreviewRefusal =
  | "network-not-allowed" | "coin-mismatch" | "invalid-decimal" | "not-positive" | "invalid-input";

export class PaperHyperliquidPreviewError extends Error {
  constructor(readonly reason: PaperHyperliquidPreviewRefusal, message: string) {
    super(message);
    this.name = "PaperHyperliquidPreviewError";
  }
}

/** Longer than any real amount, so hostile text stays cheap. */
const MAX_DECIMAL_LENGTH = 40;
const MAX_REASON_LENGTH = 256;

function refuse(reason: PaperHyperliquidPreviewRefusal, message: string): never {
  throw new PaperHyperliquidPreviewError(reason, message);
}

function present<T extends object>(value: T, what: string): T {
  if (typeof value !== "object" || value === null) refuse("invalid-input", what + " is missing");
  return value;
}

/** Drops trailing zeros. An exponent, plus sign, space or leading zero is refused. */
function decimal(value: string, what: string): string {
  if (typeof value !== "string" || value.length > MAX_DECIMAL_LENGTH ||
      !/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)) {
    refuse("invalid-decimal", what + " must be a plain decimal string");
  }
  const plain = value.includes(".") ? value.replace(/\.?0+$/, "") : value;
  // No size or price of a perpetual has more, and neither does an amount of USDC.
  if (/\.[0-9]{7}/.test(plain)) refuse("invalid-decimal", what + " must have at most 6 decimals");
  return plain === "-0" ? "0" : plain;
}

function missing(value: PaperHyperliquidMissing, what: string): PaperHyperliquidMissing {
  const { status, reason } = present(value, what);
  if (status !== "unknown" && status !== "unavailable") refuse("invalid-input", what + " has an unrecognised status");
  if (!nonempty(reason) || reason.length > MAX_REASON_LENGTH) {
    refuse("invalid-input", what + " needs a reason of at most " + MAX_REASON_LENGTH + " characters");
  }
  return Object.freeze({ status, reason });
}

function positive(value: string | PaperHyperliquidMissing, what: string): string | PaperHyperliquidMissing {
  if (typeof value === "object") return missing(value, what);
  const plain = decimal(value, what);
  if (plain === "0" || plain.startsWith("-")) refuse("not-positive", what + " must be above zero");
  return plain;
}

function feeEstimate(value: PaperHyperliquidFee, orderIsKnown: boolean): PaperHyperliquidFee {
  const what = "the venue fee", fee = present(value, what);
  if (fee.status !== "estimated") return missing(fee, what);
  if (!orderIsKnown) refuse("invalid-input", "a fee cannot be estimated without a size and a price");
  const taker = decimal(fee.taker, "the taker fee"), maker = decimal(fee.maker, "the maker fee");
  if (taker.startsWith("-")) refuse("invalid-input", "the taker fee cannot be negative");
  return Object.freeze({ status: "estimated", taker, maker });
}

/** Builds the record, or throws a {@link PaperHyperliquidPreviewError}. It stores nothing and does not know
 * whether the account exists. `PaperRecords.recordHyperliquidPreview` does both.
 *
 * `seed` is the paper simulation seed of the account. It only selects the disclosure. */
export function createPaperHyperliquidPreview(
  seed: number, request: PaperHyperliquidPreviewRequest,
): PaperHyperliquidPreviewRecord {
  const disclosure = referenceDisclosure(seed);
  // Each field is read once, so it cannot change between its check and its use.
  const { mode, accountId, coin, preview, recordedAtMs } = present(request, "the request");
  if (mode !== "paper") refuse("invalid-input", "the mode must be paper");
  if (!validId(accountId, "paper:account:")) refuse("invalid-input", "expected a paper account id");
  if (!validTime(recordedAtMs)) refuse("invalid-input", "the time must be whole Unix milliseconds");

  const { network, coin: previewCoin, side, size, limitPrice, venueFee } = present(preview, "the preview");
  if (network !== "testnet" && network !== "paper") {
    refuse("network-not-allowed", "only a testnet or paper preview can be recorded");
  }
  if (typeof coin !== "string" || !/^[A-Za-z0-9]{1,32}$/.test(coin)) {
    refuse("invalid-input", "expected a perpetual coin name");
  }
  if (previewCoin !== coin) refuse("coin-mismatch", "the preview is not for " + coin);
  if (side !== "buy" && side !== "sell") refuse("invalid-input", "the side must be buy or sell");
  const checkedSize = positive(size, "the size"), checkedPrice = positive(limitPrice, "the limit price");

  return Object.freeze({
    mode, disclosure,
    id: `paper:hyperliquid-preview:${randomUUID()}`,
    accountId, venue: "hyperliquid", status: "preview-only", network, coin, side,
    size: checkedSize,
    limitPrice: checkedPrice,
    venueFee: feeEstimate(venueFee, typeof checkedSize === "string" && typeof checkedPrice === "string"),
    barkFeeBps: 0,
    recordedAtMs,
  });
}
