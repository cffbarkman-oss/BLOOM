import { encodeBase58 } from "@bark/solana";

/**
 * Meteora DLMM LbPair, decoded from the official lb_clmm 0.12.0 IDL.
 *
 * The IDL field walk (nested StaticParameters/VariableParameters/RewardInfo included) totals 904 bytes,
 * discriminator first. Only the fields a price or a pool identity needs are exposed: mints, reserves,
 * active bin, bin step, status, creator and version.
 *
 * DLMM is a bin-based concentrated market: reserves alone do not give a price, activeId plus binStep do.
 */

export const METEORA_DLMM_PROGRAM_ID = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
export const LB_PAIR_SIZE = 904;
export const LB_PAIR_DISCRIMINATOR = "210b3162b565b10d";

export interface MeteoraLbPair {
  tokenXMint: string;
  tokenYMint: string;
  reserveX: string;
  reserveY: string;
  /** Bin the market is currently centred on. */
  activeId: number;
  binStep: number;
  status: number;
  creator: string;
  version: number;
  activationPoint: bigint;
  lastUpdatedAt: bigint;
}

export class DlmmDecodeError extends Error {
  public override readonly name = "DlmmDecodeError";
}

function u64(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 7; i >= 0; i -= 1) value = (value << 8n) | BigInt(data[offset + i] as number);
  return value;
}

function i64(data: Uint8Array, offset: number): bigint {
  const unsigned = u64(data, offset);
  return unsigned >= 2n ** 63n ? unsigned - 2n ** 64n : unsigned;
}

function u16(data: Uint8Array, offset: number): number {
  return (data[offset] as number) | ((data[offset + 1] as number) << 8);
}

function i32(data: Uint8Array, offset: number): number {
  return ((data[offset] as number) | ((data[offset + 1] as number) << 8) | ((data[offset + 2] as number) << 16) | ((data[offset + 3] as number) << 24)) | 0;
}

function pubkey(data: Uint8Array, offset: number): string {
  return encodeBase58(data.slice(offset, offset + 32));
}

export function decodeMeteoraLbPair(data: Uint8Array): MeteoraLbPair {
  if (data.length !== LB_PAIR_SIZE) throw new DlmmDecodeError("LbPair must be 904 bytes, got " + data.length);
  let disc = "";
  for (let i = 0; i < 8; i += 1) disc += (data[i] as number).toString(16).padStart(2, "0");
  if (disc !== LB_PAIR_DISCRIMINATOR) throw new DlmmDecodeError("Not a Meteora DLMM LbPair account");
  return {
    tokenXMint: pubkey(data, 88),
    tokenYMint: pubkey(data, 120),
    reserveX: pubkey(data, 152),
    reserveY: pubkey(data, 184),
    activeId: i32(data, 76),
    binStep: u16(data, 80),
    status: data[82] as number,
    creator: pubkey(data, 848),
    version: data[882] as number,
    activationPoint: u64(data, 816),
    lastUpdatedAt: i64(data, 712),
  };
}
