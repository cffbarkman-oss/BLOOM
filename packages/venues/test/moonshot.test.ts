import assert from "node:assert/strict";
import { test } from "node:test";
import { MOONSHOT_CURVE_DISCRIMINATOR, MOONSHOT_CURVE_SIZE, decodeMoonshotCurve, moonshotSold } from "../src/moonshot.js";

function hexBytes(value: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 2) out.push(Number.parseInt(value.slice(i, i + 2), 16));
  return out;
}

test("a 409-byte Moonshot curve decodes with its discriminator and tail", () => {
  const bytes = new Uint8Array(MOONSHOT_CURVE_SIZE);
  bytes.set(hexBytes(MOONSHOT_CURVE_DISCRIMINATOR), 0);
  bytes[8] = 100;   // totalSupply
  bytes[16] = 40;   // curveAmount
  for (let i = 0; i < 32; i += 1) bytes[24 + i] = 7;
  bytes[56] = 6;
  bytes[58] = 1;
  bytes[59] = 9;    // marketcapThreshold
  bytes[76] = 3;    // coefB
  bytes[80] = 255;  // bump
  bytes[81] = 2;    // migrationTarget
  const curve = decodeMoonshotCurve(bytes);
  assert.equal(curve.totalSupply, 100n);
  assert.equal(curve.curveAmount, 40n);
  assert.equal(curve.decimals, 6);
  assert.equal(curve.curveType, 1);
  assert.equal(curve.marketcapThreshold, 9n);
  assert.equal(curve.coefB, 3);
  assert.equal(curve.bump, 255);
  assert.equal(curve.migrationTarget, 2);
  assert.deepEqual(moonshotSold(curve), { soldBps: 6_000, soldPpm: 600_000 });
});

test("the old 73-byte shape and a wrong discriminator are both refused", () => {
  assert.throws(() => decodeMoonshotCurve(new Uint8Array(73)), /409 bytes, got 73/);
  assert.throws(() => decodeMoonshotCurve(new Uint8Array(MOONSHOT_CURVE_SIZE)), /Not a Moonshot/);
});
