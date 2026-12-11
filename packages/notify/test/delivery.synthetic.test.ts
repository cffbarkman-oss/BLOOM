import assert from "node:assert/strict";
import { test } from "node:test";
import { webhookPreviewOrigin } from "@bark/alerts";
import { EXTERNAL_DELIVERY, previewWebhookDestination } from "../src/delivery.js";

test("external delivery channels are disabled immutable flags, with no credential configuration or worker", () => {
  assert.deepEqual(EXTERNAL_DELIVERY, { email: false, push: false, webhook: false });
  assert.ok(Object.isFrozen(EXTERNAL_DELIVERY));
  const propertyNames = Object.keys(EXTERNAL_DELIVERY).sort();
  assert.deepEqual(propertyNames, ["email", "push", "webhook"]);
});

test("webhook destination preview shares @bark/alerts validation and origin-only redaction", () => {
  const destination = "https://example.invalid:8443/fixture-path?label=fixture-query#fixture-fragment";
  const origin = previewWebhookDestination(destination);
  assert.equal(origin, "https://example.invalid:8443");
  assert.equal(origin, webhookPreviewOrigin(destination));
  assert.equal(previewWebhookDestination("https://fixture-user:fixture-pass@example.invalid/fixture-path"), "https://example.invalid");
});

test("invalid webhook preview has redacted diagnostic", () => {
  for (const invalid of ["not-a-url-with-fixture-detail", "http://example.invalid/fixture-detail", "file:///fixture-detail"]) {
    assert.throws(() => previewWebhookDestination(invalid), { message: "not a valid HTTPS webhook URL" });
  }
});

test.todo("TODO(frontier: F14): approved external notification transport/destination binding, disclosure and revocation (Q05)");
