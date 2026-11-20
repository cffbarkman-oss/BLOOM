import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import { AMM_V4_ACCOUNT_SIZE, RaydiumDecodeError, decodeRaydiumAmmV4 } from "../src/raydium-amm.js";

function buffer(): Uint8Array {
  return new Uint8Array(AMM_V4_ACCOUNT_SIZE);
}
function put(bytes: Uint8Array, offset: number, value: bigint): void {
  let v = value;
  for (let i = 0; i < 8; i += 1) { bytes[offset + i] = Number(v & 0xffn); v >>= 8n; }
}
function fill(bytes: Uint8Array, offset: number, seed: number): void {
  for (let i = 0; i < 32; i += 1) bytes[offset + i] = (seed + i) & 0xff;
}

test("a 752-byte AmmInfo decodes at the struct offsets", () => {
  const bytes = buffer();
  put(bytes, 0, 6n); // status: initialized
  put(bytes, 32, 9n);
  put(bytes, 40, 6n);
  put(bytes, 144, 25n);
  put(bytes, 152, 10_000n);
  put(bytes, 176, 25n);
  put(bytes, 184, 10_000n);
  fill(bytes, 336, 0x11);
  fill(bytes, 368, 0x22);
  fill(bytes, 400, 0x33);
  fill(bytes, 432, 0x44);
  fill(bytes, 464, 0x55);
  fill(bytes, 528, 0x66);
  fill(bytes, 688, 0x77);
  put(bytes, 720, 1_000_000n);
  const pool = decodeRaydiumAmmV4(bytes);
  assert.equal(pool.status, 6n);
  assert.equal(pool.coinDecimals, 9);
  assert.equal(pool.pcDecimals, 6);
  assert.equal(pool.tradeFeeNumerator, 25n);
  assert.equal(pool.swapFeeDenominator, 10_000n);
  assert.equal(pool.coinVault, encodeBase58(bytes.slice(336, 368)));
  assert.equal(pool.pcMint, encodeBase58(bytes.slice(432, 464)));
  assert.equal(pool.lpAmount, 1_000_000n);
});

test("an account of the wrong length is refused", () => {
  assert.throws(() => decodeRaydiumAmmV4(new Uint8Array(751)), RaydiumDecodeError);
  assert.throws(() => decodeRaydiumAmmV4(new Uint8Array(753)), /752/);
});
