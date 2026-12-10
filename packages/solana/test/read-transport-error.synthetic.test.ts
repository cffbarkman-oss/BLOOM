import assert from "node:assert/strict";
import { test } from "node:test";
import { ReadTransportError } from "../src/read-transport-error.js";

test("AUD-113: shared error metadata contains only host and bounded body summary", () => {
  const fixture = {
    synthetic: true,
    endpoint: "https://synthetic-user:synthetic-password@provider.example.invalid/path?api-key=synthetic#fragment",
    body: "synthetic diagnostic ".repeat(100),
  };
  const error = new ReadTransportError("HTTP failure", fixture.endpoint, {
    status: 503, code: 503, detail: fixture.body,
  });
  assert.equal(error.message, "HTTP failure (code=503, status=503, host=provider.example.invalid)");
  assert.equal(error.providerBody, "[redacted provider body; truncated]");
  assert.deepEqual(error.toJSON(), { status: 503, code: 503, host: "provider.example.invalid" });
  assert.equal(error.debugDetail(), undefined);
  assert.equal(error.cause, undefined);
  const noBody = new ReadTransportError("transport failure", fixture.endpoint);
  assert.equal(noBody.providerBody, null);
});
