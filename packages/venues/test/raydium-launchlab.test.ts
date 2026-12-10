import assert from "node:assert/strict";
import { test } from "node:test";
import { LAUNCHLAB_POOL_DISCRIMINATOR, LAUNCHLAB_POOL_SIZE, decodeRaydiumLaunchPool, launchPrice } from "../src/raydium-launchlab.js";

function hexBytes(value: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 2) out.push(Number.parseInt(value.slice(i, i + 2), 16));
  return out;
}

test("a 429-byte LaunchLab pool decodes at the IDL offsets", () => {
  const bytes = new Uint8Array(LAUNCHLAB_POOL_SIZE);
  bytes.set(hexBytes(LAUNCHLAB_POOL_DISCRIMINATOR), 0);
  bytes[17] = 0;
  bytes[18] = 6;
  bytes[19] = 9;
  bytes[37] = 100; // virtual base
  bytes[45] = 50;  // virtual quote
  const pool = decodeRaydiumLaunchPool(bytes);
  assert.equal(pool.baseDecimals, 6);
  assert.equal(pool.quoteDecimals, 9);
  assert.equal(pool.virtualBase, 100n);
  assert.ok(Math.abs(launchPrice(pool) - 0.0005) < 1e-12);
});

test("pricing needs virtual base, and wrong accounts are refused", () => {
  assert.throws(() => launchPrice({ virtualBase: 0n, virtualQuote: 1n, baseDecimals: 6, quoteDecimals: 9 } as never), /virtual base/);
  assert.throws(() => decodeRaydiumLaunchPool(new Uint8Array(429)), /Not a Raydium LaunchLab/);
  assert.throws(() => decodeRaydiumLaunchPool(new Uint8Array(428)), /429 bytes, got 428/);
});
