import { walletLeaderboard, type Fill } from "@bark/pnl";
import { existsSync, readFileSync } from "node:fs";
import { type Args, fail } from "./shared.js";

async function commandLeaderboard(args: Args): Promise<void> {
    const topAt = process.argv.indexOf("--top");
    const top = topAt >= 0 ? Number(process.argv[topAt + 1] ?? "10") : 10;
    if (!Number.isInteger(top) || top < 0) fail("leaderboard: --top must be a non-negative integer", 2);
    if (!existsSync(args.target)) fail("leaderboard: no such fills file: " + args.target, 2);
    const fills: Fill[] = [];
    try {
      for (const line of readFileSync(args.target, "utf8").split(String.fromCharCode(10))) {
        if (line.trim().length === 0) continue;
        const row = JSON.parse(line) as Omit<Fill, "baseSize" | "quoteSize"> & { baseSize: string; quoteSize: string };
        fills.push({ id: row.id, wallet: row.wallet, mint: row.mint, side: row.side, baseSize: BigInt(row.baseSize), quoteSize: BigInt(row.quoteSize), at: row.at,
          slot: row.slot, transactionIndex: row.transactionIndex, index: row.index, source: row.source, signature: row.signature });
      }
    } catch (error) {
      fail("leaderboard: could not read fills: " + (error instanceof Error ? error.message : String(error)), 2);
    }
    const ranks = walletLeaderboard(fills, { limit: top });
    if (args.json) {
      process.stdout.write(JSON.stringify({ count: ranks.length, rows: ranks.map((rank) => ({ ...rank, realizedPnl: rank.realizedPnl.toString(), volume: rank.volume.toString() })) }, null, 2) + String.fromCharCode(10));
      return;
    }
    for (const rank of ranks) {
      process.stdout.write(rank.wallet + "  pnl " + rank.realizedPnl.toString() + "  volume " + rank.volume.toString() + "  trades " + rank.trades + (rank.incomplete ? "  INCOMPLETE" : "") + String.fromCharCode(10));
    }
    process.stdout.write("ranked " + ranks.length + " wallets" + String.fromCharCode(10));
    return;
  }

export { commandLeaderboard };
