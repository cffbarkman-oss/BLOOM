import { findAssociatedTokenAddress, findProgramAddress, PublicKey, SPL_TOKEN_PROGRAM } from "@bark/solana";
import { RAYDIUM_DEVNET_PROGRAM_IDS } from "./launchlab-graduation-observe.js";
import { decodeRaydiumCpmmPool } from "./raydium-cpmm.js";
import { quoteRaydiumCpmmExactIn } from "./raydium-cpmm-quote.js";
import type { RaydiumCpmmFeeConfig, RaydiumCpmmQuote, RaydiumCpmmQuoteResult } from "./raydium-cpmm-quote.js";

/**
 * Unsigned Raydium CPMM swap_base_input for devnet: the trade of a token after it graduated from LaunchLab.
 *
 * The output is plain data: a program id, 13 ordered account metas and 24 data bytes. Nothing here signs, reads the
 * network or sends. Bark charges 0 bps, and no account of Bark's is in the instruction.
 *
 * One instruction belongs to one quote of one observed pool:
 *   - The pool bytes must belong to the pool address. The vaults and the observation account they name have to be the
 *     CPMM PDAs of that address. Each vault balance names the vault it was read from.
 *   - The quote is priced again on the observation, and every field must match. Equal mints and an equal AmmConfig prove
 *     nothing: one pair can have several pools. A pool that moved since the quote needs a new quote.
 *   - The minimum out comes from that quote: floor(amountOut x (10,000 - slippageBps) / 10,000), as in
 *     launchlab-bound-quote.ts.
 *   - Both token accounts are the trader's own associated token accounts. The caller cannot name another one.
 *
 * Sources, cited and not copied:
 *   - raydium-io/raydium-docs-v1 (MIT) at 2d040c47b2a5c8117c030102798c9ed9660b7f22, CPMM IDL release 2026-10-30 (see
 *     packages/venues/idl/README.md): the discriminator, arguments, accounts, flags and authority seed;
 *   - raydium-io/raydium-cp-swap (Apache-2.0) at 3d69122790e97cd6aff24e8ba95940793773f58c: the vault and observation
 *     seeds (initialize.rs), the PoolState offsets (pool.rs), the status and open_time check (swap_base_input.rs).
 *
 * Not covered: how old the observation is, whether the token accounts exist or hold the amount, and wrapping or
 * unwrapping SOL. Token-2022 pools are refused, because the quote does not apply their transfer fees.
 */

const PROGRAM = new PublicKey(RAYDIUM_DEVNET_PROGRAM_IDS.cpmm);
const AUTHORITY = findProgramAddress(["vault_and_lp_mint_auth_seed"], PROGRAM).address;
/** swap_base_input.discriminator, 8fbe5adac41e33de. */
const SWAP_BASE_INPUT = [143, 190, 90, 218, 196, 30, 51, 222] as const;
const U64_MAX = 0xffff_ffff_ffff_ffffn;
const BPS = 10_000n;

/** Byte offsets of the PoolState fields that decodeRaydiumCpmmPool does not expose. */
const OFFSET = {
  token0Program: 232, token1Program: 264, observationKey: 296,
  protocolFeesToken0: 341, protocolFeesToken1: 349, fundFeesToken0: 357, fundFeesToken1: 365, openTime: 373,
} as const;

/** PoolState.status has three known bits; bit 2 disables swaps. */
const KNOWN_STATUS_BITS = 7, SWAP_DISABLED = 4;
/** A time above this is not in seconds. In milliseconds, every pool would look open. */
const MAX_UNIX_SECONDS = 100_000_000_000;

function row<Role extends string>(role: Role, signer: boolean, writable: boolean) {
  return Object.freeze({ role, signer, writable });
}

/** The 13 accounts of swap_base_input with their IDL flags, in order. */
export const RAYDIUM_CPMM_SWAP_ACCOUNT_ROLES = Object.freeze([
  row("payer", true, false),
  row("authority", false, false),
  row("amm_config", false, false),
  row("pool_state", false, true),
  row("input_token_account", false, true),
  row("output_token_account", false, true),
  row("input_vault", false, true),
  row("output_vault", false, true),
  row("input_token_program", false, false),
  row("output_token_program", false, false),
  row("input_token_mint", false, false),
  row("output_token_mint", false, false),
  row("observation_state", false, true),
] as const);

export type RaydiumCpmmSwapRoleName = (typeof RAYDIUM_CPMM_SWAP_ACCOUNT_ROLES)[number]["role"];

/** An SPL token balance, with the account it was read from. */
export interface RaydiumCpmmObservedVault {
  address: string;
  amount: bigint;
}

/** One CPMM pool as the caller read it. Take every field from the same read: the quote has to match all of them. */
export interface RaydiumCpmmObservedPool {
  /** The PoolState account. */
  address: string;
  /** The program that owns it, as read. Only the devnet CPMM program is accepted. */
  owner: string;
  /** The account's 637 bytes. */
  data: Uint8Array;
  /** The pool's two vaults. Swapped vaults would give a wrong minimum out, so a balance of another account is refused. */
  vaults: { token0: RaydiumCpmmObservedVault; token1: RaydiumCpmmObservedVault };
  /** The rates of the pool's AmmConfig account. Null when it could not be read, which is refused. */
  feeConfig: RaydiumCpmmFeeConfig | null;
  /** The cluster's Unix time in seconds at the read, never this machine's clock. Decides whether the pool is open. */
  blockTime: number;
}

export interface RaydiumCpmmSwapIxRequest {
  pool: RaydiumCpmmObservedPool;
  /** What quoteRaydiumCpmmExactIn returned for this observation. */
  quote: RaydiumCpmmQuoteResult;
  /** The wallet that signs, pays the input and receives the output. */
  trader: string;
  /** A bigint from 0 to 10,000. */
  slippageBps: bigint;
}

export type RaydiumCpmmSwapIxErrorCode =
  /** The request is not plain data, or a part of it is missing. */
  | "invalid-request"
  /** The pool's owner is not the devnet CPMM program. Mainnet and every other program are refused. */
  | "wrong-program"
  | "invalid-slippage"
  /** quoteRaydiumCpmmExactIn refused, so there is nothing to trade on. */
  | "no-quote"
  /** The quote's amountIn or amountOut is not a bigint from 1 to 2^64 - 1. */
  | "invalid-amount"
  | "invalid-address"
  | "invalid-pool"
  | "unknown-pool-status"
  | "swap-disabled"
  /** A mint of the pool is not an SPL Token mint. */
  | "unqualified-token-program"
  | "invalid-block-time"
  /** The cluster time of the read is before the pool's open_time. */
  | "not-open"
  /** The pool bytes do not belong to the pool address. */
  | "pool-mismatch"
  /** A vault balance was not read from the pool's own vault for that token. */
  | "vault-mismatch"
  /** The quote is not the one this observed pool gives: another pool, an older state, exact-out or a changed field. */
  | "quote-mismatch"
  /** The minimum out rounds down to 0: the swap would have no slippage bound. */
  | "zero-minimum-out"
  /** One account in two roles, apart from the token program. */
  | "duplicate-account";

/** The one error the builder throws. `code` names the refusal. Messages never repeat a refused address or amount. */
export class RaydiumCpmmSwapIxError extends Error {
  constructor(public readonly code: RaydiumCpmmSwapIxErrorCode, message: string) {
    super(message);
    this.name = "RaydiumCpmmSwapIxError";
  }
}

export interface RaydiumCpmmSwap {
  /** Unsigned, and not yet a transaction. */
  readonly instruction: {
    readonly programId: string;
    /** In RAYDIUM_CPMM_SWAP_ACCOUNT_ROLES order. */
    readonly accounts: readonly { readonly pubkey: string; readonly isSigner: boolean; readonly isWritable: boolean }[];
    /** The discriminator, then amount_in and minimum_amount_out as u64 little-endian. */
    readonly data: Uint8Array;
  };
  /** The least output the instruction accepts, in base units of the quote's outputMint. Show this before consent. */
  readonly minimumAmountOut: bigint;
}

const refusal = (code: RaydiumCpmmSwapIxErrorCode, message: string) => new RaydiumCpmmSwapIxError(code, message);

const isRecord = (value: unknown): boolean => typeof value === "object" && value !== null;

/** One deep copy as plain data. Each of the caller's fields is read here, once. */
function copied(request: RaydiumCpmmSwapIxRequest): RaydiumCpmmSwapIxRequest {
  let copy;
  try {
    copy = structuredClone(request);
  } catch {
    throw refusal("invalid-request", "the request could not be copied as plain data");
  }
  const vaults = copy?.pool?.vaults;
  if (!isRecord(vaults?.token0) || !isRecord(vaults?.token1) || !isRecord(copy.quote)) {
    throw refusal("invalid-request", "the request needs a quote and a pool with both vault balances in it");
  }
  return copy;
}

function addressOf(name: string, value: unknown): PublicKey {
  try {
    if (typeof value === "string") return new PublicKey(value);
  } catch {
    // Refused below, without repeating the value.
  }
  throw refusal("invalid-address", name + " must be a base58 address of 32 bytes");
}

function amountOf(name: string, value: unknown): bigint {
  if (typeof value !== "bigint" || value <= 0n || value > U64_MAX) {
    throw refusal("invalid-amount", "the quote's " + name + " must be a bigint from 1 to 2^64 - 1");
  }
  return value;
}

/** The pool's decoded fields, once its bytes belong to `address` and the program would take a swap. */
function openPool(observed: RaydiumCpmmObservedPool, address: PublicKey) {
  if (!(observed.data instanceof Uint8Array)) throw refusal("invalid-pool", "data must be the PoolState account bytes");
  // A second copy: it starts at offset 0 of its own buffer, and shares no memory with the caller.
  const data = new Uint8Array(observed.data);
  let pool;
  try {
    pool = decodeRaydiumCpmmPool(data);
  } catch (error) {
    throw refusal("invalid-pool", error instanceof Error ? error.message : "data is not a CPMM pool");
  }
  const u64 = (offset: number): bigint => new DataView(data.buffer).getBigUint64(offset, true);
  const holds = (offset: number, key: PublicKey): boolean => key.equals(data.subarray(offset, offset + 32));

  const derived = (...seeds: (string | Uint8Array)[]): PublicKey => findProgramAddress(seeds, PROGRAM).address;
  const isVault = (vault: string, mint: string): boolean =>
    derived("pool_vault", address.toBytes(), new PublicKey(mint).toBytes()).equals(vault);
  const observation = derived("observation", address.toBytes());
  if (!isVault(pool.token0Vault, pool.token0Mint) || !isVault(pool.token1Vault, pool.token1Mint)
    || !holds(OFFSET.observationKey, observation)) {
    throw refusal("pool-mismatch", "a vault or the observation account in the pool bytes is not this address's CPMM PDA");
  }
  const { blockTime, vaults: { token0, token1 } } = observed;
  if (token0.address !== pool.token0Vault || token1.address !== pool.token1Vault) {
    throw refusal("vault-mismatch", "a vault balance was not read from the pool's own vault for that token");
  }
  if (pool.status > KNOWN_STATUS_BITS) throw refusal("unknown-pool-status", "the pool status has an unknown bit set");
  if ((pool.status & SWAP_DISABLED) !== 0) throw refusal("swap-disabled", "the pool status disables swaps");
  if (!holds(OFFSET.token0Program, SPL_TOKEN_PROGRAM) || !holds(OFFSET.token1Program, SPL_TOKEN_PROGRAM)) {
    throw refusal("unqualified-token-program", "only pools with two SPL Token mints are qualified here");
  }
  if (!Number.isSafeInteger(blockTime) || blockTime <= 0 || blockTime > MAX_UNIX_SECONDS) {
    throw refusal("invalid-block-time", "blockTime must be the cluster's Unix time in whole seconds");
  }
  // The program refuses a swap while its clock is below open_time.
  if (u64(OFFSET.openTime) > blockTime) throw refusal("not-open", "the pool was not open yet when it was read");

  const accruedFees = {
    protocolFeesToken0: u64(OFFSET.protocolFeesToken0), protocolFeesToken1: u64(OFFSET.protocolFeesToken1),
    fundFeesToken0: u64(OFFSET.fundFeesToken0), fundFeesToken1: u64(OFFSET.fundFeesToken1),
  };
  return { pool, accruedFees, observation, vaults: { token0: token0.amount, token1: token1.amount } };
}

/** Passes only when every field of `quote` is what the quote module gives for the observed pool. */
function checkQuote(quote: RaydiumCpmmQuote, priced: RaydiumCpmmQuoteResult): void {
  if (!priced.ok) throw refusal("quote-mismatch", "the observed pool gives no such quote: " + priced.error.code);
  const fields = Object.keys(priced.quote) as (keyof RaydiumCpmmQuote)[];
  const different = fields.find(field => quote[field] !== priced.quote[field]);
  if (different !== undefined) throw refusal("quote-mismatch", "the observed pool gives another " + different);
  if (Object.keys(quote).length !== fields.length) throw refusal("quote-mismatch", "the quote has an unknown field");
}

/** swap_base_input: spend exactly the quote's amountIn for at least its amountOut less the slippage. */
export function buildRaydiumCpmmSwapBaseInput(request: RaydiumCpmmSwapIxRequest): RaydiumCpmmSwap {
  const { pool: observed, quote: result, trader, slippageBps } = copied(request);
  if (observed.owner !== RAYDIUM_DEVNET_PROGRAM_IDS.cpmm) {
    throw refusal("wrong-program", "only pools of the devnet CPMM program " + RAYDIUM_DEVNET_PROGRAM_IDS.cpmm + " are accepted");
  }
  if (typeof slippageBps !== "bigint" || slippageBps < 0n || slippageBps > BPS) {
    throw refusal("invalid-slippage", "slippageBps must be a bigint from 0 to 10,000");
  }
  if (result.ok !== true || !isRecord(result.quote)) throw refusal("no-quote", "a swap needs a successful exact-in quote");
  const { quote } = result;
  const amountIn = amountOf("amountIn", quote.amountIn);
  const amountOut = amountOf("amountOut", quote.amountOut);
  const payer = addressOf("trader", trader);
  const address = addressOf("pool.address", observed.address);

  const { pool, accruedFees, observation, vaults } = openPool(observed, address);
  const { inputMint, outputMint } = quote, { feeConfig } = observed;
  checkQuote(quote, quoteRaydiumCpmmExactIn({ pool, feeConfig, vaults, accruedFees, inputMint, amount: amountIn }));
  const minimumAmountOut = (amountOut * (BPS - slippageBps)) / BPS;
  if (minimumAmountOut === 0n) throw refusal("zero-minimum-out", "the minimum out rounds down to 0: lower the slippage");

  const zeroForOne = quote.direction === "zero-for-one";
  const ownAccount = (mint: string): string =>
    findAssociatedTokenAddress(payer, new PublicKey(mint), SPL_TOKEN_PROGRAM).address.toBase58();
  const byRole: Readonly<Record<RaydiumCpmmSwapRoleName, string>> = {
    payer: payer.toBase58(),
    authority: AUTHORITY.toBase58(),
    amm_config: pool.ammConfig,
    pool_state: address.toBase58(),
    input_token_account: ownAccount(inputMint),
    output_token_account: ownAccount(outputMint),
    input_vault: zeroForOne ? pool.token0Vault : pool.token1Vault,
    output_vault: zeroForOne ? pool.token1Vault : pool.token0Vault,
    input_token_program: SPL_TOKEN_PROGRAM.toBase58(),
    output_token_program: SPL_TOKEN_PROGRAM.toBase58(),
    input_token_mint: inputMint,
    output_token_mint: outputMint,
    observation_state: observation.toBase58(),
  };
  const accounts = RAYDIUM_CPMM_SWAP_ACCOUNT_ROLES.map(({ role, signer, writable }) =>
    ({ pubkey: byRole[role], isSigner: signer, isWritable: writable }));
  RAYDIUM_CPMM_SWAP_ACCOUNT_ROLES.forEach(({ role }, at) => {
    if (role !== "output_token_program" && accounts.slice(0, at).some(earlier => earlier.pubkey === byRole[role])) {
      throw refusal("duplicate-account", role + " is an account that another role already uses");
    }
  });

  const data = new Uint8Array(24);
  data.set(SWAP_BASE_INPUT, 0);
  const view = new DataView(data.buffer);
  view.setBigUint64(8, amountIn, true);
  view.setBigUint64(16, minimumAmountOut, true);
  return { instruction: { programId: RAYDIUM_DEVNET_PROGRAM_IDS.cpmm, accounts, data }, minimumAmountOut };
}
