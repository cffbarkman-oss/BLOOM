import assert from "node:assert/strict";
import { test } from "node:test";
import { CPMM_POOL_DISCRIMINATOR, CPMM_POOL_SIZE, decodeRaydiumCpmmPool } from "../src/raydium-cpmm.js";

function hexBytes(value: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 2) out.push(Number.parseInt(value.slice(i, i + 2), 16));
  return out;
}

test("a 637-byte CPMM pool decodes at the struct offsets", () => {
  const bytes = new Uint8Array(CPMM_POOL_SIZE);
  bytes.set(hexBytes(CPMM_POOL_DISCRIMINATOR), 0);
  bytes[329] = 0;
  bytes[331] = 9;
  bytes[332] = 6;
  bytes[333] = 42;
  const pool = decodeRaydiumCpmmPool(bytes);
  assert.equal(pool.status, 0);
  assert.equal(pool.token0Decimals, 9);
  assert.equal(pool.token1Decimals, 6);
  assert.equal(pool.lpSupply, 42n);
  assert.equal(pool.creatorFeeOn, 0);
  assert.equal(pool.enableCreatorFee, false);

  // SYNTHETIC buffer, not a captured account. It carries the two flag values that the research report
  // res-venue-fee-mainnet-read (2026-12-10), section 5.2, observed on the LaunchLab-graduated mainnet
  // pool DBJ2pxNvRj8E4zGu93A2vF7V15u9cceNrGqWX7GXTpiA: creator_fee_on 1 (OnlyToken0), enable_creator_fee 1.
  // Mutations: swapping offsets 389 and 390 fails the flag-only buffer (mode 0 with the flag on is
  // expected; a swap reads mode 1 with the flag off), and "enableCreatorFee === 0" fails every buffer.
  const flagOnly = bytes.slice();
  flagOnly[390] = 1;
  assert.equal(decodeRaydiumCpmmPool(flagOnly).creatorFeeOn, 0);
  assert.equal(decodeRaydiumCpmmPool(flagOnly).enableCreatorFee, true);
  const graduated = bytes.slice();
  graduated[389] = 1;
  graduated[390] = 1;
  assert.equal(decodeRaydiumCpmmPool(graduated).creatorFeeOn, 1);
  assert.equal(decodeRaydiumCpmmPool(graduated).enableCreatorFee, true);
  const onlyToken1 = bytes.slice();
  onlyToken1[389] = 2;
  assert.equal(decodeRaydiumCpmmPool(onlyToken1).creatorFeeOn, 2);
  assert.equal(decodeRaydiumCpmmPool(onlyToken1).enableCreatorFee, false);
  // The six padding bytes after the flags (391..396) are not part of either field.
  const padded = graduated.slice();
  padded[391] = 0xff;
  assert.equal(decodeRaydiumCpmmPool(padded).creatorFeeOn, 1);
  assert.equal(decodeRaydiumCpmmPool(padded).enableCreatorFee, true);
});

test("wrong discriminator and wrong length are refused", () => {
  assert.throws(() => decodeRaydiumCpmmPool(new Uint8Array(CPMM_POOL_SIZE)), /Not a Raydium CPMM/);
  assert.throws(() => decodeRaydiumCpmmPool(new Uint8Array(636)), /637 bytes, got 636/);

  // SYNTHETIC buffers with an out-of-range creator-fee flag or mode byte. Mutations: removing the
  // "enableCreatorFee > 1" check decodes flag byte 2 as false (no creator fee) instead of refusing it;
  // removing the "creatorFeeOn > 2" check returns mode 3, which names no side.
  const valid = new Uint8Array(CPMM_POOL_SIZE);
  valid.set(hexBytes(CPMM_POOL_DISCRIMINATOR), 0);
  const badFlag = valid.slice();
  badFlag[390] = 2;
  assert.throws(() => decodeRaydiumCpmmPool(badFlag), /enable_creator_fee must be 0 or 1, got 2/);
  const badFlagHigh = valid.slice();
  badFlagHigh[390] = 255;
  assert.throws(() => decodeRaydiumCpmmPool(badFlagHigh), /enable_creator_fee must be 0 or 1, got 255/);
  const badMode = valid.slice();
  badMode[389] = 3;
  assert.throws(() => decodeRaydiumCpmmPool(badMode), /creator_fee_on must be 0, 1 or 2, got 3/);
  // The boundary values stay accepted, so the refusals above are not a blanket rejection.
  const edge = valid.slice();
  edge[389] = 2;
  edge[390] = 1;
  assert.equal(decodeRaydiumCpmmPool(edge).creatorFeeOn, 2);
  assert.equal(decodeRaydiumCpmmPool(edge).enableCreatorFee, true);
});
