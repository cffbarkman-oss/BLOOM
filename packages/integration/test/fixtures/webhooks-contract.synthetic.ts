import { WebhookService } from "@bark/webhooks";
import type { WebhookOptions, WebhookPrincipalBinding } from "@bark/server";

/** Local-only management fixture: no sender or worker bound. */
export function webhooksFixture(ownerId = "synthetic-webhook-owner") {
  const backend = new WebhookService({ synthetic: true });
  const created = backend.create(ownerId, { url: "https://receiver.example.invalid/hook", scopes: ["alert.fired"] });
  const binding: WebhookPrincipalBinding = { ownerId, canWrite: true };
  const options = (credentialId: string, grant: WebhookPrincipalBinding | null = binding): WebhookOptions => ({
    synthetic: true, backend, bind: id => id === credentialId ? grant : null,
  });
  return { synthetic: true as const, backend, binding, id: created.subscription.id, options };
}
