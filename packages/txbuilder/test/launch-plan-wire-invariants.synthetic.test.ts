import assert from "node:assert/strict";
import { timingSafeEqual } from "node:crypto";
import { test } from "node:test";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import {
  assembleTransaction,
  assertPlanOrder,
  buildLaunchPlan,
  compileMessage,
  keypairFromSeed,
  pubkeyBytes,
  shortVec,
  u64,
  verifySignature,
  type LaunchPlanParams,
} from "../src/index.js";

// Synthetic only. Distinct bytes expose byte swaps and rounding above 2^53.
function launch() {
  const payer = keypairFromSeed(new Uint8Array(32).fill(11));
  const mint = keypairFromSeed(new Uint8Array(32).fill(22));
  const params: LaunchPlanParams = {
    payer: encodeBase58(payer.publicKey),
    mint: encodeBase58(mint.publicKey),
    poolOwner: encodeBase58(new Uint8Array(32).fill(33)),
    poolAta: encodeBase58(new Uint8Array(32).fill(44)),
    totalSupply: 0x0807_0605_0403_0201n,
    decimals: 9,
    mintRentLamports: 0x03_0201n,
  };
  const plan = buildLaunchPlan(params);
  const blockhash = Uint8Array.from({ length: 32 }, (_, i) => 100 + i);
  return { params, plan, payer, mint, blockhash };
}

function signedLaunch() {
  const { params, plan, payer, mint, blockhash } = launch();
  assertPlanOrder(plan, params);
  const message = compileMessage(plan.map(step => step.instruction), params.payer, blockhash);
  const signatures = [payer.sign(message.bytes), mint.sign(message.bytes)];
  return { message, signatures, payer, mint };
}

test("launch creates and funds the pool before final revocation", () => {
  const { plan, params } = launch();
  assert.deepEqual(plan.map(step => step.label), [
    "create-account", "initialize-mint", "create-ata", "mint-supply", "revoke-mint-authority",
  ]);
  assert.deepEqual(plan, buildLaunchPlan(params));
  assertPlanOrder(plan, params);
});

test("launch refuses invalid amounts, precision and signer overlap", () => {
  const { params } = launch();
  for (const totalSupply of [-1n, 0n]) {
    assert.throws(() => buildLaunchPlan({ ...params, totalSupply }), /positive supply/);
  }
  assert.throws(() => buildLaunchPlan({ ...params, totalSupply: 1n << 64n }), /u64 out of range/);
  assert.throws(() => buildLaunchPlan({ ...params, mintRentLamports: -1n }), /u64 out of range/);
  for (const decimals of [-1, 0.5, 10, NaN]) {
    assert.throws(() => buildLaunchPlan({ ...params, decimals }), /decimals/);
  }
  assert.throws(() => buildLaunchPlan({ ...params, mint: params.payer }), /separate from the payer/);
});

test("every pairwise step swap invalidates the launch", () => {
  const { plan, params } = launch();
  for (let i = 0; i < plan.length; i++) {
    for (let j = i + 1; j < plan.length; j++) {
      const swapped = plan.slice();
      [swapped[i], swapped[j]] = [plan[j], plan[i]];
      assert.throws(() => assertPlanOrder(swapped, params), /before the supply|final step|differs/, `swap ${i}, ${j}`);
    }
  }
});

test("no step may be duplicated or omitted", () => {
  const { plan, params } = launch();
  for (const [i, step] of plan.entries()) {
    const duplicate = plan.slice();
    duplicate.splice(i, 0, step);
    assert.throws(() => assertPlanOrder(duplicate, params), /6 steps|final step/, step.label);
    const missing = plan.filter((_, index) => index !== i);
    assert.throws(() => assertPlanOrder(missing, params), /4 steps|both a mint and a revoke/, step.label);
  }
});

test("canonical labels cannot disguise a second mint or early revocation", () => {
  const { plan, params } = launch();
  const mint = plan[3].instruction;
  const revoke = plan[4].instruction;
  plan[4].instruction = mint;
  assert.throws(() => assertPlanOrder(plan, params), /step 4 .*differs/);
  plan[3].instruction = revoke;
  assert.throws(() => assertPlanOrder(plan, params), /step 3 .*differs/);
});

test("review binds each instruction byte including the authority options", () => {
  const { plan, params } = launch();
  for (const { label, instruction } of plan) {
    for (let i = 0; i < instruction.data.length; i++) {
      instruction.data[i] ^= 1;
      assert.throws(() => assertPlanOrder(plan, params), /differs/, `${label} byte ${i}`);
      instruction.data[i] ^= 1;
    }
  }
  assertPlanOrder(plan, params);
});

test("review rejects malformed payloads and altered pool privileges", () => {
  const { params } = launch();
  for (const change of [
    { programId: params.mint },
    { keys: [] },
    { data: Uint8Array.of(0) },
    { data: [] }, // Same length as the ATA payload, wrong runtime type.
  ]) {
    const plan = buildLaunchPlan(params);
    Object.assign(plan[2].instruction, change);
    assert.throws(() => assertPlanOrder(plan, params), /step 2 .*differs/);
  }
  for (const change of [{ pubkey: params.poolOwner }, { isSigner: true }, { isWritable: false }]) {
    const plan = buildLaunchPlan(params);
    Object.assign(plan[2].instruction.keys[1], change);
    assert.throws(() => assertPlanOrder(plan, params), /step 2 .*differs/);
  }
});

test("a consistent replacement pool still needs the reviewed destination", () => {
  const { params } = launch();
  const diverted = buildLaunchPlan({ ...params, poolAta: params.payer });
  assert.throws(() => assertPlanOrder(diverted, params), /step 2 .*differs/);
});

test("u64 preserves carries, the top bit and every low bit", () => {
  assert.deepEqual(u64(0n), new Uint8Array(8));
  assert.deepEqual(u64(255n), Uint8Array.of(255, 0, 0, 0, 0, 0, 0, 0));
  assert.deepEqual(u64(256n), Uint8Array.of(0, 1, 0, 0, 0, 0, 0, 0));
  assert.deepEqual(u64(1n << 32n), Uint8Array.of(0, 0, 0, 0, 1, 0, 0, 0));
  assert.deepEqual(u64(0x8000_0000_0000_0001n), Uint8Array.of(1, 0, 0, 0, 0, 0, 0, 128));
  assert.deepEqual(u64((1n << 64n) - 1n), new Uint8Array(8).fill(255));
});

test("u64 never wraps at either end", () => {
  for (const value of [-1n, 1n << 64n, 1n << 128n]) {
    assert.throws(() => u64(value), /u64 out of range/);
  }
});

test("shortVec emits exactly one byte from zero to 127", () => {
  for (let count = 0; count <= 127; count++) {
    assert.deepEqual(shortVec(count), Uint8Array.of(count));
  }
});

test("shortVec writes multi-byte compact-u16 counts and refuses overflow", () => {
  const wide: Array<[number, number[]]> = [
    [128, [0x80, 0x01]], [300, [0xac, 0x02]], [16_383, [0xff, 0x7f]],
    [16_384, [0x80, 0x80, 0x01]], [65_535, [0xff, 0xff, 0x03]],
  ];
  for (const [count, expected] of wide) assert.deepEqual(shortVec(count), Uint8Array.from(expected));
  for (const count of [65_536, 65_664, 2 ** 32]) {
    assert.throws(() => shortVec(count), /above 65535/);
  }
});

test("shortVec rejects negative, fractional and nonfinite counts", () => {
  for (const count of [-1, 0.5, NaN, Infinity, -Infinity]) {
    assert.throws(() => shortVec(count), /non-negative integer/);
  }
});

test("public keys preserve leading zeros and require exactly 32 bytes", () => {
  const bytes = new Uint8Array(32);
  bytes[31] = 1;
  assert.deepEqual(pubkeyBytes(encodeBase58(bytes)), bytes);
  for (const bad of ["1".repeat(31), "1".repeat(33), "0".repeat(32)]) {
    assert.throws(() => pubkeyBytes(bad), /invalid base58 public key/);
  }
});

test("compiled launch matches the complete legacy message byte for byte", () => {
  const { plan, params, blockhash, payer } = launch();
  const message = compileMessage(plan.map(step => step.instruction), params.payer, blockhash);
  // Independent layout. Indices below refer to this table in first-encounter order within groups.
  const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const keys = [
    params.payer, params.mint, params.poolAta, "1".repeat(32), token,
    "SysvarRent111111111111111111111111111111111",
    "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", params.poolOwner,
  ];
  assert.deepEqual(message.keys, keys);
  assert.equal(message.numRequiredSignatures, 2);
  assert.equal(message.numReadonlySigned, 0);
  assert.equal(message.numReadonlyUnsigned, 5);
  assert.deepEqual(message.bytes, Uint8Array.from([
    2, 0, 5, 8, ...keys.flatMap(key => [...decodeBase58(key)]), ...blockhash, 5,
    // CreateAccount, rent, mint size and owner
    3, 2, 0, 1, 52, 0, 0, 0, 0,
    1, 2, 3, 0, 0, 0, 0, 0, 82, 0, 0, 0, 0, 0, 0, 0, ...decodeBase58(token),
    // InitializeMint without a freeze authority
    4, 2, 1, 5, 35, 0, 9, ...payer.publicKey, 0,
    // Create the pool ATA with empty data
    6, 6, 0, 2, 7, 1, 3, 4, 0,
    // MintTo followed by SetAuthority(MintTokens, None)
    4, 3, 1, 2, 0, 9, 7, 1, 2, 3, 4, 5, 6, 7, 8,
    4, 2, 1, 0, 3, 6, 0, 0,
  ]));
});

test("compilation widens the data length but refuses oversized data and malformed blockhash lengths", () => {
  const { params, plan, blockhash } = launch();
  const instructions = plan.map(step => step.instruction);
  for (const length of [31, 33]) {
    assert.throws(() => compileMessage(instructions, params.payer, new Uint8Array(length)), /blockhash must be 32 bytes/);
  }
  const usual = compileMessage(instructions, params.payer, blockhash).bytes;
  // Before the first data length: the header, the key count, eight keys, the blockhash and the
  // instruction count. Then the first instruction's program index, operand count and two operands.
  const lengthAt = 3 + 1 + 8 * 32 + 32 + 1 + 4;
  assert.equal(usual[lengthAt], 52);
  instructions[0].data = new Uint8Array(128).fill(0xee);
  assert.deepEqual(compileMessage(instructions, params.payer, blockhash).bytes, Uint8Array.from([
    ...usual.subarray(0, lengthAt), 0x80, 0x01, ...instructions[0].data, ...usual.subarray(lengthAt + 1 + 52),
  ]));
  instructions[0].data = new Uint8Array(65_536);
  assert.throws(() => compileMessage(instructions, params.payer, blockhash), /above 65535/);
});

test("synthetic launches reproduce both signature slots and the signed message", () => {
  const { message, signatures, payer, mint } = signedLaunch();
  const wire = assembleTransaction(message.bytes, signatures, message.numRequiredSignatures);
  const repeat = signedLaunch();
  const again = assembleTransaction(repeat.message.bytes, repeat.signatures, repeat.message.numRequiredSignatures);
  // Compare without dumping signatures in assertion diagnostics.
  assert.ok(timingSafeEqual(wire, again));
  assert.equal(wire[0], 2);
  const body = wire.subarray(129);
  assert.deepEqual(body, message.bytes);
  const payerSlot = wire.subarray(1, 65);
  const mintSlot = wire.subarray(65, 129);
  assert.equal(verifySignature(body, payerSlot, payer.publicKey), true);
  assert.equal(verifySignature(body, mintSlot, mint.publicKey), true);
  assert.equal(verifySignature(body, mintSlot, payer.publicKey), false);
});

test("one changed supply bit invalidates both launch signatures", () => {
  const { message, signatures, payer, mint } = signedLaunch();
  const changed = message.bytes.slice();
  // Eight supply bytes immediately precede the eight-byte revoke instruction.
  changed[changed.length - 16] ^= 1;
  assert.equal(verifySignature(changed, signatures[0], payer.publicKey), false);
  assert.equal(verifySignature(changed, signatures[1], mint.publicKey), false);
  assert.throws(() => assembleTransaction(changed, signatures, 2), /signature 0 does not verify/);
});

test("one changed bit in the mint signature blocks assembly", () => {
  const { message, signatures, mint } = signedLaunch();
  signatures[1][0] ^= 1;
  assert.equal(verifySignature(message.bytes, signatures[1], mint.publicKey), false);
  assert.throws(() => assembleTransaction(message.bytes, signatures, 2), /signature 1 does not verify/);
});

test("assembly binds signer count and slot order to the header", () => {
  const { message, signatures: [payer, mint] } = signedLaunch();
  assert.throws(() => assembleTransaction(message.bytes, [payer], 1), /header requires 2 signatures/);
  assert.throws(() => assembleTransaction(message.bytes, [payer], 2), /expected 2 signatures/);
  assert.throws(() => assembleTransaction(message.bytes, [mint, payer], 2), /signature 0 does not verify/);
  assert.throws(() => assembleTransaction(message.bytes, [payer, payer], 2), /signature 1 does not verify/);
});
