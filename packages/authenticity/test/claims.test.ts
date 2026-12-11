import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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

  // CLAUDE-wallet-authority-006: under a creator key of small order (the System Program id, 32 zero
  // bytes, is one) plain ed25519 verification accepts signatures made without any private key. The
  // seven encodings below are refused with either sign bit, as a creator key and as R.
  const smallOrder = [
    "00".repeat(32),
    "01" + "00".repeat(31),
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
    "ec" + "ff".repeat(30) + "7f", // p - 1
    "ed" + "ff".repeat(30) + "7f", // p, read as 0
    "ee" + "ff".repeat(30) + "7f", // p + 1, read as 1
  ].flatMap((hex) => {
    const high = Buffer.from(hex, "hex");
    high[31] = (high[31] as number) | 0x80;
    return [Buffer.from(hex, "hex"), high];
  });
  const address = (bytes: Uint8Array): string => {
    const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    let zeros = 0;
    while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
    let num = BigInt("0x" + (Buffer.from(bytes).toString("hex") || "0"));
    let out = "";
    for (; num > 0n; num /= 58n) out = ALPHABET[Number(num % 58n)] + out;
    return "1".repeat(zeros) + out;
  };
  const SYSTEM_PROGRAM = "1".repeat(32);
  assert.equal(address(smallOrder[0] as Buffer), SYSTEM_PROGRAM);

  // Scalars are little-endian. `scalar` is the secret scalar of the fixed test seed, so that
  // KEYPAIR.publicKey = scalar * B.
  const ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;
  const fromLe = (bytes: Uint8Array): bigint => BigInt("0x" + Buffer.from(bytes).reverse().toString("hex"));
  const toLe = (value: bigint): Buffer => Buffer.from(value.toString(16).padStart(64, "0"), "hex").reverse();
  const clamped = Buffer.from(createHash("sha512").update(SEED).digest().subarray(0, 32));
  clamped[0] = (clamped[0] as number) & 248;
  clamped[31] = ((clamped[31] as number) & 127) | 64;
  const scalar = fromLe(clamped);

  const refused = { valid: false, reason: "bad-signature" };
  // Two kinds of forgery, neither of which uses a key the creator address belongs to:
  // - the review test's inputs: R of small order with S = 0;
  // - R = S * B for a known S, which verifies whenever the hash times the creator key is the
  //   identity (at least one message in eight). Here R is an ordinary point, so only the check on
  //   the creator key can refuse it.
  const forgeries = [
    ...smallOrder.map((r) => Buffer.concat([r, Buffer.alloc(32)])),
    Buffer.concat([KEYPAIR.publicKey, toLe(scalar % ORDER)]),
  ].map((signature) => signature.toString("base64"));
  const REVIEW_NOW = 1_800_000_000;
  for (const key of smallOrder) {
    const creator = address(key);
    for (let attempt = 1; attempt <= 64; attempt += 1) {
      const unsigned = claim({
        mint: "So11111111111111111111111111111111111111112",
        creator,
        name: "Original",
        symbol: "ORIG",
        signedAt: REVIEW_NOW - attempt,
      });
      for (const signature of forgeries) {
        assert.deepEqual(verifyClaim({ ...unsigned, signature }, { now: REVIEW_NOW, expectedCreator: creator }), refused);
      }
    }
  }

  // The holder of a real key can still choose a small-order R: with R = identity, S = h * scalar
  // satisfies the verification equation. Only the check on R refuses this one.
  const identity = smallOrder[2] as Buffer;
  const unsigned = claim();
  const h = fromLe(
    createHash("sha512").update(identity).update(KEYPAIR.publicKey).update(claimMessage(unsigned)).digest(),
  );
  const chosenR = Buffer.concat([identity, toLe(((h % ORDER) * scalar) % ORDER)]).toString("base64");
  assert.deepEqual(verifyClaim({ ...unsigned, signature: chosenR }, { now: NOW, expectedCreator: unsigned.creator }), refused);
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
