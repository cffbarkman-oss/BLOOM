import assert from "node:assert/strict";
import { test } from "node:test";
import { CLMM_POOL_DISCRIMINATOR, CLMM_POOL_SIZE, decodeRaydiumClmmPool } from "../src/raydium-clmm.js";

function hexBytes(value: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 2) out.push(Number.parseInt(value.slice(i, i + 2), 16));
  return out;
}

test("a 1544-byte CLMM pool decodes at the struct offsets", () => {
  const bytes = new Uint8Array(CLMM_POOL_SIZE);
  bytes.set(hexBytes(CLMM_POOL_DISCRIMINATOR), 0);
  bytes[233] = 9;
  bytes[234] = 6;
  bytes[235] = 10;
  // CLAUDE-decoders-009: status is byte 389. Byte 397 is the first reward's state.
  bytes[389] = 5;
  bytes[397] = 3;
  const pool = decodeRaydiumClmmPool(bytes);
  assert.equal(pool.mintDecimals0, 9);
  assert.equal(pool.mintDecimals1, 6);
  assert.equal(pool.tickSpacing, 10);
  assert.equal(pool.status, 5);
  bytes[389] = 0;
  assert.equal(decodeRaydiumClmmPool(bytes).status, 0);
});

test("wrong discriminator and wrong length are refused", () => {
  assert.throws(() => decodeRaydiumClmmPool(new Uint8Array(CLMM_POOL_SIZE)), /Not a Raydium CLMM/);
  assert.throws(() => decodeRaydiumClmmPool(new Uint8Array(1543)), /1544 bytes, got 1543/);
});
