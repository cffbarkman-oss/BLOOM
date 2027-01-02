import {
  bridgeTransferTimeline, type BridgeNetwork, type BridgeObservations, type BridgeProvider, type BridgeTimeline, type BridgeTransfer,
} from "@bark/lifecycle";
import { BRIDGE_TEST_LABEL, summarizeBridgeRecovery, type BridgeRecoveryRecord, type BridgeRecoveryRefusal } from "@bark/support";
import { channelRoutes, type CheckedMarketTrade, type MarketTradeNoticeText } from "./market-trade-preview.js";
import type { OrderChannelRoute, OrderChannelSkip, OrderRoutingSettings } from "./order-routing-preview.js";
import { isNotificationTime, listValues, parsePreference, record, validId } from "./preferences.js";
import { NOTIFICATION_CHANNELS, ORDER_NOTIFICATION_CATEGORY, type NotificationCategory, type Preference } from "./types.js";

/**
 * Notice preview for a bridge transfer whose escrow may be recoverable. It answers for one transfer:
 * would its owner be told, on which channels and from when? If not, it says why.
 *
 * The status is never taken from the caller. bridgeTransferTimeline derives it here from the four
 * readings. So the label is always the state of exactly this transfer. summarizeBridgeRecovery then applies
 * the custody rule: only escrow that the user can recover (BRIDGE1, 24 Dec 2026).
 *
 * A notice needs all of this. Everything else is a refusal, and no refusal is an all-clear:
 *   - The timeline is "expired": paid and past the time limit, with no delivery and no refund seen.
 *   - The payment is finalized. Before that it can still disappear, and the escrow with it.
 *   - Every reading is recent and from after the time limit. A delivery that was looked for before the
 *     limit can have arrived since.
 *
 * bridgeRecoveryNotice in packages/alerts decides on the real notice, with the same rules as here. It is
 * not exported from that package yet, so the rules are repeated here. A test holds both to the same verdict.
 *
 * Only Mayan Swift orders can prove this. A deBridge DLN order has no time limit, so its timeline cannot
 * tell a stuck order from a healthy one. A notice could make the user cancel a healthy transfer.
 *
 * Evidence ages fast, so a channel gets a route only if the notice would still be true at its delivery.
 * Quiet hours or a digest that outlast the evidence leave it without one. Read the chains again then,
 * and preview again.
 *
 * The transfer is the recipient's own order, so the owner's order-alert preferences apply.
 *
 * This is a preview. Nothing is sent, stored or queued. Nothing is signed, claimed, cancelled or
 * refunded. Every external channel stays a disabled intent. Showing the text to users waits for the
 * legal answer on provider terms (BRIDGE2, 24 Dec 2026).
 */

/** One transfer from the host's own records. Exactly these fields, as plain data. */
export interface EscrowRecoverySource extends Pick<BridgeRecoveryRecord, "recipient" | "escrow"> {
  readonly transfer: BridgeTransfer;
  /** The latest readings, unchanged. A reading that is missing makes the recovery unknown. */
  readonly observations: Partial<BridgeObservations> | null;
}

/** Trusted host binding made when the transfer was recorded: the account that made it. Never derived
 * from a wallet of the transfer, and never from a request. Exactly these fields, as plain data. */
export interface BridgeOwnerBinding {
  readonly synthetic: true;
  readonly provider: BridgeProvider;
  readonly transferId: string;
  readonly ownerId: string;
}

/** Why the owner would not be told. */
export type EscrowRecoveryRefusal =
  /** The binding does not name this transfer and a valid owner. */
  | "unbound-owner"
  /** The preferences belong to another account than the owner. Nothing of the transfer was read. */
  | "preferences-not-owner"
  /** From summarizeBridgeRecovery, such as "escrow-not-user-recoverable". Here "invalid-record" also
   * stands for a transfer that is malformed or not between two test networks. */
  | BridgeRecoveryRefusal
  /** This bridge's timeline cannot prove that a refund is due. */
  | "unsupported-bridge"
  /** The readings do not settle where the funds are. */
  | "recovery-unknown"
  /** A reading is too old, too far ahead of the clock, or from before the time limit. */
  | "evidence-stale"
  /** Recent readings give the transfer another status, such as in transit, delivered or refunded. */
  | "not-expired"
  | "payment-not-final"
  /** The owner opted in to no channel for order alerts. */
  | "no-enabled-channel"
  /** Every opted-in channel would deliver only after the evidence has expired. */
  | "evidence-expires-before-delivery";

/** One channel's route, as in the order preview. A channel may also be skipped because the evidence
 * expires at or before its delivery instant. */
export interface EscrowRecoveryChannelRoute extends Omit<OrderChannelRoute, "skipped"> {
  readonly skipped: OrderChannelSkip | "evidence-expires-first" | null;
}

export interface EscrowRecoveryNotice {
  /** With `transferId`, the one transfer that this notice is about. */
  readonly provider: BridgeProvider;
  readonly transferId: string;
  readonly sourceNetwork: BridgeNetwork;
  readonly destinationNetwork: BridgeNetwork;
  /** The status of the transfer's timeline, word for word. */
  readonly status: "expired";
  readonly recovery: "recoverable";
  /** The fixed copy and the test label. */
  readonly text: MarketTradeNoticeText;
  /** Unix second of the oldest reading. */
  readonly observedAt: number;
  /** From this Unix second on, the notice is stale. */
  readonly expiresAt: number;
}

export interface EscrowRecoveryPreview {
  readonly synthetic: true;
  readonly outcome: "routed" | "none";
  /** Null exactly when routed. */
  readonly refusal: EscrowRecoveryRefusal | null;
  /** Null unless recovery is proven. It stays when only the owner's channels stand in the way. */
  readonly notice: EscrowRecoveryNotice | null;
  /** The single host-bound owner, or null without a notice. */
  readonly recipientId: string | null;
  /** One route per channel in NOTIFICATION_CHANNELS order, or none when nothing is routed. */
  readonly routes: readonly EscrowRecoveryChannelRoute[];
}

/** Fixed English copy with no value from the transfer. It carries no link: a transfer has no view yet. */
export const ESCROW_RECOVERY_COPY: MarketTradeNoticeText = Object.freeze({
  title: "Bridge transfer expired: funds may be recoverable",
  body: "The time limit has passed. No delivery and no refund was seen yet. " +
    "Mayan Swift refunds an order that nobody filled. You do not have to request it. " +
    "A refund is not certain, and it can be less than you sent. It also needs signatures from validators outside Bark. " +
    "A late delivery can still show up. Don't send it again. Bark does not hold the escrow.",
  label: BRIDGE_TEST_LABEL,
});

/** The evidence expires this long after its oldest reading. Both limits are those of bridgeRecoveryNotice. */
const MAX_AGE_SECONDS = 60;
/** A reading may lie this far ahead of the clock. Two clocks never agree exactly. */
const MAX_AHEAD_SECONDS = 2;

/** parsePreference admits only the engine's categories. The orders category is not one yet. The
 * schedule never reads the category, so this stand-in cannot change any instant. */
const TIMING_CATEGORY: NotificationCategory = "lifecycle";
const PREFERENCE_KEYS = ["category", "channel", "enabled", "quietHours", "digest", "digestAt", "digestTimeZone"] as const satisfies
  readonly (keyof Preference)[];

function orderPreference(row: unknown): Preference {
  const fields = record(row, PREFERENCE_KEYS);
  if (fields?.category !== ORDER_NOTIFICATION_CATEGORY) throw new Error("Invalid order routing preference");
  return parsePreference({ ...fields, category: TIMING_CATEGORY });
}

/** The settings' account, and one checked preference per channel, by the rules of the other order
 * previews. Undefined marks a channel with no saved row: a missing preference is not permission. */
function checkSettings(settings: OrderRoutingSettings): Pick<CheckedMarketTrade, "byChannel"> & { readonly ownerId: unknown } {
  if (!settings) throw new Error("Invalid order routing settings");
  const { synthetic, ownerId, preferences } = settings;
  const saved = listValues(preferences, NOTIFICATION_CHANNELS.length);
  if (synthetic !== true || saved === undefined) throw new Error("Invalid order routing settings");
  const checked = saved.map(orderPreference);
  const byChannel = NOTIFICATION_CHANNELS.map(channel => checked.find(preference => preference.channel === channel));
  if (byChannel.filter(preference => preference !== undefined).length !== checked.length) {
    throw new Error("Duplicate order routing preference");
  }
  return { ownerId, byChannel };
}

/** Undefined for a transfer that @bark/lifecycle refuses. */
function timelineOf(transfer: unknown, observations: unknown): BridgeTimeline | undefined {
  try {
    return bridgeTransferTimeline(transfer as BridgeTransfer, observations as Partial<BridgeObservations>);
  } catch {
    return undefined;
  }
}

/** The notice that the timeline proves at `now`, or why it proves none. */
function provenNotice(timeline: BridgeTimeline, custody: Pick<BridgeRecoveryRecord, "recipient" | "escrow">,
  now: number): EscrowRecoveryNotice | EscrowRecoveryRefusal {
  const { transfer: { provider, transferId, sent, minimumReceived, deadline }, steps } = timeline;
  const sourceNetwork = sent.asset.chain, destinationNetwork = minimumReceived.asset.chain;
  const answer = summarizeBridgeRecovery({ bridge: provider, status: timeline.status, sourceNetwork, destinationNetwork, ...custody });
  if (answer.status === "refused") return answer.reason;
  if (provider !== "mayan-swift") return "unsupported-bridge";
  const { status, recovery } = answer.summary;
  if (recovery === "unknown") return "recovery-unknown";

  const readAt = steps.map(({ evidence }) => evidence === null ? Number.NaN : Math.floor(Date.parse(evidence.observedAt) / 1000));
  const observedAt = Math.min(...readAt), expiresAt = observedAt + MAX_AGE_SECONDS;
  // Phrased so that a missing time, which is NaN, fails too.
  if (!(Math.max(...readAt) <= now + MAX_AHEAD_SECONDS && now < expiresAt)) return "evidence-stale";
  if (status !== "expired" || recovery !== "recoverable" || deadline === null) return "not-expired";
  // The order can still be filled in the second of the deadline itself. A reading may be ahead, so the clock counts too.
  if (now <= deadline || observedAt <= deadline) return "evidence-stale";
  if (steps.find(({ step }) => step === "source")?.status !== "finalized") return "payment-not-final";
  return Object.freeze({ provider, transferId, sourceNetwork, destinationNetwork, status, recovery, text: ESCROW_RECOVERY_COPY,
    observedAt, expiresAt });
}

function none(refusal: EscrowRecoveryRefusal, notice: EscrowRecoveryNotice | null = null,
  recipientId: string | null = null): EscrowRecoveryPreview {
  return Object.freeze({ synthetic: true, outcome: "none", refusal, notice, recipientId, routes: Object.freeze([]) });
}

/**
 * Preview whether a bridge transfer's owner would be told at `now` (Unix seconds) that its escrow may be
 * recoverable.
 *
 * The checks run in this order: preference owner, transfer record, owner binding, custody, bridge,
 * evidence, opted-in channels, delivery before the evidence expires. The first that fails is the refusal.
 * A preview for the wrong account says nothing about the transfer. A malformed clock or malformed,
 * duplicate or non-orders preferences throw instead, as in previewOrderFinalRouting.
 */
export function escrowRecoveryPreview(source: EscrowRecoverySource, owner: BridgeOwnerBinding, settings: OrderRoutingSettings,
  now: number): EscrowRecoveryPreview {
  if (!isNotificationTime(now)) throw new Error("Invalid notification clock");
  const { ownerId, byChannel } = checkSettings(settings);
  const binding = record(owner, ["synthetic", "provider", "transferId", "ownerId"]);
  if (binding?.synthetic !== true || !validId(binding.ownerId)) return none("unbound-owner");
  const recipientId = binding.ownerId;
  if (ownerId !== recipientId) return none("preferences-not-owner");

  const fields = record(source, ["transfer", "observations", "recipient", "escrow"]);
  const timeline = fields && timelineOf(fields.transfer, fields.observations);
  if (!fields || !timeline) return none("invalid-record");
  // The timeline carries a checked copy, so these are the names of the transfer that was judged.
  const { provider, transferId } = timeline.transfer;
  if (binding.provider !== provider || binding.transferId !== transferId) return none("unbound-owner");

  // summarizeBridgeRecovery checks both words.
  const custody = { recipient: fields.recipient, escrow: fields.escrow } as Pick<BridgeRecoveryRecord, "recipient" | "escrow">;
  const notice = provenNotice(timeline, custody, now);
  if (typeof notice === "string") return none(notice);
  if (!byChannel.some(preference => preference?.enabled === true)) return none("no-enabled-channel", notice, recipientId);
  const routes = channelRoutes(byChannel, now).map((route): EscrowRecoveryChannelRoute =>
    route.notBefore === null || route.notBefore < notice.expiresAt ? route : Object.freeze({ channel: route.channel, delivery: null,
      skipped: "evidence-expires-first", notBefore: null, deferredSeconds: null, deferredBy: Object.freeze([]) }));
  if (routes.every(route => route.delivery === null)) return none("evidence-expires-before-delivery", notice, recipientId);
  return Object.freeze({ synthetic: true, outcome: "routed", refusal: null, notice, recipientId, routes: Object.freeze(routes) });
}
