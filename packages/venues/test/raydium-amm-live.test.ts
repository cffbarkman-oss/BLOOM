import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decodeRaydiumAmmV4 } from "../src/raydium-amm.js";

/**
 * A live Raydium AMM v4 pool, captured with getAccountInfo on 2026-11-21. The assertions pin every
 * field the decoder returns, so a wrong offset fails here rather than in a price.
 */
const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/raydium-amm-v4-solusdc.json"), "utf8"));

test("the live SOL/USDC AMM v4 pool decodes to its pinned values", () => {
  const bytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));
  assert.equal(bytes.length, 752);
  const pool = decodeRaydiumAmmV4(bytes);
  assert.equal(pool.status, 6n);
  assert.equal(pool.coinDecimals, 9);
  assert.equal(pool.pcDecimals, 6);
  assert.equal(pool.tradeFeeNumerator, 25n);
  assert.equal(pool.tradeFeeDenominator, 10_000n);
  assert.equal(pool.swapFeeNumerator, 25n);
  assert.equal(pool.swapFeeDenominator, 10_000n);
  assert.equal(pool.coinMint, "So11111111111111111111111111111111111111112");
  assert.equal(pool.pcMint, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  assert.equal(pool.coinVault, "DQyrAcCrDXQ7NeoqGgDCZwBvWDcYmFCjSb9JtteuvPpz");
  assert.equal(pool.pcVault, "HLmqeL62xR1QoZ1HKKbXRrdN1p3phKpxRMb2VVopvBBz");
  assert.equal(pool.lpMint, "8HoQnePLqPj4M7PUDzfw8e3Ymdwgc7NLGnaTUapubyvu");
  assert.equal(pool.lpAmount, 76_038_057_556_153n);
});
