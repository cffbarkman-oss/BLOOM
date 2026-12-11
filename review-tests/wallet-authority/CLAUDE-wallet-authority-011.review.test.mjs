// CLAUDE-wallet-authority-011: `requireCluster` admits the public Solana testnet when the profile
// is `test` (which is also the default when BARK_FRONTIER_PROFILE is unset). The owner decisions
// authorise devnet and localnet only. No network is used here: the provider is a stub returning the
// well-known public testnet genesis hash.
process.env.BARK_FRONTIER_PROFILE = "test";

import test from "node:test";
import assert from "node:assert/strict";

const { requireCluster } = await import("../../packages/frontier-gates/dist/src/cluster.js");

const TESTNET_GENESIS = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";

test("the public testnet is not an admitted cluster", async () => {
  await assert.rejects(requireCluster({ async getGenesisHash() { return TESTNET_GENESIS; } }, "testnet"),
    { name: "ClusterNotAllowed" });
});
