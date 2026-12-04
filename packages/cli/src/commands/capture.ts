import { SolanaRpc } from "@bark/solana";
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
    process.stdout.write(JSON.stringify({ parsed, settlements }, bigintReplacer, 2) + String.fromCharCode(10));
    return;
  }
  process.stdout.write(renderTransaction(parsed, settlements) + String.fromCharCode(10));
}

async function commandCapture(args: Args, rpc: SolanaRpc): Promise<void> {
      await runCapture(rpc, args.target, args.json);
      return;
    }

export { commandCapture };
