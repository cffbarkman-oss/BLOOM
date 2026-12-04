import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSnapshotAmount, parseHolderConfig } from "../src/chart-page.js";
import { holderShareReport, holderShares, type HolderSource } from "../src/holders-data.js";

const fixture = {
  synthetic: true,
  nondecimal: ["", " ", " 1", "1\n", "0x10", "+1", "01", "1e3", "-0", "-1", -0, -1],
  owner: "A".repeat(32),
};

test("AUD-133: holder fixture amounts require canonical nonnegative decimal units", () => {
  for (const amount of fixture.nondecimal) {
    assert.throws(() => parseSnapshotAmount(amount), /integer string or a safe integer/);
    assert.equal(parseHolderConfig({ supply: "100", holders: [{ owner: fixture.owner, amount }] }).config, null);
  }
  assert.equal(parseSnapshotAmount("0"), 0n);
  assert.equal(parseSnapshotAmount("9007199254740993"), 9007199254740993n);
});

test("AUD-132/133: RPC holder reader validates amount and precision before an empty response", async () => {
  const makeSource = (amount: string, decimals: number, rows: Array<{ address: string; amount: string }>): HolderSource => ({
    getTokenSupply: async () => ({ amount, decimals }),
    getTokenLargestAccounts: async () => rows,
    getMultipleAccounts: async () => { throw new Error("unexpected metadata read"); },
  });
  for (const decimals of [-1, 0.5, 256, NaN]) {
    await assert.rejects(holderShares(makeSource("100", decimals, []), "mint"), /decimals/);
  }
  await assert.rejects(holderShares(makeSource("100", 6, [{ address: "a", amount: "-1" }]), "mint"), /integer string or a safe integer/);
  await assert.rejects(holderShares(makeSource("0x100", 6, []), "mint"), /integer string or a safe integer/);
  await assert.rejects(holderShares(makeSource("100", 6, [{ address: "a", amount: "100" }, { address: "b", amount: "1" }]), "mint"), /holder balances exceed total supply/);
  await assert.rejects(holderShares(makeSource("100", 6, [{ address: "a", amount: "10" }, { address: "a", amount: "10" }]), "mint"), /duplicate token account/);
  const empty = await holderShareReport(makeSource("100", 6, []), "mint");
  assert.deepEqual(empty, { facts: [], identity: "owner", coverage: "largest-accounts-only",
    observationContext: "unknown", totalSupply: 100n, decimals: 6, listedSupply: 0n, observedSupply: 0n, largestRows: 0, resolvedAccounts: 0 });
});

test("AUD-132/133: RPC-derived alert proposal output retains measured holder coverage and context", async (t) => {
  const { commandAlerts } = await import("../src/commands/alerts.js");
  const { SolanaRpc } = await import("@bark/solana");
  t.mock.method(SolanaRpc.prototype, "getTokenSupply", async () => ({ amount: "9007199254740993", decimals: 6 }));
  t.mock.method(SolanaRpc.prototype, "getTokenLargestAccounts", async () => []);
  t.mock.method(SolanaRpc.prototype, "getMultipleAccounts", async () => { throw new Error("unexpected metadata query"); });
  const argv = process.argv;
  const mint = "11111111111111111111111111111111";
  process.argv = [argv[0]!, argv[1]!, "alerts", "from", mint, "--rpc", "http://example.invalid"];
  let stdout = "";
  const capture = t.mock.method(process.stdout, "write", (chunk: string) => { stdout += chunk; return true; });
  try {
    await commandAlerts({ command: "alerts", target: "from", extra: [], rpcUrl: "http://example.invalid",
      json: true, seconds: 0, taker: "", watchSeconds: 0, outPath: "" });
    const output = JSON.parse(stdout);
    assert.equal(output.proposals.length, 1);
    assert.deepEqual(output.holderObservation, {
      source: "rpc", identity: "owner", coverage: "largest-accounts-only", observationContext: "unknown",
      totalSupply: "9007199254740993", listedSupply: "0", observedSupply: "0", largestRows: 0, resolvedAccounts: 0,
      decimals: 6,
    });
  } finally {
    capture.mock.restore();
    process.argv = argv;
  }
});
