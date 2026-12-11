import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyLaunch, structuredLabel } from "../src/capture.js";

const base = { mint: "Mint111", capturedAt: 1_700_000_000 };

test("the binary rule is unchanged in structured form", () => {
  assert.equal(classifyLaunch({ ...base, hasPair: false, liquidityUsd: 0, volume24hUsd: 0 }).verdict, "rug");
  assert.equal(classifyLaunch({ ...base, hasPair: true, liquidityUsd: 499, volume24hUsd: 0 }).verdict, "rug");
  assert.equal(classifyLaunch({ ...base, hasPair: true, liquidityUsd: 25_000, volume24hUsd: 25_000 }).verdict, "survivor");
  assert.equal(classifyLaunch({ ...base, hasPair: true, liquidityUsd: 3_000, volume24hUsd: 900 }).verdict, "unclear");
});

test("structured records carry the numbers, not prose alone", () => {
  const record = structuredLabel({ ...base, hasPair: true, liquidityUsd: 3_000, volume24hUsd: 900 }, "dexscreener-test");
  assert.equal(record.liquidityUsd, 3_000);
  assert.equal(record.volume24hUsd, 900);
  assert.equal(record.capturedAt, 1_700_000_000);
  assert.equal(record.notes.includes("3,000 USD"), true);
  assert.equal(record.evidence[0]?.startsWith("https://dexscreener.com/solana/"), true);
});

test("invalid numbers are refused rather than labelled", () => {
  assert.throws(() => classifyLaunch({ ...base, hasPair: true, liquidityUsd: Number.NaN, volume24hUsd: 1 }), /liquidity/);
  assert.throws(() => classifyLaunch({ ...base, hasPair: true, liquidityUsd: 1, volume24hUsd: -1 }), /volume/);
});
