import assert from "node:assert/strict";
import { test } from "node:test";
import { selectVolatileTokens } from "../src/volatile-tokens.js";

test("rows are ranked by turnover, not by raw volume or liquidity", () => {
  const rows = [
    { mint: "lowTurnover", liquidityUsd: 100_000, volume24hUsd: 100_000 },
    { mint: "highTurnover", liquidityUsd: 10_000, volume24hUsd: 200_000 },
    { mint: "midTurnover", liquidityUsd: 20_000, volume24hUsd: 60_000 },
  ];
  assert.deepEqual(selectVolatileTokens(rows).map((row) => row.mint), ["highTurnover", "midTurnover", "lowTurnover"]);
});

test("thin liquidity is excluded because its moves are not a rug signal", () => {
  const rows = [
    { mint: "thin", liquidityUsd: 100, volume24hUsd: 1_000_000 },
    { mint: "solid", liquidityUsd: 10_000, volume24hUsd: 10_000 },
  ];
  assert.deepEqual(selectVolatileTokens(rows, { minLiquidityUsd: 5000 }).map((row) => row.mint), ["solid"]);
});

test("a mint seen twice keeps its deepest row, and the limit is enforced", () => {
  const rows = [
    { mint: "dup", liquidityUsd: 10_000, volume24hUsd: 10_000 },
    { mint: "dup", liquidityUsd: 90_000, volume24hUsd: 90_000 },
    { mint: "b", liquidityUsd: 10_000, volume24hUsd: 20_000 },
  ];
  const selected = selectVolatileTokens(rows, { limit: 2 });
  assert.equal(selected.length, 2);
  assert.equal(selected.find((row) => row.mint === "dup")?.liquidityUsd, 90_000);
});

test("malformed rows are dropped rather than ranked as zero", () => {
  const rows = [
    { mint: "bad", liquidityUsd: Number.NaN, volume24hUsd: 10 },
    { mint: "negative", liquidityUsd: 10_000, volume24hUsd: -1 },
    { mint: "good", liquidityUsd: 10_000, volume24hUsd: 10 },
  ];
  assert.deepEqual(selectVolatileTokens(rows).map((row) => row.mint), ["good"]);
});
