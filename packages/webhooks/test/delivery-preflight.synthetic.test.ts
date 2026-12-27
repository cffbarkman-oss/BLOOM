import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import dns, { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { test } from "node:test";
import { createEngine } from "@bark/alerts";
import { ListingWorkflow, type AdmissionSubject, type ListingRequest } from "@bark/market";
import type { ProjectionAudience } from "@bark/notify";
import { InMemoryRepository } from "@bark/project";
import type { FixtureEvent } from "@bark/projection";
import {
  WEBHOOK_PREFLIGHT_MAX_ADDRESSES, WEBHOOK_PREFLIGHT_MAX_BODY_BYTES, checkWebhookDeliveryPreflight,
  type WebhookPreflightInput, type WebhookPreflightResult,
} from "../src/delivery-preflight.js";
import * as publicIndex from "../src/index.js";
import { WEBHOOK_REPLAY_WINDOW_SECONDS, signWebhook, verifyWebhookSignature } from "../src/signatures.js";
import {
  alertFiredWebhookEvent, listingStatusWebhookEvent, projectObservedWebhookEvent,
  type AlertWebhookAudience, type AlertWebhookSource, type ListingWebhookAudience,
} from "../src/sources.js";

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

test("an overridden iterator can neither hide a private address nor exceed the bound", () => {
  const iterating = (stored: string[], yielded: string[]): string[] =>
    Object.defineProperty(stored, Symbol.iterator, { value: () => yielded[Symbol.iterator]() });
  const hidden = checkWebhookDeliveryPreflight(input({ resolvedAddresses: iterating(["8.8.8.8", "10.0.0.1"], []) }));
  assert.deepEqual(refusedWith(hidden), ["address-refused"]);
  if (!hidden.ok) assert.deepEqual(hidden.refusedAddressPositions, [1]);
  const grown = checkWebhookDeliveryPreflight(input({
    resolvedAddresses: iterating(["8.8.8.8"], Array.from({ length: 65 }, () => "9.9.9.9")),
  }));
  assert.equal(grown.ok, true);
  if (grown.ok) assert.deepEqual(grown.addresses, ["8.8.8.8"]);
});

test("address lists with odd lengths or holes are refused", () => {
  for (const length of [Number.NaN, -1, 0.5, "1", undefined, Number.POSITIVE_INFINITY]) {
    const list = new Proxy(["8.8.8.8"], { get: (target, key) => key === "length" ? length : Reflect.get(target, key) as unknown });
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ resolvedAddresses: list }))), ["invalid-input"], String(length));
  }
  const sparse = ["8.8.8.8", "8.8.4.4", "9.9.9.9"];
  delete sparse[1];
  const result = checkWebhookDeliveryPreflight(input({ resolvedAddresses: sparse }));
  assert.deepEqual(refusedWith(result), ["address-refused"]);
  if (!result.ok) assert.deepEqual(result.refusedAddressPositions, [1]);
  // An oversized list is refused by its length: no element is read.
  const unread = new Proxy(["8.8.8.8"], { get(_target, key) { if (key === "length") return 65; throw new Error("element read"); } });
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ resolvedAddresses: unread }))), ["too-many-resolved-addresses"]);
});

test("a numeric URL host must be the address that was checked", () => {
  for (const [url, address] of [
    ["https://8.8.8.8/events", "8.8.4.4"],
    ["https://8.8.8.8/events", "2606:4700::1111"],
    ["https://[2606:4700::1111]/events", "2606:4700::1112"],
  ]) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ url, resolvedAddresses: [address] }))), ["literal-address-mismatch"], url);
  }
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({
    url: "https://8.8.8.8/events", resolvedAddresses: ["8.8.8.8", "8.8.4.4", "10.0.0.1"],
  }))), ["address-refused", "literal-address-mismatch"]);
  // One address in two spellings is still one address.
  for (const address of ["2606:4700::1111", "2606:4700:0:0:0:0:0:1111", "2606:4700:0::1111"]) {
    assert.equal(checkWebhookDeliveryPreflight(input({ url: "https://[2606:4700::1111]/events", resolvedAddresses: [address] })).ok, true, address);
  }
  assert.equal(checkWebhookDeliveryPreflight(input({ url: "https://134744072/events", resolvedAddresses: ["8.8.8.8"] })).ok, true);
});

test("mapped, translated and disguised loopback targets are refused in both places", () => {
  for (const address of ["::ffff:7f00:1", "::ffff:10.0.0.1", "0:0:0:0:0:ffff:a9fe:a9fe", "::127.0.0.1", "64:ff9b::7f00:1",
    "2002:7f00:1::", "fe80::a9fe:a9fe", "fec0::1"]) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ resolvedAddresses: [address] }))), ["address-refused"], address);
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ url: "https://[" + address + "]/events" }))), ["destination-refused"], address);
  }
  for (const host of ["2130706433", "0x7f000001", "0177.0.0.1", "127.1", "0", "169.254.169.254."]) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ url: "https://" + host + "/events" }))), ["destination-refused"], host);
  }
});

test("a percent-encoded secret in the URL is refused, never echoed", () => {
  const encode = (text: string): string => text.replace(/[A-Za-z0-9_-]/g, c => "%" + c.charCodeAt(0).toString(16));
  const nested = encode(secret).replaceAll("%", "%2525");
  for (const url of [
    "https://receiver.example.com/" + encode(secret),
    "https://receiver.example.com/events?token=" + encode(secret).toUpperCase(),
    "https://receiver.example.com/" + encode(secret[0]) + secret.slice(1),
    "https://receiver.example.com/" + nested,
  ]) {
    const result = checkWebhookDeliveryPreflight(input({ url }));
    assert.deepEqual(refusedWith(result), ["secret-in-destination"], url.length + " characters");
    assert.equal(JSON.stringify(result).includes(url), false);
  }
  // Other encoded text, and escapes that are not ASCII, stay valid.
  for (const path of [encode(fixtureSecret("two")), "caf%C3%A9", "100%25", "%zz"]) {
    assert.equal(checkWebhookDeliveryPreflight(input({ url: "https://receiver.example.com/" + path })).ok, true, path);
  }
});

test("an oversized body is refused for its size without a scan", () => {
  const oversized = "a".repeat(WEBHOOK_PREFLIGHT_MAX_BODY_BYTES) + "\uD800";
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ body: oversized }))), ["body-too-large"]);
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ body: oversized.slice(1) }))), ["invalid-body"]);
  assert.equal(checkWebhookDeliveryPreflight(input({ body: oversized.slice(0, -1) })).ok, true);
});

const signedAt = (at: number, key = secret, text = body) =>
  ({ "x-bark-timestamp": String(at), "x-bark-signature": oracle(key, text, at) });

test("headers of an already signed delivery pass only for this secret, body and timestamp", () => {
  const signedHeaders = signedAt(NOW - 10);
  const result = checkWebhookDeliveryPreflight(input({ signedHeaders }));
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.headers, signedHeaders);
  const flipped = signedHeaders["x-bark-signature"].replace(/.$/, last => last === "0" ? "1" : "0");
  for (const [label, overrides] of Object.entries({
    "wrong secret": { signedHeaders: signedAt(NOW - 10, fixtureSecret("two")) },
    "tampered body": { signedHeaders, body: body + " " },
    "tampered signature": { signedHeaders: { ...signedHeaders, "x-bark-signature": flipped } },
    "signature of another second": { signedHeaders: { ...signedHeaders, "x-bark-signature": signedAt(NOW - 11)["x-bark-signature"] } },
  })) {
    const refused = checkWebhookDeliveryPreflight(input(overrides));
    assert.deepEqual(refusedWith(refused), ["signature-mismatch"], label);
    assert.equal(JSON.stringify(refused).includes(secret), false, label);
  }
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ signedHeaders: signedAt(NOW - 11) }))), ["signed-timestamp-mismatch"]);
});

test("a correct signature never excuses a clock outside the replay window", () => {
  for (const [age, expected] of [[0, []], [300, []], [301, ["outside-replay-window"]], [-1, ["timestamp-in-future"]]] as const) {
    const result = checkWebhookDeliveryPreflight(input({ timestampSeconds: NOW - age, signedHeaders: signedAt(NOW - age) }));
    assert.deepEqual(result.ok ? [] : result.reasons, expected, String(age));
  }
});

test("malformed signed headers are refused with one code, no throw", () => {
  const good = signedAt(NOW - 10), signature = good["x-bark-signature"];
  const throwing = Object.defineProperty({ ...good }, "x-bark-signature", { enumerable: true, get() { throw new Error(secret); } });
  for (const [label, signedHeaders] of Object.entries({
    null: null, text: signature, list: [good["x-bark-timestamp"], signature], empty: {},
    "timestamp only": { "x-bark-timestamp": good["x-bark-timestamp"] },
    "second spelling": { ...good, "X-Bark-Signature": signature },
    "wrong case": { "X-Bark-Timestamp": good["x-bark-timestamp"], "X-Bark-Signature": signature },
    inherited: Object.create(good) as unknown,
    "one inherited": Object.assign(Object.create(good) as object, { "x-bark-timestamp": good["x-bark-timestamp"], other: "" }),
    "numeric timestamp": { ...good, "x-bark-timestamp": NOW - 10 },
    "leading zero": { ...good, "x-bark-timestamp": "0" + good["x-bark-timestamp"] },
    "signed timestamp": { ...good, "x-bark-timestamp": "+" + good["x-bark-timestamp"] },
    "header injection": { ...good, "x-bark-timestamp": good["x-bark-timestamp"] + "\r\nx: y" },
    "trailing newline": { ...good, "x-bark-signature": signature + "\n" },
    "no version": { ...good, "x-bark-signature": signature.slice(3) },
    "other version": { ...good, "x-bark-signature": "v2=" + signature.slice(3) },
    uppercase: { ...good, "x-bark-signature": "v1=" + signature.slice(3).toUpperCase() },
    short: { ...good, "x-bark-signature": signature.slice(0, -1) },
    two: { ...good, "x-bark-signature": signature + "," + signature },
    boxed: { ...good, "x-bark-signature": [signature] },
  })) {
    assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ signedHeaders }))), ["malformed-signed-headers"], label);
  }
  const thrown = checkWebhookDeliveryPreflight(input({ signedHeaders: throwing }));
  assert.deepEqual(refusedWith(thrown), ["invalid-input"]);
  assert.equal(JSON.stringify(thrown).includes(secret), false);
  // Reported last, after every other independent refusal.
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ secret: "short", timestampSeconds: NOW + 1, signedHeaders: {} }))),
    ["invalid-secret", "timestamp-in-future", "malformed-signed-headers"]);
  // A signature is not judged against a secret or body that is itself refused.
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ secret: "short", signedHeaders: good }))), ["invalid-secret"]);
  assert.deepEqual(refusedWith(checkWebhookDeliveryPreflight(input({ body: "\uD800", signedHeaders: good }))), ["invalid-body"]);
});

// ---- Source adapters (sources.ts) ----

const synthetic = true as const;
const clock = "2026-12-05T10:00:00.000Z";
const observedAt = Date.parse(clock) / 1000;
const launch: FixtureEvent = {
  synthetic, id: "synthetic-sig:bark:launch:0", kind: "launch", signature: "synthetic-sig",
  source: "bark", index: 0, slot: 11, blockTime: observedAt, observedAt: clock, chain: "solana-localnet",
  commitment: "finalized", projectId: "sample-project", mint: "synthetic-mint", programId: "synthetic-program",
  payload: { type: "launch", creatorAddress: "synthetic-creator" },
};
const launchAudience: ProjectionAudience = {
  synthetic, sourceEventId: launch.id, projectId: launch.projectId, chain: launch.chain, recipientIds: ["user-a"],
};
const listingAudience: ListingWebhookAudience = {
  synthetic, requestId: "sample-request", projectId: launch.projectId, occurrence: "decision", recipientIds: ["user-a"],
};
function decidedListing(): ListingWorkflow {
  const asset = { chain: launch.chain, address: launch.mint };
  const origin: AdmissionSubject["origin"] = {
    status: "observed", value: "bark-launched", evidence: { id: "synthetic-origin", source: "fixture", observedAt: clock },
  };
  const workflow = new ListingWorkflow(new InMemoryRepository<ListingRequest>(() => clock), {
    synthetic, assetOf: () => ({ asset, origin }), legacyListing: () => null, independentReviewer: () => true,
  });
  workflow.submit({ id: listingAudience.requestId, projectId: listingAudience.projectId, asset, evidenceRefs: ["synthetic-evidence"] },
    "synthetic-requester", clock);
  workflow.startReview(listingAudience.requestId, "synthetic-reviewer", clock);
  workflow.decide(listingAudience.requestId, "synthetic-decider", clock);
  return workflow;
}
const alertAudience: AlertWebhookAudience = {
  synthetic, engineId: "sample-engine", sourceEventId: "sample-alert-event", ruleId: "sample-rule", recipientIds: ["user-a"],
};
/** A real engine outcome: one rule fired, one was suppressed. */
async function firedAlert(eventKey = alertAudience.sourceEventId): Promise<AlertWebhookSource> {
  const engine = createEngine({ channels: [], rules: [
    { id: alertAudience.ruleId, source: { kind: "token", mint: launch.mint }, channels: ["app"] },
    { id: "quiet-rule", source: { kind: "token", mint: "another-mint" }, channels: ["app"] },
  ] });
  const fixture = { synthetic, mint: launch.mint, quoteSize: 487n, at: observedAt };
  const outcome = await engine.handle(fixture, eventKey);
  assert.deepEqual([outcome.fired, outcome.suppressed.map(row => row.ruleId)], [["sample-rule"], ["quiet-rule"]]);
  return { synthetic, engineId: alertAudience.engineId, outcome, observedAt };
}
/** Each adapter bound to a valid source, so only the audience under test varies. */
async function adapters() {
  const workflow = decidedListing(), alert = await firedAlert();
  return [
    { name: "project", audience: launchAudience as object, run: (audience: object) => projectObservedWebhookEvent(launch, audience as ProjectionAudience) },
    { name: "listing", audience: listingAudience as object, run: (audience: object) => listingStatusWebhookEvent(workflow, audience as ListingWebhookAudience) },
    { name: "alert", audience: alertAudience as object, run: (audience: object) => alertFiredWebhookEvent(alert, audience as AlertWebhookAudience) },
  ];
}

test("source adapters refuse any field or filter that they do not implement today", async () => {
  for (const { name, audience, run } of await adapters()) {
    assert.notEqual(run(audience), null, name);
    for (const field of ["scopes", "minQuoteSize", "Synthetic", "marketAlert", "toString"]) {
      assert.equal(run({ ...audience, [field]: ["alert.fired"] }), null, name + " " + field);
      assert.equal(run({ ...audience, [field]: undefined }), null, name + " undefined " + field);
    }
    assert.equal(run({ ...audience, [Symbol("filter")]: 1 }), null, name + " symbol");
  }
  const workflow = decidedListing();
  for (const occurrence of ["", "Decision", "decision ", "appeal", "submission", "constructor", "__proto__", ["decision"], null, undefined]) {
    assert.equal(listingStatusWebhookEvent(workflow, { ...listingAudience, occurrence } as unknown as ListingWebhookAudience), null, String(occurrence));
  }
  // The appeal is a dated record of this request but no listing status change.
  workflow.remove(listingAudience.requestId, "listing-policy", "synthetic-remover", clock);
  workflow.appeal(listingAudience.requestId, { evidenceRefs: ["synthetic-appeal"] }, "synthetic-requester", clock);
  assert.equal(workflow.get(listingAudience.requestId)?.appeal?.at, clock);
  assert.equal(listingStatusWebhookEvent(workflow, { ...listingAudience, occurrence: "appeal" } as unknown as ListingWebhookAudience), null);
  assert.notEqual(listingStatusWebhookEvent(workflow, { ...listingAudience, occurrence: "removal" }), null);
});

test("prototype keys, inherited fields and accessors never supply a source field", async () => {
  const alert = await firedAlert();
  for (const { name, audience, run } of await adapters()) {
    const polluting = Object.assign(JSON.parse('{"__proto__":{"synthetic":true}}') as object, audience);
    assert.equal(Object.hasOwn(polluting, "__proto__"), true);
    assert.equal(run(polluting), null, name + " own __proto__");
    for (const key of ["constructor", "prototype"]) assert.equal(run({ ...audience, [key]: {} }), null, name + " " + key);
    assert.equal(run(Object.create(audience) as object), null, name + " inherited");
    assert.equal(run(Object.assign(Object.create({ minQuoteSize: 1 }) as object, audience)), null, name + " inherited filter");
    let reads = 0;
    const accessor = Object.defineProperty({ ...audience }, "synthetic", { enumerable: true, get() { reads++; return true; } });
    assert.equal(run(accessor), null, name + " accessor");
    assert.equal(reads, 0, name + " accessor was run");
    assert.equal(run(new Proxy({ ...audience }, { ownKeys() { throw new Error("synthetic trap"); } })), null, name + " proxy");
    // A null-prototype copy holds the same own data.
    assert.deepEqual(run(Object.assign(Object.create(null) as object, audience)), run(audience), name);
  }
  assert.equal(alertFiredWebhookEvent(Object.create(alert) as AlertWebhookSource, alertAudience), null);
  assert.equal(alertFiredWebhookEvent({ ...alert, outcome: Object.create(alert.outcome) as AlertWebhookSource["outcome"] }, alertAudience), null);
  assert.equal(projectObservedWebhookEvent(Object.create(launch) as FixtureEvent, launchAudience), null);
  for (const key of ["__proto__", "constructor", "prototype", Symbol("extra")]) {
    const record = Object.defineProperty({ ...launch }, key, { value: {}, enumerable: true });
    assert.equal(projectObservedWebhookEvent(record, launchAudience), null, "record " + String(key));
  }
  assert.equal(projectObservedWebhookEvent({ ...launch, payload: Object.create(launch.payload) as FixtureEvent["payload"] }, launchAudience), null);
  assert.equal(({} as Record<string, unknown>).synthetic, undefined);
});

test("blank, control-character and prototype IDs are refused in every position", async () => {
  const bad = ["", " ", "\t", "\u00A0", "\u200B", "a\u0000b", "a\nb", "a\u007Fb", "a\u0085b", "a\u2028b", "__proto__", "constructor", "prototype", "\uD800", null, 7];
  for (const { name, audience, run } of await adapters()) {
    for (const id of bad) {
      for (const field of Object.keys(audience).filter(key => key !== "synthetic" && key !== "recipientIds"))
        assert.equal(run({ ...audience, [field]: id }), null, name + " " + field + " " + JSON.stringify(id));
      assert.equal(run({ ...audience, recipientIds: ["user-a", id] }), null, name + " recipient " + JSON.stringify(id));
    }
  }
  // The same ID on both sides: agreement between source and audience is not validity.
  for (const id of bad) {
    const label = JSON.stringify(id), text = id as string;
    const alert = await firedAlert(text);
    assert.equal(alertFiredWebhookEvent(alert, { ...alertAudience, sourceEventId: text }), null, "event " + label);
    assert.equal(alertFiredWebhookEvent({ ...alert, engineId: text }, { ...alertAudience, sourceEventId: text, engineId: text }), null, "engine " + label);
    assert.equal(projectObservedWebhookEvent({ ...launch, id: text }, { ...launchAudience, sourceEventId: text }), null, "record " + label);
    assert.equal(projectObservedWebhookEvent({ ...launch, signature: text, id: text + ":bark:launch:0" },
      { ...launchAudience, sourceEventId: text + ":bark:launch:0" }), null, "signature " + label);
  }
  // Spaces and non-ASCII text inside an upstream ID stay valid.
  const spaced = "synthetic event \u00E9 \u{1F436}";
  assert.notEqual(alertFiredWebhookEvent(await firedAlert(spaced), { ...alertAudience, sourceEventId: spaced }), null);
});

test("a rule listed twice, or in two states, refuses the whole alert outcome", async () => {
  const alert = await firedAlert();
  const { outcome } = alert, [fired] = outcome.outcomes, [quiet] = outcome.suppressed;
  assert.notEqual(alertFiredWebhookEvent(alert, alertAudience), null);
  for (const [label, change] of Object.entries({
    "fired twice": { fired: [...outcome.fired, ...outcome.fired], outcomes: [fired, fired] },
    "suppressed twice": { suppressed: [quiet, { ...quiet }] },
    "fired and suppressed": { suppressed: [{ ...quiet, ruleId: alertAudience.ruleId }] },
    "outcome repeated": { fired: [...outcome.fired, "second-rule"], outcomes: [fired, fired] },
    "outcome missing": { fired: [...outcome.fired, "second-rule"] },
    "unknown row field": { suppressed: [{ ...quiet, override: true }] },
    "blank suppressed rule": { suppressed: [{ ...quiet, ruleId: " " }] },
    "unknown outcome field": { cancelled: true },
  })) {
    assert.equal(alertFiredWebhookEvent({ ...alert, outcome: { ...outcome, ...change } }, alertAudience), null, label);
  }
});

test("source lists are read by index, so holes and iterators cannot change the audience", async () => {
  for (const { name, audience, run } of await adapters()) {
    const smuggled = Object.defineProperty(["user-a"], Symbol.iterator, { value: () => ["user-b"][Symbol.iterator]() });
    assert.deepEqual(run({ ...audience, recipientIds: smuggled })?.recipientIds, ["user-a"], name);
    const sparse = ["user-a", "user-b", "user-c"];
    delete sparse[1];
    assert.equal(run({ ...audience, recipientIds: sparse }), null, name + " hole");
    for (const list of [[], undefined, "user-a", { 0: "user-a", length: 1 }]) assert.equal(run({ ...audience, recipientIds: list }), null, name);
    // A repeated recipient is one recipient, whatever the order.
    assert.deepEqual(run({ ...audience, recipientIds: ["user-b", "user-a", "user-b"] })?.recipientIds, ["user-a", "user-b"], name);
  }
});

test("a request ID longer than the listing workflow accepts is refused, not thrown", () => {
  const workflow = decidedListing();
  for (const length of [128, 129, 200, 201]) {
    assert.equal(listingStatusWebhookEvent(workflow, { ...listingAudience, requestId: "r".repeat(length) }), null, String(length));
  }
});

test("preflight and source validation make no network call", async t => {
  const calls: string[] = [];
  const block = (target: object, method: string): void => {
    t.mock.method(target as Record<string, () => never>, method, () => { calls.push(method); throw new Error("network call"); });
  };
  block(dns, "lookup"); block(http, "request"); block(https, "request"); block(net.Socket.prototype, "connect"); block(globalThis, "fetch");
  syncBuiltinESMExports();
  try {
    assert.equal(checkWebhookDeliveryPreflight(input({ signedHeaders: signedAt(NOW - 10) })).ok, true);
    assert.equal(checkWebhookDeliveryPreflight(input({ url: "http://127.0.0.1/", resolvedAddresses: ["127.0.0.1"] })).ok, false);
    for (const { name, audience, run } of await adapters()) {
      assert.notEqual(run(audience), null, name);
      assert.equal(run({ ...audience, recipientIds: [" "] }), null, name);
    }
    assert.deepEqual(calls, []);
    // Control: the block does see the named import that the transport uses.
    assert.throws(() => lookup("receiver.example.com"), /network call/);
    assert.deepEqual(calls, ["lookup"]);
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
});
