import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBackpackAssets, chainSlug, resolveToken } from "../src/backpack.js";
import { VenueUnavailableError } from "../src/types.js";

const PAYLOAD = [
  { symbol: "SOL", displayName: "Solana", coingeckoId: "solana", tokens: [{ blockchain: "Solana", contractAddress: "So11111111111111111111111111111111111111112" }] },
  { symbol: "SOL", displayName: "Wrapped SOL (Ethereum)", coingeckoId: "wrapped-solana", tokens: [{ blockchain: "Ethereum", contractAddress: "0xd31a59c85ae9d8edefec411d448f90841571b89c" }] },
  { symbol: "USDC", displayName: "USD Coin", coingeckoId: "usd-coin", tokens: [{ blockchain: "Bsc", contractAddress: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d" }, { blockchain: "Solana", contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" }] },
  { symbol: "TWO", displayName: "Two contracts on one chain", tokens: [{ blockchain: "Solana", contractAddress: "aaa" }, { blockchain: "Solana", contractAddress: "bbb" }] },
];

test("chain labels are normalised through a table, not by case folding alone", () => {
  assert.equal(chainSlug("Solana"), "solana");
  assert.equal(chainSlug("Bsc"), "bsc");
  assert.equal(chainSlug("0G"), "0g");
  assert.equal(chainSlug("SomeNewChain"), "somenewchain");
});

test("the registry parses and counts unusable entries", () => {
  const parsed = parseBackpackAssets([...PAYLOAD, { displayName: "no symbol" }, null]);
  assert.equal(parsed.assets.length, 4);
  assert.equal(parsed.skipped, 2);
});

test("a symbol resolves to the contract on the requested chain, not the first one seen", () => {
  const { assets } = parseBackpackAssets(PAYLOAD);
  const solana = resolveToken(assets, "sol", "solana");
  assert.equal(solana.status, "found");
  assert.equal(solana.status === "found" ? solana.contractAddress.slice(0, 4) : "", "So11");
  const ethereum = resolveToken(assets, "SOL", "Ethereum");
  assert.equal(ethereum.status === "found" ? ethereum.chain : "", "ethereum");
});

test("a symbol on the wrong chain is missing for a stated reason, not a guess", () => {
  const { assets } = parseBackpackAssets(PAYLOAD);
  const result = resolveToken(assets, "USDC", "Base");
  assert.equal(result.status, "missing");
  assert.match(result.status === "missing" ? result.reason : "", /not on that chain/);
});

test("two contracts on one chain are reported as ambiguous rather than picked", () => {
  const { assets } = parseBackpackAssets(PAYLOAD);
  const result = resolveToken(assets, "TWO", "solana");
  assert.equal(result.status, "ambiguous");
  assert.deepEqual(result.status === "ambiguous" ? result.candidates : [], ["aaa", "bbb"]);
});

test("a non-array payload is refused", () => {
  assert.throws(() => parseBackpackAssets({ error: "nope" }), VenueUnavailableError);
});
