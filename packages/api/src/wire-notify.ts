import { array, choices, literal, nonnegative, nullable, obj, pagination, ref, str, type WireRoute } from "./wire-schema.js";

/** Closed inbox DTO; neither recipient identities nor delivery configuration are exposed. */
export interface NotificationInboxItem {
  readonly synthetic: true;
  readonly id: string;
  readonly category: "launch" | "lifecycle" | "claims" | "social" | "support" | "moderation" | "wallet-activity" | "market-alert";
  /** What a creator's notice is about. Only a lifecycle notice has it, and not every one. */
  readonly alert?: "launch-stage-recorded" | "launch-graduated" | "launch-needs-review";
  readonly title: string;
  readonly body: string;
  readonly href: string;
  readonly createdAt: number;
  readonly acknowledgedAt: number | null;
  /** "unknown": the notice may have been read before a restart. Never show it as unread. */
  readonly read: "read" | "unread" | "unknown";
}

export interface NotificationInboxPage {
  readonly synthetic: true;
  /** How much of this user's read history the service knows. */
  readonly coverage: "complete" | "partial" | "stale" | "unknown";
  /** Unread notices in the whole inbox, not only on this page. Null: not known. */
  readonly unread: number | null;
  readonly items: readonly NotificationInboxItem[];
  readonly nextCursor?: string;
}

export interface NotificationAcknowledgement {
  readonly synthetic: true;
  readonly acknowledged: true;
  readonly id: string;
  readonly acknowledgedAt: number;
}

const id = { ...str, pattern: "^[0-9a-f]{64}$" };
const href = { ...str, pattern: "^/(?:v1/(?:wallet-tracking|views/(?:r1/(?:(?:project|lifecycle|claims)/[A-Za-z0-9](?:[A-Za-z0-9._-]|%3A)*|support)|r2/(?:moderation|profile/[A-Za-z0-9](?:[A-Za-z0-9._-]|%3A)*))|market/[A-Za-z0-9](?:[A-Za-z0-9._-]|%3A)*/candles\\?chain=[A-Za-z0-9](?:[A-Za-z0-9._-]|%3A)*&interval=(?:1s|1m|5m|15m|1h|4h|1d)&commitment=(?:confirmed|finalized)&from=[0-9]+&to=[0-9]+)|market/projects/[A-Za-z0-9](?:[A-Za-z0-9._-]|%3A)*(?:/holders)?)$" };

export const notifySchemas = {
  NotificationInboxItem: obj({
    synthetic: literal(true), id, category: choices("launch", "lifecycle", "claims", "social", "support", "moderation", "wallet-activity", "market-alert"),
    title: str, body: str, href, createdAt: nonnegative, acknowledgedAt: nullable(nonnegative),
    read: { ...choices("read", "unread", "unknown"), description: "Unknown means the notice may already have been read before a service restart. It is never unread." },
    alert: { ...choices("launch-stage-recorded", "launch-graduated", "launch-needs-review"),
      description: "Only on a lifecycle notice to a launch's creator. It says what was recorded when the notice was made. It is not the launch's status now. A lifecycle notice without it only says that a status changed." },
  }, ["alert"]),
  NotificationInboxPage: obj({ synthetic: literal(true),
    coverage: { ...choices("complete", "partial", "stale", "unknown"),
      description: "How much of this user's read history the service knows. Unless it is complete, notices may be missing and an empty inbox does not mean nothing new." },
    unread: { ...nullable(nonnegative), description: "Unread notices in the whole inbox, the same on every page. Null means not known, never zero." },
    items: array(ref("NotificationInboxItem")), nextCursor: str }, ["nextCursor"]),
  NotificationAcknowledgement: obj({ synthetic: literal(true), acknowledged: literal(true), id, acknowledgedAt: nonnegative }),
};

export const notifyWire: Record<string, WireRoute> = {
  "/notifications/inbox": { query: pagination, response: ref("NotificationInboxPage") },
  "/notifications/inbox/:notificationId/ack": { response: ref("NotificationAcknowledgement") },
};
