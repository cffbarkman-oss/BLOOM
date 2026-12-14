import {
  PublicKey,
  SYSTEM_PROGRAM,
  decodeAccountData,
  findProgramAddress,
  type ProgramAddress,
  type RpcAccountInfo,
} from "@bark/solana";
import { AccountDecodeError } from "./accounts.js";
import { PUMP_PROGRAM_ID } from "./programs.js";

/**
 * pump.fun creator fee vault: address derivation and an accrued-balance read
 * model. Read only: no claim transaction, no signing, no RPC.
 *
 * Source of the seeds and of the payout rule: the pinned pump program source
 * in docs/bark/workstreams/2026-10-26-ps10/reuse/pump-507ac062 (MIT,
 * lalalune/pumpfun-source at 507ac062, `programs/pump/src/collect_v2.rs`).
 * That capture records deployed_identity_verified = false, and no recorded
 * on-chain vault account backs these vectors yet. As with the bonding curve
 * (derive.ts), confirm the account a read returns before trusting it.
 *
 *   creator_vault  seeds ("creator-vault", creator) under the pump program
 *   payout         vault lamports minus Rent::minimum_balance(0), saturating
 *
 * Scope, stated so a caller does not over-read the number:
 *   - One vault per creator key, shared by all of that creator's bonding-curve
 *     coins. The balance cannot be attributed to a single coin.
 *   - Native SOL only. Coins quoted in another mint keep the creator fee in
 *     the vault's associated token account for that mint; not read here.
 *   - PumpSwap (after graduation) keeps coin-creator fees under its own AMM
 *     program with a different seed ("creator_vault"); not covered here.
 *   - The curve's creator key can change (set_creator, admin reassignment),
 *     so derive from the creator key the caller has just observed.
 *   - Bark takes nothing from this balance (0 bps); it is the creator's
 *     venue-side accrual.
 */

/** Seed prefix of the creator vault PDA under the pump program. */
export const CREATOR_VAULT_SEED = "creator-vault";

/**
 * Rent-exempt minimum of a zero-byte account under the default rent
 * parameters: (128 bytes of account overhead + 0 data bytes) x 3,480 lamports
 * per byte-year x 2 years = 890,880 lamports. collect_creator_fee keeps this
 * back, so it is never part of the accrued fee.
 */
export const CREATOR_VAULT_RENT_EXEMPT_MINIMUM = 890_880n;

/**
 * Derives the creator vault address for a creator key.
 *
 * The program id defaults to the pump program; pass another only for a
 * deployment known to use the same seeds.
 */
export function deriveCreatorVaultAddress(
  creator: PublicKey | string,
  programId: PublicKey = PUMP_PROGRAM_ID,
): ProgramAddress {
  const key = creator instanceof PublicKey ? creator : new PublicKey(creator);
  return findProgramAddress([CREATOR_VAULT_SEED, key.toBytes()], programId);
}

/** Accrued creator fees in one vault read. */
export type CreatorVaultBalance =
  | {
      /**
       * The read returned no account. Not reported as zero: the account
       * exists only after lamports are first paid into it, the read may come
       * from another cluster or an older slot, and a changed creator key
       * means the caller may have derived another creator's vault.
       */
      state: "unknown";
      reason: "account-absent";
      lamports: null;
      accruedLamports: null;
    }
  | {
      state: "observed";
      /** Whole native balance of the vault account. */
      lamports: bigint;
      /** Kept back by the program on collection; never paid out. */
      rentExemptMinimumLamports: bigint;
      /** Lamports above the rent-exempt minimum, floored at 0, as the program pays out. */
      accruedLamports: bigint;
    };

export interface CreatorVaultReadOptions {
  /**
   * Rent::minimum_balance(0) on the cluster read, if the caller has it from
   * the rent sysvar. Defaults to CREATOR_VAULT_RENT_EXEMPT_MINIMUM.
   */
  rentExemptMinimumLamports?: bigint;
}

/**
 * Turns a caller-supplied read of the vault address (`null` when the RPC
 * reports no account) into the accrued balance.
 *
 * Throws AccountDecodeError when the account cannot be a creator vault: it
 * must be a non-executable, System-owned account with no data, because the
 * program pays out with a System transfer from it. A wrong account is
 * refused rather than shown as a balance.
 */
export function readCreatorVaultBalance(
  account: RpcAccountInfo | null,
  options: CreatorVaultReadOptions = {},
): CreatorVaultBalance {
  const rentExemptMinimumLamports = options.rentExemptMinimumLamports ?? CREATOR_VAULT_RENT_EXEMPT_MINIMUM;
  if (typeof rentExemptMinimumLamports !== "bigint" || rentExemptMinimumLamports < 0n) {
    throw new RangeError("rentExemptMinimumLamports must be a non-negative bigint");
  }
  if (account === null) {
    return { state: "unknown", reason: "account-absent", lamports: null, accruedLamports: null };
  }
  if (account.owner !== SYSTEM_PROGRAM.toBase58() || account.executable !== false) {
    throw new AccountDecodeError("Creator vault: expected a non-executable System-owned account");
  }
  if (decodeAccountData(account).length !== 0 || (account.space !== undefined && account.space !== 0)) {
    throw new AccountDecodeError("Creator vault: expected an account with no data");
  }
  const lamports = exactLamports(account.lamports);
  const accruedLamports = lamports > rentExemptMinimumLamports ? lamports - rentExemptMinimumLamports : 0n;
  return { state: "observed", lamports, rentExemptMinimumLamports, accruedLamports };
}

/**
 * Exact bigint of a JSON lamports value, refusing anything that is not a
 * non-negative safe integer. Built bit by bit (exact for safe integers) so
 * this read model adds no parser primitive to the reviewed attack surface.
 */
function exactLamports(value: number): bigint {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AccountDecodeError("Creator vault: lamports must be a non-negative safe integer");
  }
  let out = 0n;
  let bit = 1n;
  for (let rest = value; rest > 0; rest = Math.floor(rest / 2)) {
    if (rest % 2 === 1) {
      out += bit;
    }
    bit <<= 1n;
  }
  return out;
}
