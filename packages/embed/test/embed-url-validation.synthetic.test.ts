import assert from "node:assert/strict";
import { test } from "node:test";
import { embedUrl, signEmbed, verifyEmbed, type EmbedPolicy, type EmbedResult } from "../src/embed.js";

// Synthetic and offline. No URL here is ever fetched.
// Test-only placeholder, exactly 32 bytes of UTF-8; never a real credential.
const SECRET = "embed-url-test-secret-".padEnd(32, "0");
const NOW = 2_000_000_000 - 60;
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const BASE = "https://bark.example";
const REQUEST = { partnerId: "token-page", mint: MINT, theme: "dark", expiresAt: 2_000_000_000 } as const;
const POLICY: EmbedPolicy = { secret: SECRET, partners: { "token-page": { enabled: true, origins: [] } } };

// Untyped view for runtime inputs the TypeScript signature would refuse.
const embedAny = embedUrl as unknown as (base: unknown, request: unknown, secret: string) => string;

type Signable = Parameters<typeof embedUrl>[1];

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** The largest 32-byte address: every byte is 0xff. */
const MAX_MINT = "JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFG";

/** Reference encoder by exact integer division, independent of the byte loop under test. */
function base58(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) value = value * 256n + BigInt(byte);
  let text = "";
  for (; value > 0n; value /= 58n) text = BASE58[Number(value % 58n)] + text;
  const firstNonzero = bytes.findIndex((byte) => byte !== 0);
  return "1".repeat(firstNonzero === -1 ? bytes.length : firstNonzero) + text;
}

/** The composition on origin/main before this change, kept to prove accepted bases are byte-identical. */
function legacyUrl(base: string, request: Signable = REQUEST): string {
  const params = new URLSearchParams({
    partner: request.partnerId,
    mint: request.mint,
    theme: request.theme,
    exp: String(request.expiresAt),
    sig: signEmbed(request, SECRET),
  });
  return base.replace(/\/$/, "") + "/embed?" + params.toString();
}

function verifyUrl(url: string, policy: EmbedPolicy = POLICY): EmbedResult {
  const params = new URL(url).searchParams;
  return verifyEmbed(
    {
      partnerId: params.get("partner"),
      mint: params.get("mint"),
      theme: params.get("theme"),
      expiresAt: Number(params.get("exp")),
      signature: params.get("sig"),
    },
    policy,
    NOW,
  );
}

function without(key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(REQUEST).filter(([name]) => name !== key));
}

test("the item's listed unsafe bases are refused", () => {
  for (const base of [
    "javascript:alert(1)",
    "http://example.com",
    "https://user:pass@example.com",
    "https://example.com/path",
    "https://example.com?a=1",
    "https://example.com#frag",
    "",
  ]) {
    assert.throws(() => embedUrl(base, REQUEST, SECRET), RangeError, JSON.stringify(base));
  }
});

test("non-canonical, hostile or non-https bases are refused, never repaired", () => {
  for (const base of [
    // Path, query and fragment shapes, even empty ones the parser drops.
    "https://example.com//", "https://example.com/embed", "https://example.com/?", "https://example.com?",
    "https://example.com#", "https://example.com/#",
    // Ports: empty, explicit default, out of range.
    "https://example.com:", "https://example.com:443", "https://example.com:99999",
    // Implicit canonicalization.
    "HTTPS://example.com", "https://Example.com", "https:example.com", "https:\\\\example.com",
    "https://0x7f.0.0.1", "https://b\u00fccher.example", "https://example.com.",
    // Userinfo, even empty.
    "https://@example.com", "https://user@example.com", "https://:pass@example.com",
    // Whitespace and control characters anywhere.
    " https://example.com", "https://example.com ", "https://exam\tple.com", "https://example.com\n",
    "https://example.com\u0000", "https://exa\u007fmple.com", "\u0000https://example.com",
    // Browser-accepted hosts that are neither DNS names nor IP literals.
    "https://*.example.com", "https://a\"b.example", "https://a'b.example", "https://a_b.example",
    "https://a{b}.example", "https://a..b.example",
    // Other schemes and shapes.
    "wss://example.com", "ftp://example.com", "file://example.com/x", "data:text/html,x",
    "blob:https://example.com/x", "//example.com", "/", "https://", "https:///",
  ]) {
    assert.throws(() => embedUrl(base, REQUEST, SECRET), RangeError, JSON.stringify(base));
  }
});

test("a base that is not a string throws TypeError without coercion", () => {
  for (const base of [undefined, null, 0, ["https://example.com"], new String("https://example.com"), new URL("https://example.com")]) {
    assert.throws(() => embedAny(base, REQUEST, SECRET), TypeError);
  }
});

test("base and request checks both run before the secret is used", () => {
  const weak = SECRET.slice(0, 31);
  assert.throws(() => embedUrl("javascript:alert(1)", REQUEST, weak), { name: "RangeError", message: "embed base must be an https origin" });
  assert.throws(() => embedAny(BASE, { ...REQUEST, theme: "blue" }, weak), { name: "RangeError", message: "embed theme must be light or dark" });
  assert.throws(() => embedUrl(BASE, REQUEST, weak), { name: "RangeError", message: "embed signing secret must be at least 32 bytes" });
});

test("error messages never repeat the refused input", () => {
  const marker = "fixture-marker";
  const refusals: Array<() => unknown> = [
    () => embedUrl("https://user:" + marker + "@example.com", REQUEST, SECRET),
    () => embedUrl("https://example.com/" + marker, REQUEST, SECRET),
    () => embedAny(BASE, { ...REQUEST, partnerId: { marker } }, SECRET),
    () => embedAny(BASE, { ...REQUEST, mint: marker }, SECRET),
    () => embedAny(BASE, { ...REQUEST, theme: marker }, SECRET),
  ];
  for (const refuse of refusals) {
    assert.throws(refuse, (error: unknown) => error instanceof Error && !error.message.includes(marker));
  }
});

test("accepted https origins yield the exact origin/main URL, and it verifies", () => {
  for (const base of [
    "https://bark.example", "https://bark.example/",
    "https://embed.bark.example:8443", "https://embed.bark.example:8443/",
    "https://127.0.0.1", "https://[::1]:8443/", "https://xn--bcher-kva.example",
  ]) {
    const url = embedUrl(base, REQUEST, SECRET);
    assert.equal(url, legacyUrl(base), base);
    const parsed = new URL(url);
    assert.equal(parsed.origin, base.replace(/\/$/, ""));
    assert.equal(parsed.pathname, "/embed");
    assert.equal(parsed.username + parsed.password + parsed.hash, "");
    assert.deepEqual([...parsed.searchParams.keys()], ["partner", "mint", "theme", "exp", "sig"]);
    assert.deepEqual(verifyUrl(url), { ok: true });
  }
});

test("a request the verifier refuses on shape is never signed", () => {
  const cases: Array<[string, unknown, typeof TypeError | typeof RangeError]> = [
    ["null request", null, TypeError],
    ["array request", [], TypeError],
    ["string request", "partner=token-page", TypeError],
    ["inherited fields", Object.create(REQUEST), TypeError],
    ["map request", new Map(Object.entries(REQUEST)), TypeError],
    ["missing partnerId", without("partnerId"), TypeError],
    ["numeric partnerId", { ...REQUEST, partnerId: 7 }, TypeError],
    ["blank partnerId", { ...REQUEST, partnerId: " \t " }, RangeError],
    ["missing mint", without("mint"), TypeError],
    ["empty mint", { ...REQUEST, mint: "" }, RangeError],
    ["mint with a zero", { ...REQUEST, mint: MINT.slice(0, -1) + "0" }, RangeError],
    ["31-character mint", { ...REQUEST, mint: "1".repeat(31) }, RangeError],
    ["45-character mint", { ...REQUEST, mint: "1".repeat(45) }, RangeError],
    ["44 characters that overflow 32 bytes", { ...REQUEST, mint: "z".repeat(44) }, RangeError],
    ["32 characters that hold 24 bytes", { ...REQUEST, mint: "z".repeat(32) }, RangeError],
    ["33 zero bytes", { ...REQUEST, mint: "1".repeat(33) }, RangeError],
    ["a zero byte before a full address", { ...REQUEST, mint: "1" + MINT.slice(1) }, RangeError],
    ["one above the largest address", { ...REQUEST, mint: MAX_MINT.slice(0, -1) + "H" }, RangeError],
    ["missing theme", without("theme"), TypeError],
    ["unknown theme", { ...REQUEST, theme: "blue" }, RangeError],
    ["upper-case theme", { ...REQUEST, theme: "Dark" }, RangeError],
    ["missing expiry", without("expiresAt"), TypeError],
    ["string expiry", { ...REQUEST, expiresAt: "2000000000" }, TypeError],
    ["bigint expiry", { ...REQUEST, expiresAt: 2_000_000_000n }, TypeError],
    ["fractional expiry", { ...REQUEST, expiresAt: 1.5 }, RangeError],
    ["negative expiry", { ...REQUEST, expiresAt: -1 }, RangeError],
    ["NaN expiry", { ...REQUEST, expiresAt: Number.NaN }, RangeError],
    ["infinite expiry", { ...REQUEST, expiresAt: Number.POSITIVE_INFINITY }, RangeError],
    ["unsafe expiry", { ...REQUEST, expiresAt: 2 ** 53 }, RangeError],
  ];
  const shapeReasons = new Set(["invalid-request", "missing-mint", "invalid-mint", "invalid-expiry"]);
  for (const [label, request, expected] of cases) {
    assert.throws(() => embedAny(BASE, request, SECRET), expected, label);
    const verdict = verifyEmbed(request, POLICY, NOW);
    assert.ok(!verdict.ok && shapeReasons.has(verdict.reason), label + ": verifier parity");
  }
});

test("an accessor field is refused without ever being read", () => {
  let reads = 0;
  const request = Object.defineProperty({ ...REQUEST }, "mint", {
    enumerable: true,
    get: () => {
      reads += 1;
      return reads === 1 ? MINT : "So11111111111111111111111111111111111111112";
    },
  });
  assert.throws(() => embedAny(BASE, request, SECRET), TypeError);
  assert.equal(reads, 0);
});

test("boundary request values still sign and serialize exactly", () => {
  const edges: Signable[] = [
    { ...REQUEST, expiresAt: 0 },
    { ...REQUEST, expiresAt: Number.MAX_SAFE_INTEGER },
    { ...REQUEST, mint: "1".repeat(32) },
    { ...REQUEST, mint: MAX_MINT },
    { ...REQUEST, mint: "1".repeat(31) + "z" },
    { ...REQUEST, theme: "light" },
    { ...REQUEST, partnerId: "a&b=c d/\u00e9" },
  ];
  for (const request of edges) {
    const url = embedUrl(BASE, request, SECRET);
    assert.equal(url, legacyUrl(BASE, request));
    const params = new URL(url).searchParams;
    assert.equal(params.get("partner"), request.partnerId);
    assert.equal(params.get("exp"), String(request.expiresAt));
    assert.match(params.get("exp") ?? "", /^\d+$/);
    assert.equal(params.get("sig"), signEmbed(request, SECRET));
  }
});

test("runtime signature and origin fields are ignored, never forwarded", () => {
  const extra = { ...REQUEST, signature: "forged", origin: "https://other.example" };
  assert.equal(embedAny(BASE, extra, SECRET), embedUrl(BASE, REQUEST, SECRET));
});

test("the reference encoder matches published addresses", () => {
  assert.equal(base58(new Uint8Array(32)), "1".repeat(32));
  assert.equal(base58(new Uint8Array(32).fill(0xff)), MAX_MINT);
  // Wrapped SOL, the address whose last byte is 1.
  const wrapped = "069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f00000000001";
  assert.equal(base58(Buffer.from(wrapped, "hex")), "So11111111111111111111111111111111111111112");
});

test("a mint is accepted exactly when it decodes to 32 bytes", () => {
  // For every size and run of leading zero bytes: the smallest, a middle and the largest value.
  const fills: Array<(at: number) => number> = [(at) => (at === 0 ? 1 : 0), (at) => 0x80 + at, () => 0xff];
  const verdicts = new Map<string, boolean>();
  for (let size = 22; size <= 34; size++) {
    for (let zeros = 0; zeros <= size; zeros++) {
      for (const fill of fills) {
        const bytes = Uint8Array.from({ length: size }, (_, at) => (at < zeros ? 0 : fill(at - zeros)));
        verdicts.set(base58(bytes), size === 32);
      }
    }
  }
  let accepted = 0;
  let refusedAtMintLength = 0;
  for (const [mint, valid] of verdicts) {
    const request = { ...REQUEST, mint };
    if (valid) {
      accepted += 1;
      assert.deepEqual(verifyUrl(embedUrl(BASE, request, SECRET)), { ok: true }, mint);
      continue;
    }
    if (mint.length >= 32 && mint.length <= 44) refusedAtMintLength += 1;
    assert.throws(() => embedUrl(BASE, request, SECRET), {
      name: "RangeError",
      message: "embed mint must be base58 for exactly 32 bytes",
    }, mint);
    const signed = { ...request, signature: signEmbed(request, SECRET) };
    assert.deepEqual(verifyEmbed(signed, POLICY, NOW), { ok: false, reason: "invalid-mint" }, mint);
  }
  // 32 zero runs with three values each, plus the all-zero address.
  assert.equal(accepted, 97);
  // The character count alone would have let these through.
  assert.ok(refusedAtMintLength > 200, String(refusedAtMintLength));
});

test("no partner ID with a lone surrogate is signed", () => {
  const refusal = { name: "RangeError", message: "embed partnerId must be well-formed Unicode" };
  // The weak secret shows the order: the partner ID is refused before the secret is looked at.
  const weak = SECRET.slice(0, 31);
  for (let unit = 0xd800; unit <= 0xdfff; unit++) {
    const partnerId = "a" + String.fromCharCode(unit) + "b";
    assert.throws(() => embedUrl(BASE, { ...REQUEST, partnerId }, weak), refusal, unit.toString(16));
  }
  for (const partnerId of [
    "\ud83d", "\udc36", "\udc36\ud83d", "\ud83d\ud83d\udc36", "\ud83d\udc36\udc36", "token-page\ud83d", "\udc36token-page",
  ]) {
    assert.throws(() => embedUrl(BASE, { ...REQUEST, partnerId }, SECRET), refusal, JSON.stringify(partnerId));
  }
});

test("every other partner ID survives the URL and verifies", () => {
  const roundTrip = (partnerId: string, label: string) => {
    const url = embedUrl(BASE, { ...REQUEST, partnerId }, SECRET);
    assert.equal(new URL(url).searchParams.get("partner"), partnerId, label);
    const policy = { secret: SECRET, partners: { [partnerId]: { enabled: true, origins: [] } } };
    assert.deepEqual(verifyUrl(url, policy), { ok: true }, label);
  };
  // All 63,488 characters below U+10000 that are not surrogates, 256 to an ID.
  let blocks = 0;
  for (let first = 0; first <= 0xffff; first += 256) {
    if (first >= 0xd800 && first <= 0xdfff) continue;
    blocks += 1;
    const block = Array.from({ length: 256 }, (_, at) => String.fromCharCode(first + at)).join("");
    roundTrip("p" + block + "p", first.toString(16));
  }
  assert.equal(blocks, 248);
  // Valid pairs, including the first and last and two that touch.
  for (const partnerId of ["\u{10000}", "\u{10ffff}", "\u{1f436}\u{1f436}", "\ufffd", "\ufeffa"]) {
    roundTrip(partnerId, JSON.stringify(partnerId));
  }
});
