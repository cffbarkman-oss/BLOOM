import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import { WEBHOOK_REPLAY_WINDOW_SECONDS, signWebhook, validWebhookTime, verifyWebhookSignature } from "../src/signatures.js";

// Synthetic fixtures only: a SHA-256 digest in base64url has the 43-character shape
// of a subscription secret, so the file holds no secret literal.
const fixtureSecret = (label: string): string => createHash("sha256").update("bark-webhooks-fixture:" + label).digest("base64url");
const secret = fixtureSecret("one");
const otherSecret = fixtureSecret("two");
const body = JSON.stringify({ synthetic: true, deliveryId: "delivery-one", kind: "project.observed" });

/** Independent oracle: one HMAC over the concatenated UTF-8 bytes, not the streamed updates. */
const oracle = (key: string, text: string, at: number): string =>
  "v1=" + createHmac("sha256", key).update(Buffer.concat([Buffer.from(at + ".", "utf8"), Buffer.from(text, "utf8")])).digest("hex");

/** Node 22+ ships String.prototype.isWellFormed (ES2024); the repo's TypeScript lib is ES2022. */
const nativeWellFormed = (value: string): boolean => (value as unknown as { isWellFormed(): boolean }).isWellFormed();

const loneSurrogateBodies: readonly string[] = [
  "\uD800", "\uDBFF", "\uDC00", "\uDFFF",
  "prefix\uD83D", "\uDE00suffix", "\uDE00\uD83D",
  "\uD83D\uDE00\uDE00", "\uD83D\uD83D\uDE00",
  '{"synthetic":true,"name":"\uD800"}',
];

test("a valid signature round-trips and matches an independent HMAC oracle", () => {
  assert.equal(WEBHOOK_REPLAY_WINDOW_SECONDS, 300);
  assert.match(secret, /^[A-Za-z0-9_-]{43}$/);
  const wellFormedBodies = [body, "", "\uFFFD", "caf\u00E9 \u{1F436} \uD800\uDC00 \uDBFF\uDFFF", "a\u0000b"];
  for (const text of wellFormedBodies) {
    for (const at of [0, 100, Number.MAX_SAFE_INTEGER]) {
      const signature = signWebhook(secret, text, at);
      assert.match(signature, /^v1=[a-f0-9]{64}$/);
      assert.equal(signature, oracle(secret, text, at));
      assert.equal(verifyWebhookSignature(secret, text, String(at), signature, at), true);
    }
  }
  assert.notEqual(signWebhook(secret, body, 100), signWebhook(otherSecret, body, 100));
  assert.notEqual(signWebhook(secret, body, 100), signWebhook(secret, body, 101));
});

test("the replay window accepts ages 0 to 300 and refuses 301 or future times", () => {
  const signature = signWebhook(secret, body, 1_000);
  const verifyAt = (now: number): boolean => verifyWebhookSignature(secret, body, "1000", signature, now);
  assert.equal(verifyAt(1_000), true);
  assert.equal(verifyAt(1_001), true);
  assert.equal(verifyAt(1_000 + WEBHOOK_REPLAY_WINDOW_SECONDS - 1), true);
  assert.equal(verifyAt(1_300), true);
  assert.equal(verifyAt(1_301), false);
  assert.equal(verifyAt(999), false);
  assert.equal(verifyAt(0), false);
  const zero = signWebhook(secret, body, 0);
  assert.equal(verifyWebhookSignature(secret, body, "0", zero, 300), true);
  assert.equal(verifyWebhookSignature(secret, body, "0", zero, 301), false);
  const top = signWebhook(secret, body, Number.MAX_SAFE_INTEGER);
  assert.equal(verifyWebhookSignature(secret, body, String(Number.MAX_SAFE_INTEGER), top, Number.MAX_SAFE_INTEGER), true);
});

test("an invalid receiver clock fails closed instead of widening the window", () => {
  const signature = signWebhook(secret, body, 1_000);
  for (const now of [-1, 1_000.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(verifyWebhookSignature(secret, body, "1000", signature, now), false, String(now));
  }
  assert.equal(verifyWebhookSignature(secret, body, "1000", signature, "1000" as unknown as number), false);
});

test("timestamps must be canonical decimal seconds with no leading zeros or extra characters", () => {
  const signature = signWebhook(secret, body, 100);
  assert.equal(verifyWebhookSignature(secret, body, "100", signature, 100), true);
  const refused = ["0100", "00100", "00", "+100", "-100", "1e2", "100.0", " 100", "100 ", "100\n", "", "0x64", "\uFF11\uFF10\uFF10"];
  for (const timestamp of refused) assert.equal(verifyWebhookSignature(secret, body, timestamp, signature, 100), false, JSON.stringify(timestamp));
  assert.equal(verifyWebhookSignature(secret, body, 100 as unknown as string, signature, 100), false);
  // Up to sixteen digits pass the shape check; anything above MAX_SAFE_INTEGER is still refused.
  const unsafe = String(Number.MAX_SAFE_INTEGER + 1);
  assert.equal(verifyWebhookSignature(secret, body, unsafe, signature, Number.MAX_SAFE_INTEGER), false);
  assert.equal(verifyWebhookSignature(secret, body, "9999999999999999", signature, Number.MAX_SAFE_INTEGER), false);
});

test("signatures must be lowercase v1 hex of exactly 64 digits", () => {
  const signature = signWebhook(secret, body, 100);
  const hex = signature.slice(3);
  assert.equal(verifyWebhookSignature(secret, body, "100", signature, 100), true);
  const refused = [
    "v1=" + hex.toUpperCase(), "V1=" + hex, "v2=" + hex, "v1:" + hex, hex, "v1=" + hex.slice(0, 63), "v1=" + hex + "0",
    "v1=" + hex.slice(0, 63) + "g", " " + signature, signature + "\n", signature + ",v1=" + hex, "v1=" + "0".repeat(64), "",
  ];
  for (const candidate of refused) assert.equal(verifyWebhookSignature(secret, body, "100", candidate, 100), false, JSON.stringify(candidate));
  const flipped = "v1=" + hex.slice(0, 63) + (hex[63] === "0" ? "1" : "0");
  assert.equal(verifyWebhookSignature(secret, body, "100", flipped, 100), false);
  assert.equal(verifyWebhookSignature(secret, body, "100", null as unknown as string, 100), false);
});

test("secrets outside the 43-character base64url alphabet are refused by both functions", () => {
  const signature = signWebhook(secret, body, 100);
  const refused: unknown[] = [
    secret.slice(0, 42), secret + "A", "", secret.slice(0, 42) + "+", secret.slice(0, 42) + "/", secret.slice(0, 42) + "=",
    secret.slice(0, 42) + "\u00E9", secret.slice(0, 42) + " ", secret + "\n", null, undefined, 42,
  ];
  for (const candidate of refused) {
    assert.throws(() => signWebhook(candidate as string, body, 100), { name: "Error", message: "Invalid webhook signing input" });
    assert.equal(verifyWebhookSignature(candidate as string, body, "100", signature, 100), false, JSON.stringify(candidate));
  }
});

test("signing refuses an invalid timestamp or a body that is not a string", () => {
  for (const at of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "100", 100n, null]) {
    assert.throws(() => signWebhook(secret, body, at as number), { message: "Invalid webhook signing input" }, String(at));
  }
  for (const value of [null, undefined, 1, {}, Buffer.from(body)]) {
    assert.throws(() => signWebhook(secret, value as string, 100), { message: "Invalid webhook signing input" });
    assert.equal(verifyWebhookSignature(secret, value as string, "100", signWebhook(secret, body, 100), 100), false);
  }
});

test("a tampered body, timestamp or secret no longer verifies", () => {
  const signature = signWebhook(secret, body, 100);
  assert.equal(verifyWebhookSignature(secret, body, "100", signature, 100), true);
  assert.equal(verifyWebhookSignature(secret, body.replace("delivery-one", "delivery-two"), "100", signature, 100), false);
  assert.equal(verifyWebhookSignature(secret, body + " ", "100", signature, 100), false);
  assert.equal(verifyWebhookSignature(secret, body.slice(1), "100", signature, 100), false);
  assert.equal(verifyWebhookSignature(secret, "", "100", signature, 100), false);
  assert.equal(verifyWebhookSignature(secret, body, "101", signature, 101), false);
  assert.equal(verifyWebhookSignature(secret, body, "99", signature, 100), false);
  assert.equal(verifyWebhookSignature(otherSecret, body, "100", signature, 100), false);
  // The dot separator keeps timestamp 10 with body 0x apart from 100 with x.
  assert.notEqual(signWebhook(secret, "0" + body, 10), signWebhook(secret, body, 100));
});

test("a lone UTF-16 surrogate body cannot be signed or verified", () => {
  // Node's UTF-8 encoder turns each lone surrogate into the bytes of U+FFFD, so
  // without the guard every body here would share one HMAC with its U+FFFD twin.
  for (const text of loneSurrogateBodies) {
    assert.equal(nativeWellFormed(text), false, JSON.stringify(text));
    assert.deepEqual(Buffer.from(text, "utf8"), Buffer.from(text.replace(/[\uD800-\uDFFF]/gu, "\uFFFD"), "utf8"));
    assert.throws(() => signWebhook(secret, text, 100), { name: "Error", message: "Invalid webhook signing input" }, JSON.stringify(text));
    const twin = text.replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
    const twinSignature = signWebhook(secret, twin, 100);
    assert.equal(verifyWebhookSignature(secret, twin, "100", twinSignature, 100), true);
    assert.equal(verifyWebhookSignature(secret, text, "100", twinSignature, 100), false, JSON.stringify(text));
  }
});

test("every lone surrogate code unit is refused while every paired boundary is accepted", () => {
  const twinSignature = signWebhook(secret, "\uFFFD", 100);
  for (let unit = 0xd800; unit <= 0xdfff; unit++) {
    const text = String.fromCharCode(unit);
    assert.throws(() => signWebhook(secret, text, 100), { message: "Invalid webhook signing input" });
    assert.equal(verifyWebhookSignature(secret, text, "100", twinSignature, 100), false);
  }
  for (const [high, low] of [[0xd800, 0xdc00], [0xd800, 0xdfff], [0xdbff, 0xdc00], [0xdbff, 0xdfff], [0xd83d, 0xde00]]) {
    const text = String.fromCharCode(high, low);
    assert.equal(nativeWellFormed(text), true);
    const signature = signWebhook(secret, text, 100);
    assert.equal(signature, oracle(secret, text, 100));
    assert.notEqual(signature, twinSignature);
    assert.equal(verifyWebhookSignature(secret, text, "100", signature, 100), true);
  }
});

test("the surrogate guard agrees with native isWellFormed on a deterministic corpus", () => {
  // All strings of length one to three over a six-unit alphabet (258 cases).
  const alphabet = ["a", "\uD83D", "\uDE00", "\uFFFD", "\u00E9", "\uDBFF"];
  let words = [""];
  const corpus: string[] = [];
  for (let length = 1; length <= 3; length++) {
    words = words.flatMap(prefix => alphabet.map(unit => prefix + unit));
    corpus.push(...words);
  }
  assert.equal(corpus.length, 258);
  let accepted = 0;
  for (const text of corpus) {
    const signed = (() => { try { return signWebhook(secret, text, 7); } catch { return undefined; } })();
    assert.equal(signed !== undefined, nativeWellFormed(text), JSON.stringify(text));
    if (signed !== undefined) {
      accepted++;
      assert.equal(verifyWebhookSignature(secret, text, "7", signed, 7), true);
    }
  }
  // Three plain units, two highs and one low give 53 well-formed strings in total.
  assert.equal(accepted, 53);
});

test("validWebhookTime accepts only non-negative safe integers", () => {
  for (const value of [0, 1, 1_000, Number.MAX_SAFE_INTEGER]) assert.equal(validWebhookTime(value), true, String(value));
  const refused: unknown[] = [-1, -0.5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "1", 1n, null, undefined];
  for (const value of refused) assert.equal(validWebhookTime(value), false, String(value));
});
