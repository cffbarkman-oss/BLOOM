/** Only synthetic, closed event categories enter the local notification backend. */
export const NOTIFICATION_CATEGORIES = Object.freeze([
  "launch", "lifecycle", "claims", "social", "support", "moderation", "wallet-activity", "market-alert",
] as const);
export type NotificationCategory = typeof NOTIFICATION_CATEGORIES[number];
export const NOTIFICATION_CHANNELS = Object.freeze(["in-app", "email", "push", "webhook"] as const);
export type NotificationChannel = typeof NOTIFICATION_CHANNELS[number];
export type ExternalChannel = Exclude<NotificationChannel, "in-app">;

/** A normalized observation; adapters must bind an authorized audience, use a
 * durable source event ID and stable source timestamp, never retry time. */
export interface NotificationEvent {
  readonly synthetic: true;
  readonly eventId: string;
  readonly kind: NotificationCategory;
  readonly subjectId: string;
  readonly recipientIds: readonly string[];
  /** Integer Unix seconds, from the original source observation. */
  readonly observedAt: number;
}

export interface NotificationRule {
  readonly category: NotificationCategory;
  readonly title: string;
  readonly body: string;
  readonly view: "project" | "lifecycle" | "claims" | "profile" | "support" | "moderation" | "wallet-tracking" | "market-source";
}

/** Start inclusive, end exclusive; HH:mm civil times in an IANA time zone.
 * A window can cross midnight; equal endpoints are rejected. */
export interface QuietHours {
  readonly timeZone: string;
  readonly start: string;
  readonly end: string;
}

/** Exact per-category/per-channel opt-in. A daily digest is a delivery-slot
 * preference; individual rows retain their own references and are not merged. */
export interface Preference {
  readonly category: NotificationCategory;
  readonly channel: NotificationChannel;
  readonly enabled: boolean;
  readonly quietHours?: QuietHours;
  readonly digest?: "immediate" | "daily";
  /** Required only for daily digest, as a HH:mm local civil time. */
  readonly digestAt?: string;
  readonly digestTimeZone?: string;
}

export interface NotificationConfig {
  readonly synthetic: true;
  /** TODO(Q05): host-specified synthetic duration, not an approved policy. */
  readonly retentionSeconds: number;
  readonly dedupeWindowSeconds: number;
  /** Hard per-map memory limit for the local prototype. */
  readonly maxEntries: number;
}

/** Synthetic host binding for the opt-in private tracking category. The
 * subjectId is an opaque, non-reusable tracking record ID, NOT an address.
 * Check the current membership incarnation and original event time. No
 * wallet-to-person attribution or public audience is established here.
 * TODO(Q14): only an explicitly enabled synthetic data-layer host may bind.
 */
export interface WalletActivityAccess {
  readonly synthetic: true;
  readonly enabled: true;
  readonly allows: (userId: string, subjectId: string, observedAt: number, eventId: string) => boolean;
}

export interface InboxItem {
  readonly synthetic: true;
  readonly id: string;
  readonly category: NotificationCategory;
  readonly title: string;
  readonly body: string;
  readonly href: string;
  readonly createdAt: number;
  readonly acknowledgedAt: number | null;
}

/** External rows are only delivery intents: every channel is permanently
 * disabled in this model, even with user opt-in. No destinations are stored. */
export interface OutboxMessage {
  readonly synthetic: true;
  readonly id: string;
  readonly userId: string;
  readonly channel: ExternalChannel;
  readonly category: NotificationCategory;
  readonly title: string;
  readonly body: string;
  readonly href: string;
  readonly createdAt: number;
  readonly notBefore: number;
  readonly state: "disabled";
}
