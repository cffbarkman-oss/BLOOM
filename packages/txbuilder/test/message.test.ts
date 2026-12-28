import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import { compileMessage, shortVec } from "../src/message.js";
import { assembleTransaction, keypairFromSeed, verifySignature } from "../src/signer.js";
import { TOKEN_PROGRAM, createAccount, initializeMint } from "../src/instructions.js";

const PAYER = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const BLOCKHASH = new Uint8Array(32).fill(7);

test("shortvec encodes one to three bytes and refuses counts above u16", () => {
  assert.deepEqual(Array.from(shortVec(0)), [0]);
  assert.deepEqual(Array.from(shortVec(127)), [127]);
  assert.deepEqual(Array.from(shortVec(128)), [0x80, 0x01]);
  assert.deepEqual(Array.from(shortVec(16_384)), [0x80, 0x80, 0x01]);
  assert.throws(() => shortVec(65_536), /above 65535/);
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

// prot-02b (rev-fable-pm-71-prot-02 L1 and round-0 nit 3). Wrapped in describe so the generated
// top-level test counts stay as they are.
describe("prot-02b: signature slots and the account key count", () => {
  const payer = keypairFromSeed(new Uint8Array(32).fill(3));
  const mint = keypairFromSeed(new Uint8Array(32).fill(4));
  const payerAddress = encodeBase58(payer.publicKey);
  const mintAddress = encodeBase58(mint.publicKey);

  test("an empty signature slot is refused, not skipped", () => {
    const message = compileMessage([createAccount(payerAddress, mintAddress, 1n, 82n, TOKEN_PROGRAM)], payerAddress, BLOCKHASH);
    const payerSignature = payer.sign(message.bytes);
    const mintSignature = mint.sign(message.bytes);
    // A wallet signs slot 0 and the local mint key fills slot 1 later; until it does, slot 1 is a hole.
    const holeAtOne = new Array<Uint8Array>(2);
    holeAtOne[0] = payerSignature;
    const holeAtZero = new Array<Uint8Array>(2);
    holeAtZero[1] = mintSignature;
    const cases: Array<[unknown[], RegExp]> = [
      [holeAtOne, /signature slot 1 is empty/],
      [holeAtZero, /signature slot 0 is empty/],
      [new Array(2), /signature slot 0 is empty/],
      [[undefined, mintSignature], /signature slot 0 is empty/],
      [[payerSignature, null], /signature slot 1 is empty/],
    ];
    for (const [signatures, refusal] of cases) {
      assert.equal(signatures.length, 2, "the count check alone passes these");
      assert.throws(() => assembleTransaction(message.bytes, signatures as Uint8Array[], 2), refusal);
    }
    assert.throws(() => assembleTransaction(message.bytes, [payerSignature, Array.from(mintSignature)] as Uint8Array[], 2), /64 bytes/);
    assert.equal(assembleTransaction(message.bytes, [payerSignature, mintSignature], 2).length, 1 + 2 * 64 + message.bytes.length);
  });

  test("a non-canonical or overflowing account key count is refused", () => {
    const message = compileMessage([createAccount(payerAddress, mintAddress, 1n, 82n, TOKEN_PROGRAM)], payerAddress, BLOCKHASH).bytes;
    const signAll = (bytes: Uint8Array): Uint8Array[] => [payer.sign(bytes), mint.sign(bytes)];
    // Legacy layout: three header bytes, then the compact-u16 key count (one byte here).
    const count = message[3]!;
    assert.ok(count > 2 && count < 0x80);
    const rest = message.slice(4);
    const legacyAlias = Uint8Array.from([...message.slice(0, 3), count | 0x80, 0, ...rest]);
    const legacyAlias3 = Uint8Array.from([...message.slice(0, 3), count | 0x80, 0x80, 0, ...rest]);
    const v0 = Uint8Array.from([0x80, ...message, 0]);
    const v0Alias = Uint8Array.from([0x80, ...legacyAlias, 0]);
    // Signed by the right keys: only the count encoding stands between these and an assembled transaction.
    for (const alias of [legacyAlias, legacyAlias3, v0Alias]) {
      assert.throws(() => assembleTransaction(alias, signAll(alias), 2), /key count is not canonical/);
    }
    assert.doesNotThrow(() => assembleTransaction(message, signAll(message), 2));
    assert.doesNotThrow(() => assembleTransaction(v0, signAll(v0), 2));

    // Hand-made one-signer headers: canonical two- and three-byte counts read, values above u16 refused.
    const withCount = (encoded: number[]): Uint8Array => Uint8Array.from([1, 0, 0, ...encoded, ...payer.publicKey]);
    for (const canonical of [[0x80, 0x01], [0xff, 0x7f], [0x80, 0x80, 0x01], [0xff, 0xff, 0x03]]) {
      const bytes = withCount(canonical);
      assert.equal(assembleTransaction(bytes, [payer.sign(bytes)], 1).length, 1 + 64 + bytes.length);
    }
    for (const overflow of [[0x80, 0x80, 0x04], [0xff, 0xff, 0x7f]]) {
      const bytes = withCount(overflow);
      assert.throws(() => assembleTransaction(bytes, [payer.sign(bytes)], 1), /key count is malformed: above u16/);
    }
    for (const alias of [[0x81, 0x00], [0xff, 0x80, 0x00]]) {
      const bytes = withCount(alias);
      assert.throws(() => assembleTransaction(bytes, [payer.sign(bytes)], 1), /key count is not canonical/);
    }
  });
});
