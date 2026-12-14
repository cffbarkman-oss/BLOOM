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
 * pump.fun creator fee vault: address derivation and a read model of the
 * vault's collectable balance. Read only: no claim transaction, no signing,
 * no RPC.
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
 *   - Vault only, NOT the creator's total accrued fees. On the current
 *     program the creator's share of a trade first builds up on that coin's
 *     bonding curve: BondingCurveAccount.creatorFee (offset 125, "creator_fee
 *     (accrued)", in docs/pumpfun.md), the measured sell in docs/pumpfun.md
 *     ("accrued on the curve (creatorFeeUnclaimed grew)"), and the pinned
 *     creator_migration.rs, which refuses with CreatorFeesNotSwept while
 *     bonding_curve.creator_fee is not 0. Fees still held on curves are not
 *     in this figure; the recorded curve in the test fixtures holds
 *     110,997,350 lamports of them. How they reach the vault is not pinned
 *     here. Every result therefore carries coverage "vault-only" and names
 *     the figure vaultAccruedLamports: never show it as the creator's total.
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

/**
 * Collectable creator fees in one vault read.
 *
 * `coverage` is always "vault-only": the figure leaves out creator fees still
 * held on bonding curves (BondingCurveAccount.creatorFee), SPL-quoted vault
 * token accounts and PumpSwap's creator vault. A caller that shows it must
 * say it is the vault balance, not the creator's total accrued fees.
 */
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
      coverage: "vault-only";
      lamports: null;
      vaultAccruedLamports: null;
    }
  | {
      state: "observed";
      coverage: "vault-only";
      /** Whole native balance of the vault account. */
      lamports: bigint;
      /** Kept back by the program on collection; never paid out. */
      rentExemptMinimumLamports: bigint;
      /**
       * Lamports above the rent-exempt minimum, floored at 0, as the program
       * pays out from the vault. Vault only: creator fees still held on
       * bonding curves are not included.
       */
      vaultAccruedLamports: bigint;
    };

/** One caller-supplied read of a creator vault. */
export interface CreatorVaultRead {
  /** Creator key the caller has just observed (for example on the curve). */
  creator: PublicKey | string;
  /** Address the account was read at; must be the vault derived from `creator`. */
  address: PublicKey | string;
  /** The account at `address`, or `null` when the RPC reports no account. */
  account: RpcAccountInfo | null;
}

export interface CreatorVaultReadOptions {
  /**
   * Rent::minimum_balance(0) on the cluster read, if the caller has it from
   * the rent sysvar. Defaults to CREATOR_VAULT_RENT_EXEMPT_MINIMUM.
   */
  rentExemptMinimumLamports?: bigint;
  /**
   * Program the vault is derived under. Defaults to the pump program, as in
   * deriveCreatorVaultAddress.
   */
  programId?: PublicKey;
}

/**
 * Turns a caller-supplied read of a creator's vault into its collectable
 * balance.
 *
 * Throws AccountDecodeError when the read cannot be this creator's vault:
 *   - the address read is not deriveCreatorVaultAddress(creator).address, so
 *     a read of the creator's own wallet or of another creator's vault is
 *     refused, including when that read found no account;
 *   - the account is not a non-executable, System-owned account with no data
 *     (the program pays out with a System transfer from it).
 * The address check holds only for the address the caller states: the caller
 * must state the address it actually read.
 */
export function readCreatorVaultBalance(
  read: CreatorVaultRead,
  options: CreatorVaultReadOptions = {},
): CreatorVaultBalance {
  const rentExemptMinimumLamports = options.rentExemptMinimumLamports ?? CREATOR_VAULT_RENT_EXEMPT_MINIMUM;
  if (typeof rentExemptMinimumLamports !== "bigint" || rentExemptMinimumLamports < 0n) {
    throw new RangeError("rentExemptMinimumLamports must be a non-negative bigint");
  }
  const expected = deriveCreatorVaultAddress(read.creator, options.programId ?? PUMP_PROGRAM_ID).address;
  if (!expected.equals(read.address)) {
    throw new AccountDecodeError("Creator vault: the address read is not the vault derived from this creator");
  }
  const account = read.account;
  if (account === null) {
    return {
      state: "unknown",
      reason: "account-absent",
      coverage: "vault-only",
      lamports: null,
      vaultAccruedLamports: null,
    };
  }
  if (account.owner !== SYSTEM_PROGRAM.toBase58() || account.executable !== false) {
    throw new AccountDecodeError("Creator vault: expected a non-executable System-owned account");
  }
  if (decodeAccountData(account).length !== 0 || (account.space !== undefined && account.space !== 0)) {
    throw new AccountDecodeError("Creator vault: expected an account with no data");
  }
  const lamports = exactLamports(account.lamports);
  const vaultAccruedLamports = lamports > rentExemptMinimumLamports ? lamports - rentExemptMinimumLamports : 0n;
  return { state: "observed", coverage: "vault-only", lamports, rentExemptMinimumLamports, vaultAccruedLamports };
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
