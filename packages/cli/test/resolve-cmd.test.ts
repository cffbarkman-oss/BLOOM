import assert from "node:assert/strict";
import { test } from "node:test";
import { renderResolution, exitCodeFor } from "../src/resolve-cmd.js";

const base = { symbol: "USDC", mode: "policy" as const, capturedAt: "2026-11-20T16:00:00Z" };

test("a found resolution prints the chain, the contract, the reason and the alternatives", () => {
  const text = renderResolution({
    ...base,
    resolution: { status: "found", symbol: "USDC", chain: "solana", contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", coingeckoId: "usd-coin", reason: "chain solana is preferred at position 1 of the policy", alternatives: ["base", "ethereum"] },
  });
  assert.match(text, /mode {6}policy/);
  assert.match(text, /preference: solana > base/);
  assert.match(text, /chain {5}solana/);
  assert.match(text, /contract {2}EPjFWdd5/);
  assert.match(text, /reason {4}chain solana is preferred/);
  assert.match(text, /also on {3}base, ethereum/);
});

test("ambiguity lists candidates instead of choosing", () => {
  const text = renderResolution({
    ...base,
    resolution: { status: "ambiguous", symbol: "TWO", chain: "solana", candidates: ["aaa", "bbb"] },
  });
  assert.match(text, /ambiguous 2 contract\(s\) on this chain:/);
  assert.match(text, /aaa/);
  assert.match(text, /bbb/);
});

test("a missing resolution states its reason", () => {
  const text = renderResolution({ ...base, resolution: { status: "missing", symbol: "USDC", reason: "symbol exists, but not on that chain" } });
  assert.match(text, /missing {3}symbol exists, but not on that chain/);
});

test("exit codes distinguish found, missing and ambiguous", () => {
  assert.equal(exitCodeFor({ status: "found" }), 0);
  assert.equal(exitCodeFor({ status: "missing" }), 1);
  assert.equal(exitCodeFor({ status: "ambiguous" }), 2);
});
