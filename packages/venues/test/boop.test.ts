import assert from "node:assert/strict";
import { test } from "node:test";
import { BOOP_CURVE_DISCRIMINATOR, BOOP_CURVE_SIZE, boopPrice, boopProgress, decodeBoopBondingCurve } from "../src/boop.js";

function hexBytes(value: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 2) out.push(Number.parseInt(value.slice(i, i + 2), 16));
  return out;
}

test("a 125-byte Boop curve decodes at the IDL offsets", () => {
  const bytes = new Uint8Array(BOOP_CURVE_SIZE);
  bytes.set(hexBytes(BOOP_CURVE_DISCRIMINATOR), 0);
  for (let i = 0; i < 32; i += 1) bytes[40 + i] = 9;
  bytes[72] = 100; bytes[80] = 50;
  bytes[88] = 200; bytes[104] = 100;
  bytes[121] = 25;
  bytes[124] = 0;
  const curve = decodeBoopBondingCurve(bytes);
  assert.equal(curve.virtualSolReserves, 100n);
  assert.equal(curve.virtualTokenReserves, 50n);
  assert.equal(curve.graduationTarget, 200n);
  assert.equal(curve.swapFeeBasisPoints, 25);
  assert.equal(curve.status, 0);
  assert.equal(boopProgress(curve).progressPpm, 500_000);
});

test("price uses virtual reserves and refuses zero, and wrong accounts are refused", () => {
  assert.equal(boopPrice({ virtualSolReserves: 1_000_000_000n, virtualTokenReserves: 1_000_000_000n }, 9), 1);
  assert.throws(() => boopPrice({ virtualSolReserves: 1n, virtualTokenReserves: 0n }, 6), /zero/);
  assert.throws(() => boopPrice({ virtualSolReserves: 1n, virtualTokenReserves: 1n }, 30), /read from the mint/);
  assert.throws(() => decodeBoopBondingCurve(new Uint8Array(125)), /Not a Boop/);
  assert.throws(() => decodeBoopBondingCurve(new Uint8Array(124)), /125 bytes, got 124/);
});
