import assert from "node:assert/strict";
import { test } from "node:test";
import { LB_PAIR_DISCRIMINATOR, LB_PAIR_SIZE, decodeMeteoraLbPair } from "../src/meteora-dlmm.js";

function hexBytes(value: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 2) out.push(Number.parseInt(value.slice(i, i + 2), 16));
  return out;
}

test("a 904-byte LbPair decodes at the IDL offsets", () => {
  const bytes = new Uint8Array(LB_PAIR_SIZE);
  bytes.set(hexBytes(LB_PAIR_DISCRIMINATOR), 0);
  bytes[76] = 0xfe; bytes[77] = 0xff; bytes[78] = 0xff; bytes[79] = 0xff; // activeId -2
  bytes[80] = 10; // binStep 10
  bytes[82] = 0;
  const pair = decodeMeteoraLbPair(bytes);
  assert.equal(pair.activeId, -2);
  assert.equal(pair.binStep, 10);
  assert.equal(pair.status, 0);
});

test("wrong discriminator and wrong length are refused", () => {
  assert.throws(() => decodeMeteoraLbPair(new Uint8Array(LB_PAIR_SIZE)), /Not a Meteora DLMM/);
  assert.throws(() => decodeMeteoraLbPair(new Uint8Array(903)), /904 bytes, got 903/);
});
