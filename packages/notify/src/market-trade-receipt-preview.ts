import { isSolanaAddress } from "@bark/alerts";
import { channelRoutes, checkMarketTrade, feeRefusal, type MarketTradeNoticeText, type MarketTradeSide, type MarketTradeTicket,
  type MarketTradeTicketRefusal } from "./market-trade-preview.js";
import type { OrderChannelRoute, OrderRoutingSettings } from "./order-routing-preview.js";
import { ORDER_ALERT_COPY, ORDER_ALERT_TEST_LABEL, type OrderOwnerBinding } from "./order-sources.js";

/**
 * Notice preview for the recorded result of a devnet marketplace buy or sell: the step after
 * previewMarketTradeNotice, once the ticket's order was sent. It shows what the owner would be
 * told, on which channels and from when, or why not.
 *
 * The three results never mix. Only a recorded receipt is confirmed, and only it has amounts. A
 * failed trade has none. An unknown one says "Outcome unknown. Don't retry." and claims neither
 * success nor failure. Every other status is refused.
 *
 * The ticket's owner, network, side and Bark fee pass the same checks as before the order. A receipt
 * names no owner, so the transaction signature ties it to the ticket and to the ticket's owner. A
 * result for another transaction, side, mint or network is refused.
 *
 * Mint and amounts are separate fields. The text is fixed copy without them: alert text holds no
 * amount and no token (alerts SPEC, H8). The preview carries no signature, request ID or key.
 *
 * This is a preview. Nothing is sent, stored or queued. Nothing is signed, submitted or retried.
 * Every external channel stays a disabled intent.
 */

/** The ticket of previewMarketTradeNotice after its order was sent. Its quote is no longer read. */
export interface MarketTradeReceiptTicket extends Omit<MarketTradeTicket, "quote"> {
  /** The token that is bought or sold. */
  readonly tokenMint: string;
  /** The asset that pays for a buy and comes back from a sell. */
  readonly quoteMint: string;
  /** The signature of the order's transaction, from the host's order record. */
  readonly signature: string;
}

/** The facts of one confirmed fill. The amounts are observed base units, never a quote. They leave
 * out network fees. */
export interface MarketTradeReceipt {
  readonly cluster: "devnet";
  readonly signature: string;
  readonly side: MarketTradeSide;
  readonly tokenMint: string;
  readonly quoteMint: string;
  readonly tokenUnits: bigint;
  readonly quoteUnits: bigint;
  /** Both exactly zero. */
  readonly barkFeeBps: 0 | 0n;
  readonly barkFeeUnits: 0n;
}

/** What the host recorded for one transaction. Structural on purpose, like OrderAlertSource: this
 * package depends on no recorder. */
export type MarketTradeOutcome = {
  readonly cluster: "devnet";
  /** The transaction that this result is about. */
  readonly signature: string;
} & (
  | { readonly status: "recorded"; readonly receipt: MarketTradeReceipt }
  | { readonly status: "failed" | "unknown"; readonly receipt?: null }
);

/** Why a recorded result gives no notice, or why a notice gives no route. */
export type MarketTradeReceiptRefusal =
  | MarketTradeTicketRefusal
  /** The ticket does not name two different mint addresses. */
  | "invalid-mint"
  /** The host has no result that is recorded, failed or unknown. */
  | "result-not-recorded"
  /** The result or its receipt is about another transaction, perhaps one of another owner. */
  | "transaction-mismatch"
  | "side-mismatch"
  /** The receipt names another token or quote asset than the ticket. */
  | "mint-mismatch"
  /** The receipt is missing, or one of its amounts is not a positive u64. Also a failed or unknown
   * result that carries a receipt, because the two contradict each other. */
  | "invalid-receipt"
  /** The owner opted in to no channel for order alerts. */
  | "no-enabled-channel";

/** An exact amount: base units of `mint` as decimal text, so that JSON loses no digit. */
export interface MarketTradeAmount {
  readonly mint: string;
  readonly units: string;
}

/** The amounts of a result. Null means that no amount is established. It never means zero. */
type ResultAmounts =
  | { readonly result: "confirmed"; readonly spent: MarketTradeAmount; readonly received: MarketTradeAmount }
  | { readonly result: "failed" | "unknown"; readonly spent: null; readonly received: null };

export type MarketTradeReceiptNotice = ResultAmounts & {
  readonly side: MarketTradeSide;
  /** The token that was bought or sold. For a failed or unknown result, the token of the ticket. */
  readonly mint: string;
  readonly barkFeeBps: 0;
  /** The fixed copy and the devnet label. */
  readonly text: MarketTradeNoticeText;
};

export interface MarketTradeReceiptNoticePreview {
  readonly synthetic: true;
  readonly outcome: "routed" | "none";
  /** Null exactly when routed. */
  readonly refusal: MarketTradeReceiptRefusal | null;
  /** Null when refused, except for "no-enabled-channel". */
  readonly notice: MarketTradeReceiptNotice | null;
  /** The single host-bound owner, or null without a notice. */
  readonly recipientId: string | null;
  /** One route per channel in NOTIFICATION_CHANNELS order, or none when nothing is routed. */
  readonly routes: readonly OrderChannelRoute[];
}

type ResultCopy = Readonly<Record<MarketTradeReceiptNotice["result"], MarketTradeNoticeText>>;
const text = (title: string, body: string): MarketTradeNoticeText => Object.freeze({ title, body, label: ORDER_ALERT_TEST_LABEL });
const copyFor = (side: MarketTradeSide, name: string, nothingDone: string): ResultCopy => Object.freeze({
  confirmed: text(`${name} confirmed`, `Your ${side} is confirmed on chain. The receipt lists the exact amounts. ` +
    "Bark charged no fee. The amounts leave out network fees."),
  failed: text(`${name} failed`, `Your ${side} failed on chain. ${nothingDone} Bark charged no fee. Network fees may still apply.`),
  unknown: text(ORDER_ALERT_COPY["order-outcome-unknown"].title, `We cannot yet tell whether your ${side} landed. ` +
    "Do not place it again. No amount is known yet. Bark adds no fee."),
});

/** Fixed English copy. It inserts no value from the ticket or the receipt. */
export const MARKET_TRADE_RECEIPT_COPY: Readonly<Record<MarketTradeSide, ResultCopy>> = Object.freeze({
  buy: copyFor("buy", "Buy", "Nothing was bought."),
  sell: copyFor("sell", "Sell", "Nothing was sold."),
});

const U64_MAX = (1n << 64n) - 1n;
const isAmount = (value: unknown): value is bigint => typeof value === "bigint" && value > 0n && value <= U64_MAX;
/** The spelling of a 64-byte signature. It keeps two missing signatures from matching each other. */
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

type TicketTerms = Pick<MarketTradeReceiptTicket, "side" | "tokenMint" | "quoteMint" | "signature">;

/** The amounts of a receipt that states the ticket's own trade, or why it does not. */
function receiptAmounts(receipt: MarketTradeReceipt, ticket: TicketTerms): ResultAmounts | MarketTradeReceiptRefusal {
  const { cluster, signature, side, tokenMint, quoteMint, tokenUnits, quoteUnits, barkFeeBps, barkFeeUnits } = receipt;
  if (cluster !== "devnet") return "network-not-devnet";
  if (signature !== ticket.signature) return "transaction-mismatch";
  if (side !== ticket.side) return "side-mismatch";
  if (tokenMint !== ticket.tokenMint || quoteMint !== ticket.quoteMint) return "mint-mismatch";
  const fee = feeRefusal(barkFeeBps) ?? feeRefusal(barkFeeUnits);
  if (fee !== null) return fee;
  if (!isAmount(tokenUnits) || !isAmount(quoteUnits)) return "invalid-receipt";
  const token = Object.freeze({ mint: tokenMint, units: tokenUnits.toString() });
  const quote = Object.freeze({ mint: quoteMint, units: quoteUnits.toString() });
  return side === "buy" ? { result: "confirmed", spent: quote, received: token } : { result: "confirmed", spent: token, received: quote };
}

function resultAmounts(outcome: MarketTradeOutcome, ticket: TicketTerms): ResultAmounts | MarketTradeReceiptRefusal {
  if (!outcome) return "result-not-recorded";
  const { cluster, signature, status, receipt } = outcome;
  if (cluster !== "devnet") return "network-not-devnet";
  if (typeof signature !== "string" || !SIGNATURE.test(signature) || signature !== ticket.signature) return "transaction-mismatch";
  if (status === "recorded") return receipt ? receiptAmounts(receipt, ticket) : "invalid-receipt";
  if (status !== "failed" && status !== "unknown") return "result-not-recorded";
  return receipt === undefined || receipt === null ? { result: status, spent: null, received: null } : "invalid-receipt";
}

function none(refusal: MarketTradeReceiptRefusal, notice: MarketTradeReceiptNotice | null = null,
  recipientId: string | null = null): MarketTradeReceiptNoticePreview {
  return Object.freeze({ synthetic: true, outcome: "none", refusal, notice, recipientId, routes: Object.freeze([]) });
}

/**
 * Preview what a marketplace ticket's owner would be told at `now` (Unix seconds) about the
 * recorded result of its order.
 *
 * Checks run in this order: those of previewMarketTradeNotice up to the Bark fee, the ticket's
 * two mints, the result with its receipt, opted-in channels. The first that fails is the refusal.
 * It says nothing else about the trade. A malformed clock or malformed, duplicate or non-orders
 * preferences throw instead, as in previewMarketTradeNotice.
 */
export function previewMarketTradeReceiptNotice(ticket: MarketTradeReceiptTicket, outcome: MarketTradeOutcome, owner: OrderOwnerBinding,
  settings: OrderRoutingSettings, now: number): MarketTradeReceiptNoticePreview {
  const trade = checkMarketTrade(ticket, owner, settings, now);
  if (typeof trade === "string") return none(trade);
  const { side, recipientId, byChannel } = trade;
  // One read per field, here and in the outcome: what is checked is what is shown.
  const { tokenMint, quoteMint, signature } = ticket;
  if (!isSolanaAddress(tokenMint) || !isSolanaAddress(quoteMint) || tokenMint === quoteMint) return none("invalid-mint");
  const amounts = resultAmounts(outcome, { side, tokenMint, quoteMint, signature });
  if (typeof amounts === "string") return none(amounts);
  const notice: MarketTradeReceiptNotice = Object.freeze({ side, mint: tokenMint, barkFeeBps: 0, ...amounts,
    text: MARKET_TRADE_RECEIPT_COPY[side][amounts.result] });
  const routes = channelRoutes(byChannel, now);
  if (routes.every(route => route.delivery === null)) return none("no-enabled-channel", notice, recipientId);
  return Object.freeze({ synthetic: true, outcome: "routed", refusal: null, notice, recipientId, routes });
}
