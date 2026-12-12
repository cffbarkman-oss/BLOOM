import { encodeBase58 } from "@bark/solana";

/**
 * Raydium CPMM pool state, from the Apache-2.0 raydium-cp-swap source.
 *
 * PoolState is 637 bytes (8 discriminator + 10 pubkeys + 5 u8 + 7 u64 + two u8s of fee mode + 6 bytes
 * padding + 2 u64 creator fees + 28 u64 reserved), which is the LEN the program declares.
 *
 * The two fee-mode bytes follow the seven u64s: creator_fee_on at 8 + 10*32 + 5 + 7*8 = 389 and
 * enable_creator_fee at 390 (raydium-cp-swap@3d691227 states/pool.rs). The creator fee RATE is not in the
 * pool: it lives in the pool's AmmConfig account, which this module does not decode.
 *
 * CPMM is constant-product over the whole pool, so the vault-balance ratio IS the price here - unlike a
 * concentrated-liquidity pool, where reserves skew when price leaves the ranges.
 */

export const RAYDIUM_CPMM_PROGRAM_ID = "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";
export const CPMM_POOL_SIZE = 637;
export const CPMM_POOL_DISCRIMINATOR = "f7ede3f5d7c3de46";

export interface RaydiumCpmmPool {
  ammConfig: string;
  poolCreator: string;
  token0Vault: string;
  token1Vault: string;
  lpMint: string;
  token0Mint: string;
  token1Mint: string;
  /** Bit 0 disables deposit, bit 1 withdraw, bit 2 swap. */
  status: number;
  token0Decimals: number;
  token1Decimals: number;
  lpSupply: bigint;
  /**
   * Which token a creator fee is taken in (creator_fee_on, u8 at 389): 0 = BothToken, 1 = OnlyToken0,
   * 2 = OnlyToken1. It only matters while enableCreatorFee is true.
   */
  creatorFeeOn: number;
  /** enable_creator_fee (u8 at 390). False means the pool charges no creator fee, whatever the mode says. */
  enableCreatorFee: boolean;
  creatorFeesToken0: bigint;
  creatorFeesToken1: bigint;
}

export class CpmmDecodeError extends Error {
  public override readonly name = "CpmmDecodeError";
}

function u64(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 7; i >= 0; i -= 1) value = (value << 8n) | BigInt(data[offset + i] as number);
  return value;
}

function pubkey(data: Uint8Array, offset: number): string {
  return encodeBase58(data.slice(offset, offset + 32));
}

export function decodeRaydiumCpmmPool(data: Uint8Array): RaydiumCpmmPool {
  if (data.length !== CPMM_POOL_SIZE) {
    throw new CpmmDecodeError("CPMM pool must be 637 bytes, got " + data.length);
  }
  let disc = "";
  for (let i = 0; i < 8; i += 1) disc += (data[i] as number).toString(16).padStart(2, "0");
  if (disc !== CPMM_POOL_DISCRIMINATOR) throw new CpmmDecodeError("Not a Raydium CPMM pool account");
  // An unknown mode or a non-boolean flag is refused, never read as "no creator fee".
  const creatorFeeOn = data[389] as number;
  if (creatorFeeOn > 2) throw new CpmmDecodeError("CPMM creator_fee_on must be 0, 1 or 2, got " + creatorFeeOn);
  const enableCreatorFee = data[390] as number;
  if (enableCreatorFee > 1) {
    throw new CpmmDecodeError("CPMM enable_creator_fee must be 0 or 1, got " + enableCreatorFee);
  }
  return {
    ammConfig: pubkey(data, 8),
    poolCreator: pubkey(data, 40),
    token0Vault: pubkey(data, 72),
    token1Vault: pubkey(data, 104),
    lpMint: pubkey(data, 136),
    token0Mint: pubkey(data, 168),
    token1Mint: pubkey(data, 200),
    status: data[329] as number,
    token0Decimals: data[331] as number,
    token1Decimals: data[332] as number,
    lpSupply: u64(data, 333),
    creatorFeeOn,
    enableCreatorFee: enableCreatorFee === 1,
    creatorFeesToken0: u64(data, 397),
    creatorFeesToken1: u64(data, 405),
  };
}
