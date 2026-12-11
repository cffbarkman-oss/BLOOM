/** Private local notification fixture; never binds a real recipient or delivery adapter. */
import assert from "node:assert/strict";
import type { ClaimReceipt } from "@bark/ledger";
import { claimNotificationEvent, NotificationEngine } from "@bark/notify";
import type { NotificationOptions, NotificationPrincipalBinding } from "@bark/server";

export function notificationFixture(now: number, userId = "synthetic-notification-recipient") {
  const backend = new NotificationEngine({ synthetic: true, retentionSeconds: 86_400, dedupeWindowSeconds: 30, maxEntries: 100 });
  backend.setPreference(userId, { category: "claims", channel: "in-app", enabled: true });
  const at = new Date(now * 1000).toISOString();
  // Arbitrary recorded synthetic amount, not calculated or surfaced by Bark.
  const receipt: ClaimReceipt = {
    synthetic: true, kind: "claimReceipt", id: "synthetic-claim-status-event",
    projectId: "synthetic-claim-project", recordedAt: at, beneficiaryId: "synthetic-beneficiary",
    claimRequestId: "synthetic-claim-request", idempotencyKey: "synthetic-claim-observation",
    amount: 900719925474099312345n,
    asset: { kind: "chainAsset", assetId: "synthetic-claim-asset", chain: "localnet", decimals: 9 },
    evidence: { status: "observed", reference: { id: "synthetic-claim-proof", source: "fixture", observedAt: at } },
  };
  const event = claimNotificationEvent(receipt, {
    synthetic: true, sourceEventId: receipt.id, projectId: receipt.projectId,
    beneficiaryId: receipt.beneficiaryId, recipientIds: [userId],
  });
  assert.ok(event);
  backend.ingest(event, now);
  backend.ingest(event, now);
  const items = backend.listInbox(userId, now);
  assert.equal(items.length, 1, "source replay converges to a single status-only inbox item");
  const id = items[0]!.id;
  const binding: NotificationPrincipalBinding = { userId, canWrite: true };
  const options = (credentialId: string): NotificationOptions => ({
    synthetic: true, backend, bind: id => id === credentialId ? binding : null,
  });
  return { synthetic: true as const, backend, binding, options, id };
}
