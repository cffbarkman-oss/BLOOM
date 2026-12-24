import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import * as txbuilder from "../src/index.js";
import {
  UnsupportedVersionError,
  assembleTransaction,
  assertPlanOrder,
  buildLaunchPlan,
  compileMessage,
  keypairFromSeed,
  verifySignature,
  type Instruction,
  type LaunchPlanParams,
  type LocalKeypair,
} from "../src/index.js";

// Synthetic keys and blockhash. Nothing here is sent anywhere.
const payer = keypairFromSeed(new Uint8Array(32).fill(61));
const payerAddress = encodeBase58(payer.publicKey);
const program = encodeBase58(new Uint8Array(32).fill(101));
const blockhash = Uint8Array.from({ length: 32 }, (_, i) => 150 + i);

/** The limit written out again, so a changed constant in the source fails here. */
const LIMIT = 1232;

/** One instruction without accounts: a program index, two zero-width lengths and its data. */
function dataOnly(length: number): Instruction {
  return { programId: program, keys: [], data: new Uint8Array(length).fill(0xa5) };
}

/** Eight full instructions and a ninth of `last` data bytes, for one signer and one program. */
function nineInstructions(last: number): Uint8Array {
  const lengths = [...new Array<number>(8).fill(127), last];
  return compileMessage(lengths.map(dataOnly), payerAddress, blockhash).bytes;
}

/** A v0 message is the 0x80 prefix, the legacy body and an empty lookup table list. */
function asV0(legacy: Uint8Array): Uint8Array {
  return Uint8Array.from([0x80, ...legacy, 0]);
}

/** The exact refusal: a plain Error that names both sizes. */
function sizeRefusal(bytes: number): (error: unknown) => boolean {
  return (error) => error instanceof Error && error.constructor === Error
    && error.message === `the transaction is ${bytes} bytes, above the 1232-byte wire limit`;
}

/** Asserts the whole wire layout, so a truncated or padded transaction cannot pass on length alone. */
function assertWire(wire: Uint8Array, message: Uint8Array, signers: LocalKeypair[]): void {
  assert.equal(wire.length, 1 + signers.length * 64 + message.length);
  assert.equal(wire[0], signers.length);
  const body = wire.subarray(1 + signers.length * 64);
  assert.deepEqual(body, message);
  for (const [index, signer] of signers.entries()) {
    const slot = wire.subarray(1 + index * 64, 1 + (index + 1) * 64);
    assert.equal(verifySignature(body, slot, signer.publicKey), true, `slot ${index}`);
  }
}

test("a legacy transaction of 1232 bytes assembles and one more byte is refused", () => {
  const fits = nineInstructions(23);
  assert.equal(fits.length, 1167);
  const wire = assembleTransaction(fits, [payer.sign(fits)], 1);
  assert.equal(wire.length, LIMIT);
  assertWire(wire, fits, [payer]);

  // The compiler keeps no size rule of its own: it still returns the message the assembler refuses.
  const over = nineInstructions(24);
  assert.equal(over.length, 1168);
  assert.throws(() => assembleTransaction(over, [payer.sign(over)], 1), sizeRefusal(1233));
});

test("the v0 prefix and lookup list count towards the same limit", () => {
  const fits = asV0(nineInstructions(21));
  assert.equal(fits.length, 1167);
  const wire = assembleTransaction(fits, [payer.sign(fits)], 1);
  assert.equal(wire.length, LIMIT);
  assertWire(wire, fits, [payer]);

  const over = asV0(nineInstructions(22));
  assert.throws(() => assembleTransaction(over, [payer.sign(over)], 1), sizeRefusal(1233));
  // This body fits as a legacy message, but the two v0 bytes push it over the limit.
  const wrapped = asV0(nineInstructions(23));
  assert.throws(() => assembleTransaction(wrapped, [payer.sign(wrapped)], 1), sizeRefusal(1234));
});

test("every added signer spends 64 signature bytes of the same budget", () => {
  for (let count = 1; count <= 11; count += 1) {
    const signers = [payer, ...Array.from({ length: count - 1 }, (_, i) => keypairFromSeed(new Uint8Array(32).fill(i + 1)))];
    const approvals: Instruction = {
      programId: program,
      keys: signers.map((signer) => ({ pubkey: encodeBase58(signer.publicKey), isSigner: true, isWritable: true })),
      data: new Uint8Array(),
    };
    const compile = (filler: number[]) => compileMessage([approvals, ...filler.map(dataOnly)], payerAddress, blockhash).bytes;
    // An added instruction costs three bytes plus its data, and it holds at most 127 bytes.
    const exactly = (target: number): Uint8Array => {
      let room = target - 1 - count * 64 - compile([]).length;
      const filler: number[] = [];
      while (room > 0) {
        // Never leave one or two bytes, which no instruction can fill.
        const cost = room > 130 && room < 133 ? 100 : Math.min(room, 130);
        filler.push(cost - 3);
        room -= cost;
      }
      return compile(filler);
    };
    const fits = exactly(LIMIT);
    const wire = assembleTransaction(fits, signers.map((signer) => signer.sign(fits)), count);
    assert.equal(wire.length, LIMIT, `${count} signers`);
    assertWire(wire, fits, signers);
    const over = exactly(LIMIT + 1);
    assert.throws(() => assembleTransaction(over, signers.map((signer) => signer.sign(over)), count), sizeRefusal(1233), `${count} signers`);
  }
});

test("an oversized message reports its size before any signature is judged", () => {
  const over = nineInstructions(24);
  const stranger = keypairFromSeed(new Uint8Array(32).fill(62));
  const slots: unknown[] = [
    new Uint8Array(64), stranger.sign(over), payer.sign(nineInstructions(23)), new Uint8Array(63), undefined, null,
  ];
  for (const [index, slot] of slots.entries()) {
    assert.throws(() => assembleTransaction(over, [slot] as Uint8Array[], 1), sizeRefusal(1233), `slot value ${index}`);
  }
  // The same slots one byte lower reach the signature checks, so the size alone decided above.
  const fits = nineInstructions(23);
  for (const [index, slot] of [new Uint8Array(64), stranger.sign(fits), payer.sign(over)].entries()) {
    assert.throws(() => assembleTransaction(fits, [slot], 1), /signature 0 does not verify/, `slot value ${index}`);
  }
});

test("a wrong signature count is reported before the size", () => {
  const over = nineInstructions(127);
  const signature = payer.sign(over);
  assert.throws(() => assembleTransaction(over, [], 1), /^Error: expected 1 signatures, got 0$/);
  assert.throws(() => assembleTransaction(over, [signature, signature], 1), /^Error: expected 1 signatures, got 2$/);
  assert.throws(() => assembleTransaction(over, [signature, signature], 2), /^Error: the message header requires 1 signatures, not 2$/);
  assert.throws(() => assembleTransaction(over, [], 0), /^Error: the message header requires 1 signatures, not 0$/);
  assert.throws(() => assembleTransaction(over, [signature], 1), sizeRefusal(1336));
});

test("an unsupported version is reported whatever the size", () => {
  // The last of these is far above the 4096 bytes that the v1 layout itself allows.
  for (const legacy of [nineInstructions(0), nineInstructions(23), nineInstructions(24), new Uint8Array(8192).fill(1)]) {
    const v1 = Uint8Array.from([0x81, ...legacy]);
    assert.throws(() => assembleTransaction(v1, [payer.sign(v1)], 1), (error: unknown) =>
      error instanceof UnsupportedVersionError && error.version === 1, `${v1.length} bytes`);
    const v2 = Uint8Array.from([0x82, ...legacy]);
    assert.throws(() => assembleTransaction(v2, [payer.sign(v2)], 1), /unknown message version/, `${v2.length} bytes`);
  }
});

test("a two-byte signature count (128 signers or more) never fits", () => {
  // The assembler writes the count as one byte, which is a valid compact length only below 128.
  // Only v0 can ask for 128 signers: a legacy header starting with that byte reads as a v0 prefix.
  const signers = Array.from({ length: 128 }, (_, i) => keypairFromSeed(new Uint8Array(32).fill(i)));
  const message = Uint8Array.from([
    0x80, 128, 0, 0, 0x80, 1, ...signers.flatMap((signer) => [...signer.publicKey]), ...blockhash, 0, 0,
  ]);
  const signatures = signers.map((signer) => signer.sign(message));
  assert.throws(() => assembleTransaction(message, signatures, 128), sizeRefusal(1 + 128 * 64 + message.length));
});

test("a megabyte message is refused by its size, not by running out of stack", () => {
  const message = new Uint8Array(1 << 20);
  message.set(nineInstructions(0));
  assert.throws(() => assembleTransaction(message, [payer.sign(message)], 1), sizeRefusal(65 + (1 << 20)));
});

test("the five-step launch plan fits with room to spare", () => {
  const mint = keypairFromSeed(new Uint8Array(32).fill(63));
  const params: LaunchPlanParams = {
    payer: payerAddress,
    mint: encodeBase58(mint.publicKey),
    poolOwner: encodeBase58(new Uint8Array(32).fill(64)),
    poolAta: encodeBase58(new Uint8Array(32).fill(65)),
    totalSupply: (1n << 64n) - 1n,
    decimals: 9,
    mintRentLamports: 1_461_600n,
  };
  const plan = buildLaunchPlan(params);
  assertPlanOrder(plan, params);
  const message = compileMessage(plan.map((step) => step.instruction), payerAddress, blockhash);
  const wire = assembleTransaction(message.bytes, [payer.sign(message.bytes), mint.sign(message.bytes)], message.numRequiredSignatures);
  // 422 message bytes, two signatures and the count byte.
  assert.equal(wire.length, 551);
  assertWire(wire, message.bytes, [payer, mint]);
});

test("the limit stays private to the signer module", () => {
  assert.equal(Object.keys(txbuilder).includes("assembleTransaction"), true);
  assert.equal(Object.keys(txbuilder).includes("WIRE_LIMIT_BYTES"), false);
});
