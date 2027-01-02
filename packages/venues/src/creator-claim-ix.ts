import {
  ASSOCIATED_TOKEN_PROGRAM, findAssociatedTokenAddress, findProgramAddress, PublicKey, SPL_TOKEN_PROGRAM, SYSTEM_PROGRAM,
} from "@bark/solana";
import { LAUNCH_CLAIM_MAX_SLOT_AGE } from "./launch-claim-overview.js";
import type { LaunchClaimOverview } from "./launch-claim-overview.js";
import { launchLabFeeVaultAddresses } from "./launchlab-claim-read.js";
import { DEVNET_SCALED_LABEL, RAYDIUM_DEVNET_PROGRAM_IDS } from "./launchlab-graduation-observe.js";
import { LAUNCHLAB_DEVNET_PROGRAM_ID } from "./launchlab-trade-ix.js";
import type { LaunchLabAccountMeta } from "./launchlab-trade-ix.js";
import { CpmmDecodeError, decodeRaydiumCpmmPool } from "./raydium-cpmm.js";
import type { RaydiumCpmmPool } from "./raydium-cpmm.js";

/**
 * Unsigned instructions that pay a launch creator the fees shown by viewLaunchClaimOverview, one for each place:
 *
 *   vault line   buildLaunchLabCreatorClaim       claim_creator_fee on devnet LaunchLab
 *   pool line    buildCpmmCreatorFeeCollection    collect_creator_fee on devnet CPMM
 *
 * Each builder needs only its own line to be observed, so an unreadable pool does not lock the vault, or the reverse.
 *
 * Who is paid. The creator signs, and the program pays into the creator's own associated token accounts. The caller
 * names the creator's wallet as the recipient, and the token accounts are derived here. No other account can be named.
 * If one is missing, the program creates it and the creator pays its rent. Wrapped SOL arrives as wrapped SOL.
 *
 * What moves. Neither instruction takes an amount. The program pays whatever is there when the claim lands. All launches
 * of one creator with one quote mint share a vault, so the claim pays the fees of all of them.
 * A pool pays both tokens, less the protocol's share. Platform fees are never claimed here. Bark's platform fee is 0, and Bark takes nothing.
 *
 * Which vault. The LaunchLab claim names the current vault. The deployed program cannot pay from a legacy one.
 * A balance that is left there counts as nothing to claim.
 *
 * Zero. Both programs refuse an empty claim: LaunchLab with 2505, CPMM with 6014 (NoFeeCollect). So an observed 0 is
 * refused here as well. The recovery drill sets zeroDrill to get that instruction on purpose. A drill must move nothing,
 * so the flag is refused when there are fees. An amount that is not known is not 0, and the flag does not change that.
 *
 * Pure: no network, clock, key or stored value. Nothing is compiled, signed or sent. Devnet programs only.
 *
 * Sources, cited and not copied:
 *   - claim_creator_fee: the reviewed deployment, docs/frontier/devnet-launchlab-layout-review.md and its fixture.
 *   - collect_creator_fee: raydium-cp-swap (Apache-2.0) at f4b9b263, instructions/collect_creator_fee.rs. Also the
 *     Raydium docs pages "CPMM fees" and "Program addresses". All are pinned under phase-a/launchpad/research.
 *     The older IDL there lists 14 accounts. Since 2026-09-19 creator_fee_share is the 15th, and it is always passed.
 *
 * Checked on 2027-01-02 by simulating this module's unsigned output on public devnet, slots 539891673 to 539891735.
 * Signature checks were off, and nothing was sent. Each claim credited the creator's token account with exactly
 * the amount that was observed. An empty pool gave 6014, an empty vault 2505. With only 14 accounts the collection
 * failed with 3005. A simulation is not a landed transaction, and it qualifies nothing for mainnet.
 */

export interface CreatorClaimIxRequest {
  /** LAUNCHLAB_DEVNET_PROGRAM_ID for the vault, RAYDIUM_DEVNET_PROGRAM_IDS.cpmm for the pool. All others are refused. */
  readonly programId: string;
  /** What viewLaunchClaimOverview returned. */
  readonly overview: LaunchClaimOverview;
  /** The wallet to pay: the launch creator's own address. A token account is refused. */
  readonly recipient: string;
  /** The newest finalized slot the caller knows now. An overview that was kept too long is refused. */
  readonly asOfSlot: number;
  /** For the recovery drill only. It builds the claim of an observed 0, and the program then refuses it. */
  readonly zeroDrill?: boolean;
}

export interface CpmmCreatorFeeIxRequest extends CreatorClaimIxRequest {
  /** The 637 bytes of the pool account, from the read behind the overview. */
  readonly poolData: Uint8Array;
}

/** An unsigned instruction, not a transaction. It has the shape of the other LaunchLab builders' output. */
export interface CreatorClaimInstruction {
  readonly programId: string;
  readonly accounts: readonly LaunchLabAccountMeta[];
  /** The 8-byte discriminator. Neither instruction has arguments. */
  readonly data: Uint8Array;
}

export type CreatorClaimIxErrorCode =
  /** Not plain data, or zeroDrill is not a boolean. */
  | "invalid-request"
  /** Any program but this builder's devnet one. Mainnet is refused. */
  | "wrong-program"
  /** Not a claim overview of a known launch. */
  | "invalid-overview"
  | "wrong-recipient"
  /** The line is unknown, unavailable or not graduated, or it lacks a whole amount. */
  | "claim-not-observed"
  /** More than LAUNCH_CLAIM_MAX_SLOT_AGE slots behind asOfSlot, or an age that cannot be measured. */
  | "stale-read"
  /** The CPMM pool pays its creator fees to another address. */
  | "other-creator"
  | "nothing-to-claim"
  /** zeroDrill is set, and there are fees that would move. */
  | "drill-not-zero"
  /** poolData is not a CPMM pool account. */
  | "invalid-pool"
  /** poolData is another pool, or another read of the overview's pool. */
  | "pool-mismatch"
  /** One side is not an SPL Token mint. Token-2022 is not qualified here. */
  | "unqualified-token-program";

/** The one error both builders throw. Messages never echo the refused value. */
export class CreatorClaimIxError extends Error {
  constructor(public readonly code: CreatorClaimIxErrorCode, message: string) {
    super(message);
    this.name = "CreatorClaimIxError";
  }
}

type Fields = Readonly<Record<string, unknown>>;

const CPMM = new PublicKey(RAYDIUM_DEVNET_PROGRAM_IDS.cpmm);
const U64_MAX = 0xffff_ffff_ffff_ffffn;
/** The first 8 bytes of sha256("global:claim_creator_fee"). */
const CLAIM_CREATOR_FEE = [0x1a, 0x61, 0x8a, 0xcb, 0x84, 0xab, 0x8d, 0xfc];
/** The first 8 bytes of sha256("global:collect_creator_fee"). */
const COLLECT_CREATOR_FEE = [0x14, 0x16, 0x56, 0x7b, 0xc6, 0x1c, 0xdb, 0x84];
/** PoolState.token_0_program and token_1_program, which decodeRaydiumCpmmPool does not return. */
const POOL_TOKEN_PROGRAM_OFFSETS = [232, 264];

const refusal = (code: CreatorClaimIxErrorCode, message: string) => new CreatorClaimIxError(code, message);
const isSlot = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isU64 = (value: unknown): value is bigint => typeof value === "bigint" && value >= 0n && value <= U64_MAX;
const fieldsOf = (value: unknown): Fields => typeof value === "object" && value !== null ? value as Fields : {};

/** A detached copy that reads each own field once. */
function copyOf(request: unknown): Fields {
  try {
    return fieldsOf(structuredClone(request));
  } catch {
    throw refusal("invalid-request", "the request must be plain data"); // The cause could quote the caller.
  }
}

function launchKey(value: unknown): PublicKey {
  try {
    if (typeof value === "string") return new PublicKey(value);
  } catch {
    // Refused below, without the decoder's message: it can hold the value.
  }
  throw refusal("invalid-overview", "the overview names no launch with valid addresses");
}

interface ObservedClaim {
  readonly creator: PublicKey;
  readonly baseMint: PublicKey;
  readonly quoteMint: PublicKey;
  readonly pool: unknown;
  readonly line: Fields;
}

/** Checks what both claims need: the devnet program, the creator as recipient and a fresh line. */
function observedClaim(request: Fields, programId: string, place: "vault" | "pool"): ObservedClaim {
  if (request.programId !== programId) throw refusal("wrong-program", "only the devnet program " + programId + " is accepted");
  const overview = fieldsOf(request.overview);
  if (overview.label !== DEVNET_SCALED_LABEL) throw refusal("invalid-overview", "the overview is not a devnet claim overview");
  const launch = fieldsOf(overview.launch);
  const creator = launchKey(launch.creator);
  const baseMint = launchKey(launch.baseMint);
  const quoteMint = launchKey(launch.quoteMint);
  if (request.recipient !== creator.toBase58()) throw refusal("wrong-recipient", "a claim pays only the creator's own wallet");

  const line = fieldsOf(overview[place]);
  if (line.state === "other-creator") throw refusal("other-creator", "the pool pays its creator fees to another address");
  if (line.state !== "observed" || !isSlot(line.slot)) throw refusal("claim-not-observed", "the " + place + " fees were not observed");
  const { asOfSlot } = request;
  if (!isSlot(asOfSlot) || line.slot > asOfSlot || asOfSlot - line.slot > LAUNCH_CLAIM_MAX_SLOT_AGE) {
    throw refusal("stale-read", "the " + place + " read is too old, or its age is not known");
  }
  return { creator, baseMint, quoteMint, pool: launch.pool, line };
}

/** Passes fees above 0, or an observed 0 in a drill. */
function checkAmounts(amounts: readonly unknown[], zeroDrill: unknown): void {
  if (!amounts.every(isU64)) throw refusal("claim-not-observed", "the observed line lacks a whole amount");
  if (zeroDrill !== undefined && typeof zeroDrill !== "boolean") throw refusal("invalid-request", "zeroDrill must be a boolean");
  const empty = amounts.every(amount => amount === 0n);
  if (empty && zeroDrill !== true) throw refusal("nothing-to-claim", "the claimable amount is 0");
  if (!empty && zeroDrill === true) throw refusal("drill-not-zero", "a zero drill must not move fees");
}

function meta(key: PublicKey | string, isWritable = false, isSigner = false): LaunchLabAccountMeta {
  return Object.freeze({ pubkey: key.toString(), isSigner, isWritable });
}

function unsigned(programId: string, discriminator: readonly number[], accounts: LaunchLabAccountMeta[]): CreatorClaimInstruction {
  return Object.freeze({ programId, accounts: Object.freeze(accounts), data: Uint8Array.from(discriminator) });
}

const tokenAccountOf = (wallet: PublicKey, mint: PublicKey) => findAssociatedTokenAddress(wallet, mint, SPL_TOKEN_PROGRAM).address;

/** claim_creator_fee: pays the current creator fee vault to the creator. Throws CreatorClaimIxError. */
export function buildLaunchLabCreatorClaim(request: CreatorClaimIxRequest): CreatorClaimInstruction {
  const given = copyOf(request);
  const { creator, quoteMint, line } = observedClaim(given, LAUNCHLAB_DEVNET_PROGRAM_ID, "vault");
  // `amount` counts the legacy vault too. Only `claimable` can be paid.
  if (!isU64(line.amount) || !isU64(line.claimable) || line.claimable > line.amount) {
    throw refusal("claim-not-observed", "the vault line contradicts itself");
  }
  checkAmounts([line.claimable], given.zeroDrill);
  const vaults = launchLabFeeVaultAddresses({
    programId: LAUNCHLAB_DEVNET_PROGRAM_ID, kind: "creator", owner: creator.toBase58(), quoteMint: quoteMint.toBase58(),
  });
  return unsigned(LAUNCHLAB_DEVNET_PROGRAM_ID, CLAIM_CREATOR_FEE, [
    meta(creator, true, true),
    meta(vaults.authority),
    meta(vaults.current, true),
    meta(tokenAccountOf(creator, quoteMint), true),
    meta(quoteMint),
    meta(SPL_TOKEN_PROGRAM),
    meta(SYSTEM_PROGRAM),
    meta(ASSOCIATED_TOKEN_PROGRAM),
  ]);
}

/** The pool account, once it is shown to be the overview's pool, as the overview saw it. */
function checkedPool(data: unknown, { creator, baseMint, quoteMint, pool: address, line }: ObservedClaim): RaydiumCpmmPool {
  if (!(data instanceof Uint8Array)) throw refusal("invalid-pool", "poolData must be the pool account's bytes");
  let pool: RaydiumCpmmPool;
  try {
    pool = decodeRaydiumCpmmPool(data);
  } catch (error) {
    if (error instanceof CpmmDecodeError) throw refusal("invalid-pool", "poolData is not a whole CPMM pool account");
    throw error;
  }
  // Token 0 and 1 are sorted by key bytes, so either side can be the quote.
  const quoteFirst = quoteMint.equals(pool.token0Mint) && baseMint.equals(pool.token1Mint);
  const baseFirst = baseMint.equals(pool.token0Mint) && quoteMint.equals(pool.token1Mint);
  if (quoteFirst === baseFirst) throw refusal("pool-mismatch", "poolData holds other mints than the launch");
  // A vault address is derived from the pool address and its mint, so the two stored vaults name the pool.
  const poolKey = launchKey(address);
  const isVault = (vault: string, mint: string) =>
    findProgramAddress(["pool_vault", poolKey.toBytes(), new PublicKey(mint).toBytes()], CPMM).address.equals(vault);
  if (!isVault(pool.token0Vault, pool.token0Mint) || !isVault(pool.token1Vault, pool.token1Mint)) {
    throw refusal("pool-mismatch", "poolData is not the account of the overview's pool");
  }
  if (!creator.equals(pool.poolCreator)) throw refusal("other-creator", "the pool pays its creator fees to another address");
  const quoteFees = quoteFirst ? pool.creatorFeesToken0 : pool.creatorFeesToken1;
  const baseFees = quoteFirst ? pool.creatorFeesToken1 : pool.creatorFeesToken0;
  if (line.accruedQuote !== quoteFees || line.accruedBase !== baseFees) {
    throw refusal("pool-mismatch", "poolData holds other fees than the overview");
  }
  if (!POOL_TOKEN_PROGRAM_OFFSETS.every(at => SPL_TOKEN_PROGRAM.equals(data.subarray(at, at + 32)))) {
    throw refusal("unqualified-token-program", "only SPL Token mints are qualified");
  }
  return pool;
}

/** collect_creator_fee: pays the creator both tokens' accrued fees from one pool. Throws CreatorClaimIxError. */
export function buildCpmmCreatorFeeCollection(request: CpmmCreatorFeeIxRequest): CreatorClaimInstruction {
  const given = copyOf(request);
  const claim = observedClaim(given, RAYDIUM_DEVNET_PROGRAM_IDS.cpmm, "pool");
  checkAmounts([claim.line.accruedQuote, claim.line.accruedBase], given.zeroDrill);
  const pool = checkedPool(given.poolData, claim);
  const { creator } = claim;
  const configKey = new PublicKey(pool.ammConfig);
  const share = findProgramAddress(["creator_fee_share", creator.toBytes(), configKey.toBytes()], CPMM).address;
  return unsigned(RAYDIUM_DEVNET_PROGRAM_IDS.cpmm, COLLECT_CREATOR_FEE, [
    meta(creator, true, true),
    meta(findProgramAddress(["vault_and_lp_mint_auth_seed"], CPMM).address),
    meta(launchKey(claim.pool), true),
    meta(configKey),
    meta(pool.token0Vault, true),
    meta(pool.token1Vault, true),
    meta(pool.token0Mint),
    meta(pool.token1Mint),
    meta(tokenAccountOf(creator, new PublicKey(pool.token0Mint)), true),
    meta(tokenAccountOf(creator, new PublicKey(pool.token1Mint)), true),
    meta(SPL_TOKEN_PROGRAM),
    meta(SPL_TOKEN_PROGRAM),
    meta(ASSOCIATED_TOKEN_PROGRAM),
    meta(SYSTEM_PROGRAM),
    meta(share), // It sets the protocol's share. It is passed even when no such account exists.
  ]);
}
