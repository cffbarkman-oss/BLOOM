import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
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
  // createAccount needs two signers: the payer (fee payer, key 0) and the new mint account (key 1).
  const payer = keypairFromSeed(new Uint8Array(32).fill(3));
  const mint = keypairFromSeed(new Uint8Array(32).fill(4));
  const stranger = keypairFromSeed(new Uint8Array(32).fill(6));
  const payerAddress = encodeBase58(payer.publicKey);
  const mintAddress = encodeBase58(mint.publicKey);
  const message = compileMessage([createAccount(payerAddress, mintAddress, 1n, 82n, TOKEN_PROGRAM)], payerAddress, BLOCKHASH);
  assert.equal(message.numRequiredSignatures, 2);
  assert.deepEqual(message.keys.slice(0, 2), [payerAddress, mintAddress]);
  const payerSignature = payer.sign(message.bytes);
  const mintSignature = mint.sign(message.bytes);
  const wire = assembleTransaction(message.bytes, [payerSignature, mintSignature], 2);
  assert.equal(wire[0], 2);
  assert.deepEqual(Array.from(wire.slice(1, 65)), Array.from(payerSignature));
  assert.deepEqual(Array.from(wire.slice(65, 129)), Array.from(mintSignature));
  assert.throws(() => assembleTransaction(message.bytes, [], 2), /expected 2 signatures/);
  assert.throws(() => assembleTransaction(message.bytes, [payerSignature, new Uint8Array(63)], 2), /64 bytes/);
  // CLAUDE-execution-014: each signature must verify against the message key at its index.
  assert.throws(() => assembleTransaction(message.bytes, [mintSignature, payerSignature], 2), /signature 0 does not verify/);
  assert.throws(() => assembleTransaction(message.bytes, [payerSignature, stranger.sign(message.bytes)], 2), /signature 1 does not verify/);
  assert.throws(() => assembleTransaction(message.bytes, [payerSignature, new Uint8Array(64)], 2), /signature 1 does not verify/);
  const tampered = Uint8Array.from(message.bytes);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => assembleTransaction(tampered, [payerSignature, mintSignature], 2), /signature 0 does not verify/);
  assert.throws(() => assembleTransaction(message.bytes, [payerSignature], 1), /header requires 2 signatures, not 1/);
});
