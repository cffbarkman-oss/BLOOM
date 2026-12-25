import assert from "node:assert/strict";
import { test } from "node:test";
import { boopPrice, decodeBoopBondingCurve } from "../src/boop.js";

test("price uses virtual reserves and refuses zero, and wrong accounts are refused", () => {
  assert.equal(boopPrice({ virtualSolReserves: 1_000_000_000n, virtualTokenReserves: 1_000_000_000n }, 9), 1);
  assert.throws(() => boopPrice({ virtualSolReserves: 1n, virtualTokenReserves: 0n }, 6), /zero/);
  assert.throws(() => boopPrice({ virtualSolReserves: 1n, virtualTokenReserves: 1n }, 30), /read from the mint/);
  assert.throws(() => decodeBoopBondingCurve(new Uint8Array(125)), /Not a Boop/);
  assert.throws(() => decodeBoopBondingCurve(new Uint8Array(124)), /125 bytes, got 124/);
});
