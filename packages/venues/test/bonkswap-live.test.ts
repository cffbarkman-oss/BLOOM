import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { bonkswapReserveRatio, decodeBonkswapPool } from "../src/bonkswap.js";

const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/bonkswap-pool.json"), "utf8"));

test("a live BonkSwap pool decodes at 417 bytes", () => {
  const bytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));
  assert.equal(bytes.length, 417);
  const pool = decodeBonkswapPool(bytes);
  assert.equal(pool.tokenX, "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
  assert.equal(pool.tokenY, "HxhWkVpk5NS4Ltg5nij2G671CKXFRKPK8vy271Ub4uEK");
  assert.equal(pool.poolXAccount, "2RDazw7EJXHQvfEfqhf4Ktyz2697fWQ5WyT1Ed9Vb4cr");
  assert.equal(pool.poolYAccount, "HtaHMWA33P69vE1BXpboA6Wd6HMiKjzSdFEneGF6Pos");
  assert.equal(pool.tokenXReserve, 127_150_538_200_881n);
  assert.equal(pool.tokenYReserve, 257_048_955_874_074n);
  assert.equal(pool.price, 2_500_000_000n);
  assert.ok(Number.isFinite(bonkswapReserveRatio(pool)));
});
