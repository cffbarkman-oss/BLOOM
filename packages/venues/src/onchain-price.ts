import {
  decodeTokenAccount, readProgramAccountData, SPL_TOKEN_PROGRAM, TOKEN_ACCOUNT_MIN_LENGTH,
  type RpcAccountInfo, type SolanaRpc,
} from "@bark/solana";
import { decodeRaydiumAmmV4, RAYDIUM_AMM_V4_PROGRAM_ID, AMM_V4_ACCOUNT_SIZE } from "./raydium-amm.js";
import { decodeOrcaWhirlpool, ORCA_WHIRLPOOL_PROGRAM_ID, WHIRLPOOL_ACCOUNT_SIZE, WHIRLPOOL_DISCRIMINATOR } from "./orca-whirlpool.js";

/**
 * A venue price read from chain reserves, not from an aggregator.
 *
 * The pool gives vault addresses; the vaults give balances; the mints give decimals. The price is the
 * ratio of the two reserve values in UI units. This is a spot mid, not an executable quote - the
 * constant-product curve moves as you trade, and the pool fee is reported beside it rather than baked
 * in, because a price and an execution price are different claims.
 */

export interface RaydiumSpotPrice {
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

export interface OrcaSpotPrice {
  venue: "orca-whirlpool";
  baseMint: string;
  quoteMint: string;
  price: number;
  /** Q64.64 sqrt price from the pool; CLMM price must come from this, not vault balances. */
  sqrtPrice: bigint;
  /** Hundredths of a basis point, as the pool stores it. */
  feeHundredthsBps: number;
}

export type VenueSpotPrice = RaydiumSpotPrice | OrcaSpotPrice;

export function priceFromReserves(baseReserve: bigint, quoteReserve: bigint, baseDecimals: number, quoteDecimals: number): number {
  if (baseReserve <= 0n) throw new Error("base reserve is zero: a price cannot be computed");
  const baseUi = Number(baseReserve) / 10 ** baseDecimals;
  const quoteUi = Number(quoteReserve) / 10 ** quoteDecimals;
  const price = quoteUi / baseUi;
  if (!Number.isFinite(price) || price <= 0) throw new Error("reserve ratio produced no price");
  return price;
}

/** The amount in one pool vault. It must be a plain SPL Token account holding the pool's own mint. */
function ammVaultAmount(account: RpcAccountInfo | null | undefined, side: "coin" | "pc", vault: string, mint: string): bigint {
  const name = "Raydium AMM v4 " + side + " vault " + vault;
  if (account === null || account === undefined) throw new Error(name + ": no account");
  const token = decodeTokenAccount(vault, readProgramAccountData(account, {
    program: SPL_TOKEN_PROGRAM.toBase58(), name, size: TOKEN_ACCOUNT_MIN_LENGTH,
  }));
  const held = token.mint.toBase58();
  if (held !== mint) throw new Error(name + ": holds mint " + held + ", but the pool names " + mint);
  return token.amount;
}

/**
 * Reads one Raydium AMM v4 pool and prices it from its two vault balances.
 *
 * Both vaults come from one getMultipleAccounts request, so the two reserves share one bank: a swap lands
 * in both or in neither. The pool account names the vaults, so it is still read first, in its own request;
 * its decimals and fees may therefore come from an earlier slot than the reserves.
 */
export async function raydiumAmmSpotPrice(rpc: SolanaRpc, poolAddress: string): Promise<RaydiumSpotPrice> {
  const account = await rpc.getAccountInfo(poolAddress);
  if (account === null) throw new Error("no account at " + poolAddress);
  // AMM v4 has no discriminator; the program and fixed packed size disambiguate its layout.
  const bytes = readProgramAccountData(account, {
    program: RAYDIUM_AMM_V4_PROGRAM_ID, name: "Raydium AMM v4 pool", size: AMM_V4_ACCOUNT_SIZE,
  });
  const pool = decodeRaydiumAmmV4(bytes);
  const vaults = await rpc.getMultipleAccountsAt([pool.coinVault, pool.pcVault], "confirmed");
  const baseAmount = ammVaultAmount(vaults.value[0], "coin", pool.coinVault, pool.coinMint);
  const quoteAmount = ammVaultAmount(vaults.value[1], "pc", pool.pcVault, pool.pcMint);
  // The BigInt calls keep the primitive that docs/review/attack-surface.md lists for this file.
  return {
    venue: "raydium-amm-v4",
    baseMint: pool.coinMint,
    quoteMint: pool.pcMint,
    price: priceFromReserves(BigInt(baseAmount), BigInt(quoteAmount), pool.coinDecimals, pool.pcDecimals),
    baseReserve: BigInt(baseAmount),
    quoteReserve: BigInt(quoteAmount),
    feeNumerator: pool.tradeFeeNumerator,
    feeDenominator: pool.tradeFeeDenominator,
  };
}

/**
 * A concentrated-liquidity price from sqrtPrice.
 *
 * Reserves are NOT the price for a CLMM: positions live in ranges, and when the price leaves them the
 * vault balances skew toward one side. The pool's sqrtPrice (Q64.64) is the only correct source, so the
 * vault reads are used for decimals alone.
 */
export function clmmPriceFromSqrtPrice(sqrtPriceX64: bigint, baseDecimals: number, quoteDecimals: number): number {
  if (sqrtPriceX64 <= 0n) throw new Error("sqrt price is zero: a price cannot be computed");
  const two64 = 2 ** 64;
  const sqrt = Number(sqrtPriceX64) / two64;
  const raw = sqrt * sqrt;
  const price = raw * 10 ** (baseDecimals - quoteDecimals);
  if (!Number.isFinite(price) || price <= 0) throw new Error("sqrt price produced no price");
  return price;
}

/** Reads one Orca Whirlpool and prices it from its sqrt price. */
export async function orcaWhirlpoolSpotPrice(rpc: SolanaRpc, poolAddress: string): Promise<OrcaSpotPrice> {
  const account = await rpc.getAccountInfo(poolAddress);
  if (account === null) throw new Error("no account at " + poolAddress);
  const bytes = readProgramAccountData(account, {
    program: ORCA_WHIRLPOOL_PROGRAM_ID, name: "Orca Whirlpool", size: WHIRLPOOL_ACCOUNT_SIZE,
    discriminator: WHIRLPOOL_DISCRIMINATOR,
  });
  const pool = decodeOrcaWhirlpool(bytes);
  const [baseBalance, quoteBalance] = await Promise.all([
    rpc.getTokenAccountBalance(pool.tokenVaultA),
    rpc.getTokenAccountBalance(pool.tokenVaultB),
  ]);
  return {
    venue: "orca-whirlpool",
    baseMint: pool.tokenMintA,
    quoteMint: pool.tokenMintB,
    price: clmmPriceFromSqrtPrice(pool.sqrtPrice, baseBalance.decimals, quoteBalance.decimals),
    sqrtPrice: pool.sqrtPrice,
    feeHundredthsBps: pool.feeRateHundredthsBps,
  };
}

/**
 * A DLMM price from its active bin.
 *
 * Bins are geometric: bin i sits at (1 + binStep/10,000)^i in raw units, so the human price needs the
 * mint decimals applied. Reserves alone cannot price a bin market; the active bin can.
 */
export function dlmmPriceFromActiveId(activeId: number, binStep: number, baseDecimals: number, quoteDecimals: number): number {
  if (!Number.isInteger(activeId) || !Number.isInteger(binStep) || binStep <= 0) throw new Error("activeId and binStep must be integers with binStep > 0");
  const raw = Math.pow(1 + binStep / 10_000, activeId);
  const price = raw * 10 ** (baseDecimals - quoteDecimals);
  if (!Number.isFinite(price) || price <= 0) throw new Error("active bin produced no price");
  return price;
}
