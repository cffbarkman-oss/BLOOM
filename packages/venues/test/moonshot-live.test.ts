import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decodeMoonshotCurve, moonshotSold } from "../src/moonshot.js";

const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/moonshot-curve.json"), "utf8"));

test("a live Moonshot curve decodes at 409 bytes", () => {
  const bytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));
  assert.equal(bytes.length, 409);
  const curve = decodeMoonshotCurve(bytes);
  assert.equal(curve.totalSupply, 1_000_000_000_000_000_000n);
  assert.equal(curve.curveAmount, 999_999_997_709_759_394n);
  assert.equal(curve.mint, "Hpnb6je6mSTSt4v5PqYJuneS9nLXGsjGe9mzJhD1NewK");
  assert.equal(curve.decimals, 9);
  assert.equal(curve.marketcapThreshold, 345_000_000_000n);
  assert.equal(curve.coefB, 25);
  assert.equal(curve.bump, 255);
  assert.equal(curve.migrationTarget, 1);
  assert.deepEqual(moonshotSold(curve), { soldBps: 0, soldPpm: 0 });
});
