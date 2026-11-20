import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CHAIN_OVERRIDES, describeOverrides, parseBackpackAssets, resolvePreferred, resolveWithOverrides } from "../src/backpack.js";

const assets = parseBackpackAssets([
  { symbol: "ETH", coingeckoId: "ethereum", tokens: [{ blockchain: "Base", contractAddress: "0xbase-eth" }, { blockchain: "Ethereum", contractAddress: "0xeth" }] },
  { symbol: "USDC", coingeckoId: "usd-coin", tokens: [{ blockchain: "Base", contractAddress: "0xbase" }, { blockchain: "Solana", contractAddress: "sol" }] },
  { symbol: "SOLO", coingeckoId: "solo", tokens: [{ blockchain: "Base", contractAddress: "0xonly" }] },
]).assets;

test("the policy alone puts ETH on Base, which is why the override exists", () => {
  const plain = resolvePreferred(assets, "ETH");
  assert.equal(plain.status === "found" ? plain.chain : "", "base");
});

test("the override wins and the reason says so, including what the policy wanted", () => {
  const result = resolveWithOverrides(assets, "eth");
  assert.equal(result.status, "found");
  if (result.status === "found") {
    assert.equal(result.chain, "ethereum");
    assert.equal(result.contractAddress, "0xeth");
    assert.equal(result.reason, "chain ethereum chosen by override (policy would have said base)");
    assert.equal(result.alternatives.includes("base"), true);
  }
});

test("an override that cannot be honoured says so instead of silently ignoring the rule", () => {
  const result = resolveWithOverrides(assets, "USDC", undefined, { USDC: "ethereum" });
  assert.equal(result.status, "found");
  assert.match(result.status === "found" ? result.reason : "", /override USDC > ethereum not present/);
  assert.equal(result.status === "found" ? result.chain : "", "solana");
});

test("overrides can be disabled and the default table is visible", () => {
  assert.equal(DEFAULT_CHAIN_OVERRIDES["ETH"], "ethereum");
  assert.match(describeOverrides(), /^overrides: ETH > ethereum$/);
  assert.equal(describeOverrides({}), "overrides: none");
  const plain = resolveWithOverrides(assets, "ETH", undefined, {});
  assert.equal(plain.status === "found" ? plain.chain : "", "base");
});

test("a symbol with no override is untouched", () => {
  const result = resolveWithOverrides(assets, "USDC");
  assert.equal(result.status === "found" ? result.chain : "", "solana");
});
