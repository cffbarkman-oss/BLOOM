import { encodeBase58 } from "@bark/solana";

/**
 * The two Meteora programs bags.fm actually runs on, decoded from Meteora's official IDLs.
 *
 * Corrected finding: this module used to call cpamdp... the "bags Swap" program. It is not. It is
 * Meteora DAMM v2 (cp_amm v0.2.5), and dbcij3... is Meteora Dynamic Bonding Curve (dynamic_bonding_curve
 * v0.1.6), not a "bags Swap2". Both publish IDLs, so this file is derived from them rather than from
 * instruction-shape guesswork.
 *
 * Offsets below come from the committed IDLs: MeteoraAg/dynamic-bonding-curve idls/damm_v2.json
 * (cp_amm 0.2.5) and scripts/idl/release_0.1.6.json (dynamic_bonding_curve 0.1.6). Every offset is the
 * Borsh walk of the preceding fields, printed by a script over the IDL, not measured by hand.
 */

export const METEORA_DAMM_V2_PROGRAM_ID = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";
export const METEORA_DBC_PROGRAM_ID = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";

/** Account discriminators, first eight bytes of every account, from the IDLs. */
export const ACCOUNT_DISCRIMINATORS = {
  pool: "f19a6d0411b16dbc",
  virtualPool: "d5e005d16245775c",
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
  if (data.length < 697) throw new MeteoraDecodeError("DAMM v2 pool account is truncated: " + data.length + " bytes");
  if (hex(data, 0, 8) !== ACCOUNT_DISCRIMINATORS.pool) throw new MeteoraDecodeError("Not a Meteora DAMM v2 Pool account");
  return {
    tokenAMint: pubkey(data, 168),
    tokenBMint: pubkey(data, 200),
    tokenAVault: pubkey(data, 232),
    tokenBVault: pubkey(data, 264),
    liquidity: u128(data, 360),
    sqrtPrice: u128(data, 456),
    creator: pubkey(data, 648),
    tokenAAmount: u64(data, 680),
    tokenBAmount: u64(data, 688),
    layoutVersion: data[696] as number,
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
  if (data.length < 368) throw new MeteoraDecodeError("DBC virtual pool account is truncated: " + data.length + " bytes");
  if (hex(data, 0, 8) !== ACCOUNT_DISCRIMINATORS.virtualPool) throw new MeteoraDecodeError("Not a Meteora DBC VirtualPool account");
  return {
    config: pubkey(data, 72),
    creator: pubkey(data, 104),
    baseMint: pubkey(data, 136),
    baseVault: pubkey(data, 168),
    quoteVault: pubkey(data, 200),
    baseReserve: u64(data, 232),
    quoteReserve: u64(data, 240),
    sqrtPrice: u128(data, 280),
    isMigrated: (data[305] as number) === 1,
    migrationProgress: data[308] as number,
    creatorBaseFee: u64(data, 352),
    creatorQuoteFee: u64(data, 360),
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
