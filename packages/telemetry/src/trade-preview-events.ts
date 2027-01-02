/**
 * The product event of a trade preview. It says that a buy or sell preview was shown, and in what state it was.
 *
 * It is an allowlist. Only `side` and `outcome` are ever looked up. A wallet, an amount, an account or any
 * other field is not read, copied or counted, whatever its name is. No getter, proxy trap or toJSON runs.
 *
 * A preview is not a trade. No event says that anything was signed, sent, bought or sold.
 *
 * The function needs no sink. It sends nothing and keeps nothing. The time, the user, the network and the
 * `synthetic` label belong to the record around the event. `ProductAnalyticsPipeline` refuses this kind for now.
 */
import { ownField } from "./private-product-event-fields.js";

export const TRADE_PREVIEW_SIDES = Object.freeze(["buy", "sell"] as const);
export type TradePreviewSide = typeof TRADE_PREVIEW_SIDES[number];

/**
 * The states of Bark's trade previews, word for word. The web ticket is "ready", "blocked" or "refused". The
 * read-only previews of the API and the token page use the other words, and "refused" too.
 *
 * "ready" and "preview" are not the same. A read-only preview leads to no trade, so "ready" would be wrong for it.
 * Pass the state of the preview that was shown. Do not translate it, and do not add its reason.
 */
export const TRADE_PREVIEW_OUTCOMES = Object.freeze([
  "ready", "preview", "blocked", "refused", "stale", "partial", "failed", "unavailable", "unknown",
] as const);
export type TradePreviewOutcome = typeof TRADE_PREVIEW_OUTCOMES[number];

export interface TradePreviewEvent {
  readonly kind: "trade_preview";
  readonly side: TradePreviewSide;
  readonly outcome: TradePreviewOutcome;
}

/**
 * Records that one preview was shown. The result is a new frozen object.
 *
 * - An outcome is "unknown" when it is missing, unreadable or outside the list.
 * - Without a readable side there is no event. The result is then null, because a side is never guessed.
 *
 * @param shown The side and the state of the preview. It may carry more fields. The type helps the caller only:
 *   at run time nothing in it is trusted.
 */
export function tradePreviewEvent(shown: Omit<TradePreviewEvent, "kind">): TradePreviewEvent | null {
  const claimedSide = ownField(shown, "side");
  const claimedOutcome = ownField(shown, "outcome");
  const side = TRADE_PREVIEW_SIDES.find(known => known === claimedSide);
  if (side === undefined) return null;
  const outcome = TRADE_PREVIEW_OUTCOMES.find(known => known === claimedOutcome) ?? "unknown";
  return Object.freeze({ kind: "trade_preview", side, outcome });
}
