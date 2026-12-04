import { walletLeaderboard, type Fill } from "@bark/pnl";
import { existsSync } from "node:fs";
import { type Args, fail } from "./shared.js";
import { readFills } from "./fill-input.js";

async function commandLeaderboard(args: Args): Promise<void> {
    const topAt = process.argv.indexOf("--top");
    const top = topAt >= 0 ? Number(process.argv[topAt + 1] ?? "10") : 10;
    if (!Number.isInteger(top) || top < 0) fail("leaderboard: --top must be a non-negative integer", 2);
    if (!existsSync(args.target)) fail("leaderboard: no such fills file: " + args.target, 2);
    let fills: Fill[];
    try {
      fills = readFills(args.target);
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
