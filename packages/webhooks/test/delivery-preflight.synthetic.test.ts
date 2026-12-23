import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import {
  WEBHOOK_PREFLIGHT_MAX_ADDRESSES, WEBHOOK_PREFLIGHT_MAX_BODY_BYTES, checkWebhookDeliveryPreflight,
  type WebhookPreflightInput, type WebhookPreflightResult,
} from "../src/delivery-preflight.js";
import * as publicIndex from "../src/index.js";
import { WEBHOOK_REPLAY_WINDOW_SECONDS, signWebhook, verifyWebhookSignature } from "../src/signatures.js";

// Synthetic fixtures only: a SHA-256 digest in base64url has the 43-character
// shape of a subscription secret, so this file holds no secret literal.
const fixtureSecret = (label: string): string =>
  createHash("sha256").update("bark-webhooks-preflight-fixture:" + label).digest("base64url");
const secret = fixtureSecret("one");
const body = JSON.stringify({ synthetic: true, deliveryId: "delivery-preflight", kind: "project.observed" });
const NOW = 1_800_000_000;

/** Independent oracle: one HMAC over the concatenated UTF-8 bytes. */
const oracle = (key: string, text: string, at: number): string =>
  "v1=" + createHmac("sha256", key).update(Buffer.concat([Buffer.from(at + ".", "utf8"), Buffer.from(text, "utf8")])).digest("hex");

const input = (overrides: Partial<Record<keyof WebhookPreflightInput, unknown>> = {}): WebhookPreflightInput => ({
  url: "https://receiver.example.com/events?tenant=synthetic",
  resolvedAddresses: ["8.8.8.8", "2606:4700::1111"],
  secret, body, timestampSeconds: NOW - 10, nowSeconds: NOW,
  ...overrides,
} as WebhookPreflightInput);

const refusedWith = (result: WebhookPreflightResult): readonly string[] => {
  assert.equal(result.ok, false, "expected a refusal");
  return result.ok ? [] : result.reasons;
};

test("public HTTPS target with a fresh body is accepted and signed like the oracle", () => {
  const result = checkWebhookDeliveryPreflight(input());
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.url, "https://receiver.example.com/events?tenant=synthetic");
  assert.equal(result.hostHeader, "receiver.example.com");
  assert.deepEqual(result.addresses, ["8.8.8.8", "2606:4700::1111"]);
  assert.equal(result.ageSeconds, 10);
  assert.equal(result.bodyBytes, Buffer.byteLength(body, "utf8"));
  assert.equal(result.headers["x-bark-timestamp"], String(NOW - 10));
  assert.equal(result.headers["x-bark-signature"], oracle(secret, body, NOW - 10));
  assert.equal(verifyWebhookSignature(secret, body, String(NOW - 10), result.headers["x-bark-signature"], NOW), true);
  // The canonical host and an explicit port reach the Host header.
  const ported = checkWebhookDeliveryPreflight(input({ url: "https://Receiver.Example.com:8443/hook" }));
  assert.equal(ported.ok, true);
  if (ported.ok) {
    assert.equal(ported.url, "https://receiver.example.com:8443/hook");
    assert.equal(ported.hostHeader, "receiver.example.com:8443");
  }
});

test("an age of exactly 300 seconds passes; an age of 301 is outside the replay window", () => {
  assert.equal(WEBHOOK_REPLAY_WINDOW_SECONDS, 300);
  const at300 = checkWebhookDeliveryPreflight(input({ timestampSeconds: NOW - 300 }));
  assert.equal(at300.ok, true);
  if (at300.ok) assert.equal(at300.ageSeconds, 300);
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ timestampSeconds: NOW - 301 }))), ["outside-replay-window"]);
  // Same boundary at the epoch: the subtraction never wraps or rounds.
  assert.equal(checkWebhookDeliveryPreflight(input({ timestampSeconds: 0, nowSeconds: 300 })).ok, true);
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ timestampSeconds: 0, nowSeconds: 301 }))), ["outside-replay-window"]);
  const top = Number.MAX_SAFE_INTEGER;
  assert.equal(checkWebhookDeliveryPreflight(input({ timestampSeconds: top - 300, nowSeconds: top })).ok, true);
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ timestampSeconds: top - 301, nowSeconds: top }))), ["outside-replay-window"]);
});

test("future timestamps are refused at +1, +300 and +301 since receivers allow no skew", () => {
  const same = checkWebhookDeliveryPreflight(input({ timestampSeconds: NOW }));
  assert.equal(same.ok, true);
  if (same.ok) assert.equal(same.ageSeconds, 0);
  for (const ahead of [1, 300, 301]) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ timestampSeconds: NOW + ahead }))), ["timestamp-in-future"], String(ahead));
  }
});

test("preflight agrees with verifyWebhookSignature at every offset from -305 through +5", () => {
  for (let offset = -305; offset <= 5; offset++) {
    const at = NOW + offset;
    const receiverAccepts = verifyWebhookSignature(secret, body, String(at), signWebhook(secret, body, at), NOW);
    assert.equal(checkWebhookDeliveryPreflight(input({ timestampSeconds: at })).ok, receiverAccepts, String(offset));
  }
});

test("bodies holding a lone UTF-16 surrogate are refused before any signing", () => {
  for (const bad of ["\uD800", "\uDFFF", "prefix\uD83D", "\uDE00suffix", '{"name":"\uDBFF"}', "\uD83D\uDE00\uDE00"]) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ body: bad }))), ["invalid-body"], JSON.stringify(bad));
  }
  // A paired surrogate is one code point (4 UTF-8 bytes) and stays valid.
  const paired = checkWebhookDeliveryPreflight(input({ body: "caf\u00E9 \u{1F436}" }));
  assert.equal(paired.ok, true);
  if (paired.ok) assert.equal(paired.bodyBytes, 10);
  for (const notText of [undefined, null, 7, { synthetic: true }]) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ body: notText }))), ["invalid-body"]);
  }
});

test("body size uses UTF-8 bytes with the transport ceiling as an inclusive bound", () => {
  assert.equal(WEBHOOK_PREFLIGHT_MAX_BODY_BYTES, 65_536);
  const atLimit = "\u00E9".repeat(WEBHOOK_PREFLIGHT_MAX_BODY_BYTES / 2); // 2 bytes per character
  const accepted = checkWebhookDeliveryPreflight(input({ body: atLimit }));
  assert.equal(accepted.ok, true);
  if (accepted.ok) assert.equal(accepted.bodyBytes, WEBHOOK_PREFLIGHT_MAX_BODY_BYTES);
  // Fewer characters than the limit, one byte over it: a length check would pass this.
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ body: atLimit + "a" }))), ["body-too-large"]);
});

test("secrets of the wrong length, charset or type are refused", () => {
  for (const bad of [secret.slice(0, 42), secret + "A", "", secret.slice(0, 42) + "+", secret.slice(0, 42) + "/",
    secret.slice(0, 42) + "=", secret.slice(0, 42) + " ", secret.slice(0, 42) + "\u00E9", undefined, null, 43]) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ secret: bad }))), ["invalid-secret"], String(bad).length + "");
  }
});

test("IPv4 private, loopback, link-local and special addresses are refused by position", () => {
  for (const address of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "192.168.1.1",
    "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "168.63.129.16"]) {
    const result = checkWebhookDeliveryPreflight(input({ resolvedAddresses: [address] }));
    assert.deepEqual(refusedWith(result), ["address-refused"], address);
    if (!result.ok) assert.deepEqual(result.refusedAddressPositions, [0], address);
  }
});

test("IPv6 loopback, ULA, link-local, mapped and documentation addresses are refused", () => {
  for (const address of ["::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "fe80::1%eth0",
    "::ffff:127.0.0.1", "::ffff:8.8.8.8", "ff02::1", "2001:db8::1", "2002::1"]) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ resolvedAddresses: [address] }))), ["address-refused"], address);
  }
});

test("one private answer among public ones refuses the whole set and names each position", () => {
  const result = checkWebhookDeliveryPreflight(input({
    resolvedAddresses: ["8.8.8.8", "10.1.2.3", "2606:4700::1111", "::1", "not-an-ip", 42],
  }));
  assert.deepEqual(refusedWith(result), ["address-refused"]);
  if (!result.ok) assert.deepEqual(result.refusedAddressPositions, [1, 3, 4, 5]);
});

test("empty, missing, non-array and oversized address lists are refused", () => {
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ resolvedAddresses: [] }))), ["no-resolved-address"]);
  for (const notList of [undefined, null, "8.8.8.8", { 0: "8.8.8.8", length: 1 }]) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ resolvedAddresses: notList }))), ["invalid-input"]);
  }
  assert.equal(WEBHOOK_PREFLIGHT_MAX_ADDRESSES, 64);
  const full = Array.from({ length: WEBHOOK_PREFLIGHT_MAX_ADDRESSES }, () => "8.8.8.8");
  assert.equal(checkWebhookDeliveryPreflight(input({ resolvedAddresses: full })).ok, true);
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ resolvedAddresses: [...full, "8.8.8.8"] }))),
    ["too-many-resolved-addresses"]);
});

test("non-HTTPS, credentialed, malformed and private-literal URLs are refused", () => {
  for (const url of [
    "http://receiver.example.com/events", "ftp://receiver.example.com/events",
    "https://user@receiver.example.com/events", "https://@receiver.example.com/events",
    "https://receiver.example.com/events#frag", "https://receiver.example.com/ev ents", "https:///events", "not a url", "",
    "https://localhost/events", "https://hooks.internal/events", "https://127.0.0.1/events", "https://[::1]/events",
    "https://10.0.0.1/events", "https://169.254.169.254/latest", "https://receiver.example.com:0/events",
    undefined, 7,
  ]) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ url }))), ["destination-refused"], String(url));
  }
  // A public numeric literal is a valid destination when its answer is public.
  assert.equal(checkWebhookDeliveryPreflight(input({ url: "https://8.8.8.8/events", resolvedAddresses: ["8.8.8.8"] })).ok, true);
});

test("invalid timestamps and receiver clocks fail closed and never widen the replay window", () => {
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "1799999990", null]) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ timestampSeconds: bad }))), ["invalid-timestamp"], String(bad));
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ nowSeconds: bad }))), ["invalid-clock"], String(bad));
  }
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ timestampSeconds: -1, nowSeconds: -1 }))),
    ["invalid-timestamp", "invalid-clock"]);
});

test("every independent refusal is reported together in a fixed order", () => {
  const result = checkWebhookDeliveryPreflight(input({
    url: "http://receiver.example.com/events", resolvedAddresses: ["8.8.8.8", "192.168.0.1"],
    secret: "short", body: "\uD800", timestampSeconds: NOW - 301,
  }));
  assert.deepEqual(refusedWith(result),
    ["destination-refused", "address-refused", "invalid-secret", "invalid-body", "outside-replay-window"]);
  if (!result.ok) assert.deepEqual(result.refusedAddressPositions, [1]);
});

test("no result or refusal ever echoes the raw secret", () => {
  const cases: WebhookPreflightInput[] = [
    input(),
    input({ resolvedAddresses: ["127.0.0.1"] }),
    input({ timestampSeconds: NOW - 301 }),
    input({ body: "\uD800" + secret }),
    input({ url: "https://" + secret + "@receiver.example.com/events" }),
    // The secret placed in an address slot is refused by position only.
    input({ resolvedAddresses: [secret] }),
    input({ secret: secret + "!" }),
  ];
  for (const candidate of cases) {
    const text = JSON.stringify(checkWebhookDeliveryPreflight(candidate));
    assert.equal(text.includes(secret), false, text);
    assert.equal(text.includes(secret.slice(0, 20)), false, text);
  }
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ resolvedAddresses: [secret] }))), ["address-refused"]);
});

test("a destination URL that carries the secret itself is refused", () => {
  for (const url of [
    "https://receiver.example.com/" + secret,
    "https://receiver.example.com/events?token=" + secret,
  ]) {
    const result = checkWebhookDeliveryPreflight(input({ url }));
    assert.deepEqual(refusedWith(result), ["secret-in-destination"]);
    assert.equal(JSON.stringify(result).includes(secret), false);
  }
  // A different secret in the path is not this subscription's secret.
  assert.equal(checkWebhookDeliveryPreflight(input({ url: "https://receiver.example.com/" + fixtureSecret("two") })).ok, true);
});

test("hostile or throwing inputs yield an invalid-input refusal, not a throw", () => {
  for (const bad of [null, undefined, 7, "https://receiver.example.com/events"]) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(bad as unknown as WebhookPreflightInput)), ["invalid-input"]);
  }
  const throwing = Object.defineProperty(input(), "secret", { enumerable: true, get() { throw new Error("synthetic " + secret); } });
  const result = checkWebhookDeliveryPreflight(throwing);
  assert.deepEqual(refusedWith(result), ["invalid-input"]);
  assert.equal(JSON.stringify(result).includes(secret), false);
  const trap = new Proxy(["8.8.8.8"], { get(target, key) { if (key === "length") return 1; throw new Error("synthetic trap"); } });
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ resolvedAddresses: trap }))), ["invalid-input"]);
});

test("results are frozen snapshots that later input mutation cannot change", () => {
  const addresses = ["8.8.8.8"];
  const result = checkWebhookDeliveryPreflight(input({ resolvedAddresses: addresses }));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  addresses[0] = "127.0.0.1";
  assert.deepEqual(result.addresses, ["8.8.8.8"]);
  assert.equal(Object.isFrozen(result) && Object.isFrozen(result.addresses) && Object.isFrozen(result.headers), true);
  assert.throws(() => { (result.addresses as string[]).push("127.0.0.1"); }, TypeError);
  const refused = checkWebhookDeliveryPreflight(input({ resolvedAddresses: [] }));
  assert.equal(Object.isFrozen(refused), true);
  if (!refused.ok) assert.equal(Object.isFrozen(refused.reasons) && Object.isFrozen(refused.refusedAddressPositions), true);
});

test("the package index re-exports the preflight helper and its bounds", () => {
  assert.equal(publicIndex.checkWebhookDeliveryPreflight, checkWebhookDeliveryPreflight);
  assert.equal(publicIndex.WEBHOOK_PREFLIGHT_MAX_BODY_BYTES, WEBHOOK_PREFLIGHT_MAX_BODY_BYTES);
  assert.equal(publicIndex.WEBHOOK_PREFLIGHT_MAX_ADDRESSES, WEBHOOK_PREFLIGHT_MAX_ADDRESSES);
});
