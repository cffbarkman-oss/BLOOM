import { encodeBase58, readProgramAccountData } from "@bark/solana";
import type { SolanaRpc } from "@bark/solana";

/**
 * BonkSwap Pool, from the published bonkswap IDL and the program id named by its Carbon decoder.
 *
 * 409 bytes with no discriminator: the IDL declares none. Six pubkeys, ten reserve/share amounts, a product
 * constant, the price, four fee accumulators, a farm count and a bump. Those amounts are u64 fixed-point
 * reserves, which is why they are exposed as bigints rather than floats.
 */

export const BONKSWAP_PROGRAM_ID = "BSwp6bEBihVLdqJRKGgzjcGLHkcTuzmSo1TQkHepzH8p";
export const BONKSWAP_POOL_SIZE = 417;
export const BONKSWAP_POOL_DISCRIMINATOR = "f19a6d0411b16dbc";

export interface BonkswapPool {
  tokenX: string;
  tokenY: string;
  poolXAccount: string;
  poolYAccount: string;
  admin: string;
  projectOwner: string;
  tokenXReserve: bigint;
  tokenYReserve: bigint;
  lpAccumulatorX: bigint;
  lpAccumulatorY: bigint;
  price: bigint;
  farmCount: bigint;
  bump: number;
}

export class BonkswapDecodeError extends Error {
  public override readonly name = "BonkswapDecodeError";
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

function pubkey(data: Uint8Array, offset: number): string {
  return encodeBase58(data.slice(offset, offset + 32));
}

export function decodeBonkswapPool(data: Uint8Array): BonkswapPool {
  if (data.length !== BONKSWAP_POOL_SIZE) throw new BonkswapDecodeError("BonkSwap pool must be 417 bytes, got " + data.length);
  let disc = "";
  for (let i = 0; i < 8; i += 1) disc += (data[i] as number).toString(16).padStart(2, "0");
  if (disc !== BONKSWAP_POOL_DISCRIMINATOR) throw new BonkswapDecodeError("Not a BonkSwap pool account");
  return {
    tokenX: pubkey(data, 8),
    tokenY: pubkey(data, 40),
    poolXAccount: pubkey(data, 72),
    poolYAccount: pubkey(data, 104),
    admin: pubkey(data, 136),
    projectOwner: pubkey(data, 168),
    tokenXReserve: u64(data, 200),
    tokenYReserve: u64(data, 208),
    lpAccumulatorX: u128(data, 312),
    lpAccumulatorY: u128(data, 328),
    price: u128(data, 344),
    farmCount: u64(data, 408),
    bump: data[416] as number,
  };
}

/** Reserve ratio, only valid when both reserves are positive. */
export function bonkswapReserveRatio(pool: Pick<BonkswapPool, "tokenXReserve" | "tokenYReserve">): number {
  if (pool.tokenXReserve <= 0n) throw new Error("token X reserve is zero: no ratio");
  return Number(pool.tokenYReserve) / Number(pool.tokenXReserve);
}
/**
 * A BonkSwap price from the vault balances, not the stored fields.
 *
 * The stored reserves lag the vaults (about 20% on the deep pool measured) and the stored price is a
 * constant shared by every pool, so neither can price a market. The vaults are read through
 * getTokenAccountBalance, which also returns the decimals, so no mint read is needed.
 */
export async function bonkswapSpotPrice(rpc: SolanaRpc, poolAddress: string): Promise<{ price: number; xReserve: bigint; yReserve: bigint }> {
  const account = await rpc.getAccountInfo(poolAddress);
  if (account === null) throw new Error("no account at " + poolAddress);
  const pool = decodeBonkswapPool(readProgramAccountData(account, {
    program: BONKSWAP_PROGRAM_ID, name: "BonkSwap pool", size: BONKSWAP_POOL_SIZE,
    discriminator: BONKSWAP_POOL_DISCRIMINATOR,
  }));
  const [x, y] = await Promise.all([
    rpc.getTokenAccountBalance(pool.poolXAccount),
    rpc.getTokenAccountBalance(pool.poolYAccount),
  ]);
  return { price: bonkswapPriceFromBalances(BigInt(x.amount), x.decimals, BigInt(y.amount), y.decimals), xReserve: BigInt(x.amount), yReserve: BigInt(y.amount) };
}

export function bonkswapPriceFromBalances(xAmount: bigint, xDecimals: number, yAmount: bigint, yDecimals: number): number {
  if (xAmount <= 0n) throw new Error("token X vault is empty: no price");
  if (!Number.isInteger(xDecimals) || !Number.isInteger(yDecimals)) throw new Error("decimals must be integers");
  const x = Number(xAmount) / 10 ** xDecimals;
  const y = Number(yAmount) / 10 ** yDecimals;
  const price = y / x;
  if (!Number.isFinite(price) || price <= 0) throw new Error("vault ratio produced no price");
  return price;
}
