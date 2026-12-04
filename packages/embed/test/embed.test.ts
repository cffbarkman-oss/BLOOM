import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalPayload,
  embedUrl,
  signEmbed,
  verifyEmbed,
  type EmbedPolicy,
  type EmbedRequest,
} from "../src/embed.js";

const SECRET = "test-secret-do-not-use";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function policy(overrides: Partial<EmbedPolicy["partners"][string]> = {}): EmbedPolicy {
  return {
    secret: SECRET,
    partners: {
      "token-page": { enabled: true, origins: ["https://example.com"], ...overrides },
    },
  };
}

function request(overrides: Partial<EmbedRequest> = {}): EmbedRequest {
  const base = {
    partnerId: "token-page",
    mint: MINT,
    theme: "dark" as const,
    expiresAt: 2_000_000_000,
  };
  return { ...base, signature: signEmbed(base, SECRET), ...overrides };
}

test("a correctly signed request verifies", () => {
  assert.deepEqual(verifyEmbed(request(), policy(), 1_900_000_000), { ok: true });
});

test("editing a parameter invalidates the signature", () => {
  const signed = request();
  const tampered = { ...signed, mint: "So11111111111111111111111111111111111111112" };
  assert.deepEqual(verifyEmbed(tampered, policy(), 1_900_000_000), { ok: false, reason: "bad-signature" });
});

test("a different theme is a different signature", () => {
  const signed = request();
  assert.deepEqual(
    verifyEmbed({ ...signed, theme: "light" }, policy(), 1_900_000_000),
    { ok: false, reason: "bad-signature" },
  );
});

test("expiry is enforced", () => {
  assert.deepEqual(verifyEmbed(request(), policy(), 2_000_000_001), { ok: false, reason: "expired" });
});

test("unknown and disabled partners are refused before the signature is checked", () => {
  assert.deepEqual(
    verifyEmbed(request({ partnerId: "stranger" }), policy(), 1_900_000_000),
    { ok: false, reason: "unknown-partner" },
  );
  assert.deepEqual(
    verifyEmbed(request(), policy({ enabled: false }), 1_900_000_000),
    { ok: false, reason: "partner-disabled" },
  );
});

test("the kill switch works without a new signature", () => {
  const signed = request();
  assert.deepEqual(verifyEmbed(signed, policy({ enabled: false }), 1_900_000_000), {
    ok: false,
    reason: "partner-disabled",
  });
});

test("origins are exact match only", () => {
  const signed = request({ origin: "https://evil.example" });
  assert.deepEqual(verifyEmbed(signed, policy(), 1_900_000_000), { ok: false, reason: "origin-not-allowed" });
  assert.deepEqual(
    verifyEmbed({ ...signed, origin: "https://example.com" }, policy(), 1_900_000_000),
    { ok: true },
  );
});

test("a malformed mint is refused rather than rendered", () => {
  assert.deepEqual(
    verifyEmbed(request({ mint: "not-a-mint" }), policy(), 1_900_000_000),
    { ok: false, reason: "invalid-mint" },
  );
  assert.deepEqual(verifyEmbed(request({ mint: "" }), policy(), 1_900_000_000), {
    ok: false,
    reason: "missing-mint",
  });
});

test("missing and malformed signatures are distinguished from wrong ones", () => {
  const unsigned = { ...request() };
  delete unsigned.signature;
  assert.deepEqual(verifyEmbed(unsigned, policy(), 1_900_000_000), { ok: false, reason: "missing-signature" });
  assert.deepEqual(
    verifyEmbed({ ...unsigned, signature: "short" }, policy(), 1_900_000_000),
    { ok: false, reason: "malformed-signature" },
  );
});

test("the canonical payload is stable and unambiguous", () => {
  const payload = canonicalPayload({ partnerId: "a", mint: MINT, theme: "dark", expiresAt: 1 });
  assert.equal(payload, JSON.stringify(["a", MINT, "dark", 1]));
  // a separator-based encoding would collide here; JSON does not
  assert.notEqual(payload, canonicalPayload({ partnerId: "a|" + MINT, mint: "x", theme: "dark", expiresAt: 1 }));
  assert.notEqual(
    canonicalPayload({ partnerId: "a|b", mint: MINT, theme: "dark", expiresAt: 1 }),
    canonicalPayload({ partnerId: "a", mint: "b|" + MINT, theme: "dark", expiresAt: 1 }),
  );
});

test("embedUrl produces a verifiable URL", () => {
  const url = embedUrl("https://bark.example", { partnerId: "token-page", mint: MINT, theme: "dark", expiresAt: 2_000_000_000 }, SECRET);
  const parsed = new URL(url);
  assert.equal(parsed.pathname, "/embed");
  assert.equal(parsed.searchParams.get("mint"), MINT);
  const verified = verifyEmbed(
    {
      partnerId: parsed.searchParams.get("partner") as string,
      mint: parsed.searchParams.get("mint") as string,
      theme: parsed.searchParams.get("theme") as "dark",
      expiresAt: Number(parsed.searchParams.get("exp")),
      signature: parsed.searchParams.get("sig") as string,
    },
    policy(),
    1_900_000_000,
  );
  assert.deepEqual(verified, { ok: true });
});

test("the exact expiry second is excluded", () => {
  const signed = request();
  assert.deepEqual(verifyEmbed(signed, policy(), signed.expiresAt - 1), { ok: true });
  assert.deepEqual(verifyEmbed(signed, policy(), signed.expiresAt), { ok: false, reason: "expired" });
});
