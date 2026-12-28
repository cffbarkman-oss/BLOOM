import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import {
  bindingMessage, createBindingChallenge, isWalletAddress, validBindingWindow, verifyBindingProof,
  type BindingChallenge, type BindingFailure,
} from "../src/wallet-proof.js";

function syntheticWallet(fill: number) {
  // Ed25519 PKCS#8 header followed by a fixed synthetic seed.
  const privateKey = createPrivateKey({
    format: "der", type: "pkcs8",
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, fill)]),
  });
  const publicKey = createPublicKey(privateKey).export({ format: "der", type: "spki" });
  return {
    address: encodeBase58(publicKey.subarray(-32)),
    signBytes: (bytes: Buffer) => sign(null, bytes, privateKey).toString("base64"),
  };
}

const alice = syntheticWallet(12);
const bob = syntheticWallet(7);
const now = 1_700_000_000;
const nonce = "synthetic-01_AZ9";
const issued = createBindingChallenge(alice.address, { nonce, now });
const scoped: BindingChallenge = { ...issued, chatId: "chat-α", issuanceId: "issue-1" };

function proofFor(challenge: BindingChallenge, signer = alice): string {
  return signer.signBytes(Buffer.from(bindingMessage(challenge), "utf8"));
}

const proof = proofFor(scoped);

function failure(reason: BindingFailure) {
  return { ok: false, reason };
}

// Both challenges stay live while one signed field changes.
function checkReplay(changed: BindingChallenge) {
  const replacement = proofFor(changed);
  assert.deepEqual(verifyBindingProof(changed, replacement, now + 1), { ok: true });
  assert.deepEqual(verifyBindingProof(changed, proof, now + 1), failure("bad-signature"));
  assert.deepEqual(verifyBindingProof(scoped, replacement, now + 1), failure("bad-signature"));
}

test("default issuance fixes the lifetime and both null slots", () => {
  assert.deepEqual(issued, { wallet: alice.address, nonce, issuedAt: now, expiresAt: now + 300 });
  const wire = `["bark-recon:solana:telegram-bind:v2",null,"${alice.address}","${nonce}",1700000000,1700000300,null]`;
  assert.equal(bindingMessage(issued), wire);
  assert.deepEqual(verifyBindingProof(issued, alice.signBytes(Buffer.from(wire)), now), { ok: true });
});

test("a scoped proof matches the exact v2 UTF-8 message", () => {
  const wire = `["bark-recon:solana:telegram-bind:v2","chat-α","${alice.address}","${nonce}",1700000000,1700000300,"issue-1"]`;
  assert.equal(bindingMessage(scoped), wire);
  assert.deepEqual(verifyBindingProof(scoped, alice.signBytes(Buffer.from(wire)), now), { ok: true });
});

test("changing one domain byte invalidates the signed message", () => {
  const bytes = Buffer.from(bindingMessage(scoped), "utf8");
  bytes[2] ^= 1; // Change b to c inside the domain string.
  assert.deepEqual(verifyBindingProof(scoped, alice.signBytes(bytes), now), failure("bad-signature"));
});

test("substituting another valid wallet breaks the original proof", () => {
  const changed = { ...scoped, wallet: bob.address };
  assert.deepEqual(verifyBindingProof(changed, proofFor(changed, bob), now), { ok: true });
  assert.deepEqual(verifyBindingProof(changed, proof, now), failure("bad-signature"));
  // Hold the verification key fixed to isolate the signed address.
  assert.deepEqual(verifyBindingProof(scoped, proofFor(changed), now), failure("bad-signature"));
});

test("a foreign signer cannot claim either wallet with one proof", () => {
  const foreign = proofFor(scoped, bob);
  assert.deepEqual(verifyBindingProof(scoped, foreign, now), failure("bad-signature"));
  assert.deepEqual(verifyBindingProof({ ...scoped, wallet: bob.address }, foreign, now), failure("bad-signature"));
});

test("replay fails across a single valid nonce character change", () => {
  checkReplay({ ...scoped, nonce: "synthetic-01_AZ8" });
});

test("replay fails across chats with identical issuance IDs", () => {
  checkReplay({ ...scoped, chatId: "chat-β" });
});

test("reissuing the same nonce within one second prevents replay", () => {
  checkReplay({ ...scoped, issuanceId: "issue-2" });
});

test("issuance and expiry are independently signed", () => {
  checkReplay({ ...scoped, issuedAt: now + 1 });
  checkReplay({ ...scoped, expiresAt: scoped.expiresAt + 1 });
});

test("proofs require exactly 64 intact signature bytes", () => {
  const bytes = Buffer.from(proof, "base64");
  const altered = Buffer.from(bytes);
  altered[63] ^= 1;
  for (const candidate of [bytes.subarray(0, 63), Buffer.concat([bytes, Buffer.alloc(1)]), altered]) {
    assert.deepEqual(verifyBindingProof(scoped, candidate.toString("base64"), now), failure("bad-signature"));
  }
});

test("both URL-safe nonce length limits can be signed", () => {
  for (const value of [nonce, nonce.repeat(4)]) {
    const challenge = createBindingChallenge(alice.address, { nonce: value, now });
    assert.equal(challenge.nonce, value);
    assert.deepEqual(verifyBindingProof(challenge, proofFor(challenge), now), { ok: true });
  }
});

test("a matching signature cannot rescue an invalid nonce", () => {
  for (const value of [nonce.slice(1), nonce.repeat(4) + "A", nonce + "/", nonce + " ", nonce + "\n"]) {
    assert.throws(() => createBindingChallenge(alice.address, { nonce: value, now }), /nonce/);
    const invalid = { ...scoped, nonce: value };
    assert.deepEqual(verifyBindingProof(invalid, proofFor(invalid), now), failure("bad-nonce"));
  }
});

test("one second and one hour are valid at the clock limits", () => {
  for (const [start, ttlSeconds] of [[0, 1], [Number.MAX_SAFE_INTEGER - 3600, 3600]]) {
    const challenge = createBindingChallenge(alice.address, { nonce, now: start, ttlSeconds });
    const end = start + ttlSeconds;
    assert.equal(validBindingWindow(start, end), true);
    assert.deepEqual(challenge, { wallet: alice.address, nonce, issuedAt: start, expiresAt: end });
    const signature = proofFor(challenge);
    assert.deepEqual(verifyBindingProof(challenge, signature, start), { ok: true });
    assert.deepEqual(verifyBindingProof(challenge, signature, end - 1), { ok: true });
    assert.deepEqual(verifyBindingProof(challenge, signature, end), failure("expired"));
  }
});

test("reversed, empty, fractional and oversized lifetimes fail closed", () => {
  for (const ttlSeconds of [-1, 0, 1.5, 3601, NaN, Infinity]) {
    const invalid = { ...scoped, expiresAt: now + ttlSeconds };
    assert.equal(validBindingWindow(now, invalid.expiresAt), false);
    assert.throws(() => createBindingChallenge(alice.address, { nonce, now, ttlSeconds }), /ttl/);
    assert.deepEqual(verifyBindingProof(invalid, proofFor(invalid), now), failure("expired"));
  }
});

test("issuance rejects negative, nonfinite and overflowing clocks", () => {
  for (const start of [-1, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.equal(validBindingWindow(start, start + 1), false);
    assert.throws(() => createBindingChallenge(alice.address, { nonce, now: start, ttlSeconds: 1 }), /clock/);
  }
});

test("verification includes issuance and excludes exact expiry", () => {
  const end = scoped.expiresAt;
  assert.deepEqual(verifyBindingProof(scoped, proof, now - 1), failure("expired"));
  assert.deepEqual(verifyBindingProof(scoped, proof, now), { ok: true });
  assert.deepEqual(verifyBindingProof(scoped, proof, end - 1), { ok: true });
  for (const clock of [end, end + 1, Number.MAX_SAFE_INTEGER, NaN, Infinity]) {
    assert.deepEqual(verifyBindingProof(scoped, proof, clock), failure("expired"));
  }
});

test("one millisecond either side of each endpoint is invalid", () => {
  // The window and clock require whole Unix seconds.
  const end = scoped.expiresAt;
  for (const delta of [-0.001, 0.001]) {
    assert.equal(validBindingWindow(now + delta, end), false);
    assert.equal(validBindingWindow(now, end + delta), false);
    assert.deepEqual(verifyBindingProof(scoped, proof, now + delta), failure("expired"));
    assert.deepEqual(verifyBindingProof(scoped, proof, end + delta), failure("expired"));
  }
});

function checkInvalidWallet(wallet: string) {
  assert.equal(isWalletAddress(wallet), false);
  assert.throws(() => createBindingChallenge(wallet, { nonce, now }), /wallet/);
  assert.deepEqual(verifyBindingProof({ ...scoped, wallet }, proof, now), failure("bad-wallet"));
}

test("decoded lengths of 31 and 33 bytes are refused", () => {
  assert.equal(alice.address.length, 43);
  assert.equal(isWalletAddress(alice.address), true);
  checkInvalidWallet(encodeBase58(Buffer.alloc(31, 2)));
  checkInvalidWallet("1" + alice.address); // Extra zero byte within the 44-character limit.
});

test("empty addresses and non-base58 substitutions are refused", () => {
  checkInvalidWallet("");
  for (const char of ["0", "O", "I", "l", "-", "\0"]) {
    checkInvalidWallet(char + alice.address.slice(1));
  }
});

test("wallet input cannot be silently trimmed", () => {
  for (const padding of [" ", "\t", "\n"]) {
    checkInvalidWallet(padding + alice.address);
    checkInvalidWallet(alice.address + padding);
  }
});
