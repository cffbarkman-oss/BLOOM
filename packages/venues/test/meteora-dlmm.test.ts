import assert from "node:assert/strict";
import { test } from "node:test";
import { LB_PAIR_SIZE, decodeMeteoraLbPair } from "../src/meteora-dlmm.js";

test("wrong discriminator and wrong length are refused", () => {
  assert.throws(() => decodeMeteoraLbPair(new Uint8Array(LB_PAIR_SIZE)), /Not a Meteora DLMM/);
  assert.throws(() => decodeMeteoraLbPair(new Uint8Array(903)), /904 bytes, got 903/);
});
