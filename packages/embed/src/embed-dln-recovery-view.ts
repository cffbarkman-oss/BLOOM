/**
 * Read-only view of one deBridge DLN order for a partner's embed. It says whether the user can still
 * recover the funds. The evidence is one reading of `readDeBridgeDlnStatus` from @bark/quote.
 *
 *   const request = { orderId, quote }, observedAt = nowSeconds(); // Before the read.
 *   const status = await readDeBridgeDlnStatus(request, evidence, transport);
 *   dlnRecoveryEmbedView({ provider: "debridge-dln", request, status, observedAt, escrow }, transfer, nowSeconds());
 *
 * The result type is that of `bridgeStatusEmbedView`. One widget can draw both. They share their checks,
 * their networks and their age limit. The rules in bridge-status-embed.ts apply here too:
 * - The view is plain data with fixed wording. Only test networks are shown.
 * - Take the expected transfer from the signed-in user's own record. The embed URL does not sign one.
 *
 * | Reader's status   | Recovery shown                                                    |
 * | ----------------- | ----------------------------------------------------------------- |
 * | open              | recoverable: the user can cancel and be refunded                  |
 * | claimable-by-user | recoverable: the order was cancelled, and the user can claim      |
 * | cancelled         | unknown, or refunding once deBridge reports the refund as claimed |
 * | fulfilled         | delivered                                                         |
 * | unknown           | unknown                                                           |
 *
 * - A third party, a changed owner and a failed read all give `unknown` in the reader. A cancellation
 *   alone never shows as recoverable, because it does not prove that the user can claim.
 * - The reader cannot see whether a chain is final. So no answer lasts here, and each one has a `staleAt`.
 * - Recoverable also needs the host's own finding that the user controls the escrow. DLN escrow unlocks only
 *   with validator signatures. BRIDGE1 (24 Dec 2026) leaves open whether that counts, so report `unknown`
 *   until the owner decides.
 */

import {
  answerView, at, DELIVERY_ENDS_REFUND, isReadingTime, NETWORKS, PROVIDERS, REFUND_POSSIBLE, REFUND_UNCONFIRMED,
  unavailable, viewBasis,
  type BridgeAnswer, type BridgeStatusEmbedView, type BridgeStatusReading, type BridgeStatusTransfer,
} from "./bridge-status-embed.js";
import { isObject } from "./market-ticket-embed.js";

/** What the view reads of a `DeBridgeDlnStatus` from @bark/quote. Pass the result unchanged. */
export interface DlnRecoveryStatus {
  readonly status: string;
  readonly canCancelAndRecover: boolean;
  /** Missing when the status is unknown. */
  readonly orderId?: string;
  readonly providerStatus?: string;
}

export interface DlnRecoveryReading {
  /** The bridge that was read. Only "debridge-dln" is shown. */
  readonly provider: string;
  /** The request that the reader got. It names the order and the two chains of the status. */
  readonly request: {
    readonly orderId: string;
    readonly quote: { readonly srcChainId: number; readonly dstChainId: number };
  };
  readonly status: DlnRecoveryStatus;
  /** Unix second of the server clock when the read began. The order may have changed since then. */
  readonly observedAt: number;
  /** The host's own finding, as for `bridgeStatusEmbedView`. The reader does not supply it. */
  readonly escrow: BridgeStatusReading["escrow"];
}

/** The answer for one stage. `from` and `to` are the names of the two networks. */
type StageAnswer = (from: string, to: string) => BridgeAnswer;

const open: StageAnswer = (_, to) => {
  const fact = "deBridge DLN reports the order as open. No delivery was seen on " + to + " yet.";
  return { recovery: "recoverable", final: false, fact, headline: REFUND_POSSIBLE,
    details: [PROVIDERS["debridge-dln"].refundRule, fact, DELIVERY_ENDS_REFUND] };
};
const claimable: StageAnswer = from => {
  const fact = "The order was cancelled. The refund on " + from + " is not claimed yet.";
  return { recovery: "recoverable", final: false, fact, headline: "The refund is ready to claim.", details: [fact] };
};
const cancelled: StageAnswer = from => ({
  recovery: "unknown", final: false,
  fact: "deBridge DLN reports that the order was cancelled. No refund was seen on " + from + " yet.",
});
const refundClaimed: StageAnswer = from => {
  const fact = "deBridge DLN reports that the refund was claimed on " + from + ". It is not verified that it arrived.";
  return { recovery: "refunding", final: false, fact, headline: REFUND_UNCONFIRMED, details: [fact] };
};
const delivered: StageAnswer = (_, to) => {
  const fact = "The delivery on " + to + " is not verified on the network.";
  return { recovery: "delivered", final: false, fact, headline: "deBridge DLN reports that the funds were delivered.",
    details: [fact, DELIVERY_ENDS_REFUND] };
};

/**
 * Every settled result of the reader: its status, what it then says about cancelling, and the provider's
 * stages behind it. Any other combination contradicts the reader. Its `unknown` needs no entry.
 */
const RESULTS: Readonly<Record<string, {
  readonly canCancelAndRecover: boolean;
  readonly stages: Readonly<Record<string, StageAnswer>>;
}>> = {
  "open": { canCancelAndRecover: true, stages: { Created: open } },
  "claimable-by-user": { canCancelAndRecover: false, stages: { SentOrderCancel: claimable } },
  "cancelled": {
    canCancelAndRecover: false,
    stages: { OrderCancelled: cancelled, SentOrderCancel: cancelled, ClaimedOrderCancel: refundClaimed },
  },
  "fulfilled": {
    canCancelAndRecover: false,
    stages: { Fulfilled: delivered, SentUnlock: delivered, ClaimedUnlock: delivered },
  },
};

/** An own entry of a table, for a key that comes from the input. */
function entry<Value>(table: Readonly<Record<string, Value>> | undefined, key: unknown): Value | undefined {
  return table !== undefined && typeof key === "string" && Object.hasOwn(table, key) ? table[key] : undefined;
}

/** The order id in lower case, as the reader returns it. Undefined for anything the reader refuses. */
function dlnOrderId(value: unknown): string | undefined {
  return typeof value === "string" && /^0x(?!0+$)[0-9a-fA-F]{64}$/.test(value) ? value.toLowerCase() : undefined;
}

/** The network of an EVM chain id. Text is not converted, because the reader takes numbers only. */
function networkOf(chainId: unknown): string | undefined {
  return typeof chainId === "number" ? "eip155:" + chainId : undefined;
}

/**
 * The view of one DLN order at `nowSeconds`, a Unix second from the trusted server clock.
 *
 * `transfer` is the transfer that the page is about. Its `transferId` is the DLN order id, in either letter
 * case. A reading of another order, bridge or network is not shown. The inputs may be decoded data, so each
 * field is read once and checked. Malformed input gives a reason or an unknown status, and does not throw.
 * The result is frozen plain JSON data.
 */
export function dlnRecoveryEmbedView(
  reading: DlnRecoveryReading, transfer: BridgeStatusTransfer, nowSeconds: number,
): BridgeStatusEmbedView {
  const basis = viewBasis(reading, transfer, nowSeconds);
  if (typeof basis === "string") return unavailable(basis);
  const { provider, transferId, sourceNetwork, destinationNetwork } = basis.transfer;
  if (provider !== "debridge-dln") return unavailable("other-transfer");
  const orderId = dlnOrderId(transferId);
  if (orderId === undefined) return unavailable("invalid-transfer");

  const request = at(reading, "request"), status = at(reading, "status");
  if (!isObject(request)) return unavailable("invalid-reading");
  // The reader repeats the order id with every settled status. An unknown one is bound by the request alone.
  const settledId = at(status, "orderId");
  if (at(reading, "provider") !== provider || dlnOrderId(at(request, "orderId")) !== orderId
    || (settledId !== undefined && dlnOrderId(settledId) !== orderId)) return unavailable("other-transfer");
  const quote = at(request, "quote");
  if (networkOf(at(quote, "srcChainId")) !== sourceNetwork
    || networkOf(at(quote, "dstChainId")) !== destinationNetwork) return unavailable("other-network");

  const result = entry(RESULTS, at(status, "status"));
  const stage = entry(result?.stages, at(status, "providerStatus"));
  const agrees = settledId !== undefined && at(status, "canCancelAndRecover") === result?.canCancelAndRecover;
  const observedAt = at(reading, "observedAt");
  return answerView(basis, isReadingTime(observedAt, basis.now) ? observedAt : null,
    agrees ? stage?.(NETWORKS[sourceNetwork], NETWORKS[destinationNetwork]) : undefined);
}
