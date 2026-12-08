import { encodeBase58 } from "@bark/solana";

/**
 * Raydium CLMM PoolState, from the Apache-2.0 raydium-clmm source.
 *
 * 1544 bytes, which is the LEN the program declares: discriminator, bump, seven pubkeys, decimals,
 * tick spacing, liquidity, sqrt price, tick, growth and fee counters, three reward infos, bitmap,
 * padding, fund fees, timestamps, dynamic fee info and reserved space.
 *
 * Offsets up to the status byte, from the packed field widths: discriminator 0 (8), bump 8 (1),
 * seven pubkeys 9 (7 x 32), mint decimals 233 and 234 (1 each), tick spacing 235 (2), liquidity
 * 237 (16), sqrt price 253 (16), current tick 269 (4), two u16 paddings 273 (4), two fee growth
 * counters 277 (2 x 16), two protocol fee counters 309 (2 x 8), four swap amount counters 325
 * (4 x 16), status 389 (1), padding 390 (7). The three 169-byte reward infos start at 397, so
 * byte 397 is the first reward's state, not the pool status. The rest (bitmap 904, fee totals
 * 1032, fund fees 1064, open time 1080, recent epoch 1088, reserved 1096) ends at 1544.
 *
 * The price is the sqrt price, not the reserves: this is concentrated liquidity, the same rule that
 * corrected the Orca decoder.
 */

export const RAYDIUM_CLMM_PROGRAM_ID = "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK";
export const CLMM_POOL_SIZE = 1544;
export const CLMM_POOL_DISCRIMINATOR = "f7ede3f5d7c3de46";

export interface RaydiumClmmPool {
  ammConfig: string;
  owner: string;
  tokenMint0: string;
  tokenMint1: string;
  tokenVault0: string;
  tokenVault1: string;
  mintDecimals0: number;
  mintDecimals1: number;
  tickSpacing: number;
  liquidity: bigint;
  sqrtPriceX64: bigint;
  tickCurrent: number;
  status: number;
}

export class ClmmDecodeError extends Error {
  public override readonly name = "ClmmDecodeError";
}

function u64(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 7; i >= 0; i -= 1) value = (value << 8n) | BigInt(data[offset + i] as number);
  return value;
}

function u128(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 15; i >= 0; i -= 1) value = (value << 8n) | BigInt(data[offset + i] as number);
  return value;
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

export function decodeRaydiumClmmPool(data: Uint8Array): RaydiumClmmPool {
  if (data.length !== CLMM_POOL_SIZE) throw new ClmmDecodeError("CLMM pool must be 1544 bytes, got " + data.length);
  let disc = "";
  for (let i = 0; i < 8; i += 1) disc += (data[i] as number).toString(16).padStart(2, "0");
  if (disc !== CLMM_POOL_DISCRIMINATOR) throw new ClmmDecodeError("Not a Raydium CLMM pool account");
  return {
    ammConfig: pubkey(data, 9),
    owner: pubkey(data, 41),
    tokenMint0: pubkey(data, 73),
    tokenMint1: pubkey(data, 105),
    tokenVault0: pubkey(data, 137),
    tokenVault1: pubkey(data, 169),
    mintDecimals0: data[233] as number,
    mintDecimals1: data[234] as number,
    tickSpacing: u16(data, 235),
    liquidity: u128(data, 237),
    sqrtPriceX64: u128(data, 253),
    tickCurrent: i32(data, 269),
    status: data[389] as number,
  };
}
