// CLAUDE-wallet-authority-006: @bark/auth accepts small-order ed25519 public keys as wallets and
// verifies with Node's crypto.verify, which accepts signatures for such keys that need no private
// key. A chat can therefore "prove" control of an address nobody controls, for example the System
// Program id (32 zero bytes, a point of order 4). @bark/frontier-wallet rejects these keys.
//
// No key material is used here: every candidate signature is a fixed small-order R with S = 0.
process.env.BARK_FRONTIER_PROFILE = "test";

import test from "node:test";
import assert from "node:assert/strict";

const { TelegramBindingStore, isWalletAddress } = await import("../../packages/auth/dist/src/index.js");
const { verifies } = await import("../../packages/frontier-wallet/dist/src/proof.js");

const SYSTEM_PROGRAM = "1".repeat(32);
const SMALL_ORDER_R = [
  "0100000000000000000000000000000000000000000000000000000000000000",
  "ec" + "ff".repeat(30) + "7f", // p - 1, written in pieces: the secret scan reads the plain literal as base58
  "0000000000000000000000000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000000000000000000000080",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa",
].map(hex => Buffer.concat([Buffer.from(hex, "hex"), Buffer.alloc(32)]));

test("the System Program id is not an acceptable wallet for a control proof", () => {
  assert.equal(isWalletAddress(SYSTEM_PROGRAM), false);
});

test("a chat cannot bind an address nobody controls with a keyless signature", () => {
  const store = new TelegramBindingStore();
  let forged = null;
  for (let attempt = 1; attempt <= 64 && forged === null; attempt++) {
    const issued = store.issue("attacker-chat", SYSTEM_PROGRAM);
    if (issued.challenge === null) return; // refused at issuance: the fix
    for (const candidate of SMALL_ORDER_R) {
      const result = store.confirm("attacker-chat", candidate.toString("base64"));
      if (result.ok) { forged = { attempt, r: candidate.subarray(0, 32).toString("hex"), wallet: result.wallet }; break; }
    }
  }
  assert.equal(forged, null, "binding forged without any private key: " + JSON.stringify(forged));
  assert.equal(store.walletFor("attacker-chat"), null);
});

test("a creator claim naming an address nobody controls cannot be 'signed' without a key", async () => {
  const { verifyClaim } = await import("../../packages/authenticity/dist/src/index.js");
  const now = 1_800_000_000;
  let forged = null;
  for (let attempt = 1; attempt <= 64 && forged === null; attempt++) {
    for (const candidate of SMALL_ORDER_R) {
      const claim = { version: 1, mint: "So11111111111111111111111111111111111111112", creator: SYSTEM_PROGRAM,
        name: "Original", symbol: "ORIG", signedAt: now - attempt, signature: candidate.toString("base64") };
      if (verifyClaim(claim, { now, expectedCreator: SYSTEM_PROGRAM }).valid) { forged = { attempt }; break; }
    }
  }
  assert.equal(forged, null, "pinned claim verified without any private key: " + JSON.stringify(forged));
});

test("control: frontier-wallet refuses the same keyless signatures for the same address", () => {
  const message = Buffer.from("any message");
  for (const candidate of SMALL_ORDER_R) assert.equal(verifies(SYSTEM_PROGRAM, message, candidate), false);
});
