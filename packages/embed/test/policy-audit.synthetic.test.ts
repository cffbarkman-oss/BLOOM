import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import {
  EMBED_DEFAULT_MAX_LIFETIME_SECONDS,
  auditEmbedPolicy,
  embedUrl,
  signEmbed,
  verifyEmbed,
  type EmbedPolicy,
  type EmbedPolicyAudit,
} from "../src/index.js";

// Synthetic and offline. No URL here is fetched, and nothing touches the file system.
// Test-only placeholder, exactly 32 bytes of UTF-8; never a real credential.
const SECRET = "policy-audit-test-secret-".padEnd(32, "x");
const NOW = 1_900_000_000;
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

// Untyped view for runtime configuration the TypeScript signature would refuse.
const auditAny = auditEmbedPolicy as unknown as (policy: unknown, cap: unknown) => EmbedPolicyAudit;

function policyWith(partners: EmbedPolicy["partners"], extra: Partial<EmbedPolicy> = {}): EmbedPolicy {
  return { secret: SECRET, partners, ...extra };
}

/** A request signed with the shared secret, ready for verifyEmbed. */
function signed(partnerId: string, expiresAt = NOW + 600) {
  const request = { partnerId, mint: MINT, theme: "dark" as const, expiresAt };
  return { ...request, signature: signEmbed(request, SECRET) };
}

/** The same string with one character swapped for another from the given alphabet. */
function swapCharAt(value: string, index: number, alphabet: string): string {
  const replacement = value[index] === alphabet[0] ? alphabet[1] : alphabet[0];
  return value.slice(0, index) + replacement + value.slice(index + 1);
}

const AUDIT_KEYS = [
  "disabledPartnerIds",
  "duplicatePartnerIds",
  "effectiveTtlSeconds",
  "enabledPartnerIds",
  "malformedPartnerIds",
  "maxAllowedTtlSeconds",
  "ok",
  "totalPartners",
  "ttlExceedsCap",
  "verifierAcceptsPolicy",
];

test("a clean policy audits ok with every field exact", () => {
  const policy = policyWith(
    {
      "zeta-news": { enabled: true, origins: ["https://zeta.example"] },
      "alpha-charts": { enabled: true, origins: [] },
      "mid-blog": { enabled: false, origins: ["https://mid.example"] },
    },
    { maxLifetimeSeconds: 900 },
  );
  assert.deepEqual(auditEmbedPolicy(policy, 900), {
    totalPartners: 3,
    enabledPartnerIds: ["alpha-charts", "zeta-news"],
    disabledPartnerIds: ["mid-blog"],
    malformedPartnerIds: [],
    duplicatePartnerIds: [],
    effectiveTtlSeconds: 900,
    maxAllowedTtlSeconds: 900,
    ttlExceedsCap: false,
    verifierAcceptsPolicy: true,
    ok: true,
  });
});

test("an empty allowlist is valid and serves nobody", () => {
  const audit = auditEmbedPolicy(policyWith({}), 3600);
  assert.equal(audit.totalPartners, 0);
  assert.deepEqual([audit.enabledPartnerIds, audit.disabledPartnerIds], [[], []]);
  assert.equal(audit.ok, true);
  assert.deepEqual(verifyEmbed(signed("anyone"), policyWith({}), NOW), { ok: false, reason: "unknown-partner" });
});

test("a disabled partner is listed as contained and its valid URLs stop verifying", () => {
  const enabledPolicy = policyWith({ rogue: { enabled: true, origins: [] }, good: { enabled: true, origins: [] } });
  const request = signed("rogue");
  assert.deepEqual(verifyEmbed(request, enabledPolicy, NOW), { ok: true });

  const contained = policyWith({ rogue: { enabled: false, origins: [] }, good: { enabled: true, origins: [] } });
  const audit = auditEmbedPolicy(contained, 3600);
  assert.deepEqual(audit.disabledPartnerIds, ["rogue"]);
  assert.deepEqual(audit.enabledPartnerIds, ["good"]);
  assert.equal(audit.ok, true);
  assert.deepEqual(verifyEmbed(request, contained, NOW), { ok: false, reason: "partner-disabled" });
  assert.deepEqual(verifyEmbed(signed("good"), contained, NOW), { ok: true });
});

test("look-alike partner IDs are duplicates because they bypass the kill switch", () => {
  const policy = policyWith({
    acme: { enabled: false, origins: [] },
    "ACME ": { enabled: true, origins: [] },
    "\uFF41\uFF43\uFF4D\uFF45": { enabled: true, origins: [] },
    unrelated: { enabled: true, origins: [] },
  });
  // The verifier matches IDs exactly, so the switched-off partner keeps serving under its twin.
  assert.deepEqual(verifyEmbed(signed("acme"), policy, NOW), { ok: false, reason: "partner-disabled" });
  assert.deepEqual(verifyEmbed(signed("ACME "), policy, NOW), { ok: true });

  const audit = auditEmbedPolicy(policy, 3600);
  assert.deepEqual(audit.duplicatePartnerIds, ["ACME ", "acme", "\uFF41\uFF43\uFF4D\uFF45"]);
  assert.equal(audit.verifierAcceptsPolicy, true);
  assert.equal(audit.ttlExceedsCap, false);
  assert.equal(audit.ok, false);
});

test("distinct IDs sharing a prefix or inner spacing are not duplicates", () => {
  const audit = auditEmbedPolicy(policyWith({
    acme: { enabled: true, origins: [] },
    "acme-2": { enabled: true, origins: [] },
    "ac me": { enabled: true, origins: [] },
    acm: { enabled: true, origins: [] },
  }), 3600);
  assert.deepEqual(audit.duplicatePartnerIds, []);
  assert.equal(audit.ok, true);
});

test("the TTL cap is inclusive at the boundary and breached one second over", () => {
  const policy = policyWith({ p: { enabled: true, origins: [] } }, { maxLifetimeSeconds: 900 });
  assert.equal(auditEmbedPolicy(policy, 900).ttlExceedsCap, false);
  assert.equal(auditEmbedPolicy(policy, 900).ok, true);
  const breached = auditEmbedPolicy(policy, 899);
  assert.equal(breached.ttlExceedsCap, true);
  assert.equal(breached.effectiveTtlSeconds, 900);
  assert.equal(breached.maxAllowedTtlSeconds, 899);
  assert.equal(breached.ok, false);
});

test("an omitted lifetime uses the verifier's own default cap", () => {
  const policy = policyWith({ p: { enabled: true, origins: [] } });
  assert.equal(EMBED_DEFAULT_MAX_LIFETIME_SECONDS, 3600);
  // Pin the verifier side of the twin: 3600 s ahead verifies, 3601 s ahead does not.
  assert.deepEqual(verifyEmbed(signed("p", NOW + 3600), policy, NOW), { ok: true });
  assert.deepEqual(verifyEmbed(signed("p", NOW + 3601), policy, NOW), { ok: false, reason: "lifetime-too-long" });

  assert.equal(auditEmbedPolicy(policy, 3600).effectiveTtlSeconds, 3600);
  assert.equal(auditEmbedPolicy(policy, 3600).ok, true);
  assert.equal(auditEmbedPolicy(policy, 3599).ttlExceedsCap, true);
  const explicitUndefined = policyWith({ p: { enabled: true, origins: [] } }, { maxLifetimeSeconds: undefined });
  assert.equal(auditEmbedPolicy(explicitUndefined, 3600).effectiveTtlSeconds, 3600);
});

test("an unreadable lifetime counts as over the cap", () => {
  let getterRuns = 0;
  const accessor = policyWith({ p: { enabled: true, origins: [] } });
  Object.defineProperty(accessor, "maxLifetimeSeconds", {
    enumerable: true,
    get() {
      getterRuns += 1;
      return 60;
    },
  });
  const unreadable: unknown[] = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "900", null, 2 ** 53];
  for (const value of unreadable) {
    const audit = auditAny({ secret: SECRET, partners: {}, maxLifetimeSeconds: value }, 86_400);
    assert.equal(audit.effectiveTtlSeconds, null, String(value));
    assert.equal(audit.ttlExceedsCap, true, String(value));
    assert.equal(audit.verifierAcceptsPolicy, false, String(value));
    assert.equal(audit.ok, false, String(value));
  }
  const audit = auditEmbedPolicy(accessor, 86_400);
  assert.equal(audit.effectiveTtlSeconds, null);
  assert.equal(audit.ok, false);
  assert.equal(getterRuns, 0);
});

test("an invalid operator cap throws without repeating the value", () => {
  const policy = policyWith({});
  for (const cap of [0, -60, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "3600", undefined, null]) {
    assert.throws(
      () => auditAny(policy, cap),
      (error: unknown) => error instanceof RangeError && !error.message.includes(String(cap)),
      String(cap),
    );
  }
  assert.equal(auditEmbedPolicy(policy, 1).ttlExceedsCap, true);
  assert.equal(auditEmbedPolicy(policy, Number.MAX_SAFE_INTEGER).ttlExceedsCap, false);
});

test("a policy the verifier refuses never audits ok", () => {
  const weak = { secret: SECRET.slice(0, 31), partners: { p: { enabled: true, origins: [] } } };
  const weakAudit = auditEmbedPolicy(weak, 3600);
  assert.deepEqual([weakAudit.verifierAcceptsPolicy, weakAudit.ok], [false, false]);
  assert.deepEqual(weakAudit.duplicatePartnerIds, []);
  assert.equal(weakAudit.ttlExceedsCap, false);
  assert.deepEqual(verifyEmbed(signed("p"), weak, NOW), { ok: false, reason: "invalid-policy" });

  // Exactly 32 bytes is the verifier's minimum and passes.
  assert.equal(auditEmbedPolicy({ ...weak, secret: SECRET }, 3600).ok, true);

  const badOrigin = policyWith({ p: { enabled: true, origins: ["https://*.example"] } });
  assert.deepEqual([auditEmbedPolicy(badOrigin, 3600).verifierAcceptsPolicy, auditEmbedPolicy(badOrigin, 3600).ok], [false, false]);
});

test("entries neither enabled nor disabled are malformed, and getters never run", () => {
  let getterRuns = 0;
  const trap = { origins: [] };
  Object.defineProperty(trap, "enabled", {
    enumerable: true,
    get() {
      getterRuns += 1;
      return true;
    },
  });
  const audit = auditAny({
    secret: SECRET,
    partners: {
      good: { enabled: true, origins: [] },
      yes: { enabled: "yes", origins: [] },
      nothing: null,
      listed: [true],
      trap,
    },
  }, 3600);
  assert.equal(audit.totalPartners, 5);
  assert.deepEqual(audit.enabledPartnerIds, ["good"]);
  assert.deepEqual(audit.disabledPartnerIds, []);
  assert.deepEqual(audit.malformedPartnerIds, ["listed", "nothing", "trap", "yes"]);
  assert.equal(audit.verifierAcceptsPolicy, false);
  assert.equal(audit.ok, false);
  assert.equal(getterRuns, 0);
});

test("non-record policies audit as empty and failed, without throwing", () => {
  for (const policy of [null, undefined, "policy", 42, [], new Date(0), { secret: SECRET, partners: [] }]) {
    const audit = auditAny(policy, 3600);
    assert.equal(audit.totalPartners, 0, inspect(policy));
    assert.equal(audit.ok, false, inspect(policy));
  }
});

test("prototype-named partner IDs are counted as plain entries", () => {
  const policy = JSON.parse(
    `{"secret":"${SECRET}","partners":{"__proto__":{"enabled":true,"origins":[]},"constructor":{"enabled":false,"origins":[]}}}`,
  ) as EmbedPolicy;
  const audit = auditEmbedPolicy(policy, 3600);
  assert.deepEqual(audit.enabledPartnerIds, ["__proto__"]);
  assert.deepEqual(audit.disabledPartnerIds, ["constructor"]);
  assert.equal(audit.ok, true);
  assert.equal(({} as Record<string, unknown>).enabled, undefined);
});

test("the result ignores key order and leaves the policy untouched", () => {
  const forward = policyWith({ b: { enabled: true, origins: [] }, a: { enabled: false, origins: [] }, B: { enabled: true, origins: [] } });
  const backward = policyWith({ B: { enabled: true, origins: [] }, a: { enabled: false, origins: [] }, b: { enabled: true, origins: [] } });
  const before = structuredClone(forward);
  Object.freeze(forward.partners);
  assert.deepEqual(auditEmbedPolicy(forward, 3600), auditEmbedPolicy(backward, 3600));
  assert.deepEqual(auditEmbedPolicy(forward, 3600).duplicatePartnerIds, ["B", "b"]);
  assert.deepEqual(forward, before);
});

test("the audit never carries the signing secret, even when refused", () => {
  const strong = policyWith({ p: { enabled: true, origins: [] }, P: { enabled: false, origins: [] } }, { maxLifetimeSeconds: 7200 });
  const weak = { secret: "short-but-still-private", partners: {} };
  for (const [policy, secret] of [[strong, SECRET], [weak, weak.secret]] as const) {
    const audit = auditEmbedPolicy(policy, 60);
    assert.deepEqual(Object.keys(audit).sort(), AUDIT_KEYS);
    const rendered = JSON.stringify(audit) + inspect(audit, { depth: null, showHidden: true });
    for (let i = 0; i + 8 <= secret.length; i++) {
      assert.equal(rendered.includes(secret.slice(i, i + 8)), false, `window at ${i}`);
    }
  }
  const thrown = (() => {
    try {
      auditAny(strong, SECRET);
    } catch (error) {
      return String(error) + inspect(error);
    }
    return "";
  })();
  assert.notEqual(thrown, "");
  assert.equal(thrown.includes(SECRET), false);
});

test("expired signed URLs are refused at and after the expiry second", () => {
  const policy = policyWith({ p: { enabled: true, origins: [] } }, { maxLifetimeSeconds: 900 });
  const request = signed("p", NOW + 300);
  assert.deepEqual(verifyEmbed(request, policy, NOW + 299), { ok: true });
  assert.deepEqual(verifyEmbed(request, policy, NOW + 300), { ok: false, reason: "expired" });
  assert.deepEqual(verifyEmbed(request, policy, NOW + 86_400), { ok: false, reason: "expired" });
  // Re-stamping the expiry without re-signing is a tamper, not a renewal.
  assert.deepEqual(verifyEmbed({ ...request, expiresAt: NOW + 600 }, policy, NOW + 300), { ok: false, reason: "bad-signature" });
});

test("every single-character tamper of a signed embed URL is refused", () => {
  const policy = policyWith({ "partner-a": { enabled: true, origins: [] }, "partner-b": { enabled: true, origins: [] } });
  const url = new URL(embedUrl("https://bark.example", { partnerId: "partner-a", mint: MINT, theme: "dark", expiresAt: NOW + 600 }, SECRET));
  const fields = () => ({
    partnerId: url.searchParams.get("partner") ?? "",
    mint: url.searchParams.get("mint") ?? "",
    theme: url.searchParams.get("theme") ?? "",
    expiresAt: Number(url.searchParams.get("exp")),
    signature: url.searchParams.get("sig") ?? "",
  });
  const genuine = fields();
  assert.deepEqual(verifyEmbed(genuine, policy, NOW), { ok: true });

  assert.equal(genuine.signature.length, 43);
  for (let i = 0; i < genuine.signature.length; i++) {
    const tampered = { ...genuine, signature: swapCharAt(genuine.signature, i, BASE64URL) };
    assert.deepEqual(verifyEmbed(tampered, policy, NOW), { ok: false, reason: "bad-signature" }, `sig ${i}`);
  }
  for (let i = 0; i < genuine.mint.length; i++) {
    const tampered = { ...genuine, mint: swapCharAt(genuine.mint, i, BASE58) };
    // A leading "1" adds a zero byte, so that one tamper is not even a 32-byte address.
    const reason = i === 0 ? "invalid-mint" : "bad-signature";
    assert.deepEqual(verifyEmbed(tampered, policy, NOW), { ok: false, reason }, `mint ${i}`);
  }
  const expiry = String(genuine.expiresAt);
  for (let i = 0; i < expiry.length; i++) {
    const tampered = { ...genuine, expiresAt: Number(swapCharAt(expiry, i, "12")) };
    assert.deepEqual(verifyEmbed(tampered, policy, NOW), { ok: false, reason: "bad-signature" }, `exp ${i}`);
  }
  // The neighbouring partner is enabled and shares the key; only the signature refuses it.
  assert.deepEqual(verifyEmbed({ ...genuine, partnerId: "partner-b" }, policy, NOW), { ok: false, reason: "bad-signature" });
  assert.deepEqual(verifyEmbed({ ...genuine, theme: "darj" }, policy, NOW), { ok: false, reason: "invalid-request" });
});
