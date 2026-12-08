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

// Test-only placeholder, exactly 32 bytes of UTF-8 (the minimum); never a real credential.
const SECRET = "embed-test-secret-".padEnd(32, "0");
// Within the default 3600-second lifetime cap of the 2_000_000_000 expiry used below.
const NOW = 2_000_000_000 - 60;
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

test("a correctly signed request verifies", async (t) => {
  assert.deepEqual(verifyEmbed(request(), policy(), NOW), { ok: true });

  await t.test("a secret shorter than 32 bytes is refused for policy and signing", () => {
    const weak = SECRET.slice(0, 31);
    assert.equal(Buffer.from(weak, "utf8").length, 31);
    assert.deepEqual(verifyEmbed(request(), { ...policy(), secret: weak }, NOW), { ok: false, reason: "invalid-policy" });
    const unsigned = { partnerId: "token-page", mint: MINT, theme: "dark" as const, expiresAt: 2_000_000_000 };
    assert.throws(() => signEmbed(unsigned, weak), RangeError);
    assert.throws(() => embedUrl("https://bark.example", unsigned, weak), RangeError);
    // Bytes, not characters: 16 two-byte characters are 32 bytes.
    assert.equal(signEmbed(unsigned, "\u00e9".repeat(16)).length, 43);
  });
});

test("editing a parameter invalidates the signature", () => {
  const signed = request();
  const tampered = { ...signed, mint: "So11111111111111111111111111111111111111112" };
  assert.deepEqual(verifyEmbed(tampered, policy(), NOW), { ok: false, reason: "bad-signature" });
});

test("a different theme is a different signature", () => {
  const signed = request();
  assert.deepEqual(
    verifyEmbed({ ...signed, theme: "light" }, policy(), NOW),
    { ok: false, reason: "bad-signature" },
  );
});

test("expiry is enforced", async (t) => {
  assert.deepEqual(verifyEmbed(request(), policy(), 2_000_000_001), { ok: false, reason: "expired" });

  await t.test("the default lifetime cap refuses an expiry one year ahead", () => {
    const yearAhead = request({ expiresAt: NOW + 365 * 24 * 3600 });
    const resigned = { ...yearAhead, signature: signEmbed(yearAhead, SECRET) };
    assert.deepEqual(verifyEmbed(resigned, policy(), NOW), { ok: false, reason: "lifetime-too-long" });
  });

  await t.test("an expiry exactly at the cap verifies and one second more is refused", () => {
    const signed = request();
    assert.deepEqual(verifyEmbed(signed, policy(), signed.expiresAt - 3600), { ok: true });
    assert.deepEqual(verifyEmbed(signed, policy(), signed.expiresAt - 3601), { ok: false, reason: "lifetime-too-long" });
    const custom = { ...policy(), maxLifetimeSeconds: 60 };
    assert.deepEqual(verifyEmbed(signed, custom, signed.expiresAt - 60), { ok: true });
    assert.deepEqual(verifyEmbed(signed, custom, signed.expiresAt - 61), { ok: false, reason: "lifetime-too-long" });
  });

  await t.test("the lifetime check runs after the signature check", () => {
    const signed = request();
    assert.deepEqual(
      verifyEmbed({ ...signed, theme: "light" }, policy(), signed.expiresAt - 3601),
      { ok: false, reason: "bad-signature" },
    );
  });
});

test("unknown and disabled partners are refused before the signature is checked", () => {
  assert.deepEqual(
    verifyEmbed(request({ partnerId: "stranger" }), policy(), NOW),
    { ok: false, reason: "unknown-partner" },
  );
  assert.deepEqual(
    verifyEmbed(request(), policy({ enabled: false }), NOW),
    { ok: false, reason: "partner-disabled" },
  );
});

test("the kill switch works without a new signature", () => {
  const signed = request();
  assert.deepEqual(verifyEmbed(signed, policy({ enabled: false }), NOW), {
    ok: false,
    reason: "partner-disabled",
  });
});

test("origins are exact match only", () => {
  const signed = request({ origin: "https://evil.example" });
  assert.deepEqual(verifyEmbed(signed, policy(), NOW), { ok: false, reason: "origin-not-allowed" });
  assert.deepEqual(
    verifyEmbed({ ...signed, origin: "https://example.com" }, policy(), NOW),
    { ok: true },
  );
});

test("a malformed mint is refused rather than rendered", () => {
  assert.deepEqual(
    verifyEmbed(request({ mint: "not-a-mint" }), policy(), NOW),
    { ok: false, reason: "invalid-mint" },
  );
  assert.deepEqual(verifyEmbed(request({ mint: "" }), policy(), NOW), {
    ok: false,
    reason: "missing-mint",
  });
});

test("missing and malformed signatures are distinguished from wrong ones", () => {
  const unsigned = { ...request() };
  delete unsigned.signature;
  assert.deepEqual(verifyEmbed(unsigned, policy(), NOW), { ok: false, reason: "missing-signature" });
  assert.deepEqual(
    verifyEmbed({ ...unsigned, signature: "short" }, policy(), NOW),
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
    NOW,
  );
  assert.deepEqual(verified, { ok: true });
});

test("the exact expiry second is excluded", () => {
  const signed = request();
  assert.deepEqual(verifyEmbed(signed, policy(), signed.expiresAt - 1), { ok: true });
  assert.deepEqual(verifyEmbed(signed, policy(), signed.expiresAt), { ok: false, reason: "expired" });
});
