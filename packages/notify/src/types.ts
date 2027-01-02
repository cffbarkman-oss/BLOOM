/** Only synthetic, closed event categories enter the local notification backend. */
export const NOTIFICATION_CATEGORIES = Object.freeze([
  "launch", "lifecycle", "claims", "social", "support", "moderation", "wallet-activity", "market-alert",
] as const);
export type NotificationCategory = typeof NOTIFICATION_CATEGORIES[number];
/** First-party order alerts (owner decision 6 Dec #14, Q14 A): only about the
 * recipient's own order, never about another wallet. Deliberately NOT in
 * NOTIFICATION_CATEGORIES yet: the engine has no rule, catalogue copy or
 * kind-aware dedupe for it (alerts SPEC sections 4 D5 and 6), so
 * NotificationEngine.ingest still refuses an order alert and nothing is
 * delivered. A later wiring item admits it there. */
export const ORDER_NOTIFICATION_CATEGORY = "orders";
export type OrderNotificationCategory = typeof ORDER_NOTIFICATION_CATEGORY;
/** Alert kinds for an open order, in lifecycle order (SPEC 1.1). O3 outcome
 * unknown comes first, then O4 attempt closable. */
export const ORDER_ALERT_KINDS = Object.freeze(["order-outcome-unknown", "order-attempt-closable"] as const);
export type OrderAlertKind = typeof ORDER_ALERT_KINDS[number];
/** The alert kinds that end an order: O1 finalized and O2 reverted (SPEC 1.1). */
export const ORDER_FINAL_ALERT_KINDS = Object.freeze(["order-finalized", "order-reverted"] as const);
export type OrderFinalAlertKind = typeof ORDER_FINAL_ALERT_KINDS[number];
/** What a lifecycle alert tells a launch's creator, in SPEC 1.1 order. L1: a stage
 * was recorded. L2: the graduation is finalized. L3: a step needs review. */
export const LIFECYCLE_ALERT_KINDS = Object.freeze(["launch-stage-recorded", "launch-graduated", "launch-needs-review"] as const);
export type LifecycleAlertKind = typeof LIFECYCLE_ALERT_KINDS[number];
export const NOTIFICATION_CHANNELS = Object.freeze(["in-app", "email", "push", "webhook"] as const);
export type NotificationChannel = typeof NOTIFICATION_CHANNELS[number];
export type ExternalChannel = Exclude<NotificationChannel, "in-app">;

/** A normalized observation; adapters must bind an authorized audience, use a
 * durable source event ID and stable source timestamp, never retry time. */
export interface NotificationEvent {
  readonly synthetic: true;
  readonly eventId: string;
  readonly kind: NotificationCategory;
  /** Only for the category lifecycle, and then only for one person, the launch's creator.
   * It selects the copy and has its own repeat window. Without it the copy is neutral.
   * Use lifecycleAlertNotificationEvent, which takes it from the log record. */
  readonly alert?: LifecycleAlertKind;
  readonly subjectId: string;
  readonly recipientIds: readonly string[];
  /** Integer Unix seconds, from the original source observation. */
  readonly observedAt: number;
  /** Bad recipient IDs that the source adapter left out. An intake counts them as skipped. */
  readonly skippedRecipients?: number;
}

/** What one intake did. Each distinct valid ID and each bad ID is in exactly one count. */
export interface NotificationIntake {
  readonly synthetic: true;
  /** Has a new notice on at least one channel, perhaps a pending one. */
  readonly noticed: number;
  /** Taken in without a notice: no opt-in, an open window or a late slot. */
  readonly unnoticed: number;
  /** Taken in before. Nothing changed. */
  readonly repeated: number;
  /** Not taken in: the event has expired or this recipient has no access. */
  readonly refused: number;
  /** Bad IDs. Only a social event may have them. */
  readonly skipped: number;
}

/** A first-party order alert. Here `kind` is the alert kind. NotificationEvent
 * uses its own `kind` field for the category, so this type calls the category
 * `category`, like InboxItem and Preference. In the engine's own categories
 * only lifecycle has alert kinds, and there the kind is optional. For orders it is
 * required: without one an orders alert has no copy. All four kinds share this
 * shape. Without a type argument it is an open order's alert (O3 or O4). */
export interface OrderNotificationEvent<K extends OrderAlertKind | OrderFinalAlertKind = OrderAlertKind> {
  readonly synthetic: true;
  /** "orders:" plus a sha256 of (request ID, alert kind, signature, step) (SPEC D6). */
  readonly eventId: string;
  readonly category: OrderNotificationCategory;
  readonly kind: K;
  /** The order's request ID, never a token, project or wallet ID (SPEC D5). */
  readonly subjectId: string;
  /** Exactly the one owner the host bound to the order at order entry. */
  readonly recipientIds: readonly [string];
  /** Integer Unix seconds, from the order record's own transition time. */
  readonly observedAt: number;
  /** Index of the order-record history step this alert reports. Within one
   * order a later state has a higher step, so "latest state wins" needs no
   * clock comparison (SPEC H10). */
  readonly step: number;
}
/** An O1 or O2 alert. */
export type OrderFinalNotificationEvent = OrderNotificationEvent<OrderFinalAlertKind>;
/** Any order alert, O1 to O4. */
export type OrderAlertEvent = OrderNotificationEvent | OrderFinalNotificationEvent;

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

/** How many entries social notices may take in each store of the engine. Every
 * recipient takes at least one. The rest of maxEntries stays free for claims,
 * support and every other category. */
export interface SocialShare {
  /** For all social notices together. It must leave at least one entry to the others. */
  readonly maxEntries: number;
  /** The second limit: for the social notices of one actor. */
  readonly maxEntriesPerActor: number;
}

/** A social event did not fit its own limits. Nothing of it was stored. The
 * reserved entries are untouched. This never means that the engine is full. */
export class SocialShareError extends Error {
  constructor(readonly limit: "actor" | "share") { super(`Synthetic social notification ${limit === "actor" ? "limit of one actor" : limit} reached`); }
}

export interface NotificationConfig {
  readonly synthetic: true;
  /** TODO(Q05): host-specified synthetic duration, not an approved policy. */
  readonly retentionSeconds: number;
  readonly dedupeWindowSeconds: number;
  /** Hard per-map memory limit for the local prototype. */
  readonly maxEntries: number;
  /** Without it, social notices may take half of maxEntries. One actor may take half of that. */
  readonly social?: SocialShare;
}

/** Trusted host lookup: does this user block this actor now? Only `false` lists the notice. */
export type SocialBlockLookup = (userId: string, actorId: string) => boolean;

/** Synthetic host binding for the opt-in private tracking category. The
 * subjectId is an opaque, non-reusable tracking record ID, NOT an address.
 * Check the current membership incarnation and original event time. No
 * wallet-to-person attribution or public audience is established here.
 * The engine asks again on every read. A host that withdraws access calls
 * NotificationEngine.revokeWalletAccess, which does not wait for that.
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
  /** The alert kind of the event. Left out if it had none. */
  readonly alert?: LifecycleAlertKind;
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
