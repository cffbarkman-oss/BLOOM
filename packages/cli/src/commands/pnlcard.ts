import { portfolio, renderPnlCard } from "@bark/pnl";
import { existsSync, writeFileSync } from "node:fs";
import { type Args, fail } from "./shared.js";
import { readFills } from "./fill-input.js";

async function commandPnlcard(args: Args, argv: readonly string[] = process.argv): Promise<void> {
    const walletAt = argv.indexOf("--wallet");
    const cardWallet = walletAt >= 0 ? (argv[walletAt + 1] ?? "") : "";
    if (cardWallet.length === 0) fail("pnlcard: --wallet is required", 2);
    if (!existsSync(args.target)) fail("pnlcard: no such fills file: " + args.target, 2);
    let input: ReturnType<typeof readFills>;
    try {
      input = readFills(args.target);
    } catch (error) {
      fail("pnlcard: could not read fills: " + (error instanceof Error ? error.message : String(error)), 2);
    }
    const { fills, quote } = input;
    if (quote === null || !fills.some(fill => fill.wallet === cardWallet)) {
      fail("pnlcard: no observed fills for this wallet; quote denomination unavailable", 2);
    }
    const unit = "quote units (" + quote.mint + "; precision " + (quote.decimals ?? "unknown") + ")";
    // This command has no price source, so it passes no prices: held mints stay unvalued, the card
    // shows unrealized PnL as unknown, and the same is said here in words.
    const result = portfolio(fills, cardWallet);
    const card = renderPnlCard(result, { unit });
    if (result.unvalued.length > 0) {
      process.stderr.write("pnlcard: no price source; unrealized PnL is unknown for "
        + result.unvalued.length + " held mint(s)" + String.fromCharCode(10));
    }
    const outAt = argv.indexOf("--out");
    if (outAt >= 0) {
      const out = argv[outAt + 1] ?? "";
      if (out.length === 0) fail("pnlcard: --out needs a path", 2);
      writeFileSync(out, card + String.fromCharCode(10));
      process.stdout.write("wrote " + out + String.fromCharCode(10));
      return;
    }
    process.stdout.write(card + String.fromCharCode(10));
    return;
  }

export { commandPnlcard };
