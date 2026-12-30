import { decodeBase58 } from "@bark/solana";
import { graduationState, launchProgress, type GraduationState } from "./launch-graduation.js";
import { evaluateLpProtection, type LpLock, type LpProtection, type LpTokenAccount } from "./lp-protection.js";
import { RAYDIUM_CPMM_PROGRAM_ID, decodeRaydiumCpmmPool } from "./raydium-cpmm.js";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID, decodeRaydiumLaunchPool } from "./raydium-launchlab.js";
import {
  decodeLaunchLabMigration,
  type LaunchLabMigrationObservation, type RaydiumIdentityDecodeResult, type RaydiumInstructionObservation,
} from "./raydium-migration-events.js";
import { VenueFeeConfigError, observeVenueFees, type VenueFeeReadings } from "./venue-fee-configs.js";

/**
 * Observe-only record of one devnet LaunchLab graduation, rehearsal step D8 (R4).
 *
 * It joins functions that already exist and adds no venue maths:
 * - curve: decodeRaydiumLaunchPool, then launchProgress and graduationState (open, imminent or eligible);
 * - migration: decodeLaunchLabMigration on the migrate_to_cpswap instruction of a fetched transaction;
 * - successor pool: decodeRaydiumCpmmPool, checked against that migration;
 * - live fee: observeVenueFees on the successor's own AmmConfig, read live (F5, Money 12);
 * - LP protection: evaluateLpProtection on LP facts the caller decoded.
 * Every record carries the label "devnet-scaled: not Config A".
 *
 * Pure. The caller fetches the accounts and the transaction and passes the clock for LP lock expiry.
 * There is no RPC, no clock read, no signing and no environment read here. No fee is computed or charged.
 * Fee configuration is only read, and no fee code changes.
 *
 * Devnet binding. The existing decoders pin the mainnet deployment and stay unchanged.
 * Devnet runs the same migrate_to_cpswap layout under three other program ids.
 * Those are LaunchLab itself, CPMM at account 4 and LP-Lock at account 13.
 * A recorded devnet migration at slot 534224955 shows exactly that.
 * The synthetic test file holds it.
 * Three migrations after the 2026-12-21 upgrade show the same (docs/frontier/devnet-launchlab-layout-review.md).
 * bindDevnetMigration checks the devnet ids and refuses any mainnet Raydium id in the instruction.
 * Then it swaps in the pinned ids.
 * The decoder's own layout checks then run unchanged.
 *
 * Honesty rules:
 * - A missing, failed or unfinalized read is "unknown". It carries a reason, never a default.
 * - The signers are recorded as observed. Nobody is assumed to be a Raydium crank.
 * - A successor pool that does not match the migration throws.
 * - An unreadable fee account is "unknown", never 0 bps (F5).
 * - LP protection is "observed" or "unknown"; it is never assumed and never "unavailable".
 * - R4 caps the quote target at 0.5 SOL (wrapped SOL). A curve outside that is refused.
 */

/** The label that R4 (8 Dec 2026) puts on every record. */
export const DEVNET_SCALED_LABEL = "devnet-scaled: not Config A";

/** R4 caps the devnet-scaled quote target at 0.5 SOL, in lamports of wrapped SOL. */
export const DEVNET_SCALED_TARGET_CAP_LAMPORTS = 500_000_000n;

/**
 * Raydium's devnet program ids, from its docs (program addresses page).
 * The recorded devnet migration names all three.
 */
export const RAYDIUM_DEVNET_PROGRAM_IDS = Object.freeze({
  launchLab: "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
  cpmm: "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb",
  lpLock: "DRay25Usp3YJAi7beckgpGUC7mGJ2cR1AVPxhYfwVCUX",
});

const WRAPPED_SOL = "So11111111111111111111111111111111111111112";
// The pinned IDL fixes this mainnet LP-Lock id at account 13.
const PINNED_LP_LOCK = "LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE";
// Mainnet's CPMM pool-fee receiver. A devnet migration names the devnet receiver at account 11.
const MAINNET_POOL_FEE_RECEIVER = "DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8";
const MAINNET_RAYDIUM_IDS: readonly string[] = Object.freeze([
  RAYDIUM_LAUNCHLAB_PROGRAM_ID, RAYDIUM_CPMM_PROGRAM_ID, PINNED_LP_LOCK, MAINNET_POOL_FEE_RECEIVER,
]);
// The first 8 bytes of sha256("global:migrate_to_cpswap"), as in ../idl/raydium-launchlab-migration.json.
const MIGRATE_TO_CPSWAP: readonly number[] = Object.freeze([0x88, 0x5c, 0xc8, 0x67, 0x1c, 0xda, 0x90, 0x8c]);
// Account positions of migrate_to_cpswap in that pinned IDL excerpt.
const PAYER = 0;
const PLATFORM_CONFIG = 3;
const CPMM_PROGRAM = 4;
const CPMM_LP_MINT = 7;
const CPMM_CONFIG = 10;
const LP_LOCK_PROGRAM = 13;
const GLOBAL_CONFIG = 18;
/**
 * CPMM sets lp_supply to the whole initial liquidity but mints 100 units fewer (lock_lp_amount). Source:
 * raydium-cp-swap@3d691227, initialize_with_permission.rs:312-326. The recorded LP mint supply is exactly lp_supply minus 100.
 */
const CPMM_UNMINTED_LP = 100n;

export type LaunchLabGraduationErrorCode =
  | "input" | "not-devnet-scaled" | "migration-mismatch" | "successor-mismatch" | "fee-mismatch";

/**
 * A refusal. "input" is a malformed or contradictory read. "not-devnet-scaled" is a curve outside R4.
 * The three mismatch codes are reads that do not belong to the observed graduation.
 */
export class LaunchLabGraduationError extends Error {
  constructor(readonly code: LaunchLabGraduationErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LaunchLabGraduationError";
  }
}

/** One account as the caller read it. */
export interface GraduationAccountRead {
  readonly address: string;
  /** The program that owns the account, as read. */
  readonly owner: string;
  readonly slot: number;
  readonly data: Uint8Array;
}

/** A fetched transaction that may hold the curve's migration. */
export interface GraduationTransactionRead {
  readonly signature: string;
  readonly slot: number;
  /** The commitment of the fetch. Only "finalized" can make a migration observed. */
  readonly commitment: "finalized" | "confirmed" | "processed";
  /** True only when the transaction's meta.err was null. */
  readonly succeeded: boolean;
  /** The first numRequiredSignatures account keys, in message order. The first one paid the fee. */
  readonly signers: readonly string[];
  /** Every instruction, outer and inner, with lookup tables resolved. Slot and signature as above. */
  readonly instructions: readonly RaydiumInstructionObservation[];
}

/**
 * The LP accounts of the successor pool, decoded by the caller and read at one slot. Read them in the same
 * call as the pool: only then does lp_supply give the count that shows a burn.
 */
export interface GraduationLpRead {
  /** Who read the accounts, for example Bark's own devnet RPC read. */
  readonly source: string;
  readonly slot: number;
  /** Unix seconds of the read. */
  readonly observedAt: number;
  /** Unix seconds that lock expiry is judged against. */
  readonly asOf: number;
  /** The LP mint's supply at the slot. */
  readonly mintSupply: bigint;
  readonly tokenAccounts: readonly LpTokenAccount[];
  readonly locks: readonly LpLock[];
}

/** What the caller read. Leave a field out when it was not read; that part is then "unknown". */
export interface LaunchLabGraduationReads {
  /** The LaunchLab PoolState of the curve. */
  readonly curve: GraduationAccountRead;
  readonly migration?: GraduationTransactionRead;
  readonly successorPool?: GraduationAccountRead;
  /** The successor pool's AmmConfig account. */
  readonly ammConfig?: GraduationAccountRead;
  readonly lp?: GraduationLpRead;
}

/** PoolState.status: 0 Fund, 1 Migrate (funding ended, waiting), 2 migrated. */
export type CurveStatus = "funding" | "awaiting-migration" | "migrated";

export interface GraduationCurve {
  readonly address: string;
  readonly programId: string;
  readonly slot: number;
  /** graduationState(launchProgress(pool)): eligible means the target was met, not that it migrated. */
  readonly state: GraduationState;
  readonly status: CurveStatus;
  readonly baseMint: string;
  readonly quoteMint: string;
  readonly creator: string;
  readonly realQuote: bigint;
  readonly targetQuote: bigint;
  readonly progressBps: number;
  readonly progressPpm: number;
}

export type MigrationUnknownReason =
  | "no-transaction" | "transaction-failed" | "not-finalized" | "no-migration-instruction" | "unsupported-layout";

export type GraduationMigration =
  | {
    readonly state: "observed";
    readonly programId: string;
    readonly successorProgramId: string;
    readonly signature: string;
    readonly slot: number;
    readonly layoutVersion: string;
    /** Every signer of the transaction in message order, as observed. */
    readonly signers: readonly string[];
    /** The first signer, who paid the transaction fee. */
    readonly feePayer: string;
    /** migrate_to_cpswap account 0. The program requires it to sign. */
    readonly payer: string;
    readonly poolId: string;
    readonly lpMint: string;
    readonly ammConfig: string;
    readonly platformConfig: string;
    readonly globalConfig: string;
  }
  | {
    readonly state: "unknown";
    readonly reason: MigrationUnknownReason;
    /** The examined transaction, or null when none was supplied. */
    readonly signature: string | null;
    readonly detail: string | null;
  };

/** The pool's creator_fee_on: the token a creator fee is taken in. */
export type CreatorFeeSide = "both-tokens" | "token-0-only" | "token-1-only";

export type GraduationSuccessor =
  | {
    readonly state: "observed";
    readonly address: string;
    /** The account's owner as read: the devnet CPMM program. */
    readonly programId: string;
    readonly slot: number;
    readonly ammConfig: string;
    readonly lpMint: string;
    /** Protocol token_0/token_1 order (sorted by key bytes), not economic base/quote order. */
    readonly token0Mint: string;
    readonly token1Mint: string;
    /** The creator of record, as read; it is not judged here. */
    readonly poolCreator: string;
    /** CPMM's lp_supply, which includes the 100 units it never mints. */
    readonly lpSupply: bigint;
    /** Bit 0 disables deposit, bit 1 withdraw, bit 2 swap. */
    readonly statusBits: number;
    /** False means the pool charges no creator fee, whatever the AmmConfig rate says. */
    readonly creatorFeeEnabled: boolean;
    readonly creatorFeeOn: CreatorFeeSide;
  }
  | { readonly state: "unknown"; readonly reason: "no-observed-migration" | "not-read" };

export type GraduationLiveFee =
  | {
    readonly state: "observed";
    readonly ammConfig: string;
    readonly slot: number;
    /** Every AmmConfig fee field with its read slot. Rates are over 1,000,000. */
    readonly fees: VenueFeeReadings<"cpmm-amm-config">;
  }
  | {
    readonly state: "unknown";
    readonly reason: "no-observed-successor" | "not-read" | "unreadable";
    /** The AmmConfig the successor names, when one is observed. */
    readonly ammConfig: string | null;
    readonly detail: string | null;
  };

export type GraduationLpProtection =
  | Exclude<LpProtection, { readonly state: "unavailable" }>
  | { readonly state: "unknown"; readonly reason: "no-observed-successor" | "not-read" };

export interface LaunchLabGraduationRecord {
  readonly label: typeof DEVNET_SCALED_LABEL;
  /** Set from the devnet program ids. The caller must check the genesis hash first (S1). */
  readonly cluster: "devnet";
  readonly curve: GraduationCurve;
  readonly migration: GraduationMigration;
  readonly successorPool: GraduationSuccessor;
  readonly liveFee: GraduationLiveFee;
  readonly lpProtection: GraduationLpProtection;
}

function fail(code: LaunchLabGraduationErrorCode, message: string, cause?: unknown): never {
  throw new LaunchLabGraduationError(code, message, cause === undefined ? undefined : { cause });
}

/** Runs a decoder and turns its error into a refusal with that error as the cause. */
function refuseOnThrow<T>(run: () => T, code: LaunchLabGraduationErrorCode, what: string): T {
  try {
    return run();
  } catch (error) {
    return fail(code, what + ": " + (error instanceof Error ? error.message : String(error)), error);
  }
}

function checkAddress(value: unknown, field: string): string {
  let length = 0;
  if (typeof value === "string" && value.length >= 32 && value.length <= 44) {
    try { length = decodeBase58(value).length; } catch { length = 0; }
  }
  return length === 32 ? value as string : fail("input", field + " must be a base58 32-byte address");
}

function checkWhole(value: unknown, field: string): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value : fail("input", field + " must be a non-negative safe integer");
}

function checkRead(value: unknown, field: string, withData: boolean): GraduationAccountRead {
  if (typeof value !== "object" || value === null) fail("input", field + " must be an object");
  const read = value as GraduationAccountRead;
  checkAddress(read.address, field + ".address");
  checkAddress(read.owner, field + ".owner");
  checkWhole(read.slot, field + ".slot");
  if (withData && !(read.data instanceof Uint8Array)) fail("input", field + ".data must be a Uint8Array");
  return read;
}

function curveStatus(code: number): CurveStatus | null {
  return code === 0 ? "funding" : code === 1 ? "awaiting-migration" : code === 2 ? "migrated" : null;
}

function observeCurve(value: unknown): GraduationCurve {
  const read = checkRead(value, "curve", true);
  if (read.owner !== RAYDIUM_DEVNET_PROGRAM_IDS.launchLab) fail("input", "curve: the owner is not the devnet LaunchLab program");
  const pool = refuseOnThrow(() => decodeRaydiumLaunchPool(read.data), "input", "curve");
  const status = curveStatus(pool.status) ?? fail("input", "curve: PoolState status " + String(pool.status) + " is not 0, 1 or 2");
  if (pool.quoteMint !== WRAPPED_SOL) fail("not-devnet-scaled", "curve: the quote mint is not wrapped SOL; R4 cannot apply");
  if (pool.totalQuoteFundRaising <= 0n || pool.totalQuoteFundRaising > DEVNET_SCALED_TARGET_CAP_LAMPORTS) {
    fail("not-devnet-scaled", "curve: the quote target is outside R4 (1 to 500,000,000 lamports)");
  }
  const progress = launchProgress(pool);
  return Object.freeze({
    address: read.address, programId: read.owner, slot: read.slot,
    state: graduationState(progress), status,
    baseMint: pool.baseMint, quoteMint: pool.quoteMint, creator: pool.creator,
    realQuote: progress.realQuote, targetQuote: progress.targetQuote,
    progressBps: progress.progressBps, progressPpm: progress.progressPpm,
  });
}

function checkTransaction(value: unknown): GraduationTransactionRead {
  if (typeof value !== "object" || value === null) fail("input", "migration must be an object");
  const tx = value as GraduationTransactionRead;
  if (typeof tx.signature !== "string" || tx.signature.trim().length === 0) fail("input", "migration.signature must be a non-empty string");
  checkWhole(tx.slot, "migration.slot");
  if (tx.commitment !== "finalized" && tx.commitment !== "confirmed" && tx.commitment !== "processed") {
    fail("input", "migration.commitment must be finalized, confirmed or processed");
  }
  if (typeof tx.succeeded !== "boolean") fail("input", "migration.succeeded must be a boolean");
  if (!Array.isArray(tx.signers) || tx.signers.length === 0) fail("input", "migration.signers must be a non-empty list");
  tx.signers.forEach((signer, at) => checkAddress(signer, "migration.signers[" + String(at) + "]"));
  if (tx.signers.some((signer, at) => tx.signers.slice(at + 1).includes(signer))) fail("input", "migration.signers names a signer twice");
  if (!Array.isArray(tx.instructions)) fail("input", "migration.instructions must be a list");
  tx.instructions.forEach((ix: unknown, at) => {
    const where = "migration.instructions[" + String(at) + "]";
    if (typeof ix !== "object" || ix === null) fail("input", where + " must be an object");
    const instruction = ix as RaydiumInstructionObservation;
    if (instruction.slot !== tx.slot || instruction.signature !== tx.signature) fail("input", where + " is not from this transaction");
    if (typeof instruction.programId !== "string" || !(instruction.data instanceof Uint8Array)) {
      fail("input", where + " needs a program id and Uint8Array data");
    }
  });
  return tx;
}

function hasMigrateDiscriminator(data: Uint8Array): boolean {
  return data.length >= MIGRATE_TO_CPSWAP.length && MIGRATE_TO_CPSWAP.every((byte, at) => data[at] === byte);
}

/**
 * The pinned migration decoder, applied to a devnet instruction.
 * Only the deployment ids are swapped, after checking them.
 * They sit at the program, account 4 and account 13. Every other check is the decoder's own.
 */
function bindDevnetMigration(ix: RaydiumInstructionObservation): RaydiumIdentityDecodeResult<LaunchLabMigrationObservation> {
  const accounts: unknown = ix.accounts;
  if (!Array.isArray(accounts)) return { status: "unsupported", reason: "accounts must be a list" };
  if (accounts.some(account => MAINNET_RAYDIUM_IDS.includes(account))) {
    return { status: "unsupported", reason: "a mainnet Raydium id in a devnet instruction" };
  }
  if (accounts[CPMM_PROGRAM] !== RAYDIUM_DEVNET_PROGRAM_IDS.cpmm || accounts[LP_LOCK_PROGRAM] !== RAYDIUM_DEVNET_PROGRAM_IDS.lpLock) {
    return { status: "unsupported", reason: "accounts 4 and 13 are not devnet CPMM and LP-Lock" };
  }
  return decodeLaunchLabMigration({
    ...ix,
    programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID,
    accounts: accounts.map((account: string, at: number) =>
      at === CPMM_PROGRAM ? RAYDIUM_CPMM_PROGRAM_ID : at === LP_LOCK_PROGRAM ? PINNED_LP_LOCK : account),
  });
}

function unknownMigration(reason: MigrationUnknownReason, signature: string | null, detail: string | null): GraduationMigration {
  return Object.freeze({ state: "unknown", reason, signature, detail });
}

function observeMigration(value: unknown, curve: GraduationCurve): GraduationMigration {
  if (value === undefined) return unknownMigration("no-transaction", null, null);
  const tx = checkTransaction(value);
  if (!tx.succeeded) return unknownMigration("transaction-failed", tx.signature, null);
  if (tx.commitment !== "finalized") return unknownMigration("not-finalized", tx.signature, tx.commitment);
  let found: { readonly ix: RaydiumInstructionObservation; readonly value: LaunchLabMigrationObservation } | null = null;
  let otherCurve = false;
  for (const ix of tx.instructions) {
    if (ix.programId !== RAYDIUM_DEVNET_PROGRAM_IDS.launchLab || !hasMigrateDiscriminator(ix.data)) continue;
    const result = bindDevnetMigration(ix);
    // An unreadable migrate_to_cpswap makes the whole transaction unreadable here.
    if (result.status === "unsupported") return unknownMigration("unsupported-layout", tx.signature, result.reason);
    if (result.value.curveId !== curve.address) {
      otherCurve = true;
      continue;
    }
    if (found !== null) fail("migration-mismatch", "the transaction migrates the curve twice");
    found = { ix, value: result.value };
  }
  if (found === null) {
    if (otherCurve) fail("migration-mismatch", "the transaction migrates another curve only");
    return unknownMigration("no-migration-instruction", tx.signature, null);
  }
  const { ix, value: migration } = found;
  if (migration.baseMint !== curve.baseMint || migration.quoteMint !== curve.quoteMint) {
    fail("migration-mismatch", "the migration's base and quote mints are not the curve's");
  }
  const payer = ix.accounts[PAYER];
  if (!tx.signers.includes(payer)) fail("migration-mismatch", "the migration payer (account 0) did not sign the transaction");
  if (curve.slot >= tx.slot && curve.status !== "migrated") {
    fail("migration-mismatch", "the curve read at or after the migration is not migrated");
  }
  return Object.freeze({
    state: "observed",
    programId: RAYDIUM_DEVNET_PROGRAM_IDS.launchLab, successorProgramId: RAYDIUM_DEVNET_PROGRAM_IDS.cpmm,
    signature: tx.signature, slot: tx.slot, layoutVersion: migration.layoutVersion,
    signers: Object.freeze([...tx.signers]), feePayer: tx.signers[0], payer,
    poolId: migration.poolId,
    lpMint: ix.accounts[CPMM_LP_MINT], ammConfig: ix.accounts[CPMM_CONFIG],
    platformConfig: ix.accounts[PLATFORM_CONFIG], globalConfig: ix.accounts[GLOBAL_CONFIG],
  });
}

function creatorFeeSide(code: number): CreatorFeeSide {
  if (code === 0) return "both-tokens";
  if (code === 1) return "token-0-only";
  return code === 2 ? "token-1-only" : fail("input", "successorPool: creator_fee_on is not 0, 1 or 2");
}

function observeSuccessor(value: unknown, migration: GraduationMigration, curve: GraduationCurve): GraduationSuccessor {
  if (migration.state !== "observed") return Object.freeze({ state: "unknown", reason: "no-observed-migration" });
  if (value === undefined) return Object.freeze({ state: "unknown", reason: "not-read" });
  const read = checkRead(value, "successorPool", true);
  if (read.address !== migration.poolId) fail("successor-mismatch", "successorPool: not the pool the migration created");
  if (read.owner !== RAYDIUM_DEVNET_PROGRAM_IDS.cpmm) fail("successor-mismatch", "successorPool: the owner is not the devnet CPMM program");
  if (read.slot < migration.slot) fail("successor-mismatch", "successorPool: read before the migration slot");
  const pool = refuseOnThrow(() => decodeRaydiumCpmmPool(read.data), "successor-mismatch", "successorPool");
  const sameMints = (pool.token0Mint === curve.baseMint && pool.token1Mint === curve.quoteMint) ||
    (pool.token0Mint === curve.quoteMint && pool.token1Mint === curve.baseMint);
  if (!sameMints) fail("successor-mismatch", "successorPool: its mints are not the curve's base and quote mints");
  if (pool.lpMint !== migration.lpMint) fail("successor-mismatch", "successorPool: its LP mint is not the migration's");
  if (pool.ammConfig !== migration.ammConfig) fail("successor-mismatch", "successorPool: its AmmConfig is not the migration's");
  if (pool.lpSupply < CPMM_UNMINTED_LP) fail("successor-mismatch", "successorPool: lp_supply is below the 100 units CPMM never mints");
  return Object.freeze({
    state: "observed", address: read.address, programId: read.owner, slot: read.slot,
    ammConfig: pool.ammConfig, lpMint: pool.lpMint, token0Mint: pool.token0Mint, token1Mint: pool.token1Mint,
    poolCreator: pool.poolCreator, lpSupply: pool.lpSupply, statusBits: pool.status,
    creatorFeeEnabled: pool.enableCreatorFee, creatorFeeOn: creatorFeeSide(pool.creatorFeeOn),
  });
}

function unknownFee(reason: "no-observed-successor" | "not-read" | "unreadable", ammConfig: string | null,
  detail: string | null): GraduationLiveFee {
  return Object.freeze({ state: "unknown", reason, ammConfig, detail });
}

function observeFee(value: unknown, successor: GraduationSuccessor): GraduationLiveFee {
  if (successor.state !== "observed") return unknownFee("no-observed-successor", null, null);
  if (value === undefined) return unknownFee("not-read", successor.ammConfig, null);
  const read = checkRead(value, "ammConfig", false);
  if (read.address !== successor.ammConfig) fail("fee-mismatch", "ammConfig: not the successor pool's AmmConfig account");
  if (read.owner !== RAYDIUM_DEVNET_PROGRAM_IDS.cpmm) return unknownFee("unreadable", read.address, "the owner is not the devnet CPMM program");
  if (!(read.data instanceof Uint8Array)) return unknownFee("unreadable", read.address, "no account bytes");
  try {
    return Object.freeze({
      state: "observed", ammConfig: read.address, slot: read.slot,
      fees: observeVenueFees("cpmm-amm-config", read.data, read.slot),
    });
  } catch (error) {
    if (error instanceof VenueFeeConfigError) return unknownFee("unreadable", read.address, error.code + ": " + error.message);
    throw error;
  }
}

function observeLp(value: unknown, successor: GraduationSuccessor, migration: GraduationMigration): GraduationLpProtection {
  if (successor.state !== "observed" || migration.state !== "observed") {
    return Object.freeze({ state: "unknown", reason: "no-observed-successor" });
  }
  if (value === undefined) return Object.freeze({ state: "unknown", reason: "not-read" });
  if (typeof value !== "object" || value === null) fail("input", "lp must be an object");
  const read = value as GraduationLpRead;
  if (checkWhole(read.slot, "lp.slot") < migration.slot) fail("successor-mismatch", "lp: read before the migration slot");
  // lp_supply minus the unminted 100 is the count a burn cannot lower, but only for reads at the pool's slot.
  const supplyWithoutBurns = read.slot === successor.slot ? successor.lpSupply - CPMM_UNMINTED_LP : null;
  const protection = refuseOnThrow(() => evaluateLpProtection({
    pool: successor.address, venue: "raydium-cpmm-devnet", source: read.source, slot: read.slot, observedAt: read.observedAt,
    lp: {
      kind: "fungible-lp", lpMint: successor.lpMint, mintSupply: read.mintSupply, supplyWithoutBurns,
      tokenAccounts: read.tokenAccounts, locks: read.locks,
    },
  }, read.asOf), "input", "lp");
  return protection.state === "unavailable" ? fail("input", "lp: a CPMM pool always has an LP token") : protection;
}

/**
 * The D8 record of one devnet LaunchLab graduation, from reads the caller already made.
 * Throws a LaunchLabGraduationError on a malformed read.
 * It also throws on a read from another graduation.
 */
export function observeLaunchLabGraduation(reads: LaunchLabGraduationReads): LaunchLabGraduationRecord {
  if (typeof reads !== "object" || reads === null) fail("input", "reads must be an object");
  const curve = observeCurve(reads.curve);
  const migration = observeMigration(reads.migration, curve);
  const successorPool = observeSuccessor(reads.successorPool, migration, curve);
  return Object.freeze({
    label: DEVNET_SCALED_LABEL,
    cluster: "devnet",
    curve,
    migration,
    successorPool,
    liveFee: observeFee(reads.ammConfig, successorPool),
    lpProtection: observeLp(reads.lp, successorPool, migration),
  });
}
