import { portfolio, renderPnlCard, type Fill } from "@bark/pnl";
import { existsSync, writeFileSync } from "node:fs";
import { type Args, fail } from "./shared.js";
import { readFills } from "./fill-input.js";

async function commandPnlcard(args: Args): Promise<void> {
    const walletAt = process.argv.indexOf("--wallet");
    const cardWallet = walletAt >= 0 ? (process.argv[walletAt + 1] ?? "") : "";
    if (cardWallet.length === 0) fail("pnlcard: --wallet is required", 2);
    if (!existsSync(args.target)) fail("pnlcard: no such fills file: " + args.target, 2);
    let fills: Fill[];
    try {
      fills = readFills(args.target);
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
