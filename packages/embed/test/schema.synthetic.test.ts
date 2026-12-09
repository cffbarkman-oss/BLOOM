import assert from "node:assert/strict";
import { test } from "node:test";
import { embedRenderState, verifyEmbed } from "../src/embed.js";

// Synthetic application inputs only. The placeholder policy material is never used
// for signing: these checks exercise the schema before cryptographic operations.
const fixture = {
  synthetic: true,
  request: {
    partnerId: "fixture-partner",
    mint: "11111111111111111111111111111111",
    theme: "dark",
    expiresAt: 120,
  },
  policy: {
    // Test-only placeholder, exactly 32 bytes; never a real credential.
    secret: "unused-in-schema-checks-".padEnd(32, "0"),
    partners: { "fixture-partner": { enabled: true, origins: ["https://example.test"] } },
  },
};

function verify(request: unknown = fixture.request, policy: unknown = fixture.policy, now: unknown = 60) {
  return verifyEmbed(request, policy, now);
}

test("embed requests require records, a partner ID and a supported theme", () => {
  for (const request of [
    null, [], "query string",
    { ...fixture.request, partnerId: "" },
    { ...fixture.request, partnerId: "   " },
    { ...fixture.request, theme: undefined },
    { ...fixture.request, theme: "automatic" },
    { ...fixture.request, origin: 42 },
  ]) {
    assert.deepEqual(verify(request), { ok: false, reason: "invalid-request" });
  }
});

test("mint must be an explicit string", () => {
  assert.deepEqual(verify({ ...fixture.request, mint: undefined }), { ok: false, reason: "missing-mint" });
  for (const mint of [null, 42, [], {}]) {
    assert.deepEqual(verify({ ...fixture.request, mint }), { ok: false, reason: "invalid-mint" });
  }
});

test("the clock must provide an exact nonnegative Unix second", () => {
  for (const now of [null, "60", NaN, Infinity, -Infinity, -1, 60.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(verify(fixture.request, fixture.policy, now), { ok: false, reason: "invalid-clock" });
  }
});

test("expiry must provide an exact nonnegative Unix second", () => {
  for (const expiresAt of [undefined, null, "120", NaN, Infinity, -Infinity, -1, 120.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(verify({ ...fixture.request, expiresAt }), { ok: false, reason: "invalid-expiry" });
  }
});

test("policy records require nonempty configuration material, boolean flags and origin arrays", () => {
  for (const policy of [
    null, [],
    { ...fixture.policy, secret: undefined },
    { ...fixture.policy, secret: "   " },
    { ...fixture.policy, secret: " ".repeat(32) },
    { ...fixture.policy, secret: fixture.policy.secret.slice(0, 31) },
    { ...fixture.policy, maxLifetimeSeconds: 0 },
    { ...fixture.policy, maxLifetimeSeconds: -1 },
    { ...fixture.policy, maxLifetimeSeconds: 1.5 },
    { ...fixture.policy, maxLifetimeSeconds: "3600" },
    { ...fixture.policy, maxLifetimeSeconds: Number.MAX_SAFE_INTEGER + 1 },
    { ...fixture.policy, partners: [] },
    { ...fixture.policy, partners: { "fixture-partner": null } },
    { ...fixture.policy, partners: { "fixture-partner": { enabled: "true", origins: [] } } },
    { ...fixture.policy, partners: { "fixture-partner": { enabled: true, origins: "https://example.test" } } },
    { ...fixture.policy, partners: { "fixture-partner": { enabled: true, origins: [undefined] } } },
  ]) {
    assert.deepEqual(verify(fixture.request, policy), { ok: false, reason: "invalid-policy" });
  }
});

test("configured and observed origins must be exact serialized web origins", () => {
  for (const origin of ["example.test", "https://example.test/path", "https://example.test/", "https://example.test:443", "https://*.example.test"]) {
    const policy = {
      ...fixture.policy,
      partners: { "fixture-partner": { enabled: true, origins: [origin] } },
    };
    assert.deepEqual(verify(fixture.request, policy), { ok: false, reason: "invalid-policy" });
    assert.deepEqual(verify({ ...fixture.request, origin }), { ok: false, reason: "invalid-request" });
  }
});

test("valid schema and clock boundaries reach the missing-signature state", () => {
  const request = { ...fixture.request, expiresAt: Number.MAX_SAFE_INTEGER, origin: "https://example.test" };
  assert.deepEqual(verify(request, fixture.policy, 0), { ok: false, reason: "missing-signature" });
  const capped = { ...fixture.policy, maxLifetimeSeconds: Number.MAX_SAFE_INTEGER };
  assert.deepEqual(verify(request, capped, 0), { ok: false, reason: "missing-signature" });
});

test("embed failures share one unavailable state", () => {
  const unavailable = { state: "unavailable", message: "Widget unavailable" };
  for (const result of [
    verify(null), verify({ ...fixture.request, mint: "" }),
    verify({ ...fixture.request, expiresAt: null }), verify(fixture.request, null),
    verify(fixture.request, fixture.policy, undefined), verify(),
  ]) assert.deepEqual(embedRenderState(result), unavailable);
  assert.deepEqual(embedRenderState({ ok: true }), { state: "ready" });
});
