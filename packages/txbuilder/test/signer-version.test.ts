import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import { mintTo } from "../src/instructions.js";
import { compileMessage } from "../src/message.js";
import { assembleTransaction, keypairFromSeed, UnsupportedVersionError } from "../src/signer.js";

// A one-signer message whose only signer (the fee payer) is a real key, so the assembler's
// per-signature check can pass. MINT and ATA are not signers.
const keypair = keypairFromSeed(new Uint8Array(32).fill(5));
const PAYER = encodeBase58(keypair.publicKey);
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const ATA = "So11111111111111111111111111111111111111112";
const legacy = compileMessage([mintTo(MINT, ATA, PAYER, 1n)], PAYER, new Uint8Array(32).fill(7)).bytes;
// A v0 message is the 0x80 prefix, the legacy body and an empty address-table-lookup list.
const v0 = Uint8Array.from([0x80, ...legacy, 0]);

test("a legacy message assembles signature-first", () => {
  const signature = keypair.sign(legacy);
  const tx = assembleTransaction(legacy, [signature], 1);
  assert.equal(tx[0], 1, "signature count");
  assert.equal(tx.length, 1 + 64 + legacy.length);
  assert.deepEqual(tx.slice(65), legacy);
});

test("a v0 message still assembles, because only its message bytes differ", () => {
  const tx = assembleTransaction(v0, [keypair.sign(v0)], 1);
  assert.equal(tx.length, 65 + v0.length);
  assert.equal(tx[65], 0x80, "the version prefix travels inside the message");
  // CLAUDE-execution-014: the v0 header is read past the prefix, so the legacy signature is refused.
  assert.throws(() => assembleTransaction(v0, [keypair.sign(legacy)], 1), /does not verify against message signer key 0/);
});

test("a v1 message is refused rather than mis-assembled", () => {
  const message = Uint8Array.from([0x81, ...legacy]);
  assert.throws(
    () => assembleTransaction(message, [keypair.sign(message)], 1),
    UnsupportedVersionError,
    "v1 puts signatures last; concatenating would produce a transaction that fails verification",
  );
  const v2 = Uint8Array.from([0x82, ...legacy, 0]);
  assert.throws(() => assembleTransaction(v2, [keypair.sign(v2)], 1), /unknown message version/);
});

test("an empty message is refused", () => {
  assert.throws(() => assembleTransaction(new Uint8Array(0), [keypair.sign(legacy)], 1), /empty message/);
});

test("the signature count is still checked", () => {
  const signature = keypair.sign(legacy);
  assert.throws(() => assembleTransaction(legacy, [signature], 2), /expected 2 signatures/);
  // CLAUDE-execution-014: the count comes from the message header, not only from the caller.
  assert.throws(() => assembleTransaction(legacy, [signature, signature], 2), /header requires 1 signatures, not 2/);
  assert.throws(() => assembleTransaction(Uint8Array.from([3, 0]), [signature], 1), /shorter than its header/);
  assert.throws(() => assembleTransaction(Uint8Array.from([0, 0, 0, 1, ...new Uint8Array(32)]), [], 0), /no signers/);
  assert.throws(() => assembleTransaction(Uint8Array.from([2, 0, 0, 1, ...new Uint8Array(32)]), [signature, signature], 2), /more signers than it has account keys/);
  assert.throws(() => assembleTransaction(Uint8Array.from([1, 0, 0, 1, 1, 2]), [signature], 1), /shorter than its signer keys/);
  assert.throws(() => assembleTransaction(Uint8Array.from([1, 0, 0, 0x80, 0x80, 0x80, 1]), [signature], 1), /key count is malformed/);
});
