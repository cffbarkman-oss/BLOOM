import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { bindingMessage, createBindingChallenge, isWalletAddress, verifyBindingProof } from "../src/wallet-proof.js";

function walletFromPublicKey(publicKey: Buffer): string {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let zeros = 0;
  while (zeros < publicKey.length && publicKey[zeros] === 0) zeros += 1;
  let n = BigInt("0x" + (publicKey.subarray(zeros).toString("hex") || "0"));
  let out = "";
  while (n > 0n) { const rem = Number(n % 58n); out = ALPHABET[rem] + out; n /= 58n; }
  return "1".repeat(zeros) + out;
}

const pair = generateKeyPairSync("ed25519");
const rawPublic = Buffer.from(pair.publicKey.export({ format: "der", type: "spki" })).subarray(12);
const wallet = walletFromPublicKey(rawPublic);
const challenge = createBindingChallenge(wallet, { nonce: "abcdefghijklmnop", now: 1_700_000_000 });
const signature = sign(null, Buffer.from(bindingMessage(challenge), "utf8"), pair.privateKey).toString("base64");

test("a signature over the canonical message verifies for the wallet that made it", () => {
  assert.equal(isWalletAddress(wallet), true);
  assert.deepEqual(verifyBindingProof(challenge, signature, 1_700_000_001), { ok: true });
});

test("a tampered challenge, a foreign signature and an expired window are all refused", () => {
  const tampered = { ...challenge, nonce: "ponmlkjihgfedcba" };
  assert.deepEqual(verifyBindingProof(tampered, signature, 1_700_000_001), { ok: false, reason: "bad-signature" });
  const other = generateKeyPairSync("ed25519");
  const otherSignature = sign(null, Buffer.from(bindingMessage(challenge), "utf8"), other.privateKey).toString("base64");
  assert.deepEqual(verifyBindingProof(challenge, otherSignature, 1_700_000_001), { ok: false, reason: "bad-signature" });
  assert.deepEqual(verifyBindingProof(challenge, signature, challenge.expiresAt + 1), { ok: false, reason: "expired" });
});

test("a malformed signature is refused, and challenge creation validates its inputs", () => {
  assert.deepEqual(verifyBindingProof(challenge, "not-base64", 1_700_000_001), { ok: false, reason: "bad-signature" });
  assert.throws(() => createBindingChallenge("Mint111", { nonce: "abcdefghijklmnop", now: 1 }), /wallet/);
  assert.throws(() => createBindingChallenge(wallet, { nonce: "short", now: 1 }), /nonce/);
  assert.throws(() => createBindingChallenge(wallet, { nonce: "abcdefghijklmnop", now: 1, ttlSeconds: 9999 }), /ttl/);

  // CLAUDE-wallet-authority-006: a small-order key (the System Program id, 32 zero bytes, has order 4)
  // accepts keyless signatures (small-order R, S = 0) under Node's verify. It is refused at issue
  // time and at verification, and a small-order R is refused for a real wallet too.
  const systemProgram = "1".repeat(32);
  assert.equal(isWalletAddress(systemProgram), false);
  assert.throws(() => createBindingChallenge(systemProgram, { nonce: "abcdefghijklmnop", now: 1 }), /wallet/);
  const smallOrderPoints = ["0100000000000000000000000000000000000000000000000000000000000000",
    "ec" + "ff".repeat(30) + "7f",
    "0000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000000000000000000080",
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85",
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa"];
  const keyless = smallOrderPoints.map(hex => Buffer.concat([Buffer.from(hex, "hex"), Buffer.alloc(32)]).toString("base64"));
  for (let issuedAt = 1_700_000_000; issuedAt < 1_700_000_032; issuedAt++) {
    const forged = { wallet: systemProgram, nonce: "abcdefghijklmnop", issuedAt, expiresAt: issuedAt + 300 };
    for (const candidate of keyless) {
      assert.deepEqual(verifyBindingProof(forged, candidate, issuedAt + 1), { ok: false, reason: "bad-wallet" });
    }
  }
  for (const candidate of keyless) {
    assert.deepEqual(verifyBindingProof(challenge, candidate, 1_700_000_001), { ok: false, reason: "bad-signature" });
  }
  // A small-order point with its top byte made high is not on the curve at all (y >= p).
  assert.equal(isWalletAddress(walletFromPublicKey(Buffer.from("ee" + "ff".repeat(30) + "7f", "hex"))), false);

  // CLAUDE-wallet-authority-007: over-long chat input is refused before decoding, in bounded time.
  const started = process.hrtime.bigint();
  assert.equal(isWalletAddress("2".repeat(200_000)), false);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 500, "a 200,000-character address must be refused on length");
  assert.equal(isWalletAddress("2".repeat(45)), false);
  assert.equal(wallet.length <= 44 && isWalletAddress(wallet), true);
});