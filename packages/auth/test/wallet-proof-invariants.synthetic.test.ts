// Generated and adversarial invariants for wallet-proof.ts: exhaustive character, length, bit and clock
// sweeps, forgeries that Node's own verify accepts, and runtime values that are not of the declared type.
// The hand-picked v2 wire vectors live in wallet-proof-binding-invariants.synthetic.test.ts.

import assert from "node:assert/strict";
import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { test } from "node:test";
import { decodeBase58, encodeBase58, isOnCurve } from "@bark/solana";
import {
  bindingMessage, createBindingChallenge, isWalletAddress, validBindingWindow, verifyBindingProof,
  type BindingChallenge, type BindingFailure,
} from "../src/wallet-proof.js";

const GROUP_ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;
const NOW = 1_700_000_000;
const NONCE = "synthetic-02_AZ9";
const OK = { ok: true };

const refused = (reason: BindingFailure) => ({ ok: false, reason });
const littleEndian = (bytes: Uint8Array) => BigInt("0x" + Buffer.from(bytes).reverse().toString("hex"));
const toLittleEndian = (value: bigint) => Buffer.from(value.toString(16).padStart(64, "0"), "hex").reverse();
const spki = (publicKey: Uint8Array) => createPublicKey({
  key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), publicKey]), format: "der", type: "spki",
});

/** A fixed test-only signer: 32 copies of one byte behind the Ed25519 PKCS#8 header. */
function syntheticSigner(fill: number) {
  const filler = Buffer.alloc(32, fill);
  const privateKey = createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), filler]), format: "der", type: "pkcs8",
  });
  const publicKey = createPublicKey(privateKey).export({ format: "der", type: "spki" }).subarray(-32);
  return {
    filler, publicKey, address: encodeBase58(publicKey),
    prove: (challenge: BindingChallenge) => sign(null, Buffer.from(bindingMessage(challenge), "utf8"), privateKey).toString("base64"),
  };
}

const alice = syntheticSigner(12); // A 43-character address.
const bob = syntheticSigner(7); // A 44-character address.
const live: BindingChallenge = {
  ...createBindingChallenge(alice.address, { nonce: NONCE, now: NOW }), chatId: "chat-1", issuanceId: "issue-1",
};
const proof = alice.prove(live);

/** Passes a value of any runtime type where the declared type is T. */
const untyped = <T>(value: unknown) => value as T;

// ---------------------------------------------------------------- isWalletAddress

test("Ed25519 public keys are wallet addresses at 43 and 44 characters", () => {
  const lengths = new Set<number>();
  for (let fill = 1; fill <= 64; fill += 1) {
    const { address } = syntheticSigner(fill);
    assert.equal(isWalletAddress(address), true, address);
    lengths.add(address.length);
  }
  assert.deepEqual([...lengths].sort(), [43, 44]);
});

test("only 32 decoded bytes can be a wallet address", () => {
  for (let length = 0; length <= 40; length += 1) {
    // Repeating the key keeps the first 32 bytes a real point.
    const bytes = Buffer.concat([alice.publicKey, alice.publicKey]).subarray(0, length);
    assert.equal(isWalletAddress(encodeBase58(bytes)), length === 32, "length " + length);
  }
  // The 44-character limit alone does not prove 32 bytes: the largest such text decodes to 33.
  assert.equal(decodeBase58("z".repeat(44)).length, 33);
  assert.equal(isWalletAddress("z".repeat(44)), false);
});

test("oversized text is refused whatever it contains", () => {
  for (const text of [bob.address + "1", "1" + bob.address, bob.address.repeat(2), "0".repeat(45), " ".repeat(100_000), "\u{1f436}".repeat(23)]) {
    assert.ok(text.length > 44);
    assert.equal(isWalletAddress(text), false);
    assert.deepEqual(verifyBindingProof({ ...live, wallet: text }, proof, NOW), refused("bad-wallet"));
  }
});

test("every character outside base58 is refused at every position", () => {
  const alphabet = new Set("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz");
  assert.equal(alphabet.size, 58);
  const foreign = Array.from({ length: 256 }, (_, code) => String.fromCharCode(code)).filter((char) => !alphabet.has(char));
  assert.equal(foreign.length, 198);
  // The last three look like, or normalise to, a base58 letter or digit.
  for (const char of [...foreign, "\u0410", "\uff11", "\u212a"]) {
    for (let at = 0; at < alice.address.length; at += 1) {
      const text = alice.address.slice(0, at) + char + alice.address.slice(at + 1);
      if (isWalletAddress(text)) assert.fail("accepted code " + char.charCodeAt(0) + " at " + at);
    }
  }
  // Names an ordinary lookup object would inherit.
  for (const text of ["__proto__", "constructor", "toString"]) assert.equal(isWalletAddress(text), false);
});

test("values that are not strings are refused without throwing", () => {
  const values = [undefined, null, 5, 5n, true, {}, { length: 1 }, [], [alice.address], [...alice.address],
    new String(alice.address), alice.publicKey, Symbol("wallet")];
  for (const value of values) {
    const wallet = untyped<string>(value);
    assert.equal(isWalletAddress(wallet), false);
    assert.deepEqual(verifyBindingProof({ ...live, wallet }, proof, NOW), refused("bad-wallet"));
    assert.throws(() => createBindingChallenge(wallet, { nonce: NONCE, now: NOW }), /^Error: not a Solana wallet address$/);
  }
});

test("the private curve check agrees with the shared one", () => {
  // About half of all 32-byte values are off the curve, like every program-derived address.
  let onCurve = 0;
  for (let index = 0; index < 200; index += 1) {
    const bytes = createHash("sha256").update("synthetic address " + index).digest();
    const expected = isOnCurve(bytes);
    assert.equal(isWalletAddress(encodeBase58(bytes)), expected, "address " + index);
    if (expected) onCurve += 1;
  }
  assert.ok(onCurve > 60 && onCurve < 140, onCurve + " of 200 on the curve");
});

// The eight points whose order divides 8, then three non-canonical encodings of such points.
const SMALL_ORDER = [
  "01" + "00".repeat(31),
  "ec" + "ff".repeat(30) + "7f",
  "00".repeat(32),
  "00".repeat(31) + "80",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa",
  "01" + "00".repeat(30) + "80",
  "ec" + "ff".repeat(31),
  "ed" + "ff".repeat(30) + "7f",
].map((hex) => Buffer.from(hex, "hex"));

test("small-order keys are never wallets", () => {
  for (const point of SMALL_ORDER) {
    const address = encodeBase58(point);
    assert.ok(address.length <= 44);
    assert.equal(isWalletAddress(address), false, address);
  }
});

test("a keyless forgery that Node verifies is still a bad wallet", () => {
  // Take a key A of order dividing 8. When 8 divides the hash h, hA is the identity, so R = rB with
  // S = r verifies for any r. Nobody holds a key for A, and this R is an ordinary point.
  // OpenSSL 3.0 (Node 22) accepts these cofactorless forgeries in crypto.verify; OpenSSL 3.5 (Node 24)
  // rejects small-order keys in crypto.verify itself. Either way, verifyBindingProof must refuse them
  // upfront as bad-wallet (never bad-signature or ok).
  const scalars = Array.from({ length: 64 }, (_, index) => {
    const signer = syntheticSigner(index + 1);
    const clamped = createHash("sha512").update(signer.filler).digest().subarray(0, 32);
    clamped[0]! &= 248;
    clamped[31] = (clamped[31]! & 127) | 64;
    return { R: signer.publicKey, S: toLittleEndian(littleEndian(clamped) % GROUP_ORDER) };
  });
  const candidates = scalars.map(({ R, S }) => Buffer.concat([R, S]));
  const nodeAcceptsIdentityKey = verify(null, Buffer.alloc(0), spki(SMALL_ORDER[0]!), candidates[0]!);
  for (const point of SMALL_ORDER.slice(0, 8)) {
    const target = { ...live, wallet: encodeBase58(point) };
    const message = Buffer.from(bindingMessage(target), "utf8");
    const forged = candidates.filter((candidate) => verify(null, message, spki(point), candidate));
    if (nodeAcceptsIdentityKey) {
      assert.ok(forged.length > 0, "no forgery found for " + target.wallet);
    }
    const checked = forged.length > 0 ? forged : candidates.slice(0, 4);
    for (const candidate of checked) {
      assert.deepEqual(verifyBindingProof(target, candidate.toString("base64"), NOW), refused("bad-wallet"));
    }
  }
});

// ---------------------------------------------------------------- validBindingWindow

test("a window spans one to 3600 whole seconds, never backwards", () => {
  const top = Number.MAX_SAFE_INTEGER;
  const clocks = [-Infinity, -top, -3600, -1, -0.5, -0, 0, 0.5, 1, 1.5, 3599, 3600, 3601, NOW, NOW + 0.001, NOW + 1, NOW + 3600,
    NOW + 3601, top - 3601, top - 3600, top - 1, top, top + 1, Infinity, NaN];
  let valid = 0;
  for (const issuedAt of clocks) {
    for (const expiresAt of clocks) {
      // The oracle subtracts as BigInt, so it shares no rounding error with the code.
      const whole = Number.isSafeInteger(issuedAt) && Number.isSafeInteger(expiresAt) && issuedAt >= 0;
      const seconds = whole ? BigInt(expiresAt) - BigInt(issuedAt) : 0n;
      const expected = seconds >= 1n && seconds <= 3600n;
      assert.equal(validBindingWindow(issuedAt, expiresAt), expected, issuedAt + " to " + expiresAt);
      if (expected) {
        valid += 1;
        assert.equal(validBindingWindow(expiresAt, issuedAt), false, "inverted window from " + expiresAt);
      }
    }
  }
  assert.equal(valid, 22); // 12 near zero, 5 near NOW, 5 near the top.
});

test("every lifetime from one to 3600 seconds can be issued", () => {
  for (let seconds = -2; seconds <= 3602; seconds += 1) {
    assert.equal(validBindingWindow(NOW, NOW + seconds), seconds >= 1 && seconds <= 3600, seconds + " seconds");
  }
  assert.equal(createBindingChallenge(alice.address, { nonce: NONCE, now: NOW }).expiresAt, NOW + 300);
  for (const ttlSeconds of [1, 2, 299, 3599, 3600]) {
    assert.deepEqual(createBindingChallenge(alice.address, { nonce: NONCE, now: NOW, ttlSeconds }),
      { wallet: alice.address, nonce: NONCE, issuedAt: NOW, expiresAt: NOW + ttlSeconds });
  }
});

test("clocks that are not numbers never open a window", () => {
  for (const clock of [undefined, null, String(NOW), BigInt(NOW), [NOW], new Date(NOW * 1000), true]) {
    const value = untyped<number>(clock);
    assert.equal(validBindingWindow(value, NOW + 1), false);
    assert.equal(validBindingWindow(NOW, value), false);
    assert.deepEqual(verifyBindingProof(live, proof, value), refused("expired"));
  }
});

// ---------------------------------------------------------------- nonces

test("issue and verify share one nonce alphabet and length", () => {
  const allowed = new Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-");
  assert.equal(allowed.size, 64);
  const nonces: Array<[string, boolean]> = [];
  for (let code = 0; code < 256; code += 1) {
    const char = String.fromCharCode(code);
    for (const text of [char + NONCE, NONCE + char]) nonces.push([text, allowed.has(char)]);
  }
  for (let length = 0; length <= 70; length += 1) nonces.push(["a".repeat(length), length >= 16 && length <= 64]);
  for (const [nonce, valid] of nonces) {
    const challenge = { ...live, nonce };
    // The signature is for another nonce, so a valid nonce gets as far as the signature check.
    assert.deepEqual(verifyBindingProof(challenge, proof, NOW), refused(valid ? "bad-signature" : "bad-nonce"), JSON.stringify(nonce));
    const issue = () => createBindingChallenge(alice.address, { nonce, now: NOW });
    if (valid) assert.equal(issue().nonce, nonce);
    else assert.throws(issue, /^Error: nonce must be 16-64 URL-safe characters$/);
  }
});

test("a signed nonce that is not a string is still a bad nonce", () => {
  // As text, the first three match the nonce pattern.
  const values = [1234567890123456, [NONCE], new String(NONCE), undefined, null, {}];
  assert.deepEqual(values.slice(0, 3).map((value) => /^[A-Za-z0-9_-]{16,64}$/.test(String(value))), [true, true, true]);
  for (const value of values) {
    const nonce = untyped<string>(value);
    const challenge = { ...live, nonce };
    assert.deepEqual(verifyBindingProof(challenge, alice.prove(challenge), NOW), refused("bad-nonce"));
    assert.throws(() => createBindingChallenge(alice.address, { nonce, now: NOW }), /^Error: nonce must be/);
  }
});

// ---------------------------------------------------------------- bindingMessage

test("the message ignores property order and unsigned properties", () => {
  const { wallet, nonce, chatId, issuanceId, issuedAt, expiresAt } = live;
  const reordered = Object.freeze({ expiresAt, issuanceId, extra: "unsigned", chatId, issuedAt, nonce, wallet });
  assert.equal(bindingMessage(reordered), bindingMessage(live));
  assert.equal(bindingMessage(live), bindingMessage(live));
  assert.deepEqual(verifyBindingProof(reordered, proof, NOW), OK);
});

test("hostile field text stays inside its own field", () => {
  // Quotes, separators, escapes, lone surrogates, and one letter spelled two ways.
  const texts = ["", "null", "0", "\"", "\\", "\\\"", "a\",\"b", "\"],[\"", ",", "\n", "\0", "\u2028", "\ud800", "\udfff", "\ufffd",
    "\\ud800", "\u00e9", "e\u0301", "\u{1f436}"];
  const seen = new Map<string, string>();
  for (const chatId of [undefined, ...texts]) {
    for (const issuanceId of [undefined, ...texts]) {
      const challenge: BindingChallenge = { ...live, chatId, issuanceId };
      const message = bindingMessage(challenge);
      assert.deepEqual(JSON.parse(message), ["bark-recon:solana:telegram-bind:v2", chatId ?? null, live.wallet, live.nonce,
        live.issuedAt, live.expiresAt, issuanceId ?? null]);
      // Compare the signed UTF-8 bytes: an unescaped lone surrogate would become U+FFFD here.
      const bytes = Buffer.from(message, "utf8").toString("hex");
      const label = JSON.stringify([chatId, issuanceId]);
      assert.equal(seen.get(bytes), undefined, label + " signs the same bytes as " + seen.get(bytes));
      seen.set(bytes, label);
    }
  }
  assert.equal(seen.size, 400);
});

// ---------------------------------------------------------------- verifyBindingProof

test("each signer proves its own wallet and no other", () => {
  const signers = [1, 2, 7, 12, 14].map(syntheticSigner);
  for (const owner of signers) {
    const challenge = { ...live, wallet: owner.address };
    for (const signer of signers) {
      assert.deepEqual(verifyBindingProof(challenge, signer.prove(challenge), NOW), signer === owner ? OK : refused("bad-signature"));
    }
  }
});

test("one proof covers all six fields and transfers to none", () => {
  const changes: Array<Partial<BindingChallenge>> = [
    { wallet: bob.address }, { nonce: NONCE + "0" }, { nonce: NONCE.toLowerCase() },
    { chatId: "chat-2" }, { chatId: undefined }, { chatId: "" }, { issuanceId: "issue-2" }, { issuanceId: undefined }, { issuanceId: "" },
    { chatId: live.issuanceId, issuanceId: live.chatId },
    { issuedAt: NOW - 1 }, { expiresAt: live.expiresAt + 1 }, { expiresAt: live.expiresAt - 1 },
    { issuedAt: NOW - 1, expiresAt: live.expiresAt - 1 },
  ];
  assert.deepEqual(new Set(changes.flatMap((change) => Object.keys(change))), new Set(Object.keys(live)));
  assert.deepEqual(verifyBindingProof(live, proof, NOW), OK);
  for (const change of changes) {
    const changed = { ...live, ...change };
    const signer = changed.wallet === bob.address ? bob : alice;
    assert.deepEqual(verifyBindingProof(changed, signer.prove(changed), NOW), OK, JSON.stringify(change));
    assert.deepEqual(verifyBindingProof(changed, proof, NOW), refused("bad-signature"), JSON.stringify(change));
  }
});

test("a proof is live from issuance until the second before expiry", () => {
  const challenge = { ...live, expiresAt: NOW + 5 };
  const signature = alice.prove(challenge);
  const verdicts = Array.from({ length: 11 }, (_, index) => verifyBindingProof(challenge, signature, NOW - 3 + index).ok);
  assert.deepEqual(verdicts, [false, false, false, true, true, true, true, true, false, false, false]);
  assert.deepEqual(verifyBindingProof(challenge, signature, NOW - 1), refused("expired"));
  assert.deepEqual(verifyBindingProof(challenge, signature, NOW + 5), refused("expired"));
});

test("signing an invalid window does not make it valid", () => {
  const windows = [[NOW, NOW], [NOW + 10, NOW], [NOW - 1, NOW + 3600], [-1, NOW], [NOW, Infinity], [NaN, NOW + 1], [NOW - 0.5, NOW + 1]];
  for (const [issuedAt, expiresAt] of windows) {
    const challenge = { ...live, issuedAt: issuedAt!, expiresAt: expiresAt! };
    assert.deepEqual(verifyBindingProof(challenge, alice.prove(challenge), NOW), refused("expired"), issuedAt + " to " + expiresAt);
  }
});

test("flipping any signature bit breaks the proof", () => {
  const bytes = Buffer.from(proof, "base64");
  assert.equal(bytes.length, 64);
  for (let bit = 0; bit < 512; bit += 1) {
    const flipped = Buffer.from(bytes);
    flipped[bit >> 3]! ^= 1 << (bit & 7);
    assert.deepEqual(verifyBindingProof(live, flipped.toString("base64"), NOW), refused("bad-signature"), "bit " + bit);
  }
});

test("a second signature cannot be derived by adding the group order", () => {
  // S + L satisfies the same curve equation. Only a range check on S refuses it.
  const bytes = Buffer.from(proof, "base64");
  const scalar = littleEndian(bytes.subarray(32));
  assert.ok(scalar < GROUP_ORDER);
  for (let multiple = 1n; scalar + multiple * GROUP_ORDER < 2n ** 256n; multiple += 1n) {
    const shifted = Buffer.concat([bytes.subarray(0, 32), toLittleEndian(scalar + multiple * GROUP_ORDER)]);
    assert.deepEqual(verifyBindingProof(live, shifted.toString("base64"), NOW), refused("bad-signature"));
  }
});

test("a signature has exactly one accepted text", () => {
  const bytes = Buffer.from(proof, "base64");
  const spare = proof.slice(0, 85) + String.fromCharCode(proof.charCodeAt(85) + 1) + "=="; // Sets an unused bit.
  // Node decodes each of these to the same 64 genuine bytes.
  const texts = [proof + "\n", " " + proof, proof.slice(0, 40) + "<!>" + proof.slice(40), proof.slice(0, -2), proof.slice(0, -1),
    proof + "=", proof + "AAAA", spare, proof.replaceAll("+", "-").replaceAll("/", "_").slice(0, -2)];
  assert.deepEqual(verifyBindingProof(live, proof, NOW), OK);
  for (const text of texts) {
    assert.deepEqual(Buffer.from(text, "base64"), bytes, JSON.stringify(text));
    assert.deepEqual(verifyBindingProof(live, text, NOW), refused("bad-signature"), JSON.stringify(text));
  }
});

test("genuine signature bytes in any other type are refused", () => {
  const bytes = Buffer.from(proof, "base64");
  for (const value of [bytes, new Uint8Array(bytes), [...bytes], new String(proof), [proof], undefined, null, 5, {}]) {
    assert.deepEqual(verifyBindingProof(live, untyped<string>(value), NOW), refused("bad-signature"));
  }
  assert.deepEqual(verifyBindingProof(live, "", NOW), refused("bad-signature"));
});

test("the first failing check names the reason", () => {
  const wallet = "0" + alice.address.slice(1);
  const nonce = "short";
  const expiresAt = NOW;
  assert.deepEqual(verifyBindingProof({ ...live, wallet, nonce, expiresAt }, "", NOW), refused("bad-wallet"));
  assert.deepEqual(verifyBindingProof({ ...live, nonce, expiresAt }, "", NOW), refused("bad-nonce"));
  assert.deepEqual(verifyBindingProof({ ...live, expiresAt }, "", NOW), refused("expired"));
  assert.deepEqual(verifyBindingProof(live, "", NOW), refused("bad-signature"));
});

test("a wallet that changes after its check gives bad-public-key", () => {
  // Plain data cannot reach this code: the wallet check already decoded that text.
  for (const later of ["", "0".repeat(43), "1".repeat(31), bob.address + "1"]) {
    let reads = 0;
    const shifting = { ...live, get wallet() { reads += 1; return reads === 1 ? alice.address : later; } };
    assert.deepEqual(verifyBindingProof(shifting, proof, NOW), refused("bad-public-key"));
    assert.equal(reads, 2);
  }
});
