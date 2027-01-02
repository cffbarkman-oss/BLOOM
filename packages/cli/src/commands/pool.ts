import { SolanaRpc, readProgramAccountData, decodeTokenAccount, isTokenProgram, TOKEN_2022_PROGRAM,
  TOKEN_ACCOUNT_MIN_LENGTH, quoteDenomination, type RpcAccountInfo, type PublicKey } from "@bark/solana";
import { decodePool, DISCRIMINATORS, PUMPSWAP_PROGRAM_ID, POOL_DECODED_LENGTH } from "@bark/pumpswap";
import { renderPool } from "../pool.js";
import { type Args, fail, flagLine, layoutFlag, readNetwork, serializeJson } from "./shared.js";

function readPoolVault(address: PublicKey, account: RpcAccountInfo, mint: PublicKey) {
  if (!isTokenProgram(account.owner)) throw new Error("pool vault: expected a token program account");
  const token2022 = TOKEN_2022_PROGRAM.equals(account.owner);
  const data = readProgramAccountData(account, {
    program: account.owner,
    name: "pool vault",
    size: length => length === TOKEN_ACCOUNT_MIN_LENGTH ||
      (token2022 && length > TOKEN_ACCOUNT_MIN_LENGTH && length !== 355),
  });
  // An extended account must have Token-2022 Account type, not Mint, and both
  // base/extended layouts must have an initialized or frozen state.
  if ((data.length > TOKEN_ACCOUNT_MIN_LENGTH && data[TOKEN_ACCOUNT_MIN_LENGTH] !== 2) ||
      (data[108] !== 1 && data[108] !== 2)) {
    throw new Error("pool vault: unsupported token account data");
  }
  const token = decodeTokenAccount(address, data);
  if (!token.mint.equals(mint)) throw new Error("pool vault: token mint mismatch");
  return token;
}

async function runPool(rpc: SolanaRpc, target: string, json: boolean, rpcUrl: string): Promise<void> {
  const poolAccount = await rpc.getAccountInfo(target);
  if (poolAccount === null) {
    fail("no account at " + target, 1);
  }
  // On the mainnet path the decoder refuses an unknown layout, before the vaults are read or anything is priced.
  const pool = decodePool(target, readProgramAccountData(poolAccount, {
    program: PUMPSWAP_PROGRAM_ID.toBase58(), name: "PumpSwap pool",
    discriminator: DISCRIMINATORS.pool, size: length => length >= POOL_DECODED_LENGTH,
  }), { network: readNetwork(rpcUrl, rpc.host) });
  const flag = layoutFlag(pool.layout);

  const [baseAccount, quoteAccount] = await Promise.all([
    rpc.getAccountInfo(pool.poolBaseTokenAccount.toBase58()),
    rpc.getAccountInfo(pool.poolQuoteTokenAccount.toBase58()),
  ]);
  if (baseAccount === null || quoteAccount === null) {
    fail("pool token accounts are missing", 1);
  }
  const base = readPoolVault(pool.poolBaseTokenAccount, baseAccount, pool.baseMint);
  const quote = readPoolVault(pool.poolQuoteTokenAccount, quoteAccount, pool.quoteMint);

  const reserves = {
    base: base.amount,
    quote: quote.amount,
    virtualQuote: pool.virtualQuoteReserves,
  };

  if (json) {
    process.stdout.write(serializeJson({
      pool: pool.address.toBase58(),
      // A known pool's report names no layout, so the layout is added together with the warning.
      ...(flag.warning === undefined ? {} : { layout: pool.layout, ...flag }),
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
  const units = { base: quoteDenomination(pool.baseMint.toBase58()), quote: quoteDenomination(pool.quoteMint.toBase58()) };
  process.stdout.write(flagLine(flag) + renderPool(pool, reserves, units) + String.fromCharCode(10));
}

async function commandPool(args: Args, rpc: SolanaRpc): Promise<void> {
      await runPool(rpc, args.target, args.json, args.rpcUrl);
      return;
    }

export { commandPool };
