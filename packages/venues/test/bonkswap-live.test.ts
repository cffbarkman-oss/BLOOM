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
  assert.equal(pool.tokenY, "SNSNkV9zfG5ZKWQs6x4hxvBRV6s8SqMfSGCtECDvdMd");
  assert.equal(pool.poolXAccount, "yL4ug5mVNwZDY9dKJmwntTSMiwXfJRnnv3iDFuCBJxV");
  assert.equal(pool.poolYAccount, "JDjmdYzNuoMtAeSjZmzVL4oyy3y6YgepedJfeJQsvufb");
  assert.equal(pool.tokenXReserve, 1n);
  assert.equal(pool.tokenYReserve, 14n);
  assert.equal(pool.price, 2500000000n);
  assert.equal(pool.bump, 253);
  assert.ok(Number.isFinite(bonkswapReserveRatio(pool)));
});
