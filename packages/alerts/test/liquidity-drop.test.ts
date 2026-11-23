import assert from "node:assert/strict";
import { test } from "node:test";
import { deepestLiquidityUsd, liquidityDrop, liquidityDropAlert } from "../src/liquidity-drop.js";

test("a 50% drop fires at the default threshold with the exact basis points", () => {
  const result = liquidityDrop({ previousUsd: 100_000, currentUsd: 50_000 });
  assert.equal(result.triggered, true);
  assert.equal(result.dropBps, 5000);
});

test("a small drop does not fire, and a rise is never a drop", () => {
  assert.equal(liquidityDrop({ previousUsd: 100_000, currentUsd: 90_000 }).triggered, false);
  assert.equal(liquidityDrop({ previousUsd: 100_000, currentUsd: 140_000 }).dropBps, 0);
});

test("a zero previous observation is refused rather than treated as a 100% drop", () => {
  assert.throws(() => liquidityDrop({ previousUsd: 0, currentUsd: 0 }), /positive/);
  assert.throws(() => liquidityDrop({ previousUsd: 10, currentUsd: -1 }), /zero or more/);
});

test("the alert names the mint and carries the numbers, and is null when calm", () => {
  const alert = liquidityDropAlert("MintA", { previousUsd: 10_000, currentUsd: 1_000 });
  assert.equal(alert?.kind, "liquidity-drop");
  assert.equal(alert?.dropBps, 9000);
  assert.match(alert?.message ?? "", /MintA liquidity fell 90.0%/);
  assert.equal(liquidityDropAlert("MintA", { previousUsd: 10_000, currentUsd: 9_500 }), null);
});

test("the deepest pair wins, and malformed pairs are ignored", () => {
  assert.equal(deepestLiquidityUsd([{ liquidity: { usd: 10 } }, { liquidity: { usd: 90 } }, { liquidity: {} }]), 90);
  assert.equal(deepestLiquidityUsd([]), null);
});
