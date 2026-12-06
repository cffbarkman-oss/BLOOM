import { SolanaRpc, decodeAccountData, decodeTokenAccount, quoteDenomination } from "@bark/solana";
import { decodePool } from "@bark/pumpswap";
import { renderPool } from "../pool.js";
import { type Args, fail, serializeJson } from "./shared.js";

async function runPool(rpc: SolanaRpc, target: string, json: boolean): Promise<void> {
  const poolAccount = await rpc.getAccountInfo(target);
  if (poolAccount === null) {
    fail("no account at " + target, 1);
  }
  const pool = decodePool(target, decodeAccountData(poolAccount));

  const [baseAccount, quoteAccount] = await Promise.all([
    rpc.getAccountInfo(pool.poolBaseTokenAccount.toBase58()),
    rpc.getAccountInfo(pool.poolQuoteTokenAccount.toBase58()),
  ]);
  if (baseAccount === null || quoteAccount === null) {
    fail("pool token accounts are missing", 1);
  }
  const base = decodeTokenAccount(pool.poolBaseTokenAccount.toBase58(), decodeAccountData(baseAccount));
  const quote = decodeTokenAccount(pool.poolQuoteTokenAccount.toBase58(), decodeAccountData(quoteAccount));

  const reserves = {
    base: base.amount,
    quote: quote.amount,
    virtualQuote: pool.virtualQuoteReserves,
  };

  if (json) {
    process.stdout.write(serializeJson({
      pool: pool.address.toBase58(),
      baseMint: pool.baseMint.toBase58(),
      quoteMint: pool.quoteMint.toBase58(),
      baseReserves: reserves.base,
      quoteReserves: reserves.quote,
      virtualQuoteReserves: reserves.virtualQuote,
      lpSupply: pool.lpSupply,
      baseDecimals: quoteDenomination(pool.baseMint.toBase58()).decimals,
      quoteDecimals: quoteDenomination(pool.quoteMint.toBase58()).decimals,
      lpMint: pool.lpMint.toBase58(),
      lpDecimals: quoteDenomination(pool.lpMint.toBase58()).decimals,
    }));
    return;
  }
  process.stdout.write(renderPool(pool, reserves, { baseDecimals: 6, quoteDecimals: 9 }) + String.fromCharCode(10));
}

async function commandPool(args: Args, rpc: SolanaRpc): Promise<void> {
      await runPool(rpc, args.target, args.json);
      return;
    }

export { commandPool };
