import { portfolio, renderPnlCard, type Fill } from "@bark/pnl";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type Args, fail } from "./shared.js";

async function commandPnlcard(args: Args): Promise<void> {
    const walletAt = process.argv.indexOf("--wallet");
    const cardWallet = walletAt >= 0 ? (process.argv[walletAt + 1] ?? "") : "";
    if (cardWallet.length === 0) fail("pnlcard: --wallet is required", 2);
    if (!existsSync(args.target)) fail("pnlcard: no such fills file: " + args.target, 2);
    const fills: Fill[] = [];
    try {
      for (const line of readFileSync(args.target, "utf8").split(String.fromCharCode(10))) {
        if (line.trim().length === 0) continue;
        const row = JSON.parse(line) as Omit<Fill, "baseSize" | "quoteSize"> & { baseSize: string; quoteSize: string };
        fills.push({ id: row.id, wallet: row.wallet, mint: row.mint, side: row.side, baseSize: BigInt(row.baseSize), quoteSize: BigInt(row.quoteSize), at: row.at,
          slot: row.slot, transactionIndex: row.transactionIndex, index: row.index, source: row.source, signature: row.signature });
      }
    } catch (error) {
      fail("pnlcard: could not read fills: " + (error instanceof Error ? error.message : String(error)), 2);
    }
    const card = renderPnlCard(portfolio(fills, cardWallet), { unit: "quote units" });
    const outAt = process.argv.indexOf("--out");
    if (outAt >= 0) {
      const out = process.argv[outAt + 1] ?? "";
      if (out.length === 0) fail("pnlcard: --out needs a path", 2);
      writeFileSync(out, card + String.fromCharCode(10));
      process.stdout.write("wrote " + out + String.fromCharCode(10));
      return;
    }
    process.stdout.write(card + String.fromCharCode(10));
    return;
  }

export { commandPnlcard };
