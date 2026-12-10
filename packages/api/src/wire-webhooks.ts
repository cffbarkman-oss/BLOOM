import { array, choices, literal, nonnegative, obj, ref, str, type WireRoute } from "./wire-schema.js";

/** The only event scopes; HTTP never accepts an arbitrary event or payload. */
export type WebhookScopeDto = "project.observed" | "listing.status.changed" | "alert.fired";
export interface WebhookSubscriptionInput { readonly url: string; readonly scopes: readonly WebhookScopeDto[] }
export interface WebhookSubscriptionDto extends WebhookSubscriptionInput { readonly synthetic: true; readonly id: string }
export interface WebhookCreatedDto { readonly synthetic: true; readonly subscription: WebhookSubscriptionDto; readonly secret: string }
export interface WebhookSubscriptionListDto { readonly synthetic: true; readonly items: readonly WebhookSubscriptionDto[] }
export interface WebhookDeletedDto { readonly synthetic: true; readonly deleted: true; readonly id: string }
export interface WebhookDeliveryLogDto {
  readonly synthetic: true;
  readonly deliveryId: string;
  readonly eventId: string;
  readonly kind: WebhookScopeDto;
  readonly attempt: number;
  readonly at: number;
  readonly outcome: "delivered" | "retry" | "dead-letter" | "cancelled";
  readonly status?: number;
}
export interface WebhookDeliveryLogsDto { readonly synthetic: true; readonly items: readonly WebhookDeliveryLogDto[] }

export const WEBHOOK_SUBSCRIPTION_ID_PATTERN = "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";
const id = { ...str, minLength: 36, maxLength: 36, pattern: WEBHOOK_SUBSCRIPTION_ID_PATTERN };
const scope = choices("project.observed", "listing.status.changed", "alert.fired");
const scopes = { ...array(scope), minItems: 1, maxItems: 3, uniqueItems: true, description: "One to three distinct event scopes." };
const url = { ...str, minLength: 1, maxLength: 2048, description: "HTTPS endpoint, no user info or fragment. HTTP loopback only in an explicitly configured synthetic test host." };
export const webhookSchemas = {
  WebhookSubscriptionInput: obj({ url, scopes }),
  WebhookSubscription: obj({ synthetic: literal(true), id, url, scopes }),
  WebhookCreated: obj({ synthetic: literal(true), subscription: ref("WebhookSubscription"),
    secret: { ...str, minLength: 43, maxLength: 43, pattern: "^[A-Za-z0-9_-]{43}$", description: "One-time signing secret; never returned by any other operation." } }),
  WebhookSubscriptionList: obj({ synthetic: literal(true), items: array(ref("WebhookSubscription")) }),
  WebhookDeleted: obj({ synthetic: literal(true), deleted: literal(true), id }),
  WebhookDeliveryLog: obj({ synthetic: literal(true), deliveryId: str, eventId: str, kind: scope,
    attempt: { ...nonnegative, description: "Recorded attempt ordinal." }, at: nonnegative,
    outcome: choices("delivered", "retry", "dead-letter", "cancelled"), status: { ...nonnegative, minimum: 100, maximum: 599 } }, ["status"]),
  WebhookDeliveryLogs: obj({ synthetic: literal(true), items: array(ref("WebhookDeliveryLog")) }),
};
export const webhookWire: Record<string, WireRoute> = {
  "/v1/webhooks/subscriptions": { response: ref("WebhookSubscriptionList") },
  "/v1/webhooks/subscriptions/create": { body: ref("WebhookSubscriptionInput"), response: ref("WebhookCreated") },
  "/v1/webhooks/subscriptions/:subscriptionId": { response: ref("WebhookSubscription") },
  "/v1/webhooks/subscriptions/:subscriptionId/update": { body: ref("WebhookSubscriptionInput"), response: ref("WebhookSubscription") },
  "/v1/webhooks/subscriptions/:subscriptionId/delete": { response: ref("WebhookDeleted") },
  "/v1/webhooks/subscriptions/:subscriptionId/deliveries": { response: ref("WebhookDeliveryLogs") },
};
