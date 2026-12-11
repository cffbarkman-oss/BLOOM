import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PublicKey } from "@bark/solana";
import { decodeFeeConfig, selectFeeTier } from "../src/v3.js";

/**
 * Golden fixtures: two live pump.fun FeeConfig accounts fetched from the fee program on 2026-11-21.
 * The tiered one carries 25 tiers whose totals fall from 125 bps to 30 bps as market cap rises.
 */
const dir = join(process.cwd(), "packages/pumpfun/test/fixtures");
const tieredJson = JSON.parse(readFileSync(join(dir, "feecfg-tiered.json"), "utf8"));
const flatJson = JSON.parse(readFileSync(join(dir, "feecfg-flat.json"), "utf8"));

test("the live tiered FeeConfig decodes with a declining total", () => {
  const bytes = Buffer.from(tieredJson.dataBase64, "base64");
  assert.equal(bytes.length, 4097);
  const config = decodeFeeConfig(new PublicKey(tieredJson.meta.address), bytes);
  assert.equal(config.feeTiers.length, 25);
  const first = config.feeTiers[0];
  assert.equal(first.marketCapLamports, 0n);
  assert.deepEqual(first.fees, { lpFeeBps: 2n, protocolFeeBps: 93n, creatorFeeBps: 30n });
  const last = config.feeTiers[config.feeTiers.length - 1];
  assert.equal(last.marketCapLamports, 98_240_000_000_000n);
  assert.deepEqual(last.fees, { lpFeeBps: 20n, protocolFeeBps: 5n, creatorFeeBps: 5n });
  for (let i = 1; i < config.feeTiers.length; i += 1) {
    assert.ok(config.feeTiers[i].marketCapLamports > config.feeTiers[i - 1].marketCapLamports);
  }
});

test("tier selection follows the live thresholds", () => {
  const config = decodeFeeConfig(new PublicKey(tieredJson.meta.address), Buffer.from(tieredJson.dataBase64, "base64"));
  assert.deepEqual(selectFeeTier(config, 0n), { lpFeeBps: 2n, protocolFeeBps: 93n, creatorFeeBps: 30n });
  assert.deepEqual(selectFeeTier(config, 10_000_000_000n), { lpFeeBps: 2n, protocolFeeBps: 93n, creatorFeeBps: 30n });
  assert.deepEqual(selectFeeTier(config, 500_000_000_000n), { lpFeeBps: 20n, protocolFeeBps: 5n, creatorFeeBps: 95n });
  // 10 SOL is still below the 420 SOL threshold, so the 0-threshold tier applies
  assert.deepEqual(selectFeeTier(config, 200_000_000_000_000n), { lpFeeBps: 20n, protocolFeeBps: 5n, creatorFeeBps: 5n });
});

test("the flat account carries a single tier and the same flat total", () => {
  const config = decodeFeeConfig(new PublicKey(flatJson.meta.address), Buffer.from(flatJson.dataBase64, "base64"));
  assert.equal(config.feeTiers.length, 1);
  assert.deepEqual(config.flatFees, { lpFeeBps: 0n, protocolFeeBps: 95n, creatorFeeBps: 30n });
  const total = config.flatFees.lpFeeBps + config.flatFees.protocolFeeBps + config.flatFees.creatorFeeBps;
  assert.equal(total, 125n);
});
