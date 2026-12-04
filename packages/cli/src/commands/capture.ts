import { SolanaRpc, quoteDenomination } from "@bark/solana";
import { parsePumpTransaction, reconcileTrade } from "@bark/pumpfun";
import { renderTransaction } from "../render.js";
import { type Args, fail, bigintReplacer } from "./shared.js";

async function runCapture(rpc: SolanaRpc, signature: string, json: boolean): Promise<void> {
  const transaction = await rpc.getTransaction(signature);
  if (transaction === null) {
    fail("transaction not found: " + signature, 1);
  }
  const parsed = parsePumpTransaction(transaction);
  const settlements = parsed.trades.map((trade) => reconcileTrade(trade, transaction, parsed));

  if (json) {
    // The decoded trade has mint identities but does not establish arbitrary
    // token precision. Keep raw decimal strings and disclose that uncertainty.
    const trades = parsed.trades.map((trade) => ({
      ...trade,
      tokenDenomination: quoteDenomination(trade.mint.toBase58()),
      quoteDenomination: quoteDenomination(trade.quoteMint?.toBase58()),
    }));
    process.stdout.write(JSON.stringify({ parsed: { ...parsed, trades }, settlements }, bigintReplacer, 2) + String.fromCharCode(10));
    return;
  }
  process.stdout.write(renderTransaction(parsed, settlements) + String.fromCharCode(10));
}

async function commandCapture(args: Args, rpc: SolanaRpc): Promise<void> {
      await runCapture(rpc, args.target, args.json);
      return;
    }

export { commandCapture };
