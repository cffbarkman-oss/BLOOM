import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { boopPrice, boopProgress, decodeBoopBondingCurve } from "../src/boop.js";

const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/boop-bonding-curve.json"), "utf8"));

test("a live Boop curve decodes and prices with the mint's own decimals", () => {
  const bytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));
  assert.equal(bytes.length, 125);
  const curve = decodeBoopBondingCurve(bytes);
  assert.equal(curve.mint, "JsdAu467RcKvhiP9GhV6JYHiV4DBgwJUitrW7NDboop");
  assert.equal(curve.virtualSolReserves, 29_731_395_800n);
  assert.equal(curve.virtualTokenReserves, 1_000_000_000_000_000_000n);
  assert.equal(curve.graduationTarget, 86_000_000_000n);
  assert.equal(curve.solReserves, 0n);
  assert.equal(curve.swapFeeBasisPoints, 100);
  assert.equal(curve.tokenForStakersBasisPoints, 500);
  assert.ok(Math.abs(boopPrice(curve, fixture.meta.mintDecimals) - 2.97313958e-8) < 1e-20);
  assert.deepEqual(boopProgress(curve), { progressBps: 0, progressPpm: 0, eligible: false });
});
