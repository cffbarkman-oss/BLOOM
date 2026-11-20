import assert from "node:assert/strict";
import { test } from "node:test";
import { CPMM_POOL_DISCRIMINATOR, CPMM_POOL_SIZE, decodeRaydiumCpmmPool } from "../src/raydium-cpmm.js";

function hexBytes(value: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 2) out.push(Number.parseInt(value.slice(i, i + 2), 16));
  return out;
}

test("a 637-byte CPMM pool decodes at the struct offsets", () => {
  const bytes = new Uint8Array(CPMM_POOL_SIZE);
  bytes.set(hexBytes(CPMM_POOL_DISCRIMINATOR), 0);
  bytes[329] = 0;
  bytes[331] = 9;
  bytes[332] = 6;
  bytes[333] = 42;
  const pool = decodeRaydiumCpmmPool(bytes);
  assert.equal(pool.status, 0);
  assert.equal(pool.token0Decimals, 9);
  assert.equal(pool.token1Decimals, 6);
  assert.equal(pool.lpSupply, 42n);
});

test("wrong discriminator and wrong length are refused", () => {
  assert.throws(() => decodeRaydiumCpmmPool(new Uint8Array(CPMM_POOL_SIZE)), /Not a Raydium CPMM/);
  assert.throws(() => decodeRaydiumCpmmPool(new Uint8Array(636)), /637 bytes, got 636/);
});
