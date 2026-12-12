import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decodeRaydiumCpmmPool } from "../src/raydium-cpmm.js";

const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/raydium-cpmm-pool.json"), "utf8"));

test("a live Raydium CPMM pool decodes to its pinned values", () => {
  const bytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));
  assert.equal(bytes.length, 637);
  const pool = decodeRaydiumCpmmPool(bytes);
  assert.equal(pool.ammConfig, "D4FPEruKEHrG5TenZ2mpDGEfu1iUvTiqBxvpU8HLBvC2");
  assert.equal(pool.token0Vault, "HgNPDD8bpbSrGyHegiCT5xrYxHTfwLfZydwGkjNCJRKA");
  assert.equal(pool.token1Vault, "9xsCiNwYQXM3ZeHFSVj9JQdP1vREJREpN23f6wvxA1ty");
  assert.equal(pool.lpMint, "5rASbyrUYh4eVmZpgN6MxVY2w83dC4PFg9U9WYc9HW7g");
  assert.equal(pool.token0Mint, "So11111111111111111111111111111111111111112");
  assert.equal(pool.token1Mint, "Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk");
  assert.equal(pool.status, 0);
  assert.equal(pool.token0Decimals, 9);
  assert.equal(pool.token1Decimals, 6);
  assert.equal(pool.lpSupply, 3_645_103_615_939n);
  // Bytes 389/390 are 0/0 in this fixture: mode BothToken, creator fee not enabled.
  // Mutations: reading creatorFeeOn from 331 (token 0 decimals, 9) or enableCreatorFee from 332 (6) is
  // refused; "enableCreatorFee: enableCreatorFee === 0" turns the second assertion true.
  assert.equal(pool.creatorFeeOn, 0);
  assert.equal(pool.enableCreatorFee, false);
  assert.equal(pool.creatorFeesToken0, 0n);
});
