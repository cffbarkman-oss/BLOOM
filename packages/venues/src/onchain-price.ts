import type { SolanaRpc } from "@bark/solana";
import { decodeRaydiumAmmV4 } from "./raydium-amm.js";

/**
 * A venue price read from chain reserves, not from an aggregator.
 *
 * The pool gives vault addresses; the vaults give balances; the mints give decimals. The price is the
 * ratio of the two reserve values in UI units. This is a spot mid, not an executable quote - the
 * constant-product curve moves as you trade, and the pool fee is reported beside it rather than baked
 * in, because a price and an execution price are different claims.
 */

export interface VenueSpotPrice {
  venue: "raydium-amm-v4";
  baseMint: string;
  quoteMint: string;
  /** Quote units per base unit, from reserves at one slot. */
  price: number;
  baseReserve: bigint;
  quoteReserve: bigint;
  feeNumerator: bigint;
  feeDenominator: bigint;
}

export function priceFromReserves(baseReserve: bigint, quoteReserve: bigint, baseDecimals: number, quoteDecimals: number): number {
  if (baseReserve <= 0n) throw new Error("base reserve is zero: a price cannot be computed");
  const baseUi = Number(baseReserve) / 10 ** baseDecimals;
  const quoteUi = Number(quoteReserve) / 10 ** quoteDecimals;
  const price = quoteUi / baseUi;
  if (!Number.isFinite(price) || price <= 0) throw new Error("reserve ratio produced no price");
  return price;
}

/** Reads one Raydium AMM v4 pool and prices it from its two vault balances. */
export async function raydiumAmmSpotPrice(rpc: SolanaRpc, poolAddress: string): Promise<VenueSpotPrice> {
  const account = await rpc.getAccountInfo(poolAddress);
  if (account === null) throw new Error("no account at " + poolAddress);
  const bytes = new Uint8Array(Buffer.from(account.data[0], "base64"));
  const pool = decodeRaydiumAmmV4(bytes);
  const [baseBalance, quoteBalance] = await Promise.all([
    rpc.getTokenAccountBalance(pool.coinVault),
    rpc.getTokenAccountBalance(pool.pcVault),
  ]);
  return {
    venue: "raydium-amm-v4",
    baseMint: pool.coinMint,
    quoteMint: pool.pcMint,
    price: priceFromReserves(BigInt(baseBalance.amount), BigInt(quoteBalance.amount), pool.coinDecimals, pool.pcDecimals),
    baseReserve: BigInt(baseBalance.amount),
    quoteReserve: BigInt(quoteBalance.amount),
    feeNumerator: pool.tradeFeeNumerator,
    feeDenominator: pool.tradeFeeDenominator,
  };
}
