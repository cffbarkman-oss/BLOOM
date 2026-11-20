import { encodeBase58 } from "@bark/solana";

/**
 * Raydium LaunchLab PoolState, from the publicly published raydium_launchpad IDL.
 *
 * 429 bytes. A launch pool is a bonding curve: virtual_base and virtual_quote are the reserves the price
 * is computed from, real_base and real_quote are what has actually been deposited, and total_quote_fund_
 * raising is the migration target. Exposing only real reserves would misprice every trade before
 * migration.
 */

export const RAYDIUM_LAUNCHLAB_PROGRAM_ID = "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj";
export const LAUNCHLAB_POOL_SIZE = 429;
export const LAUNCHLAB_POOL_DISCRIMINATOR = "f7ede3f5d7c3de46";

export interface RaydiumLaunchPool {
  status: number;
  baseDecimals: number;
  quoteDecimals: number;
  supply: bigint;
  virtualBase: bigint;
  virtualQuote: bigint;
  realBase: bigint;
  realQuote: bigint;
  totalQuoteFundRaising: bigint;
  baseMint: string;
  quoteMint: string;
  baseVault: string;
  quoteVault: string;
  creator: string;
}

export class LaunchLabDecodeError extends Error {
  public override readonly name = "LaunchLabDecodeError";
}

function u64(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 7; i >= 0; i -= 1) value = (value << 8n) | BigInt(data[offset + i] as number);
  return value;
}

function pubkey(data: Uint8Array, offset: number): string {
  return encodeBase58(data.slice(offset, offset + 32));
}

export function decodeRaydiumLaunchPool(data: Uint8Array): RaydiumLaunchPool {
  if (data.length !== LAUNCHLAB_POOL_SIZE) throw new LaunchLabDecodeError("LaunchLab pool must be 429 bytes, got " + data.length);
  let disc = "";
  for (let i = 0; i < 8; i += 1) disc += (data[i] as number).toString(16).padStart(2, "0");
  if (disc !== LAUNCHLAB_POOL_DISCRIMINATOR) throw new LaunchLabDecodeError("Not a Raydium LaunchLab pool account");
  return {
    status: data[17] as number,
    baseDecimals: data[18] as number,
    quoteDecimals: data[19] as number,
    supply: u64(data, 21),
    virtualBase: u64(data, 37),
    virtualQuote: u64(data, 45),
    realBase: u64(data, 53),
    realQuote: u64(data, 61),
    totalQuoteFundRaising: u64(data, 69),
    baseMint: pubkey(data, 205),
    quoteMint: pubkey(data, 237),
    baseVault: pubkey(data, 269),
    quoteVault: pubkey(data, 301),
    creator: pubkey(data, 333),
  };
}

/**
 * Curve price from the virtual reserves. A launch pool prices on the virtual side, so using the real
 * reserves would understate the price by the virtual seed.
 */
export function launchPrice(pool: RaydiumLaunchPool): number {
  if (pool.virtualBase <= 0n) throw new Error("virtual base is zero: a launch price cannot be computed");
  const baseUi = Number(pool.virtualBase) / 10 ** pool.baseDecimals;
  const quoteUi = Number(pool.virtualQuote) / 10 ** pool.quoteDecimals;
  return quoteUi / baseUi;
}
