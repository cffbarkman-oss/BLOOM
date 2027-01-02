export const WEBHOOK_SCOPES = Object.freeze(["project.observed", "listing.status.changed", "alert.fired"] as const);
export type WebhookScope = typeof WEBHOOK_SCOPES[number];

/** Only trusted, explicitly authorized synthetic source adapters may supply these. */
export interface WebhookEvent {
  readonly synthetic: true;
  readonly id: string;
  readonly kind: WebhookScope;
  readonly subjectId: string;
  readonly observedAt: number;
  readonly recipientIds: readonly string[];
  /** S118 private market occurrence; always checked against the actual firing. */
  readonly marketAlert?: true;
}
export interface WebhookSubscription {
  readonly synthetic: true;
  readonly id: string;
  readonly url: string;
  readonly scopes: readonly WebhookScope[];
}
export interface SubscriptionInput { readonly url: string; readonly scopes: readonly WebhookScope[] }
/** How many subscriptions one owner holds, and the most that this owner may hold. `allowed` promises no free place:
 * all owners also share `maxSubscriptions`, and this view does not show how much of it is left. */
export interface WebhookSubscriptionUsage {
  readonly synthetic: true;
  readonly used: number;
  readonly allowed: number;
}
export interface DeliveryLog {
  readonly synthetic: true;
  readonly deliveryId: string;
  readonly eventId: string;
  readonly kind: WebhookScope;
  /** Sends so far to the URL this row was queued for. An occurrence queued again for a new URL starts from zero
   * there and keeps its `deliveryId`. */
  readonly attempt: number;
  readonly at: number;
  readonly outcome: "delivered" | "retry" | "dead-letter" | "cancelled";
  readonly status?: number;
}
