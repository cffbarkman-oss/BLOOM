// CLAUDE-wallet-authority-004: `verifyClaim` reports `{ valid: true }` for a claim that anyone
// signed about any mint when the caller does not supply `expectedCreator`. The package says a claim
// is something "anyone can verify against the mint", but nothing ties `claim.creator` to the mint
// unless the caller pins it, and the pin is optional.
import test from "node:test";
import assert from "node:assert/strict";

const { signClaim, verifyClaim } = await import("../../packages/authenticity/dist/src/index.js");
const { keypairFromSeed } = await import("../../packages/txbuilder/dist/src/index.js");
const { encodeBase58 } = await import("../../packages/solana/dist/src/index.js");

const NOW = 1_800_000_000;
const SOMEONE_ELSES_MINT = encodeBase58(Buffer.alloc(32, 9));

test("a self-asserted claim over somebody else's mint is not valid without a creator pin", () => {
  const impostorSeed = Buffer.alloc(32, 66);
  const impostor = encodeBase58(keypairFromSeed(impostorSeed).publicKey);
  const claim = signClaim({ version: 1, mint: SOMEONE_ELSES_MINT, creator: impostor, name: "Original",
    symbol: "ORIG", signedAt: NOW - 5 }, impostorSeed);
  const verdict = verifyClaim(claim, { now: NOW });
  assert.equal(verdict.valid, false, "unpinned impostor claim verified: " + JSON.stringify(verdict));
});

test("the same claim is refused when pinned to the mint's real creator, and a real creator's claim verifies", () => {
  const impostorSeed = Buffer.alloc(32, 66), creatorSeed = Buffer.alloc(32, 7);
  const impostor = encodeBase58(keypairFromSeed(impostorSeed).publicKey);
  const creator = encodeBase58(keypairFromSeed(creatorSeed).publicKey);
  const fields = { version: 1, mint: SOMEONE_ELSES_MINT, name: "Original", symbol: "ORIG", signedAt: NOW - 5 };
  const forged = signClaim({ ...fields, creator: impostor }, impostorSeed);
  assert.deepEqual(verifyClaim(forged, { now: NOW }), { valid: false, reason: "creator-unpinned" });
  assert.deepEqual(verifyClaim(forged, { now: NOW, expectedCreator: creator }), { valid: false, reason: "wrong-creator" });
  const genuine = signClaim({ ...fields, creator }, creatorSeed);
  assert.deepEqual(verifyClaim(genuine, { now: NOW, expectedCreator: creator }), { valid: true });
  // A claim that merely names the real creator, signed by the impostor, fails on the signature.
  const borrowed = { ...forged, creator };
  assert.deepEqual(verifyClaim(borrowed, { now: NOW, expectedCreator: creator }), { valid: false, reason: "bad-signature" });
});
