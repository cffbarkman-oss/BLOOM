import { LaunchLabClaimReadError, launchLabFeeVaultAddresses } from "./launchlab-claim-read.js";
import type {
  LaunchLabClaimRead, LaunchLabClaimReadRequest, LaunchLabClaimUnavailableReason, LaunchLabClaimUnknownReason, LaunchLabFeeVaultAddresses,
} from "./launchlab-claim-read.js";
import { DEVNET_SCALED_LABEL, RAYDIUM_DEVNET_PROGRAM_IDS } from "./launchlab-graduation-observe.js";
import type { CurveStatus, GraduationAccountRead, LaunchLabGraduationRecord, MigrationUnknownReason } from "./launchlab-graduation-observe.js";
import { CpmmDecodeError, decodeRaydiumCpmmPool } from "./raydium-cpmm.js";
import type { RaydiumCpmmPool } from "./raydium-cpmm.js";

/**
 * The creator fees of one devnet LaunchLab launch, from both places where they wait for a claim:
 *
 *   vault   the LaunchLab creator fee vault. Curve trades pay it, and ClaimCreatorFee empties it.
 *   pool    the CPMM pool from the graduation. Swaps add to two counters in it, and CollectCreatorFee empties them.
 *
 * readLaunchLabClaimBalance reads the vault only, so on its own it misses every fee earned after graduation.
 *
 * Each line has its own state, and a line without the state "observed" carries no amount. So a read that is
 * missing, partial, malformed, stale, not finalized or about another account never passes for 0.
 *
 * No total is given, on purpose. One vault holds the fees of every launch by one creator with one quote mint
 * (launchlab-claim-attribution.ts). A sum over launches would count that vault more than once.
 *
 * What the pool amounts are:
 *   - creator_fees_token_0 and creator_fees_token_1 in base units, given by economic side.
 *   - Before the protocol's share. The program takes it at collection, at a rate from CreatorFeeShare or AmmConfig.
 *     Neither is read here, so the creator can receive less.
 *   - The fees of the pool's own creator. PlatformConfig.platform_cp_creator can name another address than the
 *     launch creator. The line then says "other-creator" and gives no amount.
 *
 * Pure: no network, clock, key or stored value. No instruction is built, signed or sent. Bark charges no fee.
 * The caller makes the reads. A malformed record or read gives "unknown" and never throws.
 *
 * Sources: raydium-cp-swap (Apache-2.0) states/pool.rs, functions update_fees and settle_creator_fee, and
 * instructions/collect_creator_fee.rs; Raydium docs, pages "LaunchLab creator fees" and "CPMM fees".
 * All are pinned under phase-a/launchpad/research. Cited, not copied.
 */

/** A read this many slots behind `asOfSlot` is still current. It is about a minute at 400 ms per slot. */
export const LAUNCH_CLAIM_MAX_SLOT_AGE = 150;

/** When a read was made. */
export interface LaunchClaimReadPoint {
  readonly slot: number;
  /** Only a "finalized" read can be observed. An earlier one can still be rolled back. */
  readonly commitment: "finalized" | "confirmed" | "processed";
}

/** The successor pool account, as read. */
export interface LaunchClaimPoolRead extends GraduationAccountRead, LaunchClaimReadPoint {}

/** The answer of readLaunchLabClaimBalance for the launch creator. `slot` is the older slot of its two reads. */
export interface LaunchClaimVaultRead extends LaunchClaimReadPoint {
  readonly balance: LaunchLabClaimRead;
}

export interface LaunchClaimOverviewInput {
  /** What observeLaunchLabGraduation returned. It names the creator, the mints and the successor pool. */
  readonly graduation: LaunchLabGraduationRecord;
  /** Null when it was not read. */
  readonly vault: LaunchClaimVaultRead | null;
  /** The newest read of the successor pool. Null when it was not read or not found. */
  readonly pool: LaunchClaimPoolRead | null;
  /** The newest finalized slot the caller knows. Every age is measured from it. */
  readonly asOfSlot: number;
}

export type LaunchClaimReadProblem =
  /** The graduation record is malformed, contradicts itself or is not of the devnet program. */
  | "invalid-record"
  | "not-read"
  /** A field has the wrong type, or the bytes are not a whole CPMM pool account. */
  | "malformed-read"
  /** Another address or owner than the one this launch has. */
  | "wrong-account"
  | "not-finalized"
  /** `asOfSlot` is malformed, or behind the read. */
  | "age-unknown"
  /** More than LAUNCH_CLAIM_MAX_SLOT_AGE slots behind `asOfSlot`, or older than what the record already saw. */
  | "stale";

export type LaunchClaimVaultLine =
  | {
    readonly state: "observed";
    readonly slot: number;
    /** `amount` and `claimable` of the claim read, in base units of the quote mint. All launches of the creator share them. */
    readonly amount: bigint;
    readonly claimable: bigint;
  }
  | { readonly state: "unknown"; readonly slot: number | null; readonly reason: LaunchClaimReadProblem | LaunchLabClaimUnknownReason }
  | { readonly state: "unavailable"; readonly slot: number; readonly reason: LaunchLabClaimUnavailableReason };

export type LaunchClaimPoolLine =
  | {
    readonly state: "observed";
    readonly slot: number;
    /** Accrued and not yet collected, in base units of the quote mint and of the launched token. */
    readonly accruedQuote: bigint;
    readonly accruedBase: bigint;
    readonly basis: "before-protocol-share";
    /** False: this pool never charges a creator fee. Both amounts are then an observed 0n. */
    readonly creatorFeeEnabled: boolean;
  }
  /** The curve account itself says so at `slot`. There is no successor pool yet. */
  | { readonly state: "not-graduated"; readonly slot: number; readonly curveStatus: Exclude<CurveStatus, "migrated"> }
  /** The pool pays its creator fees to `poolCreator`, not to this launch's creator. */
  | { readonly state: "other-creator"; readonly slot: number; readonly poolCreator: string }
  | {
    readonly state: "unknown";
    readonly slot: number | null;
    readonly reason: LaunchClaimReadProblem
      /** The curve has migrated, or may have, and no finalized migration names its pool. */
      | "migration-not-observed"
      /** The pool's mints, LP mint or AmmConfig are not the ones of the migration. */
      | "contradicts-record"
      /** A counter holds fees that the pool's own fee mode never adds to it. */
      | "contradictory-fees";
  };

/** Base58 addresses from the graduation record. */
export type LaunchClaimIdentity = Readonly<Record<"curve" | "creator" | "baseMint" | "quoteMint", string>>;

export interface LaunchClaimOverview {
  readonly label: typeof DEVNET_SCALED_LABEL;
  /** Null when the record is invalid. `pool` is null while no finalized migration names one. */
  readonly launch: (LaunchClaimIdentity & { readonly pool: string | null }) | null;
  readonly vault: LaunchClaimVaultLine;
  readonly pool: LaunchClaimPoolLine;
}

type Fields = Readonly<Record<string, unknown>>;

/** The facts of a graduation record that both lines rest on. */
interface Launch extends LaunchClaimIdentity {
  readonly curveStatus: CurveStatus;
  readonly curveSlot: number;
  readonly vaults: LaunchLabFeeVaultAddresses;
  /** `since` is the newest slot where the record saw the pool. */
  readonly migration: { readonly pool: string; readonly lpMint: string; readonly ammConfig: string; readonly since: number } | null;
  /** True when nothing in the record hints at a migration. */
  readonly noMigrationSeen: boolean;
}

const U64_MAX = 0xffff_ffff_ffff_ffffn;

/** The reasons that leave the curve account as the last word. After any other, a migration may have landed. */
const NO_MIGRATION: readonly unknown[] =
  Object.freeze<MigrationUnknownReason[]>(["no-transaction", "transaction-failed", "no-migration-instruction"]);

// Typed as full records, so a reason added to the claim read fails the build here until it is listed.
const CLAIM_UNKNOWN: Readonly<Record<LaunchLabClaimUnknownReason, true>> = Object.freeze({
  "wrong-owner": true, "unqualified-token-program": true, "bad-data-length": true, "not-token-account": true, "wrong-mint": true,
  "wrong-authority": true, "frozen": true, "oversized-amount": true,
});
const CLAIM_UNAVAILABLE: Readonly<Record<LaunchLabClaimUnavailableReason, true>> = Object.freeze({
  "no-fee-vault": true, "read-failed": true, "malformed-response": true,
});

const isSlot = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isReason = <T extends string>(known: Readonly<Record<T, true>>, value: unknown): value is T =>
  typeof value === "string" && Object.hasOwn(known, value);
const fieldsOf = (value: unknown): Fields => typeof value === "object" && value !== null ? value as Fields : {};

/** A detached copy that reads each own field once. It has no fields when there is no such copy. */
function copyOf(value: unknown): Fields {
  try {
    return fieldsOf(structuredClone(value));
  } catch {
    return {}; // A getter that throws, a proxy or a function. The message could quote the caller.
  }
}

function launchOf(given: unknown): Launch | null {
  const { cluster, curve: curveRecord, migration, successorPool } = copyOf(given);
  const { programId, address: curve, status: curveStatus, slot: curveSlot, creator, baseMint, quoteMint } = fieldsOf(curveRecord);
  if (cluster !== "devnet" || !isText(curve) || !isSlot(curveSlot) || !isText(creator) || !isText(baseMint) || !isText(quoteMint)
    || (curveStatus !== "funding" && curveStatus !== "awaiting-migration" && curveStatus !== "migrated")) return null;
  let vaults: LaunchLabFeeVaultAddresses;
  try {
    // It refuses every program but devnet LaunchLab, and a creator or quote mint that is no address.
    vaults = launchLabFeeVaultAddresses({ programId, kind: "creator", owner: creator, quoteMint } as LaunchLabClaimReadRequest);
  } catch (error) {
    if (error instanceof LaunchLabClaimReadError) return null;
    throw error;
  }
  const launch = { curve, curveStatus, curveSlot, creator, baseMint, quoteMint, vaults } as const;

  const { state, reason, slot: migratedAt, poolId: pool, lpMint, ammConfig } = fieldsOf(migration);
  if (state === "unknown") return { ...launch, migration: null, noMigrationSeen: NO_MIGRATION.includes(reason) };
  if (state !== "observed" || !isSlot(migratedAt) || !isText(pool) || !isText(lpMint) || !isText(ammConfig)) return null;
  const seen = fieldsOf(successorPool);
  const seenAt = seen.state === "observed" ? seen.slot : migratedAt;
  // A curve read at or after its own migration can only be migrated.
  if (!isSlot(seenAt) || (curveSlot >= migratedAt && curveStatus !== "migrated")) return null;
  return { ...launch, migration: { pool, lpMint, ammConfig, since: Math.max(migratedAt, seenAt) }, noMigrationSeen: false };
}

function ageProblem(slot: number, asOfSlot: unknown, since: number): "age-unknown" | "stale" | null {
  if (!isSlot(asOfSlot) || slot > asOfSlot) return "age-unknown";
  return asOfSlot - slot > LAUNCH_CLAIM_MAX_SLOT_AGE || slot < since ? "stale" : null;
}

/** What one listed vault holds. An absent one holds nothing. Null for any other state. */
function heldBy({ state, amount }: Fields): bigint | null {
  if (state === "absent") return 0n;
  return state === "observed" && typeof amount === "bigint" && amount >= 0n ? amount : null;
}

function vaultLine(given: unknown, launch: Launch | null, asOfSlot: unknown): LaunchClaimVaultLine {
  const unknown = (reason: LaunchClaimReadProblem | LaunchLabClaimUnknownReason, slot: number | null = null) =>
    ({ state: "unknown", slot, reason }) as const;
  if (launch === null) return unknown("invalid-record");
  if (given === null || given === undefined) return unknown("not-read");
  const { slot, commitment, balance } = copyOf(given);
  const { state, reason, amount, claimable, vaults } = fieldsOf(balance);
  if (!isSlot(slot) || !Array.isArray(vaults)) return unknown("malformed-read");
  // The claim read lists the current vault, then the legacy one, whatever its state.
  const current = fieldsOf(vaults[0]);
  const legacy = fieldsOf(vaults[1]);
  if (current.address !== launch.vaults.current || legacy.address !== launch.vaults.legacy) return unknown("wrong-account", slot);
  if (commitment !== "finalized") return unknown("not-finalized", slot);
  const problem = ageProblem(slot, asOfSlot, 0);
  if (problem !== null) return unknown(problem, slot);

  if (state === "unknown" && isReason(CLAIM_UNKNOWN, reason)) return unknown(reason, slot);
  if (state === "unavailable" && isReason(CLAIM_UNAVAILABLE, reason)) return { state, slot, reason };
  const now = heldBy(current);
  const left = heldBy(legacy);
  if (state !== "observed" || now === null || left === null || (current.state === "absent" && legacy.state === "absent")
    || claimable !== now || amount !== now + left || now + left > U64_MAX) return unknown("malformed-read", slot);
  return { state, slot, amount: now + left, claimable: now };
}

/** update_fees adds nothing while the fee is off, and only ever to token 0 in mode 1 or token 1 in mode 2. */
function feesFitMode({ enableCreatorFee, creatorFeeOn, creatorFeesToken0, creatorFeesToken1 }: RaydiumCpmmPool): boolean {
  return (creatorFeesToken0 === 0n || (enableCreatorFee && creatorFeeOn !== 2))
    && (creatorFeesToken1 === 0n || (enableCreatorFee && creatorFeeOn !== 1));
}

function poolLine(given: unknown, launch: Launch | null, asOfSlot: unknown): LaunchClaimPoolLine {
  const unknown = (reason: Extract<LaunchClaimPoolLine, { state: "unknown" }>["reason"], slot: number | null = null) =>
    ({ state: "unknown", slot, reason }) as const;
  if (launch === null) return unknown("invalid-record");
  const { migration, curveStatus, curveSlot } = launch;
  if (migration === null) {
    if (curveStatus === "migrated" || !launch.noMigrationSeen) return unknown("migration-not-observed", curveSlot);
    const problem = ageProblem(curveSlot, asOfSlot, 0);
    return problem === null ? { state: "not-graduated", slot: curveSlot, curveStatus } : unknown(problem, curveSlot);
  }

  if (given === null || given === undefined) return unknown("not-read");
  const { address, owner, slot, commitment, data } = copyOf(given);
  if (!isSlot(slot) || !(data instanceof Uint8Array)) return unknown("malformed-read");
  if (address !== migration.pool || owner !== RAYDIUM_DEVNET_PROGRAM_IDS.cpmm) return unknown("wrong-account", slot);
  if (commitment !== "finalized") return unknown("not-finalized", slot);
  const problem = ageProblem(slot, asOfSlot, migration.since);
  if (problem !== null) return unknown(problem, slot);

  let pool: RaydiumCpmmPool;
  try {
    pool = decodeRaydiumCpmmPool(data);
  } catch (error) {
    if (error instanceof CpmmDecodeError) return unknown("malformed-read", slot);
    throw error;
  }
  // Token 0 and 1 are sorted by key bytes, so either side can be the quote.
  const quoteFirst = pool.token0Mint === launch.quoteMint && pool.token1Mint === launch.baseMint;
  const baseFirst = pool.token0Mint === launch.baseMint && pool.token1Mint === launch.quoteMint;
  if (quoteFirst === baseFirst || pool.lpMint !== migration.lpMint || pool.ammConfig !== migration.ammConfig) {
    return unknown("contradicts-record", slot);
  }
  if (!feesFitMode(pool)) return unknown("contradictory-fees", slot);
  if (pool.poolCreator !== launch.creator) return { state: "other-creator", slot, poolCreator: pool.poolCreator };
  return {
    state: "observed", slot,
    accruedQuote: quoteFirst ? pool.creatorFeesToken0 : pool.creatorFeesToken1,
    accruedBase: quoteFirst ? pool.creatorFeesToken1 : pool.creatorFeesToken0,
    basis: "before-protocol-share", creatorFeeEnabled: pool.enableCreatorFee,
  };
}

/** See the top of this file for what each line means. */
export function viewLaunchClaimOverview(input: LaunchClaimOverviewInput): LaunchClaimOverview {
  const { graduation, vault, pool, asOfSlot } = fieldsOf(input);
  const launch = launchOf(graduation);
  return {
    label: DEVNET_SCALED_LABEL,
    launch: launch === null ? null : {
      curve: launch.curve, creator: launch.creator, baseMint: launch.baseMint, quoteMint: launch.quoteMint, pool: launch.migration?.pool ?? null,
    },
    vault: vaultLine(vault, launch, asOfSlot),
    pool: poolLine(pool, launch, asOfSlot),
  };
}
