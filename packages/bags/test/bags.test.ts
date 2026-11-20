import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import {
  ACCOUNT_DISCRIMINATORS,
  INSTRUCTION_DISCRIMINATORS,
  MeteoraDecodeError,
  decodeDammV2Pool,
  decodeDbcVirtualPool,
  identifyMeteoraInstruction,
} from "../src/index.js";

function hexBytes(value: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 2) out.push(Number.parseInt(value.slice(i, i + 2), 16));
  return out;
}

function buffer(size: number, disc: string): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(hexBytes(disc), 0);
  return bytes;
}

function fill(bytes: Uint8Array, offset: number, value: number): void {
  for (let i = 0; i < 32; i += 1) bytes[offset + i] = (value + i) & 0xff;
}

function putU64(bytes: Uint8Array, offset: number, value: bigint): void {
  let v = value;
  for (let i = 0; i < 8; i += 1) { bytes[offset + i] = Number(v & 0xffn); v >>= 8n; }
}

function putU128(bytes: Uint8Array, offset: number, value: bigint): void {
  let v = value;
  for (let i = 0; i < 16; i += 1) { bytes[offset + i] = Number(v & 0xffn); v >>= 8n; }
}

test("a DAMM v2 Pool decodes at the offsets the IDL walk produced", () => {
  const bytes = buffer(1112, ACCOUNT_DISCRIMINATORS.pool);
  fill(bytes, 168, 0x10);
  fill(bytes, 200, 0x40);
  fill(bytes, 232, 0x70);
  fill(bytes, 264, 0xa0);
  fill(bytes, 648, 0xd0);
  putU128(bytes, 360, 123_456_789n);
  putU128(bytes, 456, 99_000n);
  putU64(bytes, 680, 11n);
  putU64(bytes, 688, 22n);
  bytes[696] = 2;
  const pool = decodeDammV2Pool(bytes);
  assert.equal(pool.tokenAMint, encodeBase58(bytes.slice(168, 200)));
  assert.equal(pool.tokenBVault, encodeBase58(bytes.slice(264, 296)));
  assert.equal(pool.liquidity, 123_456_789n);
  assert.equal(pool.sqrtPrice, 99_000n);
  assert.equal(pool.tokenAAmount, 11n);
  assert.equal(pool.tokenBAmount, 22n);
  assert.equal(pool.layoutVersion, 2);
});

test("a DBC VirtualPool decodes, including the migration flag", () => {
  const bytes = buffer(424, ACCOUNT_DISCRIMINATORS.virtualPool);
  fill(bytes, 72, 0x01);
  fill(bytes, 136, 0x60);
  putU64(bytes, 232, 500n);
  putU64(bytes, 240, 600n);
  putU128(bytes, 280, 1_000_000n);
  bytes[305] = 1;
  bytes[308] = 77;
  putU64(bytes, 352, 5n);
  putU64(bytes, 360, 6n);
  const pool = decodeDbcVirtualPool(bytes);
  assert.equal(pool.config, encodeBase58(bytes.slice(72, 104)));
  assert.equal(pool.baseMint, encodeBase58(bytes.slice(136, 168)));
  assert.equal(pool.baseReserve, 500n);
  assert.equal(pool.quoteReserve, 600n);
  assert.equal(pool.sqrtPrice, 1_000_000n);
  assert.equal(pool.isMigrated, true);
  assert.equal(pool.migrationProgress, 77);
});

test("the wrong discriminator is refused, not decoded as something else", () => {
  const pool = buffer(1112, ACCOUNT_DISCRIMINATORS.virtualPool);
  assert.throws(() => decodeDammV2Pool(pool), MeteoraDecodeError);
  const virtual = buffer(424, ACCOUNT_DISCRIMINATORS.pool);
  assert.throws(() => decodeDbcVirtualPool(virtual), MeteoraDecodeError);
});

test("a truncated account is refused with its length", () => {
  const short = buffer(100, ACCOUNT_DISCRIMINATORS.pool);
  assert.throws(() => decodeDammV2Pool(short), /truncated: 100 bytes/);
});

test("swap is shared by both programs; swap2 identifies itself", () => {
  const swap = new Uint8Array(24);
  swap.set(hexBytes(INSTRUCTION_DISCRIMINATORS.swap), 0);
  assert.equal(identifyMeteoraInstruction(swap), "swap");
  const swap2 = new Uint8Array(25);
  swap2.set(hexBytes(INSTRUCTION_DISCRIMINATORS.swap2), 0);
  assert.equal(identifyMeteoraInstruction(swap2), "swap2");
  assert.equal(identifyMeteoraInstruction(new Uint8Array(4)), null);
});
