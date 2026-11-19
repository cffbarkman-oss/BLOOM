import assert from "node:assert/strict";
import { test } from "node:test";
import { holderShares, type HolderSource } from "../src/holders-data.js";

const source = (supply: string, accounts: Array<{ address: string; amount: string }>): HolderSource => ({
  getTokenSupply: async () => ({ amount: supply, decimals: 6 }),
  getTokenLargestAccounts: async () => accounts,
});

test("shares are basis points of supply, rounded down", async () => {
  const facts = await holderShares(source("1000000", [{ address: "A", amount: "250000" }, { address: "B", amount: "9999" }]), "MINT");
  assert.equal(facts[0]?.shareBps, 2500);
  assert.equal(facts[1]?.shareBps, 99, "9999/1000000 is 0.9999%, floored to 99 bps");
});

test("zero-balance accounts are not holders", async () => {
  const facts = await holderShares(source("1000", [{ address: "A", amount: "0" }, { address: "B", amount: "1000" }]), "MINT");
  assert.equal(facts.length, 1);
  assert.equal(facts[0]?.shareBps, 10000);
});

test("a missing supply throws rather than returning an empty list", async () => {
  await assert.rejects(holderShares({ getTokenSupply: async () => null, getTokenLargestAccounts: async () => [] }, "MINT"), /no token supply/);
});

test("a zero supply is refused instead of dividing by it", async () => {
  await assert.rejects(holderShares(source("0", []), "MINT"), /supply is zero/);
});

test("holders are sorted by share", async () => {
  const facts = await holderShares(source("100", [{ address: "A", amount: "10" }, { address: "B", amount: "50" }]), "MINT");
  assert.equal(facts[0]?.address, "B");
});
