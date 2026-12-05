import { array, choices, literal, nonnegative, nullable, obj, pagination, ref, str, type WireRoute } from "./wire-schema.js";

/** Closed inbox DTO; neither recipient identities nor delivery configuration are exposed. */
export interface NotificationInboxItem {
  readonly synthetic: true;
  readonly id: string;
  readonly category: "launch" | "lifecycle" | "claims" | "social" | "support" | "moderation" | "wallet-activity";
  readonly title: string;
  readonly body: string;
  readonly href: string;
  readonly createdAt: number;
  readonly acknowledgedAt: number | null;
}

export interface NotificationInboxPage {
  readonly synthetic: true;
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
const href = { ...str, pattern: "^/v1/(wallet-tracking|views/(r1/((project|lifecycle|claims)/[A-Za-z0-9](?:[A-Za-z0-9._-]|%3A)*|support)|r2/(moderation|profile/[A-Za-z0-9](?:[A-Za-z0-9._-]|%3A)*)))$" };

export const notifySchemas = {
  NotificationInboxItem: obj({
    synthetic: literal(true), id, category: choices("launch", "lifecycle", "claims", "social", "support", "moderation", "wallet-activity"),
    title: str, body: str, href, createdAt: nonnegative, acknowledgedAt: nullable(nonnegative),
  }),
  NotificationInboxPage: obj({ synthetic: literal(true), items: array(ref("NotificationInboxItem")), nextCursor: str }, ["nextCursor"]),
  NotificationAcknowledgement: obj({ synthetic: literal(true), acknowledged: literal(true), id, acknowledgedAt: nonnegative }),
};

export const notifyWire: Record<string, WireRoute> = {
  "/notifications/inbox": { query: pagination, response: ref("NotificationInboxPage") },
  "/notifications/inbox/:notificationId/ack": { response: ref("NotificationAcknowledgement") },
};
