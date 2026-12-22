import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { inspect } from "node:util";
import { WEBHOOK_REPLAY_WINDOW_SECONDS, signWebhook, validWebhookTime, verifyWebhookSignature } from "../src/signatures.js";
import {
  WebhookTransportError, isPublicWebhookAddress, resolveWebhookTarget, validateWebhookUrl,
  type WebhookResolver,
} from "../src/transport.js";

/* Invariants that the per-module tests do not pin: exhaustive tamper, both edges of every
 * refused address block, alternate URL encodings and answers that change after the check.
 * Synthetic and offline: clocks are literals and every resolver is injected. */

// A SHA-256 digest in base64url has the 43-character shape of a subscription secret.
const fixtureSecret = (label: string): string =>
  createHash("sha256").update("bark-webhooks-invariants-fixture:" + label).digest("base64url");
const secret = fixtureSecret("one");
const AT = 1_800_000_000;
const body = '{"synthetic":true,"deliveryId":"d-1","note":"caf\u00E9 \u{1F436}"}';
const signature = signWebhook(secret, body, AT);
const accepts = (text: string, key = secret, header = signature): boolean =>
  verifyWebhookSignature(key, text, String(AT), header, AT);

const noLookup: WebhookResolver = async () => { throw new Error("synthetic resolver must not be called"); };
const answering = (...addresses: readonly string[]): WebhookResolver =>
  async () => addresses.map(address => ({ address, family: address.includes(":") ? 6 : 4 }));

/** Every refusal is the typed error whose public text is its fixed code and nothing else. */
function mustRefuse(url: unknown, syntheticLocal?: unknown): WebhookTransportError {
  let caught: unknown;
  try { validateWebhookUrl(url as string, syntheticLocal as boolean); }
  catch (error) { caught = error; }
  assert.ok(caught instanceof WebhookTransportError, "not refused with a typed error: " + JSON.stringify(url));
  assert.equal(caught.code, "destination-refused");
  assert.equal(caught.message, "destination-refused");
  assert.equal(caught.name, "WebhookTransportError");
  return caught;
}

test("changing any payload byte to any other value breaks verification", () => {
  assert.equal(accepts(body), true);
  const original = Buffer.from(body, "utf8");
  let tampered = 0;
  for (let position = 0; position < original.length; position++) {
    for (let value = 0; value < 256; value++) {
      if (value === original[position]) continue;
      const copy = Buffer.from(original);
      copy[position] = value;
      // Invalid UTF-8 reaches a string receiver as U+FFFD, which is a different body too.
      assert.equal(accepts(copy.toString("utf8")), false, position + ":" + value);
      tampered++;
    }
  }
  assert.equal(tampered, 255 * original.length);
});

test("inserting or deleting one character anywhere breaks verification", () => {
  const points = Array.from(body);
  let checked = 0;
  for (let position = 0; position <= points.length; position++) {
    for (const extra of [" ", "\n", "\t", "\u0000", "\uFEFF", "0"]) {
      const longer = [...points.slice(0, position), extra, ...points.slice(position)].join("");
      assert.equal(accepts(longer), false, JSON.stringify(longer));
      checked++;
    }
    if (position === points.length) continue;
    const shorter = [...points.slice(0, position), ...points.slice(position + 1)].join("");
    assert.equal(accepts(shorter), false, JSON.stringify(shorter));
    checked++;
  }
  assert.equal(checked, 6 * (points.length + 1) + points.length);
});

test("verification covers the raw text: no trimming, re-serialising, case folding or normalising", () => {
  const raw = '{"a":1,"b":"caf\u00E9"}\n';
  const header = signWebhook(secret, raw, AT);
  assert.equal(accepts(raw, secret, header), true);
  const lookalikes = [
    raw.trim(), JSON.stringify(JSON.parse(raw)) + "\r\n", '{"b":"caf\u00E9","a":1}\n', '{"a": 1,"b":"caf\u00E9"}\n',
    raw.toUpperCase(), raw.normalize("NFD"), "\uFEFF" + raw,
  ];
  for (const text of lookalikes) {
    assert.notEqual(text, raw);
    assert.equal(accepts(text, secret, header), false, JSON.stringify(text));
  }
});

test("the last character of a 64 KiB body is still authenticated", () => {
  const large = "a".repeat(64 * 1024);
  const header = signWebhook(secret, large, AT);
  assert.equal(accepts(large, secret, header), true);
  assert.equal(accepts(large.slice(0, -1) + "b", secret, header), false);
  assert.equal(accepts(large.slice(0, -1), secret, header), false);
  assert.equal(accepts(large + "a", secret, header), false);
});

test("each of the 43 secret characters and 64 signature digits takes part", () => {
  for (let position = 0; position < 43; position++) {
    const other = secret.slice(0, position) + (secret[position] === "A" ? "B" : "A") + secret.slice(position + 1);
    assert.equal(accepts(body, other), false, "secret position " + position);
    assert.notEqual(signWebhook(other, body, AT), signature, "secret position " + position);
  }
  for (let position = 3; position < signature.length; position++) {
    const forged = signature.slice(0, position) + (signature[position] === "0" ? "1" : "0") + signature.slice(position + 1);
    assert.equal(accepts(body, secret, forged), false, "signature position " + position);
  }
  assert.equal(signature.length, 67);
});

test("acceptance is exactly ages 0 through the replay window at any injected clock origin", () => {
  assert.equal(WEBHOOK_REPLAY_WINDOW_SECONDS, 300);
  for (const at of [5, 2 ** 31 - 1, 2 ** 32 - 1, AT, Number.MAX_SAFE_INTEGER - 305]) {
    const header = signWebhook(secret, body, at);
    const accepted: number[] = [];
    for (let age = -5; age <= 305; age++) {
      if (verifyWebhookSignature(secret, body, String(at), header, at + age)) accepted.push(age);
    }
    assert.deepEqual(accepted, Array.from({ length: 301 }, (_, age) => age), String(at));
  }
  // A receiver clock in milliseconds is a unit mistake; it must refuse rather than accept.
  assert.equal(verifyWebhookSignature(secret, body, String(AT), signature, AT * 1_000), false);
});

test("a captured delivery repeats inside the window but cannot be re-stamped", () => {
  const now = AT + WEBHOOK_REPLAY_WINDOW_SECONDS;
  // Current behaviour, documented in signatures.ts: no state, so receivers must dedupe deliveryId.
  assert.equal(verifyWebhookSignature(secret, body, String(AT), signature, now), true);
  assert.equal(verifyWebhookSignature(secret, body, String(AT), signature, now), true);
  let restamped = 0;
  for (let header = AT + 1; header <= now; header++) {
    assert.equal(verifyWebhookSignature(secret, body, String(header), signature, now), false, String(header));
    restamped++;
  }
  assert.equal(restamped, WEBHOOK_REPLAY_WINDOW_SECONDS);
});

test("boxed, coercible or missing arguments verify as false and never throw", () => {
  const valid: readonly unknown[] = [secret, body, String(AT), signature, AT];
  const call = (args: readonly unknown[]): unknown =>
    (verifyWebhookSignature as (...values: readonly unknown[]) => unknown)(...args);
  assert.equal(call(valid), true);
  valid.forEach((value, slot) => {
    const coercible = { length: String(value).length, toString: () => String(value), valueOf: () => value };
    for (const hostile of [Object(value), [value], coercible, Symbol("synthetic"), null, undefined, true]) {
      const args = valid.map((original, index) => index === slot ? hostile : original);
      assert.equal(call(args), false, "slot " + slot + ": " + inspect(hostile));
    }
  });
});

test("webhook time is a primitive non-negative safe integer, with negative zero read as zero", () => {
  for (const value of [Object(1), { valueOf: () => 1 }, [1], Number.MIN_VALUE, -Number.MIN_VALUE, 2 ** 53, true]) {
    assert.equal(validWebhookTime(value), false, inspect(value));
  }
  // Current behaviour: -0 passes and signs the same bytes as 0.
  assert.equal(validWebhookTime(-0), true);
  assert.equal(signWebhook(secret, body, -0), signWebhook(secret, body, 0));
});

test("every refused IPv4 block ends exactly at its first and last address", () => {
  // [last public below, first refused, last refused, first public above]
  const blocks: readonly (readonly [string | null, string, string, string | null])[] = [
    [null, "0.0.0.0", "0.255.255.255", "1.0.0.0"],
    ["9.255.255.255", "10.0.0.0", "10.255.255.255", "11.0.0.0"],
    ["100.63.255.255", "100.64.0.0", "100.127.255.255", "100.128.0.0"],
    ["126.255.255.255", "127.0.0.0", "127.255.255.255", "128.0.0.0"],
    ["169.253.255.255", "169.254.0.0", "169.254.255.255", "169.255.0.0"],
    ["172.15.255.255", "172.16.0.0", "172.31.255.255", "172.32.0.0"],
    ["191.255.255.255", "192.0.0.0", "192.0.0.255", "192.0.1.0"],
    ["192.0.1.255", "192.0.2.0", "192.0.2.255", "192.0.3.0"],
    ["192.88.98.255", "192.88.99.0", "192.88.99.255", "192.88.100.0"],
    ["192.167.255.255", "192.168.0.0", "192.168.255.255", "192.169.0.0"],
    ["198.17.255.255", "198.18.0.0", "198.19.255.255", "198.20.0.0"],
    ["198.51.99.255", "198.51.100.0", "198.51.100.255", "198.51.101.0"],
    ["203.0.112.255", "203.0.113.0", "203.0.113.255", "203.0.114.0"],
    ["223.255.255.255", "224.0.0.0", "255.255.255.255", null],
    ["168.63.129.15", "168.63.129.16", "168.63.129.16", "168.63.129.17"],
  ];
  for (const [below, first, last, above] of blocks) {
    for (const address of [first, last]) {
      assert.equal(isPublicWebhookAddress(address), false, address);
      mustRefuse("https://" + address + "/hook");
    }
    for (const address of [below, above]) {
      if (address === null) continue;
      assert.equal(isPublicWebhookAddress(address), true, address);
      assert.equal(validateWebhookUrl("https://" + address + "/hook").hostname, address);
    }
  }
});

test("IPv6 admits global unicast only, with exact edges around each carve-out", () => {
  const verdicts: readonly (readonly [string, boolean])[] = [
    ["1fff:ffff::1", false], ["2000::1", true], ["3ffe:ffff::1", true], ["4000::1", false],
    ["2001::1", false], ["2001:1ff:ffff::1", false], ["2001:200::1", true],
    ["2001:db7:ffff::1", true], ["2001:db8::", false], ["2001:db8:ffff:ffff:ffff:ffff:ffff:ffff", false], ["2001:db9::1", true],
    ["2001:ffff::1", true], ["2002::", false], ["2002:ffff::1", false], ["2003::1", true],
    // Current behaviour: all of 3fff::/16 is refused, wider than the /20 of RFC 9637.
    ["3fff::1", false], ["3fff:ffff::1", false],
    // Spelling does not change the verdict.
    ["2001:0DB8:0000:0000:0000:0000:0000:0001", false], ["2606:4700:0000:0000:0000:0000:0000:1111", true],
    ["0000:0000:0000:0000:0000:0000:0000:0001", false], ["FE80::1", false], ["FD12:3456::1", false],
    // Link-local, unique-local and multicast edges, plus the discard prefix.
    ["fc00::", false], ["fdff:ffff::1", false], ["fe80::", false], ["febf:ffff::1", false], ["fec0::1", false],
    ["ff00::", false], ["100::1", false], ["5f00::1", false],
  ];
  for (const [address, expected] of verdicts) {
    assert.equal(isPublicWebhookAddress(address), expected, address);
    if (!expected) mustRefuse("https://[" + address + "]/hook");
  }
});

test("cloud metadata and IPv4 hidden inside IPv6 are never destinations", () => {
  const targets = [
    "169.254.169.254", "169.254.170.2", "100.100.100.200", "192.0.0.192", "fd00:ec2::254", "fd20:ce::254",
    // Mapped, compatible, SIIT, NAT64, 6to4 and Teredo forms of metadata or loopback.
    "::ffff:169.254.169.254", "::ffff:a9fe:a9fe", "0:0:0:0:0:ffff:7f00:1", "::169.254.169.254", "::ffff:0:a9fe:a9fe",
    "64:ff9b::a9fe:a9fe", "64:ff9b:1::a9fe:a9fe", "2002:a9fe:a9fe::1", "2001:0:a9fe:a9fe::1",
  ];
  for (const address of targets) {
    assert.equal(isPublicWebhookAddress(address), false, address);
    mustRefuse("https://" + (address.includes(":") ? "[" + address + "]" : address) + "/latest/meta-data/");
  }
});

test("only canonical address text is classified as public", () => {
  assert.equal(isPublicWebhookAddress("8.8.8.8"), true);
  for (const address of [
    "8.8.8", "134744072", "0x08080808", "010.8.8.8", "8.8.8.8 ", " 8.8.8.8", "8.8.8.8\n", "8.8.8.8/32", "8.8.8.8:443",
    "[2606:4700::1111]", "2606:4700::1111%eth0", "2606:4700::1111/64", "dns.example.com", "",
  ]) assert.equal(isPublicWebhookAddress(address), false, JSON.stringify(address));
  for (const value of [null, undefined, 134_744_072, ["8.8.8.8"], Object("8.8.8.8")]) {
    assert.equal(isPublicWebhookAddress(value as string), false, inspect(value));
  }
});

test("alternate spellings of loopback, private and metadata hosts are refused after URL canonicalisation", () => {
  for (const host of [
    "2130706433", "0x7f000001", "0177.0.0.1", "127.1", "127.0.0.1.", "%31%32%37.0.0.1", "\u2460\u2461\u2466.0.0.1",
    "127\u30020\u30020\u30021", "0", "10.1", "0xa9fea9fe", "2852039166", "0251.0376.0251.0376", "[::FFFF:127.0.0.1]",
    "\u24DBocalhost", "LOCALHOST.", "%6c%6f%63%61%6c%68%6f%73%74",
  ]) mustRefuse("https://" + host + "/hook");
  // The check follows the parsed host, so an odd spelling of a public address stays public.
  assert.equal(validateWebhookUrl("https://134744072/hook").hostname, "8.8.8.8");
});

test("shapes that the URL parser would repair or reinterpret are refused before it runs", () => {
  // Premise: WHATWG parsing alone would turn each of these into an ordinary HTTPS host.
  const repaired = [
    "https:///receiver.example.com/", "https:/receiver.example.com/", "https:receiver.example.com/",
    "https://@receiver.example.com/", "https://:@receiver.example.com/", "https://receiver.example.com/#",
    " https://receiver.example.com/", "https://receiver.example.com/ ", "https://receiver.exa\tmple.com/",
    "https:\\\\receiver.example.com\\", "https://receiver.example.com\\@127.0.0.1/",
  ];
  for (const url of repaired) {
    assert.equal(new URL(url).protocol, "https:", JSON.stringify(url));
    mustRefuse(url);
  }
  for (const gap of ["\r\nHost: internal", "\u0000", "\u007F", "\u00A0", "\u2028", "\u3000", "\uFEFF"]) {
    mustRefuse("https://receiver.example.com/hook" + gap);
  }
  for (const url of [
    "ftp://receiver.example.com/", "ws://receiver.example.com/", "wss://receiver.example.com/", "file:///etc/hosts",
    "gopher://receiver.example.com/", "data:text/plain,synthetic", "javascript:alert(1)", "//receiver.example.com/",
    "receiver.example.com/hook", "blob:https://receiver.example.com/1",
    new URL("https://receiver.example.com/"), null, undefined, 42,
  ]) mustRefuse(url);
  assert.equal(validateWebhookUrl("HTTPS://Receiver.Example.com/a@b?to=@c").href, "https://receiver.example.com/a@b?to=@c");
});

test("each reserved name suffix is refused while near-miss public names pass", () => {
  for (const suffix of ["localhost", "local", "internal", "lan", "onion", "home.arpa"]) {
    mustRefuse("https://hooks." + suffix + "/hook");
    mustRefuse("https://HOOKS." + suffix.toUpperCase() + "/hook");
    for (const near of ["hooks." + suffix + ".example.com", "hooks.my" + suffix.replace(".", "x") + ".com", "hooks.x" + suffix]) {
      assert.equal(validateWebhookUrl("https://" + near + "/hook").hostname, near);
    }
  }
  mustRefuse("https://home.arpa/hook");
  mustRefuse("https://metadata.google.internal/computeMetadata/v1/");
  mustRefuse("https://metadata/hook");
});

test("host labels, host length, URL length and port have exact bounds", () => {
  const label = "a".repeat(63);
  const longest = [label, label, label, "a".repeat(61)].join(".");
  assert.equal(longest.length, 253);
  assert.equal(validateWebhookUrl("https://" + longest + "/").hostname, longest);
  assert.equal(validateWebhookUrl("https://" + label + ".com/").hostname, label + ".com");
  for (const host of [longest + "a", label + "a.com", "-a.example.com", "a-.example.com", "a_b.example.com", "a..com", ".a.com"]) {
    mustRefuse("https://" + host + "/");
  }
  const base = "https://receiver.example.com/";
  const atLimit = base + "p".repeat(2048 - base.length);
  assert.equal(atLimit.length, 2048);
  assert.equal(validateWebhookUrl(atLimit).href, atLimit);
  mustRefuse(atLimit + "p");
  mustRefuse("https://receiver.example.com:0/");
  mustRefuse("https://receiver.example.com:65536/");
  // Current behaviour: there is no port allow-list, so any other port on a public host passes.
  for (const port of ["1", "22", "25", "6379", "65535"]) {
    assert.equal(validateWebhookUrl("https://receiver.example.com:" + port + "/").port, port);
  }
});

test("the plain HTTP exception needs a boolean true and a literal loopback address", () => {
  assert.equal(validateWebhookUrl("http://127.0.0.1:8080/hook", true).protocol, "http:");
  for (const flag of [undefined, false, 1, "true", {}]) mustRefuse("http://127.0.0.1:8080/hook", flag);
  for (const host of [
    "127.0.0.2", "0.0.0.0", "localhost", "[::]", "[::ffff:127.0.0.1]", "10.0.0.1", "169.254.169.254", "8.8.8.8",
    "receiver.example.com",
  ]) mustRefuse("http://" + host + "/hook", true);
  // The flag opens nothing else: HTTPS to loopback stays refused.
  mustRefuse("https://127.0.0.1/hook", true);
  mustRefuse("https://[::1]/hook", true);
});

test("a refused URL leaves no trace of itself on the error", () => {
  const marker = "syntheticmarker0123";
  for (const url of [
    "https://" + marker + "@receiver.example.com/", "http://" + marker + ".example.com/",
    "https://" + marker + ".internal/", "https://10.0.0.1/" + marker, "https://receiver.example.com:99999/" + marker,
  ]) {
    const error = mustRefuse(url);
    assert.equal(inspect(error, { showHidden: true, depth: 5 }).includes(marker), false, url);
    assert.equal(error.cause, undefined);
  }
});

test("a name that resolves to any non-public address is refused", async () => {
  // URL validation cannot see DNS; these names pass it and are stopped at resolution.
  for (const [url, address] of [
    ["https://127.0.0.1.nip.example.com/", "127.0.0.1"], ["https://metadata.example.com/", "169.254.169.254"],
    ["https://localhost.localdomain/", "::1"], ["https://rebound.example.com/", "::ffff:10.0.0.1"],
  ] as const) {
    assert.equal(validateWebhookUrl(url).protocol, "https:");
    await assert.rejects(resolveWebhookTarget(url, answering(address)),
      { name: "WebhookTransportError", code: "destination-refused" }, url);
    await assert.rejects(resolveWebhookTarget(url, answering(address), true), { code: "destination-refused" }, url);
  }
  const url = "https://receiver.example.com/hook";
  const publicSet = Array.from({ length: 64 }, () => "8.8.8.8");
  assert.equal((await resolveWebhookTarget(url, answering(...publicSet))).address, "8.8.8.8");
  await assert.rejects(resolveWebhookTarget(url, answering(...publicSet, "8.8.8.8")), { code: "destination-refused" });
  for (const position of [0, 1, 31, 63]) {
    const mixed = publicSet.map((address, index) => index === position ? "192.168.0.1" : address);
    await assert.rejects(resolveWebhookTarget(url, answering(...mixed)), { code: "destination-refused" }, String(position));
  }
});

test("malformed resolver answers are refused instead of skipped", async () => {
  const good = { address: "8.8.8.8", family: 4 };
  const sparse = [good];
  sparse.length = 2;
  for (const answers of [
    sparse, [good, null], [good, {}], [good, { address: "8.8.4.4" }], [{ address: "8.8.8.8", family: "4" }],
    [{ address: "receiver.example.com", family: 4 }], "8.8.8.8", { 0: good, length: 1 }, undefined,
  ]) {
    const resolve = (async () => answers) as unknown as WebhookResolver;
    await assert.rejects(resolveWebhookTarget("https://receiver.example.com/", resolve),
      { code: "destination-refused" }, inspect(answers));
  }
});

test("each resolver answer is read once, so a later private value cannot be dialled", async () => {
  let addressReads = 0;
  let familyReads = 0;
  const shifting = {
    get address(): string { return ++addressReads === 1 ? "8.8.8.8" : "127.0.0.1"; },
    get family(): number { return ++familyReads === 1 ? 4 : 6; },
  };
  const target = await resolveWebhookTarget("https://receiver.example.com/", async () => [shifting]);
  assert.equal(target.address, "8.8.8.8");
  assert.equal(target.family, 4);
  assert.equal(addressReads, 1);
  assert.equal(familyReads, 1);
});

test("literal destinations are planned exactly and never looked up", async () => {
  assert.deepEqual(await resolveWebhookTarget("https://[2606:4700::1111]:8443/hooks?x=1", noLookup), {
    protocol: "https:", hostname: "2606:4700::1111", hostHeader: "[2606:4700::1111]:8443",
    address: "2606:4700::1111", family: 6, port: 8443, path: "/hooks?x=1",
  });
  assert.deepEqual(await resolveWebhookTarget("https://134744072/hook", noLookup), {
    protocol: "https:", hostname: "8.8.8.8", hostHeader: "8.8.8.8", address: "8.8.8.8", family: 4, port: 443, path: "/hook",
  });
  assert.deepEqual(await resolveWebhookTarget("http://[::1]/hook", noLookup, true), {
    protocol: "http:", hostname: "::1", hostHeader: "[::1]", address: "::1", family: 6, port: 80, path: "/hook",
  });
  await assert.rejects(resolveWebhookTarget("http://[::1]/hook", noLookup), { code: "destination-refused" });
  await assert.rejects(resolveWebhookTarget("https://10.0.0.1/hook", noLookup), { code: "destination-refused" });
});
