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

test("a lone surrogate in the partner ID is refused before signing", () => {
  const fields = { partnerId: "token-page\ud800", mint: MINT, theme: "dark" as const, expiresAt: 2_000_000_000 };
  assert.throws(() => embedUrl("https://bark.example", fields, SECRET), {
    name: "RangeError",
    message: "embed partnerId must be well-formed Unicode",
  });
  // A valid pair is ordinary text and still signs.
  const url = embedUrl("https://bark.example", { ...fields, partnerId: "token-page\u{1f436}" }, SECRET);
  assert.equal(new URL(url).searchParams.get("partner"), "token-page\u{1f436}");
});

test("a 44-character mint that overflows 32 bytes is invalid", () => {
  const fields = { partnerId: "token-page", mint: "z".repeat(44), theme: "dark" as const, expiresAt: 2_000_000_000 };
  const signed = { ...fields, signature: signEmbed(fields, SECRET) };
  assert.deepEqual(verifyEmbed(signed, policy(), NOW), { ok: false, reason: "invalid-mint" });
  assert.throws(() => embedUrl("https://bark.example", fields, SECRET), RangeError);
});

type Level = "policy" | "partners" | "partner" | "origins" | "hidden partner";

/** Three partners, one of them not enumerable. Every level is frozen except those named. */
function layered(loose: readonly Level[] = []): EmbedPolicy {
  const freeze = <T>(level: Level, value: T): T => (loose.includes(level) ? value : Object.freeze(value));
  const partners: EmbedPolicy["partners"] = {
    "token-page": Object.freeze({ enabled: true, origins: Object.freeze(["https://example.com"]) as string[] }),
    last: freeze("partner", { enabled: true, origins: freeze("origins", ["https://last.example"]) }),
  };
  Object.defineProperty(partners, "hidden", {
    configurable: true,
    enumerable: false,
    value: freeze("hidden partner", { enabled: true, origins: Object.freeze(["https://hidden.example"]) as string[] }),
  });
  return freeze("policy", { secret: SECRET, partners: freeze("partners", partners) });
}

/** The verdict on a request, with the number of URLs parsed to reach it. */
function parsesFor(candidate: unknown, embed: EmbedRequest = request()): [string, number] {
  const RealUrl = globalThis.URL;
  let parses = 0;
  globalThis.URL = class extends RealUrl {
    constructor(url: string | URL, base?: string | URL) {
      parses += 1;
      super(url, base);
    }
  };
  try {
    const result = verifyEmbed(embed, candidate, NOW);
    return [result.ok ? "ok" : result.reason, parses];
  } finally {
    globalThis.URL = RealUrl;
  }
}

test("a frozen policy is validated once and an unfrozen one on every call", () => {
  const frozen = layered();
  assert.deepEqual(parsesFor(frozen), ["ok", 3]);
  for (let call = 0; call < 3; call++) assert.deepEqual(parsesFor(frozen), ["ok", 0]);

  const plain = structuredClone(frozen);
  for (let call = 0; call < 3; call++) assert.deepEqual(parsesFor(plain), ["ok", 2]);

  // Only the verdict on the policy is kept. Each request is still judged on its own.
  assert.deepEqual(parsesFor(frozen, { ...request(), theme: "light" }), ["bad-signature", 0]);
  assert.deepEqual(parsesFor(frozen, request({ partnerId: "stranger" })), ["unknown-partner", 0]);
  // The one parse left is the request's own observed origin.
  assert.deepEqual(parsesFor(frozen, request({ origin: "https://example.com" })), ["ok", 1]);
  assert.deepEqual(parsesFor(frozen, request({ origin: "https://last.example" })), ["origin-not-allowed", 1]);
});

test("one unfrozen level keeps the full check, so edits in place take effect", () => {
  type Partners = Record<string, { enabled: unknown; origins: string[] } | null>;
  type Loose = { secret: string; partners: Partners };
  const hidden = (policy: Loose) => policy.partners.hidden as { enabled: unknown };
  const last = (policy: Loose) => policy.partners.last as { enabled: unknown; origins: string[] };
  const edits: Record<Level, { damage: (policy: Loose) => void; repair: (policy: Loose) => void }> = {
    policy: { damage: (p) => { p.secret = "short"; }, repair: (p) => { p.secret = SECRET; } },
    partners: { damage: (p) => { p.partners.extra = null; }, repair: (p) => { delete p.partners.extra; } },
    partner: { damage: (p) => { last(p).enabled = "yes"; }, repair: (p) => { last(p).enabled = true; } },
    origins: { damage: (p) => { last(p).origins.push("https://*.example"); }, repair: (p) => { last(p).origins.pop(); } },
    "hidden partner": { damage: (p) => { hidden(p).enabled = 1; }, repair: (p) => { hidden(p).enabled = false; } },
  };
  for (const [level, { damage, repair }] of Object.entries(edits) as Array<[Level, (typeof edits)[Level]]>) {
    const loose = layered([level]);
    const editable = loose as unknown as Loose;
    const verdicts = [parsesFor(loose)[0]];
    for (const edit of [damage, repair, damage]) {
      edit(editable);
      verdicts.push(parsesFor(loose)[0]);
    }
    assert.deepEqual(verdicts, ["ok", "invalid-policy", "ok", "invalid-policy"], level);
    // The same edit on a fully frozen policy is impossible, so its kept verdict cannot go stale.
    const frozen = layered();
    assert.deepEqual(parsesFor(frozen), ["ok", 3], level);
    assert.throws(() => damage(frozen as unknown as Loose), TypeError, level);
    assert.deepEqual(parsesFor(frozen), ["ok", 0], level);
  }
});

test("a frozen invalid policy stays refused without parsing its origins again", () => {
  const origins = Object.freeze(["https://example.com", "https://example.com/path"]);
  const partners = Object.freeze({ "token-page": Object.freeze({ enabled: true, origins }) });
  const broken = Object.freeze({ secret: SECRET, partners });
  assert.deepEqual(parsesFor(broken), ["invalid-policy", 2]);
  assert.deepEqual(parsesFor(broken), ["invalid-policy", 0]);
  // The verdict belongs to the whole policy: another one with the same parts is checked itself.
  assert.deepEqual(parsesFor(Object.freeze({ secret: SECRET, partners })), ["invalid-policy", 2]);
});

test("replacing a frozen policy applies the kill switch and a new secret at once", () => {
  const before = layered();
  assert.deepEqual(parsesFor(before)[0], "ok");
  const off = Object.freeze({ enabled: false, origins: before.partners["token-page"].origins });
  const contained = Object.freeze({ ...before, partners: Object.freeze({ ...before.partners, "token-page": off }) });
  assert.equal(parsesFor(contained)[0], "partner-disabled");
  assert.equal(parsesFor(Object.freeze({ ...before, secret: SECRET.slice(0, 31) + "1" }))[0], "bad-signature");
  assert.equal(parsesFor(Object.freeze({ ...before, secret: SECRET.slice(0, 31) }))[0], "invalid-policy");
  assert.equal(parsesFor(before)[0], "ok");
});
