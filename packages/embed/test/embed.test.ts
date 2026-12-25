import assert from "node:assert/strict";
import { test } from "node:test";
import {
  embedUrl, signEmbed, verifyEmbed, type EmbedPolicy, type EmbedRequest,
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

test("the exact expiry second is excluded", () => {
  const signed = request();
  assert.deepEqual(verifyEmbed(signed, policy(), signed.expiresAt - 1), { ok: true });
  assert.deepEqual(verifyEmbed(signed, policy(), signed.expiresAt), { ok: false, reason: "expired" });
});
