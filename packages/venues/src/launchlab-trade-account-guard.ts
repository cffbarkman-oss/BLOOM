import { findAssociatedTokenAddress, findProgramAddress, PublicKey, SPL_TOKEN_PROGRAM } from "@bark/solana";
import { LAUNCHLAB_DEVNET_PROGRAM_ID, LAUNCHLAB_TRADE_SEEDS } from "./launchlab-trade-ix.js";
import type { LaunchLabTradeIxErrorCode, LaunchLabTradeIxRequest } from "./launchlab-trade-ix.js";
import { decodeRaydiumLaunchPool } from "./raydium-launchlab.js";

/**
 * Checks that both user token accounts of a LaunchLab trade are the payer's own associated token accounts.
 *
 * Why: buildLaunchLabBuyExactIn and buildLaunchLabSellExactIn take userBaseToken and userQuoteToken from the caller.
 * They check the form of both, not whose they are. With another person's account in either place, the payer signs
 * and that person can receive the bought tokens or the sale's SOL. This check refuses such a request.
 *
 * It is pure: no network, no clock, no signing and no send. It adds no fee, and Bark's fee stays 0 bps. No builder or
 * signer calls it yet; queue item b69-l2-d01-launchlab-trade-accounts-bound wires it into the builder.
 *
 * How the two addresses are found:
 *   - Both mints are read from the PoolState bytes. The pool address must be the LaunchLab "pool" PDA of those mints
 *     (LAUNCHLAB_TRADE_SEEDS.pool_state). So another pool's bytes cannot swap in other mints.
 *   - Each account is the Associated Token Account PDA of (payer, SPL Token, mint). Only token_program_flag 0 passes,
 *     as in the builder: a Token-2022 mint has another associated address and is unqualified here.
 *   - A buy and a sell use the same two accounts, so there is one check for both.
 *
 * Refused on purpose (fail closed): every other account, even one the payer owns. Temporary wrapped SOL accounts
 * are refused too, whether made from a fresh key or with createAccountWithSeed: the address does not show the owner.
 *
 * What a pass does not say. It compares addresses and nothing else, so it is not an approval to trade:
 *   - The account may not exist yet. Its balance is not read either.
 *   - SPL Token lets an owner hand an associated account to someone else (SetAuthority, AccountOwner), and the address
 *     stays the same. Only a fresh read of the account shows its present owner.
 *   - The curve may be closed. The builder still checks the pool's status, vaults, authority and amounts.
 *
 * Evidence: the recorded devnet buy and sell in test/fixtures/launchlab-devnet-layout-535460444.json both used the
 * payer's associated accounts, and both pass. Devnet only; this qualifies nothing for mainnet.
 *
 * Nothing imported from launchlab-trade-ix.ts is read while this module loads. The builder can therefore import this
 * module later, although the two files then import each other.
 */

/**
 * PoolState.token_program_flag, the byte launchlab-trade-ix.ts reads too. Bit 0 marks a Token-2022 base mint, and
 * bit 1 a Token-2022 quote mint.
 */
const TOKEN_PROGRAM_FLAG_OFFSET = 365;

/** The builder's request without its amounts. A whole LaunchLabTradeIxRequest is accepted as it is. */
export type LaunchLabTradeAccountRequest =
  Pick<LaunchLabTradeIxRequest, "programId" | "payer" | "pool" | "poolData" | "userBaseToken" | "userQuoteToken">;

/** The two accounts under check, by their LAUNCHLAB_TRADE_ACCOUNT_ROLES names. */
export type LaunchLabTradeUserRole = "user_base_token" | "user_quote_token";

/** The builder's own codes keep their meaning here. user-account-mismatch is the one this check adds. */
export type LaunchLabTradeAccountErrorCode =
  | Extract<LaunchLabTradeIxErrorCode,
    "invalid-request" | "wrong-program" | "invalid-address" | "invalid-pool" | "unqualified-token-program" | "pool-mismatch">
  /** userBaseToken or userQuoteToken is not the payer's associated token account for that mint. */
  | "user-account-mismatch";

export interface LaunchLabTradeAccountError {
  readonly code: LaunchLabTradeAccountErrorCode;
  /** Names the problem. It never repeats a refused value. */
  readonly message: string;
  /** For user-account-mismatch: which accounts are not the payer's, in instruction order. Otherwise empty. */
  readonly mismatched: readonly LaunchLabTradeUserRole[];
}

/** The addresses that were compared, in base58. */
export interface LaunchLabCheckedTradeAccounts {
  readonly payer: string;
  readonly pool: string;
  readonly baseMint: string;
  readonly quoteMint: string;
  readonly userBaseToken: string;
  readonly userQuoteToken: string;
}

/** On success, build the instruction from `accounts`: the request object may have changed since it was read. */
export type LaunchLabTradeAccountCheck =
  | { readonly ok: true; readonly accounts: LaunchLabCheckedTradeAccounts }
  | { readonly ok: false; readonly error: LaunchLabTradeAccountError };

function refuse(
  code: LaunchLabTradeAccountErrorCode, message: string, mismatched: readonly LaunchLabTradeUserRole[] = [],
): LaunchLabTradeAccountCheck {
  return Object.freeze({ ok: false, error: Object.freeze({ code, message, mismatched: Object.freeze([...mismatched]) }) });
}

/** The key of a base58 string of 32 bytes, or null. */
function addressOf(value: unknown): PublicKey | null {
  if (typeof value !== "string") return null;
  try {
    return new PublicKey(value);
  } catch {
    return null;
  }
}

/**
 * The two mints and the token program flag, or null when the bytes are no LaunchLab pool. The bytes are copied
 * once, from the array's own memory. A subclass with its own length, iterator or slice cannot change what is read.
 */
function poolMints(data: unknown): { baseMint: PublicKey; quoteMint: PublicKey; flag: number } | null {
  if (!ArrayBuffer.isView(data) || !(data instanceof Uint8Array)) return null;
  try {
    const bytes = new Uint8Array(data);
    const pool = decodeRaydiumLaunchPool(bytes);
    return { baseMint: new PublicKey(pool.baseMint), quoteMint: new PublicKey(pool.quoteMint), flag: bytes[TOKEN_PROGRAM_FLAG_OFFSET] };
  } catch {
    return null;
  }
}

/**
 * Passes only when userBaseToken and userQuoteToken are the payer's associated token accounts for the pool's base and
 * quote mints. Anything it cannot establish is a refusal. Each request field is read once.
 */
export function checkLaunchLabTradeAccounts(request: LaunchLabTradeAccountRequest): LaunchLabTradeAccountCheck {
  if (request === null || typeof request !== "object") return refuse("invalid-request", "the request must be an object");
  const { programId, payer, pool, poolData, userBaseToken, userQuoteToken } = request;
  if (programId !== LAUNCHLAB_DEVNET_PROGRAM_ID) {
    return refuse("wrong-program", "only the devnet LaunchLab program " + LAUNCHLAB_DEVNET_PROGRAM_ID + " is accepted");
  }

  const wallet = addressOf(payer);
  const poolAddress = addressOf(pool);
  const userBase = addressOf(userBaseToken);
  const userQuote = addressOf(userQuoteToken);
  if (wallet === null || poolAddress === null || userBase === null || userQuote === null) {
    return refuse("invalid-address", "payer, pool, userBaseToken and userQuoteToken must each be a base58 address of 32 bytes");
  }

  const mints = poolMints(poolData);
  if (mints === null) return refuse("invalid-pool", "poolData is not a 429-byte LaunchLab PoolState account");
  const { baseMint, quoteMint, flag } = mints;
  if (flag !== 0) {
    return refuse("unqualified-token-program",
      "token_program_flag " + String(flag) + ": only 0 (SPL Token for both mints) is qualified");
  }
  // One mint on both sides would make both user accounts the same address.
  if (baseMint.equals(quoteMint)) return refuse("invalid-pool", "the pool names one mint as both base and quote");
  // Seeds in the order LAUNCHLAB_TRADE_SEEDS.pool_state cites: prefix, base mint, quote mint.
  const poolSeeds = [LAUNCHLAB_TRADE_SEEDS.pool_state.prefix, baseMint.toBytes(), quoteMint.toBytes()];
  if (!findProgramAddress(poolSeeds, new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID)).address.equals(poolAddress)) {
    return refuse("pool-mismatch", "the pool address is not the LaunchLab pool PDA of the pool's own mints");
  }

  const mismatched: LaunchLabTradeUserRole[] = [];
  if (!findAssociatedTokenAddress(wallet, baseMint, SPL_TOKEN_PROGRAM).address.equals(userBase)) mismatched.push("user_base_token");
  if (!findAssociatedTokenAddress(wallet, quoteMint, SPL_TOKEN_PROGRAM).address.equals(userQuote)) mismatched.push("user_quote_token");
  if (mismatched.length > 0) {
    return refuse("user-account-mismatch",
      mismatched.join(" and ") + ": not the payer's associated token account for the pool's mint", mismatched);
  }
  return Object.freeze({
    ok: true,
    accounts: Object.freeze({
      payer: wallet.toBase58(),
      pool: poolAddress.toBase58(),
      baseMint: baseMint.toBase58(),
      quoteMint: quoteMint.toBase58(),
      userBaseToken: userBase.toBase58(),
      userQuoteToken: userQuote.toBase58(),
    }),
  });
}
