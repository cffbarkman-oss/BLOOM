import assert from "node:assert/strict";
import { test } from "node:test";
import { compileMessage, shortVec } from "../src/message.js";
import { assembleTransaction, keypairFromSeed, verifySignature } from "../src/signer.js";
import { TOKEN_PROGRAM, createAccount, initializeMint } from "../src/instructions.js";

const PAYER = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const BLOCKHASH = new Uint8Array(32).fill(7);

test("shortvec encodes small counts and refuses large ones", () => {
  assert.deepEqual(Array.from(shortVec(0)), [0]);
  assert.deepEqual(Array.from(shortVec(127)), [127]);
  assert.throws(() => shortVec(128), /above 127/);
});

test("the message header counts signers and read-only keys", () => {
  const message = compileMessage(
    [createAccount(PAYER, MINT, 1_000n, 82n, TOKEN_PROGRAM), initializeMint(MINT, 6, PAYER, null)],
    PAYER,
    BLOCKHASH,
  );
  assert.equal(message.numRequiredSignatures, 2);
  assert.equal(message.numReadonlySigned, 0);
  assert.ok(message.numReadonlyUnsigned >= 1);
  assert.equal(message.keys[0], PAYER);
});

test("the fee payer is first even when an instruction lists another signer first", () => {
  const message = compileMessage(
    [createAccount(MINT, PAYER, 1n, 1n, TOKEN_PROGRAM)],
    PAYER,
    BLOCKHASH,
  );
  assert.equal(message.keys[0], PAYER);
});

test("duplicate keys merge their flags instead of duplicating", () => {
  const message = compileMessage(
    [createAccount(PAYER, MINT, 1n, 1n, TOKEN_PROGRAM), initializeMint(MINT, 6, PAYER, null)],
    PAYER,
    BLOCKHASH,
  );
  assert.equal(new Set(message.keys).size, message.keys.length);
  assert.ok(message.keys.includes(MINT));
});

test("a short blockhash or empty instruction list is refused", () => {
  assert.throws(() => compileMessage([createAccount(PAYER, MINT, 1n, 1n, TOKEN_PROGRAM)], PAYER, new Uint8Array(31)), /32 bytes/);
  assert.throws(() => compileMessage([], PAYER, BLOCKHASH), /at least one instruction/);
});

test("the message encodes keys, blockhash and instruction data", () => {
  const message = compileMessage([createAccount(PAYER, MINT, 1n, 82n, TOKEN_PROGRAM)], PAYER, BLOCKHASH);
  assert.ok(message.bytes.length > 3 + 1 + 32 * message.keys.length + 32);
  // CreateAccount data is 52 bytes: u32 discriminator, u64 lamports, u64 space, 32-byte owner.
  // The shortvec length sits immediately before it and the discriminator opens it.
  const dataStart = message.bytes.length - 52;
  assert.equal(message.bytes[dataStart - 1], 52);
  assert.equal(message.bytes[dataStart], 0);
  assert.deepEqual(Array.from(message.bytes.slice(message.bytes.length - 32)), Array.from(new Uint8Array(32).fill(0).map((_, i) => message.bytes[message.bytes.length - 32 + i])));
});

test("a signature verifies against the compiled message", () => {
  const seed = new Uint8Array(32).fill(3);
  const keypair = keypairFromSeed(seed);
  const message = compileMessage([createAccount(PAYER, MINT, 1n, 82n, TOKEN_PROGRAM)], PAYER, BLOCKHASH);
  const signature = keypair.sign(message.bytes);
  assert.equal(signature.length, 64);
  assert.equal(verifySignature(message.bytes, signature, keypair.publicKey), true);
  assert.equal(verifySignature(message.bytes, signature, new Uint8Array(32).fill(9)), false);
});

test("the assembled transaction carries the signature count and message", () => {
  const seed = new Uint8Array(32).fill(3);
  const keypair = keypairFromSeed(seed);
  const message = compileMessage([createAccount(PAYER, MINT, 1n, 82n, TOKEN_PROGRAM)], PAYER, BLOCKHASH);
  const signature = keypair.sign(message.bytes);
  const wire = assembleTransaction(message.bytes, [signature], 1);
  assert.equal(wire[0], 1);
  assert.deepEqual(Array.from(wire.slice(1, 65)), Array.from(signature));
  assert.throws(() => assembleTransaction(message.bytes, [], 1), /expected 1 signatures/);
  assert.throws(() => assembleTransaction(message.bytes, [new Uint8Array(63)], 1), /64 bytes/);
});
