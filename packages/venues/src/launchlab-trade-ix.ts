import { isProxy } from "node:util/types";
import { findAssociatedTokenAddress, findProgramAddress, PublicKey, SPL_TOKEN_PROGRAM, SYSTEM_PROGRAM } from "@bark/solana";
import type { ProgramAddress } from "@bark/solana";
import type { LaunchLabBoundQuote } from "./launchlab-bound-quote.js";
import { checkLaunchLabTradeAccounts } from "./launchlab-trade-account-guard.js";
import { decodeRaydiumLaunchPool } from "./raydium-launchlab.js";

/**
 * Unsigned Raydium LaunchLab buy_exact_in and sell_exact_in instructions for the devnet rehearsal.
 * They are steps D6 (buy) and D7 (sell) of scripts/frontier/devnet-e2e-rehearsal.mjs.
 *
 * Output is plain data: a program id, 18 account metas in order, and 32 data bytes. Nothing here signs, compiles
 * a message, reads the network or sends. Sending still needs a reviewed message compiler and the reviewed signer.
 *
 * Devnet only. The one accepted program is LAUNCHLAB_DEVNET_PROGRAM_ID. Every other id is refused with
 * LaunchLabTradeIxError, including the mainnet RAYDIUM_LAUNCHLAB_PROGRAM_ID of raydium-launchlab.ts.
 *
 * Sources. Every fact below cites raydium-io/raydium-docs-v1 at LAUNCHLAB_DOCS_COMMIT, the MIT repository pinned in
 * packages/venues/idl/README.md. No SDK code (GPL-3.0) and no program code is used. The IDL files:
 *   - public/idl/launchlab/2026-09-09/raydium_launchpad.json,
 *     SHA-256 94f2405a89d172ef6cf632682076455dba927f9c103ed32178d0b237c643b3bb (also in docs/frontier/DEPENDENCIES.md);
 *   - public/idl/launchlab/2026-12-07/raydium_launchpad.json,
 *     SHA-256 ea68c063a88afb4c2c0685dd801c99473d35d8727dc8faa75bdd83a037d76f7a (reference/idl/launchlab.mdx).
 *
 * Both give the same discriminators and the same argument order: amount_in, minimum_amount_out, share_fee_rate,
 * each one a u64. Both list the same 15 named accounts and flags. Both give the PoolState field order, and the seeds
 * of authority, pool_state and the two pool vaults. The IDL names event_authority without a seed. The trade's fee
 * vaults travel as remaining accounts, which the IDL does not name. Those come from the documentation at the same
 * commit:
 *   - products/launchlab/instructions.mdx: section Buy, accounts row 14 (PDA "__event_authority", added by
 *     #[event_cpi]); sections Trade remaining accounts and Fee-vault addresses;
 *   - reference/changelog/2026-12-07-launchlab-fee-vault-migration.mdx, for the rollout dates.
 *
 * Documentation facts are cited, not copied, under the CC-BY-4.0 terms recorded in packages/venues/idl/NOTICE.
 *
 * Fee vaults. The 2026-12-07 release moved the platform and creator fee vaults over to prefixed seeds. Until the
 * 2026-12-21 upgrade, trades accepted either address. The deployed program (LAUNCHLAB_REVIEWED_DEPLOYMENT)
 * accepts only the prefixed one. A buy or sell that names a legacy vault fails with InvalidInput (6002).
 * This module derives only the prefixed (current) addresses and has no way to build a legacy one.
 *
 * Where each account comes from:
 *   - derived here from cited seeds: authority, pool_state, base_vault, quote_vault, event_authority, both fee vaults;
 *   - read from the PoolState account bytes: global_config, platform_config, both mints, the creator seed;
 *   - from the caller: payer;
 *   - from the caller, but only as the payer's associated token accounts for the two mints: user_base_token and
 *     user_quote_token, checked by launchlab-trade-account-guard.ts;
 *   - fixed: both token programs, LaunchLab itself and the system program.
 *
 * The derived pool_state must equal the pool address the caller read, and the derived vaults must equal the
 * vaults stored in that pool. Otherwise the builder refuses: it never trades on a pool it cannot tie to its seeds.
 *
 * Evidence: the three finalized devnet trades recorded in packages/frontier-solana/test/fixtures/recorded/devnet/,
 * two buy_exact_in and one sell_exact_in. The builders reproduce the data bytes and every recorded account address,
 * with one exception. The third trade, a buy inside a launch transaction, passed legacy fee vaults. The program still
 * accepted those then. Trades from after the upgrade are in launchlab-devnet-layout-535460444.json. Those keep the
 * payer and both user accounts too. The builders reproduce them whole.
 * Devnet program evidence, not a qualification of the mainnet program.
 *
 * Refused on purpose (fail closed):
 *   - share_fee_rate other than 0: Bark takes no referral share, so no share_fee_receiver account is passed and
 *     Bark's fee is 0 bps;
 *   - minimum_amount_out of 0 (no slippage bound), amount_in of 0, and any value that is not a u64 bigint;
 *   - pools that are not funding (status 1 or 2, or an unknown status);
 *   - any token_program_flag but 0: Token-2022 mints are unqualified, as no recorded trade covers them and
 *     launchlab-quote.ts does not apply their transfer fees;
 *   - a user token account that is not the payer's associated token account for that mint (user-account-mismatch).
 *     In another person's account, the bought tokens or the sale's SOL would be theirs. Temporary wrapped SOL accounts
 *     are refused too, because their address does not show whose they are;
 *   - an account in two roles: the base and quote token programs are the only allowed repeat.
 *
 * Consent. isConfirmedLaunchLabTrade compares an instruction with the one rebuilt from the terms the payer confirmed.
 */

/** The devnet LaunchLab program id, from the devnet table of Raydium's program-address list. */
export const LAUNCHLAB_DEVNET_PROGRAM_ID = "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6";

/** The raydium-io/raydium-docs-v1 commit every seed source below is cited at. */
export const LAUNCHLAB_DOCS_COMMIT = "2d040c47b2a5c8117c030102798c9ed9660b7f22";

/**
 * The devnet deployment the LaunchLab layouts were last reviewed against, read on 2026-12-30 at finalized commitment.
 * docs/frontier/devnet-launchlab-layout-review.md holds the evidence. Another slot or hash is an unreviewed program.
 * This is a record, not a check: rehearsal step D0 compares the live program with the approved plan.
 * It qualifies no layout for mainnet and approves nothing.
 */
export const LAUNCHLAB_REVIEWED_DEPLOYMENT = Object.freeze({
  programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
  programDataAddress: "8wUGvU4BkShhads6JsNkyQu5cz8T5sQXSfT4dtG5Qd6a",
  programDataSlot: 535_460_444,
  /** SHA-256 of programdata after its 45-byte header, as the rehearsal script hashes it. */
  executableSha256: "254eca2ed3932f828810c6782f4ce78c24863da7ca26a125b305cf08725d0924",
  /** The official IDL release whose instruction set the deployed program holds. */
  idlRelease: "2026-12-21-2",
  /** SHA-256 of public/idl/launchlab/2026-12-21-2/raydium_launchpad.json at idlDocsCommit. */
  idlSha256: "46c800c254f4f566858ef9c3085ab79021e65446b1d892839af13eea2d6a6fca",
  /** The raydium-io/raydium-docs-v1 commit that IDL was read at. */
  idlDocsCommit: "8d93a0cff56e46b079729c023c9a9ce201c03e15",
});

const PROGRAM = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID);
const U64_MAX = 0xffff_ffff_ffff_ffffn;

/** Account roles of buy_exact_in and sell_exact_in, in instruction order. */
export type LaunchLabTradeRoleName =
  | "payer" | "authority" | "global_config" | "platform_config" | "pool_state" | "user_base_token"
  | "user_quote_token" | "base_vault" | "quote_vault" | "base_token_mint" | "quote_token_mint"
  | "base_token_program" | "quote_token_program" | "event_authority" | "program"
  | "system_program" | "platform_fee_vault" | "creator_fee_vault";

export interface LaunchLabTradeRole {
  readonly role: LaunchLabTradeRoleName;
  readonly signer: boolean;
  readonly writable: boolean;
}

function role(name: LaunchLabTradeRoleName, signer: boolean, writable: boolean): LaunchLabTradeRole {
  return Object.freeze({ role: name, signer, writable });
}

/**
 * The 18 accounts of both trades with their flags. The first 15 are the named IDL accounts, the same for
 * buy_exact_in and sell_exact_in. The last three are the remaining accounts of instructions.mdx, Trade remaining
 * accounts, with share_fee_rate 0: system_program read-only, then both fee vaults writable. This is the order the
 * frontier decoder inspectLaunchSwap (packages/frontier-solana/src/instruction-data.ts) reads for a zero share.
 */
export const LAUNCHLAB_TRADE_ACCOUNT_ROLES: readonly LaunchLabTradeRole[] = Object.freeze([
  role("payer", true, true),
  role("authority", false, false),
  role("global_config", false, false),
  role("platform_config", false, false),
  role("pool_state", false, true),
  role("user_base_token", false, true),
  role("user_quote_token", false, true),
  role("base_vault", false, true),
  role("quote_vault", false, true),
  role("base_token_mint", false, false),
  role("quote_token_mint", false, false),
  role("base_token_program", false, false),
  role("quote_token_program", false, false),
  role("event_authority", false, false),
  role("program", false, false),
  role("system_program", false, false),
  role("platform_fee_vault", false, true),
  role("creator_fee_vault", false, true),
]);

/** A 32-byte seed: one PoolState field, or the address of the pool account. */
export type LaunchLabSeedAddress = "base_mint" | "quote_mint" | "pool_state" | "platform_config" | "creator";

export interface LaunchLabTradeSeed {
  /** The constant first seed, as UTF-8 text. */
  readonly prefix: string;
  /** The 32-byte addresses after the prefix, in order. */
  readonly addresses: readonly LaunchLabSeedAddress[];
  /** Where the seeds are stated: "<path at LAUNCHLAB_DOCS_COMMIT>#<place in that file>". */
  readonly sources: readonly string[];
}

function seeds(prefix: string, addresses: readonly LaunchLabSeedAddress[], sources: readonly string[]): LaunchLabTradeSeed {
  return Object.freeze({ prefix, addresses: Object.freeze([...addresses]), sources: Object.freeze([...sources]) });
}

/** Every program-derived address the trade builders use. Each entry cites its sources; no other seed is used. */
export const LAUNCHLAB_TRADE_SEEDS = Object.freeze({
  authority: seeds("vault_auth_seed", [], [
    "public/idl/launchlab/2026-09-09/raydium_launchpad.json#buy_exact_in.accounts[1].pda",
    "public/idl/launchlab/2026-09-09/raydium_launchpad.json#sell_exact_in.accounts[1].pda",
  ]),
  pool_state: seeds("pool", ["base_mint", "quote_mint"], [
    "public/idl/launchlab/2026-09-09/raydium_launchpad.json#initialize_v2.accounts[5].pda",
  ]),
  base_vault: seeds("pool_vault", ["pool_state", "base_mint"], [
    "public/idl/launchlab/2026-09-09/raydium_launchpad.json#initialize_v2.accounts[8].pda",
  ]),
  quote_vault: seeds("pool_vault", ["pool_state", "quote_mint"], [
    "public/idl/launchlab/2026-09-09/raydium_launchpad.json#initialize_v2.accounts[9].pda",
  ]),
  event_authority: seeds("__event_authority", [], [
    "products/launchlab/instructions.mdx#buy (accounts row 14, event_authority)",
  ]),
  platform_fee_vault: seeds("platform_fee_vault_seed", ["platform_config", "quote_mint"], [
    "products/launchlab/instructions.mdx#trade-remaining-accounts",
    "reference/changelog/2026-12-07-launchlab-fee-vault-migration.mdx#the-fee-vault-change",
    "public/idl/launchlab/2026-12-07/raydium_launchpad.json#claim_platform_fee_from_vault.accounts[3].docs",
  ]),
  creator_fee_vault: seeds("creator_fee_vault_seed", ["creator", "quote_mint"], [
    "products/launchlab/instructions.mdx#trade-remaining-accounts",
    "reference/changelog/2026-12-07-launchlab-fee-vault-migration.mdx#the-fee-vault-change",
    "public/idl/launchlab/2026-12-07/raydium_launchpad.json#claim_creator_fee.accounts[2].docs",
  ]),
});

/** IDL buy_exact_in.discriminator, faea0d7bd59c13ec. */
const BUY_EXACT_IN = [250, 234, 13, 123, 213, 156, 19, 236] as const;
/** IDL sell_exact_in.discriminator, 9527de9bd37c981a. */
const SELL_EXACT_IN = [149, 39, 222, 155, 211, 124, 152, 26] as const;

/**
 * Byte offsets in PoolState, packed in IDL field order after the 8-byte account discriminator.
 * decodeRaydiumLaunchPool reads the mints, vaults, creator and status; these four it does not expose.
 * Bit 0 of token_program_flag marks a Token-2022 base mint; bit 1 marks a Token-2022 quote mint.
 */
const AUTH_BUMP_OFFSET = 16;
const GLOBAL_CONFIG_OFFSET = 141;
const PLATFORM_CONFIG_OFFSET = 173;
const TOKEN_PROGRAM_FLAG_OFFSET = 365;

/** PoolState.status 0: the curve is funding and takes trades. 1 ended funding, 2 migrated. */
const STATUS_FUNDING = 0;
const STATUS_MIGRATE = 1;
const STATUS_MIGRATED = 2;

export type LaunchLabTradeIxErrorCode =
  /** The request is not an object. */
  | "invalid-request"
  /** programId is not LAUNCHLAB_DEVNET_PROGRAM_ID: mainnet and every other program are refused. */
  | "wrong-program"
  /** amountIn, minimumAmountOut or shareFeeRate is not a bigint from 0 to 2^64 - 1. */
  | "invalid-amount"
  /** shareFeeRate is not 0. Bark takes no referral share. */
  | "share-fee-not-zero"
  | "zero-amount"
  /** minimumAmountOut is 0: the trade would have no slippage bound. */
  | "zero-minimum-out"
  /** payer, pool or a user token account is not a 32-byte base58 address string. */
  | "invalid-address"
  /** poolData is not a 429-byte LaunchLab PoolState account. */
  | "invalid-pool"
  /** PoolState.status 1 or 2: the curve takes no more trades. */
  | "curve-closed"
  | "unknown-pool-status"
  /** token_program_flag is not 0: a Token-2022 mint, or unknown bits. */
  | "unqualified-token-program"
  /** The pool address is not the LaunchLab PDA of the pool's own two mints. */
  | "pool-mismatch"
  /** A vault stored in the pool is not the LaunchLab PDA of that pool and mint. */
  | "vault-mismatch"
  /** The pool's auth_bump is not the bump of the authority PDA. */
  | "authority-mismatch"
  /** userBaseToken or userQuoteToken is not the payer's associated token account for that mint. */
  | "user-account-mismatch"
  /** One account in two roles, apart from the token program repeat. */
  | "duplicate-account";

/** The one error both builders throw. `code` names the refusal. Messages never echo the refused value. */
export class LaunchLabTradeIxError extends Error {
  constructor(public readonly code: LaunchLabTradeIxErrorCode, message: string) {
    super(message);
    this.name = "LaunchLabTradeIxError";
  }
}

export interface LaunchLabTradeIxRequest {
  /** The program to call. Only LAUNCHLAB_DEVNET_PROGRAM_ID is accepted. */
  programId: string;
  /** The trader's wallet: it signs and pays. */
  payer: string;
  /** The address of the pool's PoolState account. */
  pool: string;
  /** That account's data, 429 bytes, as read. */
  poolData: Uint8Array;
  /** The payer's associated token account for the pool's base mint. Any other account is refused. */
  userBaseToken: string;
  /** The payer's associated token account for the pool's quote mint. Any other account is refused. */
  userQuoteToken: string;
  /** Buy: the quote offered. Sell: the base sold. In token base units, a u64 above 0. */
  amountIn: bigint;
  /** Buy: the least base taken. Sell: the least quote taken. A u64 above 0, never 0. */
  minimumAmountOut: bigint;
  /** The referral share rate. Must be 0. */
  shareFeeRate: bigint;
}

export interface LaunchLabAccountMeta {
  /** Base58 address. */
  readonly pubkey: string;
  readonly isSigner: boolean;
  readonly isWritable: boolean;
}

/** An unsigned instruction, not a transaction: a reviewed message compiler takes it from here. */
export interface LaunchLabTradeInstruction {
  readonly programId: string;
  /** In LAUNCHLAB_TRADE_ACCOUNT_ROLES order. */
  readonly accounts: readonly LaunchLabAccountMeta[];
  /** Discriminator, then amount_in, minimum_amount_out and share_fee_rate as u64 little-endian. */
  readonly data: Uint8Array;
}

/** buy_exact_in: spend amountIn quote for at least minimumAmountOut base. */
export function buildLaunchLabBuyExactIn(request: LaunchLabTradeIxRequest): LaunchLabTradeInstruction {
  return tradeInstruction(BUY_EXACT_IN, request);
}

/** sell_exact_in: sell amountIn base for at least minimumAmountOut quote, after the venue's fees. */
export function buildLaunchLabSellExactIn(request: LaunchLabTradeIxRequest): LaunchLabTradeInstruction {
  return tradeInstruction(SELL_EXACT_IN, request);
}

/**
 * The part of a bound quote that decides the instruction: side, market, wallet, amount in and minimum out.
 * A whole LaunchLabBoundQuote is accepted as it is.
 */
export type LaunchLabConfirmedTradeTerms =
  Pick<LaunchLabBoundQuote, "kind" | "market" | "recipient" | "amountIn" | "minimumAmountOut">;

/**
 * Whether an instruction is exactly the trade the payer confirmed. "Confirmed" means the terms a person agreed to. It
 * says nothing about a transaction on chain: a true answer does not mean that anything was sent, landed or finalized.
 *
 * The instruction is rebuilt from the terms and has to match in full: the program, all 18 accounts in order, every
 * flag and every data byte. The terms name no token accounts: both are derived from the recipient, who also pays. The
 * share fee is always 0. Terms the builders refuse give false, as does a closed curve. It never throws.
 *
 * Only plain data matches. An extra field, a hidden (non-enumerable) one, a getter, a proxy or a subclass gives false,
 * because a message compiler could read something else from it later. The check runs no code of the object it compares.
 * After a true answer, compile that same object before anything can change it.
 *
 * Not checked here: expiry, reuse and the digest. Take the terms from checkBoundQuote, which checks all three.
 * poolData is the PoolState account of terms.market.pool, as read.
 */
export function isConfirmedLaunchLabTrade(
  instruction: LaunchLabTradeInstruction, terms: LaunchLabConfirmedTradeTerms, poolData: Uint8Array,
): boolean {
  try {
    const { kind, market, recipient, amountIn, minimumAmountOut } = terms;
    const { programId, pool, baseMint, quoteMint } = market;
    if (kind !== "buy-exact-in" && kind !== "sell-exact-in") return false;
    const wallet = addressOf("recipient", recipient);
    // Derived from the confirmed mints, so a pool that trades other ones is refused.
    const accountFor = (name: string, mint: string): string =>
      findAssociatedTokenAddress(wallet, addressOf(name, mint), SPL_TOKEN_PROGRAM).address.toBase58();
    const expected = tradeInstruction(kind === "buy-exact-in" ? BUY_EXACT_IN : SELL_EXACT_IN, {
      programId, payer: recipient, pool, poolData, amountIn, minimumAmountOut, shareFeeRate: 0n,
      userBaseToken: accountFor("baseMint", baseMint), userQuoteToken: accountFor("quoteMint", quoteMint),
    });
    // The copy leaves out hidden fields and has the real type of every object. So a Map, or an array-like object with a
    // borrowed prototype, differs there.
    return identical(instruction, expected) && identical(structuredClone(instruction), expected);
  } catch {
    return false;
  }
}

/**
 * Same prototype, own keys and values, all the way down. A getter or a proxy never matches, because its next answer may
 * differ. Both are refused before they can run.
 */
function identical(actual: unknown, expected: unknown): boolean {
  if (typeof expected !== "object" || expected === null) return actual === expected;
  if (typeof actual !== "object" || actual === null || isProxy(actual)) return false;
  const keys = Reflect.ownKeys(expected);
  if (Reflect.ownKeys(actual).length !== keys.length) return false;
  if (Object.getPrototypeOf(actual) !== Object.getPrototypeOf(expected)) return false;
  return keys.every(key => {
    const field = Object.getOwnPropertyDescriptor(actual, key);
    return field !== undefined && "value" in field && identical(field.value, Reflect.get(expected, key));
  });
}

function refusal(code: LaunchLabTradeIxErrorCode, message: string): LaunchLabTradeIxError {
  return new LaunchLabTradeIxError(code, message);
}

function u64(name: string, value: unknown): bigint {
  if (typeof value !== "bigint" || value < 0n || value > U64_MAX) {
    throw refusal("invalid-amount", name + " must be a bigint from 0 to 2^64 - 1");
  }
  return value;
}

function addressOf(name: string, value: unknown): PublicKey {
  if (typeof value !== "string") throw refusal("invalid-address", name + " must be a base58 address string");
  try {
    return new PublicKey(value);
  } catch {
    throw refusal("invalid-address", name + " is not a 32-byte base58 address");
  }
}

interface PoolAccounts {
  globalConfig: PublicKey;
  platformConfig: PublicKey;
  baseMint: PublicKey;
  quoteMint: PublicKey;
  baseVault: PublicKey;
  quoteVault: PublicKey;
  creator: PublicKey;
  authBump: number;
}

/**
 * One copy of the pool bytes, from the array's own memory: a subclass with its own length or iterator changes nothing.
 * Copying throws a TypeError when the buffer is detached. That is refused here too.
 */
function poolBytes(data: unknown): Uint8Array {
  if (!ArrayBuffer.isView(data) || !(data instanceof Uint8Array)) {
    throw refusal("invalid-pool", "poolData must be the PoolState account bytes");
  }
  try {
    return new Uint8Array(data);
  } catch {
    throw refusal("invalid-pool", "poolData could not be copied: its buffer may be detached");
  }
}

function poolAccounts(data: Uint8Array): PoolAccounts {
  let pool;
  try {
    pool = decodeRaydiumLaunchPool(data);
  } catch (error) {
    throw refusal("invalid-pool", error instanceof Error ? error.message : "poolData is not a LaunchLab pool");
  }
  if (pool.status === STATUS_MIGRATE || pool.status === STATUS_MIGRATED) {
    throw refusal("curve-closed", "pool status " + String(pool.status) + ": the curve no longer trades");
  }
  if (pool.status !== STATUS_FUNDING) {
    throw refusal("unknown-pool-status", "pool status " + String(pool.status) + " is not 0, 1 or 2");
  }
  const flag = data[TOKEN_PROGRAM_FLAG_OFFSET];
  if (flag !== 0) {
    throw refusal("unqualified-token-program",
      "token_program_flag " + String(flag) + ": only 0 (SPL Token for both mints) is qualified for these builders");
  }
  return {
    globalConfig: new PublicKey(data.subarray(GLOBAL_CONFIG_OFFSET, GLOBAL_CONFIG_OFFSET + 32)),
    platformConfig: new PublicKey(data.subarray(PLATFORM_CONFIG_OFFSET, PLATFORM_CONFIG_OFFSET + 32)),
    baseMint: new PublicKey(pool.baseMint),
    quoteMint: new PublicKey(pool.quoteMint),
    baseVault: new PublicKey(pool.baseVault),
    quoteVault: new PublicKey(pool.quoteVault),
    creator: new PublicKey(pool.creator),
    authBump: data[AUTH_BUMP_OFFSET],
  };
}

function derive(entry: LaunchLabTradeSeed, inputs: Readonly<Record<LaunchLabSeedAddress, PublicKey>>): ProgramAddress {
  const list: (string | Uint8Array)[] = [entry.prefix];
  for (const name of entry.addresses) list.push(inputs[name].toBytes());
  return findProgramAddress(list, PROGRAM);
}

function putU64(out: Uint8Array, offset: number, value: bigint): void {
  let rest = value;
  for (let i = 0; i < 8; i += 1) {
    out[offset + i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
}

function tradeInstruction(discriminator: readonly number[], request: LaunchLabTradeIxRequest): LaunchLabTradeInstruction {
  if (request === null || typeof request !== "object") throw refusal("invalid-request", "the request must be an object");
  if (request.programId !== LAUNCHLAB_DEVNET_PROGRAM_ID) {
    throw refusal("wrong-program", "only the devnet LaunchLab program " + LAUNCHLAB_DEVNET_PROGRAM_ID + " is accepted");
  }

  const amountIn = u64("amountIn", request.amountIn);
  const minimumAmountOut = u64("minimumAmountOut", request.minimumAmountOut);
  const shareFeeRate = u64("shareFeeRate", request.shareFeeRate);
  if (shareFeeRate !== 0n) throw refusal("share-fee-not-zero", "shareFeeRate must be 0: Bark takes no referral share");
  if (amountIn === 0n) throw refusal("zero-amount", "amountIn must be above 0");
  if (minimumAmountOut === 0n) {
    throw refusal("zero-minimum-out", "minimumAmountOut must be above 0: a trade needs a slippage bound");
  }

  const payer = addressOf("payer", request.payer);
  const poolAddress = addressOf("pool", request.pool);
  const userBaseToken = addressOf("userBaseToken", request.userBaseToken);
  const userQuoteToken = addressOf("userQuoteToken", request.userQuoteToken);
  const poolData = poolBytes(request.poolData);
  const pool = poolAccounts(poolData);

  const inputs = {
    base_mint: pool.baseMint,
    quote_mint: pool.quoteMint,
    pool_state: poolAddress,
    platform_config: pool.platformConfig,
    creator: pool.creator,
  };
  if (!derive(LAUNCHLAB_TRADE_SEEDS.pool_state, inputs).address.equals(poolAddress)) {
    throw refusal("pool-mismatch", "the pool address is not the LaunchLab pool PDA of the pool's own mints");
  }
  const baseVault = derive(LAUNCHLAB_TRADE_SEEDS.base_vault, inputs).address;
  const quoteVault = derive(LAUNCHLAB_TRADE_SEEDS.quote_vault, inputs).address;
  if (!baseVault.equals(pool.baseVault) || !quoteVault.equals(pool.quoteVault)) {
    throw refusal("vault-mismatch", "a vault stored in the pool is not the LaunchLab vault PDA of that pool and mint");
  }
  const authority = derive(LAUNCHLAB_TRADE_SEEDS.authority, inputs);
  if (authority.bump !== pool.authBump) {
    throw refusal("authority-mismatch", "the pool's auth_bump is not the LaunchLab authority PDA bump");
  }
  // After the pool checks, so a closed curve or a foreign pool is still named as such. The guard gets the values read
  // above, never the request again.
  const owned = checkLaunchLabTradeAccounts({
    programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
    payer: payer.toBase58(),
    pool: poolAddress.toBase58(),
    poolData,
    userBaseToken: userBaseToken.toBase58(),
    userQuoteToken: userQuoteToken.toBase58(),
  });
  if (!owned.ok) throw refusal(owned.error.code, owned.error.message);

  const byRole: Readonly<Record<LaunchLabTradeRoleName, PublicKey>> = {
    payer,
    authority: authority.address,
    global_config: pool.globalConfig,
    platform_config: pool.platformConfig,
    pool_state: poolAddress,
    user_base_token: userBaseToken,
    user_quote_token: userQuoteToken,
    base_vault: baseVault,
    quote_vault: quoteVault,
    base_token_mint: pool.baseMint,
    quote_token_mint: pool.quoteMint,
    base_token_program: SPL_TOKEN_PROGRAM,
    quote_token_program: SPL_TOKEN_PROGRAM,
    event_authority: derive(LAUNCHLAB_TRADE_SEEDS.event_authority, inputs).address,
    program: PROGRAM,
    system_program: SYSTEM_PROGRAM,
    platform_fee_vault: derive(LAUNCHLAB_TRADE_SEEDS.platform_fee_vault, inputs).address,
    creator_fee_vault: derive(LAUNCHLAB_TRADE_SEEDS.creator_fee_vault, inputs).address,
  };
  const roles = LAUNCHLAB_TRADE_ACCOUNT_ROLES;
  const accounts = roles.map(row => ({ pubkey: byRole[row.role].toBase58(), isSigner: row.signer, isWritable: row.writable }));
  for (let i = 0; i < accounts.length; i += 1) {
    for (let j = i + 1; j < accounts.length; j += 1) {
      const tokenPrograms = roles[i].role === "base_token_program" && roles[j].role === "quote_token_program";
      if (!tokenPrograms && accounts[i].pubkey === accounts[j].pubkey) {
        throw refusal("duplicate-account", roles[i].role + " and " + roles[j].role + " are the same account");
      }
    }
  }

  const data = new Uint8Array(32);
  data.set(discriminator, 0);
  putU64(data, 8, amountIn);
  putU64(data, 16, minimumAmountOut);
  putU64(data, 24, shareFeeRate);
  return { programId: LAUNCHLAB_DEVNET_PROGRAM_ID, accounts, data };
}
