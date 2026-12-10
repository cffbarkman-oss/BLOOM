import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CHAIN_POLICY, describePolicy, parseBackpackAssets, resolvePreferred } from "../src/backpack.js";

const assets = parseBackpackAssets([
  { symbol: "USDC", coingeckoId: "usd-coin", tokens: [{ blockchain: "Base", contractAddress: "0xbase" }, { blockchain: "Solana", contractAddress: "sol-usdc" }, { blockchain: "Ethereum", contractAddress: "0xeth" }] },
  { symbol: "ONLYBASE", coingeckoId: "only-base", tokens: [{ blockchain: "Base", contractAddress: "0xonly" }] },
  { symbol: "TWO", tokens: [{ blockchain: "Solana", contractAddress: "aaa" }, { blockchain: "Solana", contractAddress: "bbb" }] },
  { symbol: "NOWHERE", tokens: [] },
]).assets;

test("the policy is printed, not implied", () => {
  assert.match(describePolicy(), /^preference: solana > base > ethereum/);
  assert.deepEqual([...DEFAULT_CHAIN_POLICY].slice(0, 2), ["solana", "base"]);
});

test("solana wins when it has the token, and the reason says why", () => {
  const result = resolvePreferred(assets, "usdc");
  assert.equal(result.status, "found");
  if (result.status === "found") {
    assert.equal(result.chain, "solana");
    assert.equal(result.reason, "chain solana is preferred at position 1 of the policy");
    assert.deepEqual(result.alternatives, ["base", "ethereum"]);
  }
});

test("a token only on Base resolves there, and the reason is the policy position", () => {
  const result = resolvePreferred(assets, "ONLYBASE");
  assert.equal(result.status === "found" ? result.chain : "", "base");
  assert.match(result.status === "found" ? result.reason : "", /position 2/);
});

test("a token outside the policy still resolves, and says so", () => {
  const assetsWithSui = parseBackpackAssets([{ symbol: "SUITOKEN", tokens: [{ blockchain: "Sui", contractAddress: "0xsui" }] }]).assets;
  const result = resolvePreferred(assetsWithSui, "SUITOKEN");
  assert.equal(result.status === "found" ? result.chain : "", "sui");
  assert.match(result.status === "found" ? result.reason : "", /only chain outside the policy/);
});

test("two contracts on the winning chain are ambiguous even though the policy chose it", () => {
  const result = resolvePreferred(assets, "TWO");
  assert.equal(result.status, "ambiguous");
  assert.deepEqual(result.status === "ambiguous" ? result.candidates : [], ["aaa", "bbb"]);
});

test("an empty policy is refused instead of silently ordering nothing", () => {
  assert.throws(() => resolvePreferred(assets, "USDC", []), /at least one chain/);
});

test("a symbol without contracts is missing with a reason", () => {
  const result = resolvePreferred(assets, "NOWHERE");
  assert.equal(result.status, "missing");
  assert.match(result.status === "missing" ? result.reason : "", /no contract addresses/);
});
