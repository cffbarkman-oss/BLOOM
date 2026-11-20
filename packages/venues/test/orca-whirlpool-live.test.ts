import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decodeOrcaWhirlpool } from "../src/orca-whirlpool.js";

const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/orca-whirlpool.json"), "utf8"));

test("a live Orca Whirlpool decodes to its pinned values", () => {
  const bytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));
  assert.equal(bytes.length, 653);
  const pool = decodeOrcaWhirlpool(bytes);
  assert.equal(pool.whirlpoolsConfig, "2LecshUwdy9xi7meFgHtFJQNSKk4KdTrcpvaB56dP2NQ");
  assert.equal(pool.tickSpacing, 64);
  assert.equal(pool.feeRateHundredthsBps, 3000);
  assert.equal(pool.protocolFeeRateBps, 1300);
  assert.equal(pool.tokenMintB, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  assert.equal(pool.tokenVaultA, "5KJoGu8fi4gTUq5AAqhBVRzUHL1xNJwW9u18Y7rGHt1j");
  assert.equal(pool.sqrtPrice, 456517990420724000n);
  assert.equal(pool.tickCurrentIndex, -73984);
  assert.equal(pool.liquidity, 0n);
});
