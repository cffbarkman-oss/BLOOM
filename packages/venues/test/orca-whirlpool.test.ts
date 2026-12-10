import assert from "node:assert/strict";
import { test } from "node:test";
import { WHIRLPOOL_ACCOUNT_SIZE, WHIRLPOOL_DISCRIMINATOR, decodeOrcaWhirlpool } from "../src/orca-whirlpool.js";

function hexBytes(value: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 2) out.push(Number.parseInt(value.slice(i, i + 2), 16));
  return out;
}

test("a 653-byte Whirlpool decodes at the struct offsets", () => {
  const bytes = new Uint8Array(WHIRLPOOL_ACCOUNT_SIZE);
  bytes.set(hexBytes(WHIRLPOOL_DISCRIMINATOR), 0);
  for (let i = 0; i < 32; i += 1) bytes[8 + i] = 1 + i;
  bytes[41] = 64; bytes[42] = 0;   // tick spacing 64
  bytes[45] = 0xb8; bytes[46] = 0x0b; // 3000 hundredths of a bp = 30 bps
  bytes[47] = 0x64; bytes[48] = 0;   // 100 bps protocol
  bytes[49] = 7;                      // liquidity = 7
  bytes[81] = 0x10;                   // tick 16
  const pool = decodeOrcaWhirlpool(bytes);
  assert.equal(pool.tickSpacing, 64);
  assert.equal(pool.feeRateHundredthsBps, 3000);
  assert.equal(pool.protocolFeeRateBps, 100);
  assert.equal(pool.liquidity, 7n);
  assert.equal(pool.tickCurrentIndex, 16);
});

test("a wrong discriminator is refused, not decoded as another account type", () => {
  const bytes = new Uint8Array(WHIRLPOOL_ACCOUNT_SIZE);
  assert.throws(() => decodeOrcaWhirlpool(bytes), /Not an Orca Whirlpool/);
});

test("a wrong length is refused with the byte count", () => {
  assert.throws(() => decodeOrcaWhirlpool(new Uint8Array(652)), /653 bytes, got 652/);
});
