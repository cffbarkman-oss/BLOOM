import { webhookPreviewOrigin } from "@bark/alerts";
import type { ExternalChannel, OutboxMessage } from "./types.js";

/** The outbox persists disabled intents only. No executable send loop or host
 * adapter implementation is shipped; these interfaces separate a later
 * qualified transport from recording notification intent.
 * TODO(frontier: F14) Q05: approved delivery/consent/privacy, audience recheck,
 * credential and destination resolution, retry, revocation and retention policy.
 */
export const EXTERNAL_DELIVERY = Object.freeze({ email: false, push: false, webhook: false } as const);

/** A future transport input is an explicitly qualified projection, NOT an
 * OutboxMessage (whose state is always disabled). No URL or credential belongs
 * to the outbox; any approved transport would resolve the destination privately.
 */
export type DeliveryEnvelope<C extends ExternalChannel> = Pick<OutboxMessage,
  "id" | "userId" | "category" | "title" | "body" | "href"> & {
    readonly channel: C;
    readonly synthetic: true;
    readonly state?: never;
  };

export type DeliveryResult =
  | { readonly status: "delivered" }
  | { readonly status: "failed" | "unknown" };

export interface ExternalChannelAdapter<C extends ExternalChannel> {
  readonly channel: C;
  send(message: DeliveryEnvelope<C>): Promise<DeliveryResult>;
}

export type EmailAdapter = ExternalChannelAdapter<"email">;
export type PushAdapter = ExternalChannelAdapter<"push">;
export type WebhookAdapter = ExternalChannelAdapter<"webhook">;

/** Reuse @bark/alerts' HTTPS URL syntax check and origin-only redaction.
 * This is a preview, NOT a live egress validator. No DNS, redirect resolution,
 * private-address checks or network access; an accepted preview does not enable delivery.
 */
export function previewWebhookDestination(destination: string): string {
  return webhookPreviewOrigin(destination);
}
