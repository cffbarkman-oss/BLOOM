import assert from "node:assert/strict";
import { test } from "node:test";
import { keypairFromSeed } from "@bark/txbuilder";
import { claimMessage, signClaim, verifyClaim, type CreatorClaim } from "../src/claims.js";

const SEED = new Uint8Array(32).fill(7);
const KEYPAIR = keypairFromSeed(SEED);
const CREATOR = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const NOW = 1_700_000_000;

function claim(overrides: Partial<Omit<CreatorClaim, "signature">> = {}): Omit<CreatorClaim, "signature"> {
  return {
    version: 1,
    mint: MINT,
    creator: overrides.creator ?? toBase58(KEYPAIR.publicKey),
    name: "Bonk",
    symbol: "BONK",
    signedAt: NOW - 100,
    ...overrides,
  };
}

function toBase58(bytes: Uint8Array): string {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let num = 0n;
  for (const byte of bytes) num = num * 256n + BigInt(byte);
  let out = "";
  while (num > 0n) {
    out = ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  while (out.length < 44 && bytes[0] === 0) out = "1" + out;
  return out.padStart(44, "1");
}

test("a signed claim verifies against its own creator", () => {
  const signed = signClaim(claim(), SEED);
  assert.deepEqual(verifyClaim(signed, { now: NOW, expectedCreator: signed.creator }), { valid: true });
  // CLAUDE-wallet-authority-004: the creator field is self-asserted, so no pin means no verdict.
  for (const options of [{ now: NOW }, { now: NOW, expectedCreator: undefined }]) {
    assert.deepEqual(verifyClaim(signed, options), { valid: false, reason: "creator-unpinned" });
  }
  assert.deepEqual(verifyClaim(signed, { now: NOW, expectedCreator: "" }), { valid: false, reason: "wrong-creator" });
});

test("tampering with any signed field breaks verification", () => {
  const signed = signClaim(claim(), SEED);
  assert.deepEqual(verifyClaim({ ...signed, name: "Bonk2" }, { now: NOW }), {
    valid: false,
    reason: "bad-signature",
  });
  assert.deepEqual(verifyClaim({ ...signed, signedAt: NOW - 50 }, { now: NOW }), {
    valid: false,
    reason: "bad-signature",
  });
});

test("a signature by a different key does not verify", () => {
  const signed = signClaim(claim(), SEED);
  const otherKey = new Uint8Array(32).fill(9);
  const otherAddress = toBase58(keypairFromSeed(otherKey).publicKey);
  assert.deepEqual(verifyClaim({ ...signed, creator: otherAddress }, { now: NOW }), {
    valid: false,
    reason: "bad-signature",
  });
});

test("pinning the expected creator refuses a valid claim by someone else", () => {
  const signed = signClaim(claim(), SEED);
  assert.deepEqual(verifyClaim(signed, { now: NOW, expectedCreator: CREATOR }), {
    valid: false,
    reason: "wrong-creator",
  });
  assert.deepEqual(verifyClaim(signed, { now: NOW, expectedCreator: signed.creator }), { valid: true });
});

test("expiry and future dating are separate failures", () => {
  const old = signClaim(claim({ signedAt: NOW - 400 * 86_400 }), SEED);
  assert.deepEqual(verifyClaim(old, { now: NOW }), { valid: false, reason: "expired" });

  const future = signClaim(claim({ signedAt: NOW + 3_600 }), SEED);
  assert.deepEqual(verifyClaim(future, { now: NOW }), { valid: false, reason: "future-dated" });
});

test("a malformed or missing signature is named, not silently invalid", () => {
  const signed = signClaim(claim(), SEED);
  assert.deepEqual(verifyClaim({ ...signed, signature: "short" }, { now: NOW }), {
    valid: false,
    reason: "malformed-signature",
  });
  assert.deepEqual(verifyClaim({ ...signed, name: "" }, { now: NOW }), {
    valid: false,
    reason: "missing-field",
  });
});

test("the canonical message is unambiguous and domain-prefixed", () => {
  const message = new TextDecoder().decode(claimMessage(claim()));
  assert.ok(message.startsWith('["bark-claim:v1",1,'));
  // a separator-based encoding would allow two different claims to collide; JSON does not
  const a = new TextDecoder().decode(claimMessage(claim({ symbol: "A,B" })));
  const b = new TextDecoder().decode(claimMessage(claim({ symbol: "A", name: "B" })));
  assert.notEqual(a, b);
});

test("AUD-110 uses Unix seconds when no claim clock is supplied", (t) => {
  t.mock.method(Date, "now", () => NOW * 1000);
  // A millisecond clock would report "expired". The default call carries no creator pin.
  assert.deepEqual(verifyClaim(signClaim(claim(), SEED)), { valid: false, reason: "creator-unpinned" });
});
