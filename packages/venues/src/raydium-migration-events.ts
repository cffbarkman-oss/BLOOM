import { decodeBase58 } from "@bark/solana";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "./raydium-launchlab.js";
import { RAYDIUM_CPMM_PROGRAM_ID } from "./raydium-cpmm.js";

/**
 * A resolved, already-observed instruction (including inner instructions).
 * No signer, account resolver, instruction builder, or RPC client is involved.
 * A decoded identity is NOT proof of successful execution, finality, or liquidity.
 */
export interface RaydiumInstructionObservation {
  readonly programId: string;
  readonly slot: number;
  readonly signature: string;
  readonly data: Uint8Array;
  readonly accounts: readonly string[];
}

interface IdentityObservation {
  readonly programId: string;
  readonly slot: number;
  readonly signature: string;
  readonly poolId: string;
  readonly baseMint: string;
  readonly quoteMint: string;
  /** Pinned release and instruction variant, not the program's on-chain version. */
  readonly layoutVersion: string;
}

export interface LaunchLabMigrationObservation extends IdentityObservation {
  readonly kind: "migration";
  readonly mintOrder: "base-quote";
  readonly curveId: string;
  readonly successorProgramId: typeof RAYDIUM_CPMM_PROGRAM_ID;
}

export interface CpmmInitializationObservation extends IdentityObservation {
  readonly kind: "pool-initialization";
  /** baseMint/quoteMint carry protocol token_0/token_1 order, not economic pair orientation. */
  readonly mintOrder: "token-0-1";
}

export type RaydiumIdentityDecodeResult<T> =
  | { readonly status: "decoded"; readonly value: T }
  | { readonly status: "unsupported"; readonly reason: string };

const unsupported = (reason: string): RaydiumIdentityDecodeResult<never> => ({ status: "unsupported", reason });
const ZERO = "11111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const ASSOCIATED = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const RENT = "SysvarRent111111111111111111111111111111111";
const METADATA = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const LOCK = "LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE";
const CREATE_POOL_FEE_ACCOUNT = "DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8";

function validKey(key: unknown): key is string {
  if (typeof key !== "string" || key.length < 32 || key.length > 44) return false;
  try { return decodeBase58(key).length === 32; } catch { return false; }
}

function metadataValid(observation: RaydiumInstructionObservation): boolean {
  return Number.isSafeInteger(observation.slot) && observation.slot >= 0 &&
    typeof observation.signature === "string" && observation.signature.trim().length > 0 &&
    observation.data instanceof Uint8Array && Array.isArray(observation.accounts);
}

function validAccounts(accounts: readonly string[], minimum: number,
  fixed: readonly (readonly [number, string])[]): boolean {
  if (accounts.length < minimum) return false;
  for (const key of accounts) if (!validKey(key)) return false;
  return fixed.every(([index, key]) => accounts[index] === key);
}

function distinctIdentities(...keys: string[]): boolean {
  return keys.every(key => key !== ZERO) && new Set(keys).size === keys.length;
}

function discriminator(data: Uint8Array): string {
  return Buffer.from(data.subarray(0, 8)).toString("hex");
}

/**
 * Fixed identity prefix of the official Raydium LaunchLab 2026-09-09 IDL.
 * The 2026-12-21-2 IDL, which the devnet program has run since slot 535460444, holds the same entry.
 * Unknown argument tails are unsupported; documented remaining accounts are
 * not interpreted. See ../idl/README.md for the licence and immutable layout.
 */
export function decodeLaunchLabMigration(input: RaydiumInstructionObservation): RaydiumIdentityDecodeResult<LaunchLabMigrationObservation> {
  if (input.programId !== RAYDIUM_LAUNCHLAB_PROGRAM_ID) return unsupported("unexpected program id");
  if (!metadataValid(input)) return unsupported("invalid observation metadata");
  if (discriminator(input.data) !== "885cc8671cda908c") return unsupported("unknown migration discriminator");
  if (input.data.length !== 8) return unsupported("unknown migration data layout");
  if (!validAccounts(input.accounts, 28, [
    [4, RAYDIUM_CPMM_PROGRAM_ID], [13, LOCK], [22, TOKEN], [23, TOKEN_2022],
    [24, ASSOCIATED], [25, ZERO], [26, RENT], [27, METADATA],
  ])) return unsupported("unknown migration accounts layout");
  const baseMint = input.accounts[1], quoteMint = input.accounts[2], poolId = input.accounts[5], curveId = input.accounts[17];
  if (!distinctIdentities(baseMint, quoteMint, poolId, curveId)) return unsupported("invalid migration identities");
  return {
    status: "decoded",
    value: {
      kind: "migration", mintOrder: "base-quote",
      programId: input.programId, slot: input.slot, signature: input.signature,
      baseMint, quoteMint, poolId, curveId, successorProgramId: RAYDIUM_CPMM_PROGRAM_ID,
      layoutVersion: "raydium-launchpad/2026-09-09/migrate_to_cpswap",
    },
  };
}

interface CpmmLayout {
  name: string;
  count: number;
  poolIndex: number;
  fixed: readonly (readonly [number, string])[];
  validData: (data: Uint8Array) => boolean;
}

const commonAddresses = [
  [12, CREATE_POOL_FEE_ACCOUNT], [14, TOKEN], [17, ASSOCIATED], [18, ZERO],
] as const;

const cpmmLayouts = new Map<string, CpmmLayout>([
  ["afaf6d1f0d989bed", {
    name: "initialize", count: 20, poolIndex: 3,
    fixed: [...commonAddresses, [19, RENT]],
    validData: data => data.length === 32,
  }],
  ["4399af27da102620", {
    name: "initialize_v2", count: 19, poolIndex: 3,
    fixed: commonAddresses,
    // The option and enum tags identify the known Borsh variant; the other
    // bytes remain opaque. No fee or reserve values are decoded or computed.
    validData: data => (data.length === 33 && data[32] === 0) ||
      (data.length === 34 && data[32] === 1 && data[33] < 3),
  }],
  ["3f37fe4131b25979", {
    name: "initialize_with_permission", count: 21, poolIndex: 4,
    fixed: [[13, CREATE_POOL_FEE_ACCOUNT], [16, TOKEN], [19, ASSOCIATED], [20, ZERO]],
    validData: data => data.length === 33 && data[32] < 3,
  }],
]);

/** CPMM identity only, from the 2026-10-30 IDL. Includes the LaunchLab migration CPI variant. */
export function decodeCpmmPoolInitialization(input: RaydiumInstructionObservation): RaydiumIdentityDecodeResult<CpmmInitializationObservation> {
  if (input.programId !== RAYDIUM_CPMM_PROGRAM_ID) return unsupported("unexpected program id");
  if (!metadataValid(input)) return unsupported("invalid observation metadata");
  const layout = cpmmLayouts.get(discriminator(input.data));
  if (layout === undefined) return unsupported("unknown pool initialization discriminator");
  if (!layout.validData(input.data)) return unsupported("unknown pool initialization data layout");
  if (!validAccounts(input.accounts, layout.count, layout.fixed)) return unsupported("unknown pool initialization accounts layout");
  const poolId = input.accounts[layout.poolIndex];
  const baseMint = input.accounts[layout.poolIndex + 1];
  const quoteMint = input.accounts[layout.poolIndex + 2];
  if (!distinctIdentities(baseMint, quoteMint, poolId)) return unsupported("invalid pool initialization identities");
  return {
    status: "decoded",
    value: {
      kind: "pool-initialization", mintOrder: "token-0-1",
      programId: input.programId, slot: input.slot, signature: input.signature,
      baseMint, quoteMint, poolId,
      layoutVersion: "raydium-cp-swap/2026-10-30/" + layout.name,
    },
  };
}
