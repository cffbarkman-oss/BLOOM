import {
  decodeTokenAccount, readProgramAccountData, SPL_TOKEN_PROGRAM, TOKEN_ACCOUNT_MIN_LENGTH,
  type RpcAccountInfo,
} from "@bark/solana";

/*
 * Internal to this package: both Raydium AMM v4 price readers share one vault check. index.ts does not
 * export it.
 */

/** The amount in one pool vault. It must be a plain SPL Token account holding the pool's own mint. */
export function ammVaultAmount(account: RpcAccountInfo | null | undefined, side: "coin" | "pc", vault: string, mint: string): bigint {
  const name = "Raydium AMM v4 " + side + " vault " + vault;
  if (account === null || account === undefined) throw new Error(name + ": no account");
  const token = decodeTokenAccount(vault, readProgramAccountData(account, {
    program: SPL_TOKEN_PROGRAM.toBase58(), name, size: TOKEN_ACCOUNT_MIN_LENGTH,
  }));
  const held = token.mint.toBase58();
  if (held !== mint) throw new Error(name + ": holds mint " + held + ", but the pool names " + mint);
  return token.amount;
}
