import { SolanaRpc } from "@bark/solana";
import { fetchFullHolders } from "@bark/market-intel";
import { analyseConcentration, buildHolderSnapshot } from "@bark/market-intel";
import { parseSnapshotAmount } from "../chart-page.js";
import { renderHolders } from "../holders.js";
import { existsSync, readFileSync } from "node:fs";
import { type Args, fail } from "./shared.js";

async function runHolders(rpc: SolanaRpc, mint: string, json: boolean, fixturePath = "", full = false): Promise<void> {
  let supply;
  let largest;
  let accountsScanned = 0;
  if (fixturePath.length > 0) {
    // recorded responses, so the command can be exercised without a node
    if (!existsSync(fixturePath)) fail("holders: no such fixture: " + fixturePath, 2);
    try {
      const fixture: unknown = JSON.parse(readFileSync(fixturePath, "utf8"));
      if (typeof fixture !== "object" || fixture === null ||
          !("supply" in fixture) || typeof fixture.supply !== "object" || fixture.supply === null ||
          !("amount" in fixture.supply) || typeof fixture.supply.amount !== "string" ||
          !("decimals" in fixture.supply) || typeof fixture.supply.decimals !== "number" ||
          !("largest" in fixture) || !Array.isArray(fixture.largest)) {
        fail("holders: fixture needs supply.amount, supply.decimals and a largest array", 2);
      }
      supply = { amount: parseSnapshotAmount(fixture.supply.amount).toString(), decimals: fixture.supply.decimals };
      largest = fixture.largest.map((account: unknown) => {
        if (typeof account !== "object" || account === null ||
            !("address" in account) || typeof account.address !== "string" || !("amount" in account)) {
          fail("holders: fixture largest entries need an address string and an amount", 2);
        }
        return { address: account.address, amount: parseSnapshotAmount(account.amount).toString() };
      });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("holders:")) throw error;
      fail("holders: could not read fixture: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  } else {
    const live = await rpc.getTokenSupply(mint);
    if (live === null) fail("no token supply for " + mint, 1);
    supply = live;
    if (full) {
      const fullSet = await fetchFullHolders(rpc, mint);
      largest = fullSet.holders.map((holder) => ({ address: holder.owner, amount: holder.amount.toString() }));
      accountsScanned = fullSet.accountsScanned;
    } else {
      largest = await rpc.getTokenLargestAccounts(mint);
    }
  }
  const snapshot = buildHolderSnapshot(
    largest.map((account) => ({ address: account.address, amount: BigInt(account.amount) })),
    { truncated: full === true ? false : undefined },
  );
  const report = analyseConcentration(snapshot.balances, BigInt(supply.amount));

  if (json) {
    process.stdout.write(
      JSON.stringify(
        {
          mint,
          decimals: supply.decimals,
          covered: snapshot.coveredAccounts,
          truncated: snapshot.truncated,
          topShares: report.topShares,
          hhi: report.hhi,
          gini: report.gini,
          effectiveHolders: report.effectiveHolders,
          full: full === true,
          accountsScanned,
        },
        null,
        2,
      ) + String.fromCharCode(10),
    );
    return;
  }
  process.stdout.write(renderHolders(mint, snapshot, report, supply.decimals) + String.fromCharCode(10));
}

async function commandHolders(args: Args, rpc: SolanaRpc): Promise<void> {
      const fixtureAt = process.argv.indexOf("--fixture");
    await runHolders(rpc, args.target, args.json, fixtureAt >= 0 ? (process.argv[fixtureAt + 1] ?? "") : "", process.argv.includes("--full"));
      return;
    }

export { commandHolders };
