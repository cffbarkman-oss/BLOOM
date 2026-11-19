import assert from "node:assert/strict";
import { test } from "node:test";
import { assembleTransaction, UnsupportedVersionError } from "../src/signer.js";

const signature = new Uint8Array(64).fill(9);

test("a legacy message assembles signature-first", () => {
  const message = Uint8Array.from([3, 0, 1, 2, 3, 4]);
  const tx = assembleTransaction(message, [signature], 1);
  assert.equal(tx[0], 1, "signature count");
  assert.equal(tx.length, 1 + 64 + message.length);
  assert.deepEqual(tx.slice(65), message);
});

test("a v0 message still assembles, because only its message bytes differ", () => {
  const message = Uint8Array.from([0x80, 3, 0, 1, 2, 3]);
  const tx = assembleTransaction(message, [signature], 1);
  assert.equal(tx.length, 65 + message.length);
  assert.equal(tx[65], 0x80, "the version prefix travels inside the message");
});

test("a v1 message is refused rather than mis-assembled", () => {
  const message = Uint8Array.from([0x81, 3, 0, 1, 2, 3]);
  assert.throws(
    () => assembleTransaction(message, [signature], 1),
    UnsupportedVersionError,
    "v1 puts signatures last; concatenating would produce a transaction that fails verification",
  );
});

test("an empty message is refused", () => {
  assert.throws(() => assembleTransaction(new Uint8Array(0), [signature], 1), /empty message/);
});

test("the signature count is still checked", () => {
  assert.throws(() => assembleTransaction(Uint8Array.from([3, 0]), [signature], 2), /expected 2 signatures/);
});
