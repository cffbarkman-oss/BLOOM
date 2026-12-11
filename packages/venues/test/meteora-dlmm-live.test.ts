import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decodeMeteoraLbPair } from "../src/meteora-dlmm.js";

const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/meteora-dlmm-lbpair.json"), "utf8"));

test("a live Meteora DLMM LbPair decodes to its pinned values", () => {
  const bytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));
  assert.equal(bytes.length, 904);
  const pair = decodeMeteoraLbPair(bytes);
  assert.equal(pair.tokenXMint, "So11111111111111111111111111111111111111112");
  assert.equal(pair.tokenYMint, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  assert.equal(pair.reserveX, "EYj9xKw6ZszwpyNibHY7JD5o3QgTVrSdcBp1fMJhrR9o");
  assert.equal(pair.reserveY, "CoaxzEh8p5YyGLcj36Eo3cUThVJxeKCs7qvLAGDYwBcz");
  assert.equal(pair.activeId, -6730);
  assert.equal(pair.binStep, 4);
  assert.equal(pair.status, 0);
  assert.equal(pair.version, 1);
  assert.equal(pair.lastUpdatedAt, 1778750243n);
});
