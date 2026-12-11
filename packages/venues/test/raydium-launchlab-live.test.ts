import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decodeRaydiumLaunchPool, launchPrice } from "../src/raydium-launchlab.js";

const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/raydium-launchlab-pool.json"), "utf8"));

test("a live Raydium LaunchLab pool decodes and prices to its pinned values", () => {
  const bytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));
  assert.equal(bytes.length, 429);
  const pool = decodeRaydiumLaunchPool(bytes);
  assert.equal(pool.status, 0);
  assert.equal(pool.baseDecimals, 6);
  assert.equal(pool.quoteDecimals, 9);
  assert.equal(pool.supply, 1_000_000_000_000_000n);
  assert.equal(pool.virtualBase, 1_073_025_605_596_382n);
  assert.equal(pool.virtualQuote, 30_000_852_951n);
  assert.equal(pool.realBase, 70_398_438_793n);
  assert.equal(pool.realQuote, 1_968_421n);
  assert.equal(pool.totalQuoteFundRaising, 85_000_000_000n);
  assert.equal(pool.baseMint, "BrZsHBZPkXZdhQBHEc9S2kbnc9Mk5HNC7Rv14yHbonk");
  assert.equal(pool.quoteMint, "So11111111111111111111111111111111111111112");
  assert.equal(pool.creator, "7YJv5b6JZKX8a3vaXAx6UrSWJxRfrtkkt9LmTotupmrg");
  assert.ok(Math.abs(launchPrice(pool) - 2.7959121193874663e-8) < 1e-20);
});
