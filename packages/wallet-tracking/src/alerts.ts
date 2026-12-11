import type { NotificationEvent, WalletActivityAccess } from "@bark/notify";
import type { WalletTrackingStore } from "./store.js";

const opaqueId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const principalId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);
const eventKey = (trackingId: string, activityId: string) => `wallet-activity:${trackingId}:${activityId}`;

/** A host-selected user's current synthetic tracking record and accepted
 * observation authorize a private notice. Never enumerate who tracks an
 * address, trust a caller-supplied event payload, or use an ingest timestamp.
 * This adapter does not invoke the engine or perform any external delivery.
 */
export function walletActivityNotificationEvent(tracking: WalletTrackingStore, userId: string, trackingId: string,
  activityId: string): NotificationEvent | null {
  if (tracking.enabled !== true || !principalId(userId) || !opaqueId(trackingId) || !opaqueId(activityId)) return null;
  try {
    const activity = tracking.alertEligible(userId, trackingId, activityId);
    if (activity?.synthetic !== true || activity.id !== activityId || !Number.isSafeInteger(activity.blockTime) || activity.blockTime < 0) return null;
    return { synthetic: true, kind: "wallet-activity", eventId: eventKey(trackingId, activityId), subjectId: trackingId,
      observedAt: activity.blockTime, recipientIds: [userId] };
  } catch { return null; }
}

/** Use with the prompt-63 engine. Current membership and observation are
 * rechecked on both ingest and read/ack. Deleted IDs never regain audience
 * access, including when the same address is tracked again later.
 * TODO(frontier: F14): Q05/Q14 approval for real-purpose tracking notices.
 */
export function walletActivityNotificationAccess(tracking: WalletTrackingStore): WalletActivityAccess | undefined {
  if (tracking.enabled !== true) return undefined;
  return Object.freeze({ synthetic: true, enabled: true,
    allows: (userId: string, trackingId: string, observedAt: number, eventId: string) => {
      if (typeof eventId !== "string") return false;
      const match = /^wallet-activity:([0-9a-f]{64}):([0-9a-f]{64})$/.exec(eventId);
      if (!match || match[1] !== trackingId) return false;
      const normalized = walletActivityNotificationEvent(tracking, userId, trackingId, match[2]);
      return normalized !== null && normalized.eventId === eventId && normalized.observedAt === observedAt;
    },
  });
}
