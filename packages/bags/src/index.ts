import { encodeBase58 } from "@bark/solana";

/**
 * The two Meteora programs bags.fm actually runs on, decoded from Meteora's official IDLs.
 *
 * Corrected finding: this module used to call cpamdp... the "bags Swap" program. It is not. It is
 * Meteora DAMM v2 (cp_amm v0.2.5), and dbcij3... is Meteora Dynamic Bonding Curve (dynamic_bonding_curve
 * v0.2.2), not a "bags Swap2". Both publish IDLs, so this file is derived from them rather than from
 * instruction-shape guesswork.
 *
 * Offsets below come from the MIT-licensed @meteora-ag/cp-amm-sdk 1.5.1 and
 * @meteora-ag/dynamic-bonding-curve-sdk 2.0.1 IDLs in ../idl (see provenance there).
 * scripts/meteora-offsets.mjs derives offsets by walking the explicitly padded,
 * fixed-width fields; a test checks these constants against its output.
 */

export const METEORA_DAMM_V2_PROGRAM_ID = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";
export const METEORA_DBC_PROGRAM_ID = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";

/** Account discriminators, first eight bytes of every account, from the IDLs. */
export const ACCOUNT_DISCRIMINATORS = {
  pool: "f19a6d0411b16dbc",
  virtualPool: "d5e005d16245775c",
} as const;

/** Full account sizes; decoders require the known prefix, not the entire account. */
export const ACCOUNT_SIZES = {
  pool: 1112,
  virtualPool: 424,
} as const;

/** Absolute byte offsets, including the eight-byte discriminator. */
export const DAMM_V2_POOL_OFFSETS = {
  token_a_mint: 168,
  token_b_mint: 200,
  token_a_vault: 232,
  token_b_vault: 264,
  liquidity: 360,
  sqrt_price: 456,
  creator: 648,
  token_a_amount: 680,
  token_b_amount: 688,
  layout_version: 696,
} as const;

/** Absolute byte offsets of fields inside VirtualPool.pool_state. */
export const DBC_VIRTUAL_POOL_OFFSETS = {
  config: 72,
  creator: 104,
  base_mint: 136,
  base_vault: 168,
  quote_vault: 200,
  base_reserve: 232,
  quote_reserve: 240,
  sqrt_price: 280,
  is_migrated: 305,
  migration_progress: 308,
  creator_base_fee: 352,
  creator_quote_fee: 360,
} as const;

/**
 * Instruction discriminators. swap is shared by both programs, which is why a swap cannot be
 * attributed to one of them from its data alone - the program id in the message decides.
 */
export const INSTRUCTION_DISCRIMINATORS = {
  swap: "f8c69e91e17587c8",
  swap2: "414b3f4ceb5b5b88",
} as const;

export type MeteoraInstruction = "swap" | "swap2";

export class MeteoraDecodeError extends Error {
  public override readonly name = "MeteoraDecodeError";
}

function hex(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += (bytes[offset + i] as number).toString(16).padStart(2, "0");
  return out;
}

function u64(bytes: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 7; i >= 0; i -= 1) value = (value << 8n) | BigInt(bytes[offset + i] as number);
  return value;
}

function u128(bytes: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 15; i >= 0; i -= 1) value = (value << 8n) | BigInt(bytes[offset + i] as number);
  return value;
}

function pubkey(bytes: Uint8Array, offset: number): string {
  return encodeBase58(bytes.slice(offset, offset + 32));
}

export interface DammV2Pool {
  tokenAMint: string;
  tokenBMint: string;
  tokenAVault: string;
  tokenBVault: string;
  liquidity: bigint;
  sqrtPrice: bigint;
  creator: string;
  tokenAAmount: bigint;
  tokenBAmount: bigint;
  layoutVersion: number;
}

/** Meteora DAMM v2 Pool account (1112 bytes). Requires the fields below, not the whole account. */
export function decodeDammV2Pool(data: Uint8Array): DammV2Pool {
  const offsets = DAMM_V2_POOL_OFFSETS;
  if (data.length < offsets.layout_version + 1) throw new MeteoraDecodeError("DAMM v2 pool account is truncated: " + data.length + " bytes");
  if (hex(data, 0, 8) !== ACCOUNT_DISCRIMINATORS.pool) throw new MeteoraDecodeError("Not a Meteora DAMM v2 Pool account");
  // TODO(frontier: F15): decode the DAMM v2 circuit-breaker bitmask once its layout
  // is documented. The pinned IDL describes pool_status, not a circuit-breaker bitmask.
  return {
    tokenAMint: pubkey(data, offsets.token_a_mint),
    tokenBMint: pubkey(data, offsets.token_b_mint),
    tokenAVault: pubkey(data, offsets.token_a_vault),
    tokenBVault: pubkey(data, offsets.token_b_vault),
    liquidity: u128(data, offsets.liquidity),
    sqrtPrice: u128(data, offsets.sqrt_price),
    creator: pubkey(data, offsets.creator),
    tokenAAmount: u64(data, offsets.token_a_amount),
    tokenBAmount: u64(data, offsets.token_b_amount),
    layoutVersion: data[offsets.layout_version] as number,
  };
}

export interface DbcVirtualPool {
  config: string;
  creator: string;
  baseMint: string;
  baseVault: string;
  quoteVault: string;
  baseReserve: bigint;
  quoteReserve: bigint;
  sqrtPrice: bigint;
  isMigrated: boolean;
  migrationProgress: number;
  creatorBaseFee: bigint;
  creatorQuoteFee: bigint;
}

/** Meteora Dynamic Bonding Curve VirtualPool account (424 bytes). */
export function decodeDbcVirtualPool(data: Uint8Array): DbcVirtualPool {
  const offsets = DBC_VIRTUAL_POOL_OFFSETS;
  if (data.length < offsets.creator_quote_fee + 8) throw new MeteoraDecodeError("DBC virtual pool account is truncated: " + data.length + " bytes");
  if (hex(data, 0, 8) !== ACCOUNT_DISCRIMINATORS.virtualPool) throw new MeteoraDecodeError("Not a Meteora DBC VirtualPool account");
  const isMigrated = data[offsets.is_migrated];
  // The boolean projection knows only 0 and 1; an unsupported byte is not observed false.
  if (isMigrated !== 0 && isMigrated !== 1) throw new MeteoraDecodeError("Unsupported DBC is_migrated flag: " + isMigrated);
  return {
    config: pubkey(data, offsets.config),
    creator: pubkey(data, offsets.creator),
    baseMint: pubkey(data, offsets.base_mint),
    baseVault: pubkey(data, offsets.base_vault),
    quoteVault: pubkey(data, offsets.quote_vault),
    baseReserve: u64(data, offsets.base_reserve),
    quoteReserve: u64(data, offsets.quote_reserve),
    sqrtPrice: u128(data, offsets.sqrt_price),
    isMigrated: isMigrated === 1,
    migrationProgress: data[offsets.migration_progress] as number,
    creatorBaseFee: u64(data, offsets.creator_base_fee),
    creatorQuoteFee: u64(data, offsets.creator_quote_fee),
  };
}

/** Which Meteora instruction a data buffer carries, when it is one of the two swaps. */
export function identifyMeteoraInstruction(data: Uint8Array): MeteoraInstruction | null {
  if (data.length < 8) return null;
  const tag = hex(data, 0, 8);
  if (tag === INSTRUCTION_DISCRIMINATORS.swap) return "swap";
  if (tag === INSTRUCTION_DISCRIMINATORS.swap2) return "swap2";
  return null;
}
