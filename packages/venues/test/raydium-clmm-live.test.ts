import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { clmmPriceFromSqrtPrice } from "../src/onchain-price.js";
import { decodeRaydiumClmmPool } from "../src/raydium-clmm.js";

const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/raydium-clmm-pool.json"), "utf8"));

test("a live Raydium CLMM SOL/USDC pool decodes and prices to its pinned values", () => {
  const bytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));
  assert.equal(bytes.length, 1544);
  const pool = decodeRaydiumClmmPool(bytes);
  assert.equal(pool.tokenMint0, "So11111111111111111111111111111111111111112");
  assert.equal(pool.tokenMint1, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  assert.equal(pool.mintDecimals0, 9);
  assert.equal(pool.mintDecimals1, 6);
  assert.equal(pool.tickSpacing, 1);
  assert.equal(pool.tickCurrent, -26914);
  assert.equal(pool.sqrtPriceX64, 4803140530386799100n);
  // CLAUDE-decoders-009: the recorded account has status 0 and seven zero padding bytes at 389.
  // Its first reward info starts at 397: state 3, then the open and end times, in that order.
  assert.equal(pool.status, 0);
  assert.deepEqual([...bytes.subarray(389, 397)], [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(bytes[397], 3);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getBigUint64(398, true), 1776754800n);
  assert.equal(view.getBigUint64(406, true), 1779778800n);
  const price = clmmPriceFromSqrtPrice(pool.sqrtPriceX64, pool.mintDecimals0, pool.mintDecimals1);
  assert.ok(Math.abs(price - 67.7971) < 0.001, String(price));
});
