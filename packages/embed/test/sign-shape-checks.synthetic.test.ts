import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import {
  canonicalPayload, embedUrl, signEmbed, verifyEmbed, type EmbedPolicy, type EmbedRequest,
} from "../src/embed.js";

// Synthetic and offline: no URL here is fetched.
// Test-only placeholder, exactly 32 bytes of UTF-8; never a real credential.
const SECRET = "embed-shape-test-secret-".padEnd(32, "0");
const WEAK_SECRET = SECRET.slice(0, 31);
const NOW = 2_000_000_000 - 60;
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const BASE = "https://bark.example";

type Signable = Omit<EmbedRequest, "signature" | "origin">;

const FIELDS: Signable = { partnerId: "token-page", mint: MINT, theme: "dark", expiresAt: 2_000_000_000 };

// Untyped views for runtime inputs the TypeScript signatures would refuse.
const signAny = signEmbed as unknown as (request: unknown, secret: unknown) => string;
const urlAny = embedUrl as unknown as (base: string, request: unknown, secret: unknown) => string;

const PLAIN_RECORD = { name: "TypeError", message: "embed request must be a plain data record" };
const PARTNER_TYPE = { name: "TypeError", message: "embed partnerId must be a string" };
const PARTNER_BLANK = { name: "RangeError", message: "embed partnerId must not be blank" };
const MINT_TYPE = { name: "TypeError", message: "embed mint must be a string" };
const THEME_TYPE = { name: "TypeError", message: "embed theme must be a string" };
const THEME_VALUE = { name: "RangeError", message: "embed theme must be light or dark" };
const EXPIRY_TYPE = { name: "TypeError", message: "embed expiresAt must be a number" };
const EXPIRY_VALUE = { name: "RangeError", message: "embed expiresAt must be a nonnegative safe integer" };

function policyFor(partnerId: string): EmbedPolicy {
  const partners = Object.fromEntries([[partnerId, { enabled: true, origins: [] }]]);
  return { secret: SECRET, partners, maxLifetimeSeconds: Number.MAX_SAFE_INTEGER };
}

function without(key: keyof Signable): Record<string, unknown> {
  const { [key]: _omitted, ...rest } = FIELDS;
  return rest;
}

/** Signs any four values with no check at all, as signEmbed did before it looked at their shape. */
function uncheckedSignature(request: Record<string, unknown>): string {
  const payload = JSON.stringify([request.partnerId, request.mint, request.theme, request.expiresAt]);
  return createHmac("sha256", SECRET).update(payload).digest("base64url");
}

const MALFORMED_FIELDS: Array<[string, Record<string, unknown>, { name: string; message: string }]> = [
  ["missing partnerId", without("partnerId"), PARTNER_TYPE],
  ["null partnerId", { ...FIELDS, partnerId: null }, PARTNER_TYPE],
  ["numeric partnerId", { ...FIELDS, partnerId: 7 }, PARTNER_TYPE],
  ["partnerId in an array", { ...FIELDS, partnerId: ["token-page"] }, PARTNER_TYPE],
  ["boxed partnerId", { ...FIELDS, partnerId: Object("token-page") }, PARTNER_TYPE],
  ["partnerId with toJSON", { ...FIELDS, partnerId: { toJSON: () => "token-page" } }, PARTNER_TYPE],
  ["empty partnerId", { ...FIELDS, partnerId: "" }, PARTNER_BLANK],
  ["blank partnerId", { ...FIELDS, partnerId: " \t\n " }, PARTNER_BLANK],
  ["missing mint", without("mint"), MINT_TYPE],
  ["null mint", { ...FIELDS, mint: null }, MINT_TYPE],
  ["mint bytes", { ...FIELDS, mint: new Uint8Array(32) }, MINT_TYPE],
  ["mint with toJSON", { ...FIELDS, mint: { toJSON: () => MINT } }, MINT_TYPE],
  ["missing theme", without("theme"), THEME_TYPE],
  ["null theme", { ...FIELDS, theme: null }, THEME_TYPE],
  ["unknown theme", { ...FIELDS, theme: "blue" }, THEME_VALUE],
  ["upper-case theme", { ...FIELDS, theme: "Dark" }, THEME_VALUE],
  ["empty theme", { ...FIELDS, theme: "" }, THEME_VALUE],
  ["missing expiry", without("expiresAt"), EXPIRY_TYPE],
  ["null expiry", { ...FIELDS, expiresAt: null }, EXPIRY_TYPE],
  ["string expiry", { ...FIELDS, expiresAt: "2000000000" }, EXPIRY_TYPE],
  ["bigint expiry", { ...FIELDS, expiresAt: 2_000_000_000n }, EXPIRY_TYPE],
  ["boolean expiry", { ...FIELDS, expiresAt: true }, EXPIRY_TYPE],
  ["date expiry", { ...FIELDS, expiresAt: new Date(0) }, EXPIRY_TYPE],
  ["expiry with toJSON", { ...FIELDS, expiresAt: { toJSON: () => 2_000_000_000 } }, EXPIRY_TYPE],
  ["NaN expiry", { ...FIELDS, expiresAt: Number.NaN }, EXPIRY_VALUE],
  ["infinite expiry", { ...FIELDS, expiresAt: Number.POSITIVE_INFINITY }, EXPIRY_VALUE],
  ["negative infinite expiry", { ...FIELDS, expiresAt: Number.NEGATIVE_INFINITY }, EXPIRY_VALUE],
  ["fractional expiry", { ...FIELDS, expiresAt: 2_000_000_000.5 }, EXPIRY_VALUE],
  ["negative expiry", { ...FIELDS, expiresAt: -1 }, EXPIRY_VALUE],
  ["unsafe expiry", { ...FIELDS, expiresAt: 2 ** 53 }, EXPIRY_VALUE],
];

test("signing refuses every malformed field with a named error, before the key is used", () => {
  for (const [label, request, refusal] of MALFORMED_FIELDS) {
    assert.throws(() => signAny(request, SECRET), refusal, label);
    assert.throws(() => urlAny(BASE, request, SECRET), refusal, label + ": URL");
    // The weak secret shows the order: the field is refused before the secret is looked at.
    assert.throws(() => signAny(request, WEAK_SECRET), refusal, label + ": weak secret");
  }
});

test("every field signing refuses is one the verifier refuses on shape", () => {
  const shapeReasons = new Set(["invalid-request", "missing-mint", "invalid-mint", "invalid-expiry"]);
  for (const [label, request] of MALFORMED_FIELDS) {
    const partnerId = typeof request.partnerId === "string" ? request.partnerId : "token-page";
    // The bigint has no JSON form, so it never had a signature; any well-formed one will do.
    const signature = typeof request.expiresAt === "bigint" ? "A".repeat(43) : uncheckedSignature(request);
    const verdict = verifyEmbed({ ...request, signature }, policyFor(partnerId), NOW);
    assert.ok(!verdict.ok && shapeReasons.has(verdict.reason), label);
  }
});

test("signing refuses anything but a plain data record", () => {
  class Request {
    partnerId = FIELDS.partnerId;
    mint = FIELDS.mint;
    theme = FIELDS.theme;
    expiresAt = FIELDS.expiresAt;
  }
  const cases: Array<[string, unknown]> = [
    ["undefined", undefined],
    ["null", null],
    ["string", canonicalPayload(FIELDS)],
    ["array", Object.values(FIELDS)],
    ["map", new Map(Object.entries(FIELDS))],
    ["inherited fields", Object.create(FIELDS)],
    ["class instance", new Request()],
  ];
  for (const [label, request] of cases) {
    assert.throws(() => signAny(request, SECRET), PLAIN_RECORD, label);
  }
  const bare: unknown = Object.assign(Object.create(null), FIELDS);
  assert.equal(signAny(bare, SECRET), signEmbed(FIELDS, SECRET));
});

test("an accessor field is refused by signing without being read", () => {
  let reads = 0;
  for (const key of ["partnerId", "mint", "theme", "expiresAt"] as const) {
    const request = Object.defineProperty({ ...FIELDS }, key, {
      enumerable: true,
      get: () => {
        reads += 1;
        return FIELDS[key];
      },
    });
    assert.throws(() => signEmbed(request, SECRET), PLAIN_RECORD, key);
  }
  assert.equal(reads, 0);
});

test("the values that were checked are the values that get signed", () => {
  // A proxy can answer each read differently. The first answer is checked, so only that one may be signed.
  const reads = new Map<PropertyKey, number>();
  const shifting = new Proxy({ ...FIELDS }, {
    get(target, key, receiver) {
      const seen = (reads.get(key) ?? 0) + 1;
      reads.set(key, seen);
      return seen === 1 ? Reflect.get(target, key, receiver) : Number.NaN;
    },
  });
  assert.equal(signEmbed(shifting, SECRET), signEmbed(FIELDS, SECRET));
  assert.deepEqual([...reads.values()], [1, 1, 1, 1]);
});

test("refusal messages never repeat the refused value", () => {
  const marker = "do-not-echo-me";
  for (const request of [
    marker,
    { ...FIELDS, partnerId: [marker] },
    { ...FIELDS, mint: [marker] },
    { ...FIELDS, theme: marker },
    { ...FIELDS, theme: [marker] },
    { ...FIELDS, expiresAt: marker },
  ]) {
    assert.throws(() => signAny(request, SECRET), (error: unknown) => {
      assert.ok(error instanceof TypeError || error instanceof RangeError);
      assert.ok(!String(error.stack).includes(marker));
      return true;
    });
  }
});

test("payloads, signatures and URLs of accepted requests keep their exact bytes", () => {
  // Payload text written by hand; signatures and URLs composed here, apart from the code under test.
  const accepted: Array<[Partial<Signable>, string]> = [
    [{}, `["token-page","${MINT}","dark",2000000000]`],
    [{ theme: "light" }, `["token-page","${MINT}","light",2000000000]`],
    [{ expiresAt: 0 }, `["token-page","${MINT}","dark",0]`],
    [{ expiresAt: -0 }, `["token-page","${MINT}","dark",0]`],
    [{ expiresAt: Number.MAX_SAFE_INTEGER }, `["token-page","${MINT}","dark",9007199254740991]`],
    [{ mint: "1".repeat(32) }, `["token-page","${"1".repeat(32)}","dark",2000000000]`],
    [{ partnerId: " a\"b\\c\n\u00e9 " }, `[" a\\"b\\\\c\\n\u00e9 ","${MINT}","dark",2000000000]`],
  ];
  for (const [change, payload] of accepted) {
    const request = Object.freeze({ ...FIELDS, ...change });
    const signature = createHmac("sha256", SECRET).update(payload).digest("base64url");
    assert.equal(canonicalPayload(request), payload);
    assert.equal(signEmbed(request, SECRET), signature, payload);
    const query = new URLSearchParams({
      partner: request.partnerId, mint: request.mint, theme: request.theme,
      exp: String(request.expiresAt), sig: signature,
    });
    assert.equal(embedUrl(BASE, request, SECRET), `${BASE}/embed?${query}`, payload);
    const verdict = verifyEmbed({ ...request, signature }, policyFor(request.partnerId), 0);
    assert.deepEqual(verdict, request.expiresAt === 0 ? { ok: false, reason: "expired" } : { ok: true }, payload);
  }
});

test("a partner ID the verifier accepts still signs when no URL can carry it", () => {
  // A decoded request may hold a lone surrogate, and the verifier accepts it. Only the URL is refused.
  const request = { ...FIELDS, partnerId: "a\ud800b" };
  const signature = signEmbed(request, SECRET);
  assert.equal(signature, uncheckedSignature(request));
  assert.deepEqual(verifyEmbed({ ...request, signature }, policyFor(request.partnerId), NOW), { ok: true });
  assert.throws(() => embedUrl(BASE, request, SECRET), {
    name: "RangeError",
    message: "embed partnerId must be well-formed Unicode",
  });
});

test("mint text that is no address signs unambiguously but never verifies or reaches a URL", () => {
  const texts = ["", "0", "z".repeat(44), MINT + " "];
  assert.equal(new Set(texts.map((mint) => signEmbed({ ...FIELDS, mint }, SECRET))).size, texts.length);
  for (const mint of texts) {
    const request = { ...FIELDS, mint };
    const verdict = verifyEmbed({ ...request, signature: signEmbed(request, SECRET) }, policyFor("token-page"), NOW);
    assert.deepEqual(verdict, { ok: false, reason: mint === "" ? "missing-mint" : "invalid-mint" }, mint);
    assert.throws(() => embedUrl(BASE, request, SECRET), {
      name: "RangeError",
      message: "embed mint must be base58 for exactly 32 bytes",
    }, mint);
  }
});
