import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decodeDammV2Pool, decodeDbcVirtualPool } from "../src/index.js";

/**
 * Golden fixtures: two real mainnet accounts, fetched with getAccountInfo and committed with their
 * provenance. The assertions pin the decoded values, so a layout change or an offset typo fails here
 * rather than in production.
 */
const fixtures = join(process.cwd(), "packages/bags/test/fixtures");
const poolFixture = JSON.parse(readFileSync(join(fixtures, "meteora-damm-v2-pool.json"), "utf8"));
const vpoolFixture = JSON.parse(readFileSync(join(fixtures, "meteora-dbc-virtual-pool.json"), "utf8"));

test("a live DAMM v2 Pool decodes to the pinned values", () => {
  const bytes = new Uint8Array(Buffer.from(poolFixture.dataBase64, "base64"));
  assert.equal(bytes.length, 1112);
  const pool = decodeDammV2Pool(bytes);
  assert.equal(pool.tokenAMint, "GoADAwux19tGxb3W4ykPzZz8p5JCSYaxBRpuW7s9pump");
  assert.equal(pool.tokenBMint, "BoTx8y9ynfdxf5ZjWtCoBVkff52qKA82ysaLU8ZM6d8T");
  assert.equal(pool.tokenAVault, "BNb6yXwZC9quLGcLUEtXoCuzksVQfsR2DE4XqTDpNFT8");
  assert.equal(pool.tokenBVault, "HRhbDtT2mhRgrAjfGkDnA54jQgDwYcdWxoXge5W6yest");
  assert.equal(pool.creator, "224JYHt2RzHanBFLaoYpAspMr2sJSwxjg4FoNTDZ4KCC");
  assert.equal(pool.liquidity, 0n);
  assert.equal(pool.sqrtPrice, 35445034558068838n);
  assert.equal(pool.tokenAAmount, 707n);
  assert.equal(pool.tokenBAmount, 959n);
  assert.equal(pool.layoutVersion, 1);
});

test("a live DBC VirtualPool decodes to the pinned values", () => {
  const bytes = new Uint8Array(Buffer.from(vpoolFixture.dataBase64, "base64"));
  assert.equal(bytes.length, 424);
  const pool = decodeDbcVirtualPool(bytes);
  assert.equal(pool.config, "48yNN4EC1YKsioWCmqQsZdJ8TZVaXetwncE3En5BpZ84");
  assert.equal(pool.creator, "9HfkXQZMsJXtB2yArYSjnwo6qhGun7XnzLE8vC9SjNN8");
  assert.equal(pool.baseMint, "HqWYhSuTVUAFJkBKVBjCUgbDJy6KJhYcpktMmZQyGixG");
  assert.equal(pool.baseVault, "9eBrfqvdnWETPHuZ2rVnsKyikFVDxa8AxC1KNsq3SCpp");
  assert.equal(pool.quoteVault, "HTmYtdU8cuXiytWa6VAohfeeZDf2B6JmbFtfaPo3rXTW");
  assert.equal(pool.baseReserve, 918274400732672n);
  assert.equal(pool.quoteReserve, 10964639857n);
  assert.equal(pool.sqrtPrice, 451851103559658999n);
  assert.equal(pool.isMigrated, true);
  assert.equal(pool.migrationProgress, 3);
});
