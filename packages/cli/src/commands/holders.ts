import { SolanaRpc } from "@bark/solana";
import { fetchFullHolders, type FullHolderSet } from "@bark/market-intel";
import { analyseConcentration, buildHolderSnapshot } from "@bark/market-intel";
import { parseHolderSupply, parseLargestHolderRows } from "../holders-data.js";
import { renderHolders, type HolderCoverage } from "../holders.js";
import { existsSync, readFileSync } from "node:fs";
import { type Args, fail } from "./shared.js";

async function runHolders(rpc: SolanaRpc, mint: string, json: boolean, fixturePath = "", full = false): Promise<void> {
  let supply: ReturnType<typeof parseHolderSupply>;
  let largest: ReturnType<typeof parseLargestHolderRows>;
  let fullSet: FullHolderSet | null = null;
  if (fixturePath.length > 0) {
    if (!existsSync(fixturePath)) fail("holders: no such fixture: " + fixturePath, 2);
    try {
      const fixture: unknown = JSON.parse(readFileSync(fixturePath, "utf8"));
      if (typeof fixture !== "object" || fixture === null || Array.isArray(fixture) ||
          !("supply" in fixture) || !("largest" in fixture)) {
        fail("holders: fixture needs supply and a largest array", 2);
      }
      supply = parseHolderSupply(fixture.supply);
      largest = parseLargestHolderRows(fixture.largest);
    } catch (error) {
      fail("holders: could not read fixture: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  } else {
    const live = await rpc.getTokenSupply(mint);
    if (live === null) fail("no token supply for " + mint, 1);
    supply = parseHolderSupply(live);
    if (full) {
      fullSet = await fetchFullHolders(rpc, mint, supply.amount);
      largest = fullSet.holders.map((holder) => ({ address: holder.owner, amount: holder.amount }));
    } else {
      largest = parseLargestHolderRows(await rpc.getTokenLargestAccounts(mint));
    }
  }
  const totalSupply = supply.amount;
  // A completed scan must have validated every account row and reconciled
  // observed balances to the separate supply read. Coverage does not imply
  // that those RPC observations describe the same slot.
  const complete = fullSet !== null &&
    fullSet.accountsDecoded === fullSet.accountsScanned &&
    fullSet.observedSupply === totalSupply;
  const snapshot = buildHolderSnapshot(
    largest.map((account) => ({ address: account.address, amount: account.amount,
      ...(fullSet === null ? {} : { owner: account.address }) })),
    { truncated: !complete, totalSupply },
  );
  const report = analyseConcentration(snapshot.balances, totalSupply);
  const observation: HolderCoverage = {
    fullRequested: full,
    coverage: complete ? "complete" : "partial",
    source: fixturePath.length > 0 ? "fixture" : fullSet === null ? "largest-accounts" : "full-scan",
    identity: fullSet === null ? "token-account" : "owner",
    observationContext: "unknown",
    covered: fullSet === null ? snapshot.coveredAccounts : fullSet.accountsDecoded ?? null,
    accountsScanned: fullSet?.accountsScanned ?? null,
    accountsDecoded: fullSet?.accountsDecoded ?? null,
    skipped: fullSet?.skipped ?? null,
    ownerCount: fullSet === null ? null : report.holderCount,
  };

  if (json) {
    process.stdout.write(
      JSON.stringify(
        {
          mint,
          decimals: supply.decimals,
          totalSupply: totalSupply.toString(),
          observedSupply: snapshot.observedSupply.toString(),
          ...observation,
          truncated: snapshot.truncated,
          topShares: report.topShares,
          hhi: report.hhi,
          gini: report.gini,
          effectiveHolders: report.effectiveHolders,
          full: complete,
        },
        null,
        2,
      ) + String.fromCharCode(10),
    );
    return;
  }
  process.stdout.write(renderHolders(mint, snapshot, report, supply.decimals, observation) + String.fromCharCode(10));
}

async function commandHolders(args: Args, rpc: SolanaRpc): Promise<void> {
      const fixtureAt = process.argv.indexOf("--fixture");
    await runHolders(rpc, args.target, args.json, fixtureAt >= 0 ? (process.argv[fixtureAt + 1] ?? "") : "", process.argv.includes("--full"));
      return;
    }

export { commandHolders };
