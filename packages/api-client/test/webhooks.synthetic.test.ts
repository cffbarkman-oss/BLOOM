import assert from "node:assert/strict";
import { test } from "node:test";
import { schemaProblems } from "../src/index.js";
import { schemas } from "../src/generated.js";

const fixture = { synthetic: true, url: "https://receiver.example.invalid/hook" };
test("webhook scope schemas require a nonempty unique subset of the read-only event scopes", () => {
  const schema = schemas.WebhookSubscriptionInput!;
  for (const scopes of [["alert.fired"], ["project.observed", "listing.status.changed", "alert.fired"]]) {
    assert.deepEqual(schemaProblems(schema, { url: fixture.url, scopes }, schemas), []);
  }
  for (const scopes of [[], ["alert.fired", "alert.fired"], ["order.executed"],
    ["project.observed", "listing.status.changed", "alert.fired", "alert.fired"]]) {
    assert.notEqual(schemaProblems(schema, { url: fixture.url, scopes }, schemas).length, 0);
  }
});
