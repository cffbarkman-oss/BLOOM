import assert from "node:assert/strict";
import { test } from "node:test";
import { BONKSWAP_POOL_DISCRIMINATOR, BONKSWAP_POOL_SIZE, bonkswapPriceFromBalances, bonkswapReserveRatio, decodeBonkswapPool } from "../src/bonkswap.js";

test("a 417-byte BonkSwap pool decodes at the IDL offsets", () => {
  const bytes = new Uint8Array(BONKSWAP_POOL_SIZE);
  bytes.set(Buffer.from(BONKSWAP_POOL_DISCRIMINATOR, "hex"), 0);
  for (let i = 0; i < 32; i += 1) bytes[8 + i] = 3;
  bytes[200] = 100; // tokenXReserve
  bytes[208] = 50;  // tokenYReserve
  bytes[312] = 7;   // lpAccumulatorX
  bytes[344] = 9;   // price
  bytes[408] = 2;   // farmCount
  bytes[416] = 254; // bump
  const pool = decodeBonkswapPool(bytes);
  assert.equal(pool.tokenXReserve, 100n);
  assert.equal(pool.tokenYReserve, 50n);
  assert.equal(pool.lpAccumulatorX, 7n);
  assert.equal(pool.price, 9n);
  assert.equal(pool.farmCount, 2n);
  assert.equal(pool.bump, 254);
  assert.equal(bonkswapReserveRatio(pool), 0.5);
});

test("a wrong length or discriminator is refused, and a zero reserve cannot produce a ratio", () => {
  assert.throws(() => decodeBonkswapPool(new Uint8Array(416)), /417 bytes, got 416/);
  assert.throws(() => decodeBonkswapPool(new Uint8Array(BONKSWAP_POOL_SIZE)), /Not a BonkSwap/);
  assert.throws(() => bonkswapReserveRatio({ tokenXReserve: 0n, tokenYReserve: 1n }), /zero/);
});
test("the vault price applies each token's own decimals and refuses an empty vault", () => {
  // 1e11 raw X at 5 decimals is 1e6 X; 2e8 raw Y at 8 decimals is 2 Y -> 2e-6 Y per X
  const price = bonkswapPriceFromBalances(100_000_000_000n, 5, 200_000_000n, 8);
  assert.equal(price, 2e-6);
  assert.throws(() => bonkswapPriceFromBalances(0n, 5, 1n, 8), /empty/);
  assert.throws(() => bonkswapPriceFromBalances(1n, 5.5, 1n, 8), /integers/);
});
