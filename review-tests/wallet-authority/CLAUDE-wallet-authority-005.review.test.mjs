// CLAUDE-wallet-authority-005: `verifyClaim` does not validate the types it compares. A non-finite
// `signedAt`, `now` or `maxAgeSeconds` makes both staleness comparisons false, so the claim never
// expires; `version` is never checked; and malformed input throws instead of returning a reason.
import test from "node:test";
import assert from "node:assert/strict";

const { signClaim, verifyClaim } = await import("../../packages/authenticity/dist/src/index.js");
const { keypairFromSeed } = await import("../../packages/txbuilder/dist/src/index.js");
const { encodeBase58 } = await import("../../packages/solana/dist/src/index.js");

const NOW = 1_800_000_000;
const seed = Buffer.alloc(32, 21);
const creator = encodeBase58(keypairFromSeed(seed).publicKey);
const mint = encodeBase58(Buffer.alloc(32, 9));
const fields = { version: 1, mint, creator, name: "Token", symbol: "TKN" };
const FIFTY_YEARS = 50 * 365 * 86_400;

test("a claim with a non-numeric signedAt does not stay valid for ever", () => {
  for (const signedAt of [NaN, "never", undefined]) {
    const claim = signClaim({ ...fields, signedAt }, seed);
    const verdict = verifyClaim(claim, { now: NOW + FIFTY_YEARS, expectedCreator: creator });
    assert.equal(verdict.valid, false, "signedAt " + String(signedAt) + " -> " + JSON.stringify(verdict));
  }
});

test("a missing or non-finite clock does not disable expiry", () => {
  const claim = signClaim({ ...fields, signedAt: NOW - 400 * 86_400 }, seed);
  for (const now of [NaN, undefined]) {
    const verdict = verifyClaim(claim, { now, expectedCreator: creator });
    assert.equal(verdict.valid, false, "now " + String(now) + " -> " + JSON.stringify(verdict));
  }
  const verdict = verifyClaim(claim, { now: NOW, maxAgeSeconds: NaN, expectedCreator: creator });
  assert.equal(verdict.valid, false, "maxAgeSeconds NaN -> " + JSON.stringify(verdict));
});

test("an unknown claim version is refused", () => {
  const claim = signClaim({ ...fields, version: 99, signedAt: NOW - 5 }, seed);
  const verdict = verifyClaim(claim, { now: NOW, expectedCreator: creator });
  assert.equal(verdict.valid, false, JSON.stringify(verdict));
});

test("malformed claims return a reason instead of throwing", () => {
  const good = signClaim({ ...fields, signedAt: NOW - 5 }, seed);
  for (const bad of [{ ...good, mint: undefined }, { ...good, signature: undefined }, { ...good, signature: 7 }]) {
    assert.doesNotThrow(() => verifyClaim(bad, { now: NOW }));
  }
});
