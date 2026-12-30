import { decodeAccountData, findProgramAddress, NATIVE_SOL_MINT, PublicKey, SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM } from "@bark/solana";
import type { RpcAccountInfo } from "@bark/solana";
import { LAUNCHLAB_DEVNET_PROGRAM_ID, LAUNCHLAB_TRADE_SEEDS } from "./launchlab-trade-ix.js";
import type { LaunchLabSeedAddress, LaunchLabTradeSeed } from "./launchlab-trade-ix.js";

/**
 * Read-only claim balances of LaunchLab fee vaults, creator and platform.
 * Devnet rehearsal step D10 needs it: the zero-amount claim drill.
 * Rehearsal script: scripts/frontier/devnet-e2e-rehearsal.mjs (R5, OD5).
 *
 * The answer is a balance in quote base units, or why there is none:
 *   - observed: every vault found passed each check. `amount` is what both vaults hold.
 *     `claimable` is the part a claim can move now: the current vault's balance.
 *   - unknown: an account is there, but not a trusted fee vault.
 *   - unavailable: no vault at all, or a failed or malformed read.
 * Only observed carries an amount, so nothing else passes for 0.
 * An observed `claimable` of 0 means nothing to claim. The deployed program then refuses the claim (2505).
 *
 * Nothing here claims, builds an instruction, signs or sends.
 * No fee is charged on this path.
 * Every program id but LAUNCHLAB_DEVNET_PROGRAM_ID is refused.
 * The injected port picks the cluster and commitment.
 * Checking them is the caller's job.
 *
 * Two addresses per vault. The 2026-12-07 release moved both fee vaults to prefixed seeds.
 * Until the 2026-12-21 upgrade, trades and both claims accepted either address.
 * The admin moved legacy balances with MigrateFeeVault, which also closes the legacy vault.
 * The deployed program (LAUNCHLAB_REVIEWED_DEPLOYMENT) has no MigrateFeeVault and claims from the current vault only.
 * So a balance left at a legacy address counts in `amount`, not in `claimable`.
 * A read of the current vault alone would hide that balance.
 * The recorded devnet vaults in the synthetic test show that case.
 * On 2026-12-30 no pool's legacy vault was open on devnet (docs/frontier/devnet-launchlab-layout-review.md).
 *
 * Read order: the legacy vault first, then the current one.
 * MigrateFeeVault moved the balance and closed the legacy vault at once.
 * Such a migration between the two reads can count the moved balance twice, but never drop it.
 * That holds while the port never answers from an older slot than before.
 *
 * Sources at LAUNCHLAB_DOCS_COMMIT (launchlab-trade-ix.ts), cited, not copied, per packages/venues/idl/NOTICE:
 *   - current seeds: the trade builders' LAUNCHLAB_TRADE_SEEDS entries, reused unchanged;
 *   - legacy seeds and both vault authorities: products/launchlab/instructions.mdx, section Fee-vault addresses;
 *   - the claim accounts: its sections ClaimCreatorFee and ClaimPlatformFeeFromVault;
 *   - the move and close: its section MigrateFeeVault and the 2026-12-07 fee-vault changelog entry.
 * Recorded devnet vaults in the test confirm every address and authority.
 *
 * SPL token account layout, 165 bytes, by offset:
 *   - 0 mint, 32 owner, 64 amount (u64), 72 delegate.
 *   - 108 state, 109 is_native, 121 delegated_amount, 129 close_authority.
 * Each COption tag is a u32, 0 or 1.
 * A vault passes only if the token program would accept it as an unfrozen account of the quote mint.
 * Its token owner must also be the vault authority of the requested kind.
 * The legacy seeds name no kind, so only that check keeps a creator legacy vault out of a platform balance, and the reverse.
 */

/** Whose fees: the pool creator's, or the platform's. */
export type LaunchLabFeeVaultKind = "creator" | "platform";

/** Which seeds gave a vault address. */
export type LaunchLabVaultDerivation = "current" | "legacy";

/** The seeds of one kind of fee vault. Each entry cites its sources at LAUNCHLAB_DOCS_COMMIT. */
export interface LaunchLabFeeVaultSeeds {
  /** Where trades pay now: the trade builders' own entry. */
  readonly current: LaunchLabTradeSeed;
  /** The address before 2026-12-07: the same 32-byte seeds with no prefix. */
  readonly legacy: { readonly addresses: readonly LaunchLabSeedAddress[]; readonly sources: readonly string[] };
  /** The PDA that owns the tokens of both vaults. One constant seed. */
  readonly authority: { readonly prefix: string; readonly sources: readonly string[] };
}

const FEE_VAULT_DOCS = "products/launchlab/instructions.mdx";
const FEE_VAULT_CHANGELOG = "reference/changelog/2026-12-07-launchlab-fee-vault-migration.mdx#the-fee-vault-change";

function vaultSeeds(current: LaunchLabTradeSeed, prefix: string, claim: string): LaunchLabFeeVaultSeeds {
  return Object.freeze({
    current,
    legacy: Object.freeze({
      addresses: current.addresses,
      sources: Object.freeze([FEE_VAULT_DOCS + "#fee-vault-addresses (legacy seeds)", claim + " (fee vault row)", FEE_VAULT_CHANGELOG]),
    }),
    authority: Object.freeze({
      prefix,
      sources: Object.freeze([FEE_VAULT_DOCS + "#fee-vault-addresses (vault authorities)", claim + " (fee_vault_authority row)",
        FEE_VAULT_CHANGELOG]),
    }),
  });
}

/** Every seed this module derives with. Nothing else is derived. */
export const LAUNCHLAB_FEE_VAULT_SEEDS: Readonly<Record<LaunchLabFeeVaultKind, LaunchLabFeeVaultSeeds>> = Object.freeze({
  creator: vaultSeeds(LAUNCHLAB_TRADE_SEEDS.creator_fee_vault, "creator_fee_vault_auth_seed",
    FEE_VAULT_DOCS + "#claimcreatorfee"),
  platform: vaultSeeds(LAUNCHLAB_TRADE_SEEDS.platform_fee_vault, "platform_fee_vault_auth_seed",
    FEE_VAULT_DOCS + "#claimplatformfeefromvault"),
});

/** Why an account that exists cannot give a trusted balance. Each one stops the drill. */
export type LaunchLabClaimUnknownReason =
  /** Not owned by the SPL Token program, or marked executable. */
  | "wrong-owner"
  /** Owned by Token-2022. Its extensions are not qualified, as in the trade builders. */
  | "unqualified-token-program"
  /** The data or its reported size is not 165 bytes. */
  | "bad-data-length"
  /** Not an initialized token account: a bad state byte or COption tag, or a native flag against the mint. */
  | "not-token-account"
  /** A token account of some other mint. */
  | "wrong-mint"
  /** Its token owner is not this kind's vault authority. */
  | "wrong-authority"
  /** Frozen: the token program would not move its balance. */
  | "frozen"
  /** More than the account can hold. Wrapped SOL above lamports minus rent, or a sum past u64. */
  | "oversized-amount";

/** Why no balance could be read at all. */
export type LaunchLabClaimUnavailableReason =
  /** Neither address holds an account. Never created, closed, or the owner or mint given is wrong. */
  | "no-fee-vault"
  /** The port threw or rejected. */
  | "read-failed"
  /** The port answered neither null nor a base64 account. */
  | "malformed-response";

/** What one address held: evidence only. The balance is the top-level answer. */
export type LaunchLabVaultRead = { readonly derivation: LaunchLabVaultDerivation; readonly address: string } & (
  | { readonly state: "observed"; readonly amount: bigint }
  | { readonly state: "absent" }
  | { readonly state: "unknown"; readonly reason: LaunchLabClaimUnknownReason }
  | { readonly state: "unavailable"; readonly reason: "read-failed" | "malformed-response" }
);

/** The claim balance of one owner and quote mint. `vaults` lists the current vault, then the legacy one. */
export type LaunchLabClaimRead =
  | {
    readonly state: "observed";
    /** What both vaults hold together. */
    readonly amount: bigint;
    /** What the current vault holds: the only vault the deployed program pays a claim from. Never above `amount`. */
    readonly claimable: bigint;
    readonly vaults: readonly LaunchLabVaultRead[];
  }
  | { readonly state: "unknown"; readonly reason: LaunchLabClaimUnknownReason; readonly vaults: readonly LaunchLabVaultRead[] }
  | { readonly state: "unavailable"; readonly reason: LaunchLabClaimUnavailableReason; readonly vaults: readonly LaunchLabVaultRead[] };

export interface LaunchLabClaimReadRequest {
  /** Only LAUNCHLAB_DEVNET_PROGRAM_ID is accepted. */
  programId: string;
  kind: LaunchLabFeeVaultKind;
  /** Creator: the pool creator's wallet. Platform: the PlatformConfig account, not its fee wallet. */
  owner: string;
  /** The pool's quote mint, for example wrapped SOL. */
  quoteMint: string;
}

/** The one read this module makes. SolanaRpc fits as it is. */
export interface LaunchLabClaimReadPort {
  getAccountInfo(address: string): Promise<RpcAccountInfo | null>;
}

/** Base58 addresses for one request. */
export interface LaunchLabFeeVaultAddresses {
  /** Where trades pay fees now. */
  readonly current: string;
  /** The address before 2026-12-07. Absent if never used, or once MigrateFeeVault closed it. No claim reaches it now. */
  readonly legacy: string;
  /** The PDA that must own the tokens in both vaults. */
  readonly authority: string;
}

export type LaunchLabClaimReadErrorCode =
  /** The request is not an object, or the port has no getAccountInfo function. */
  | "invalid-request"
  /** programId is not LAUNCHLAB_DEVNET_PROGRAM_ID. Mainnet and every other program are refused. */
  | "wrong-program"
  /** kind is neither "creator" nor "platform". */
  | "invalid-kind"
  /** owner or quoteMint is not a 32-byte base58 address string. */
  | "invalid-address";

/** Thrown before any read when the request itself is wrong. Messages never echo the refused value. */
export class LaunchLabClaimReadError extends Error {
  constructor(public readonly code: LaunchLabClaimReadErrorCode, message: string) {
    super(message);
    this.name = "LaunchLabClaimReadError";
  }
}

const PROGRAM = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID);
const NATIVE_MINT = new PublicKey(NATIVE_SOL_MINT);
const SPL_TOKEN_ID = SPL_TOKEN_PROGRAM.toBase58();
const TOKEN_2022_ID = TOKEN_2022_PROGRAM.toBase58();
const U64_MAX = 0xffff_ffff_ffff_ffffn;

/** The 32-byte seed that names the vault's owner, per kind. */
const OWNER_SEED: Readonly<Record<LaunchLabFeeVaultKind, LaunchLabSeedAddress>> = Object.freeze({
  creator: "creator",
  platform: "platform_config",
});

const TOKEN_ACCOUNT_SIZE = 165;
const MINT_OFFSET = 0;
const OWNER_OFFSET = 32;
const AMOUNT_OFFSET = 64;
const DELEGATE_OFFSET = 72;
const STATUS_OFFSET = 108;
const IS_NATIVE_OFFSET = 109;
const CLOSE_AUTHORITY_OFFSET = 129;
/** AccountState: 0 uninitialized, 1 initialized, 2 frozen. */
const INITIALIZED = 1;
const FROZEN = 2;

/** Padded base64 with nothing else in it. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function refusal(code: LaunchLabClaimReadErrorCode, message: string): LaunchLabClaimReadError {
  return new LaunchLabClaimReadError(code, message);
}

function addressOf(name: string, value: unknown): PublicKey {
  if (typeof value !== "string") throw refusal("invalid-address", name + " must be a base58 address string");
  try {
    return new PublicKey(value);
  } catch {
    throw refusal("invalid-address", name + " is not a 32-byte base58 address");
  }
}

interface VaultTarget {
  current: PublicKey;
  legacy: PublicKey;
  authority: PublicKey;
  quoteMint: PublicKey;
}

function vaultTarget(request: LaunchLabClaimReadRequest): VaultTarget {
  if (request === null || typeof request !== "object") throw refusal("invalid-request", "the request must be an object");
  if (request.programId !== LAUNCHLAB_DEVNET_PROGRAM_ID) {
    throw refusal("wrong-program", "only the devnet LaunchLab program " + LAUNCHLAB_DEVNET_PROGRAM_ID + " is accepted");
  }
  const kind = request.kind;
  if (kind !== "creator" && kind !== "platform") throw refusal("invalid-kind", "kind must be creator or platform");
  const owner = addressOf("owner", request.owner);
  const quoteMint = addressOf("quoteMint", request.quoteMint);
  const entry = LAUNCHLAB_FEE_VAULT_SEEDS[kind];
  const addressSeeds = entry.current.addresses.map(name => {
    if (name === "quote_mint") return quoteMint.toBytes();
    if (name === OWNER_SEED[kind]) return owner.toBytes();
    throw new Error("unexpected seed " + name + " for the " + kind + " fee vault");
  });
  return {
    current: findProgramAddress([entry.current.prefix, ...addressSeeds], PROGRAM).address,
    legacy: findProgramAddress(addressSeeds, PROGRAM).address,
    authority: findProgramAddress([entry.authority.prefix], PROGRAM).address,
    quoteMint,
  };
}

/** Both vault addresses and their authority, with no read. Throws as readLaunchLabClaimBalance does. */
export function launchLabFeeVaultAddresses(request: LaunchLabClaimReadRequest): LaunchLabFeeVaultAddresses {
  const target = vaultTarget(request);
  return { current: target.current.toBase58(), legacy: target.legacy.toBase58(), authority: target.authority.toBase58() };
}

/**
 * Reads the claim balance of one creator or platform for one quote mint. Two reads: the legacy vault, then the current.
 * Resolves to observed, unknown or unavailable; it never throws for what the port returns.
 * It throws LaunchLabClaimReadError before any read if the port or the request is wrong.
 */
export async function readLaunchLabClaimBalance(port: LaunchLabClaimReadPort, request: LaunchLabClaimReadRequest): Promise<LaunchLabClaimRead> {
  if (port === null || typeof port !== "object" || typeof port.getAccountInfo !== "function") {
    throw refusal("invalid-request", "the port must be an object with a getAccountInfo function");
  }
  const target = vaultTarget(request);
  // Legacy first: see "Read order" at the top of this file.
  const legacy = await readVault(port, "legacy", target.legacy, target);
  const current = await readVault(port, "current", target.current, target);
  return claimBalance(current, legacy);
}

async function readVault(port: LaunchLabClaimReadPort, derivation: LaunchLabVaultDerivation, address: PublicKey,
  target: VaultTarget): Promise<LaunchLabVaultRead> {
  const where = { derivation, address: address.toBase58() };
  let account: unknown;
  try {
    account = await port.getAccountInfo(where.address);
  } catch {
    // The error is dropped: its text can name the endpoint.
    return { ...where, state: "unavailable", reason: "read-failed" };
  }
  if (account === null) return { ...where, state: "absent" };
  if (!isBase64Account(account)) return { ...where, state: "unavailable", reason: "malformed-response" };
  const checked = checkedAmount(account, target);
  if (typeof checked === "string") return { ...where, state: "unknown", reason: checked };
  return { ...where, state: "observed", amount: checked };
}

function isBase64Account(value: unknown): value is RpcAccountInfo {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const { data, owner, executable, lamports, space } = value as Record<string, unknown>;
  return Array.isArray(data) && data.length === 2 && typeof data[0] === "string" && data[1] === "base64"
    && BASE64.test(data[0]) && typeof owner === "string" && typeof executable === "boolean"
    && typeof lamports === "number" && Number.isSafeInteger(lamports) && lamports >= 0
    && (space === undefined || (typeof space === "number" && Number.isSafeInteger(space) && space >= 0));
}

function tagIsValid(view: DataView, offset: number): boolean {
  const tag = view.getUint32(offset, true);
  return tag === 0 || tag === 1;
}

/** The amount, or the first failed check. The order is fixed. */
function checkedAmount(account: RpcAccountInfo, target: VaultTarget): LaunchLabClaimUnknownReason | bigint {
  if (account.owner === TOKEN_2022_ID) return "unqualified-token-program";
  if (account.owner !== SPL_TOKEN_ID || account.executable) return "wrong-owner";
  const data = decodeAccountData(account);
  if (data.length !== TOKEN_ACCOUNT_SIZE || (account.space !== undefined && account.space !== TOKEN_ACCOUNT_SIZE)) {
    return "bad-data-length";
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const status = data[STATUS_OFFSET];
  if ((status !== INITIALIZED && status !== FROZEN) || !tagIsValid(view, DELEGATE_OFFSET)
    || !tagIsValid(view, IS_NATIVE_OFFSET) || !tagIsValid(view, CLOSE_AUTHORITY_OFFSET)) {
    return "not-token-account";
  }
  if (!target.quoteMint.equals(data.subarray(MINT_OFFSET, MINT_OFFSET + 32))) return "wrong-mint";
  if (!target.authority.equals(data.subarray(OWNER_OFFSET, OWNER_OFFSET + 32))) return "wrong-authority";
  // The token program marks an account native exactly when its mint is wrapped SOL.
  const native = view.getUint32(IS_NATIVE_OFFSET, true) === 1;
  if (native !== target.quoteMint.equals(NATIVE_MINT)) return "not-token-account";
  if (status === FROZEN) return "frozen";
  const amount = view.getBigUint64(AMOUNT_OFFSET, true);
  // A native account holds amount plus rent reserve in lamports. Mixed bigint and number comparison is exact.
  if (native && amount + view.getBigUint64(IS_NATIVE_OFFSET + 4, true) > account.lamports) return "oversized-amount";
  return amount;
}

function heldBy(vault: LaunchLabVaultRead): bigint {
  // An absent vault holds nothing. This only counts once the other address held a checked vault.
  return vault.state === "observed" ? vault.amount : 0n;
}

function claimBalance(current: LaunchLabVaultRead, legacy: LaunchLabVaultRead): LaunchLabClaimRead {
  const vaults = [current, legacy];
  for (const vault of vaults) {
    if (vault.state === "unknown") return { state: "unknown", reason: vault.reason, vaults };
  }
  for (const vault of vaults) {
    if (vault.state === "unavailable") return { state: "unavailable", reason: vault.reason, vaults };
  }
  if (current.state === "absent" && legacy.state === "absent") return { state: "unavailable", reason: "no-fee-vault", vaults };
  const claimable = heldBy(current);
  const amount = claimable + heldBy(legacy);
  // Both vaults hold one mint, and a mint's supply fits in a u64.
  if (amount > U64_MAX) return { state: "unknown", reason: "oversized-amount", vaults };
  return { state: "observed", amount, claimable, vaults };
}
