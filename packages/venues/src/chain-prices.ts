import {
  NATIVE_SOL_MINT, readProgramAccountData,
  type ProgramAccountDataContract, type RpcAccountInfo, type SolanaRpc,
} from "@bark/solana";
import { clmmPriceFromSqrtPrice, dlmmPriceFromActiveId, priceFromReserves, type VenueSpotPrice } from "./onchain-price.js";
import { decodeMeteoraLbPair, METEORA_DLMM_PROGRAM_ID, LB_PAIR_SIZE, LB_PAIR_DISCRIMINATOR } from "./meteora-dlmm.js";
import { decodeOrcaWhirlpool, ORCA_WHIRLPOOL_PROGRAM_ID, WHIRLPOOL_ACCOUNT_SIZE, WHIRLPOOL_DISCRIMINATOR } from "./orca-whirlpool.js";
import { decodeRaydiumAmmV4, RAYDIUM_AMM_V4_PROGRAM_ID, AMM_V4_ACCOUNT_SIZE, type RaydiumAmmV4Pool } from "./raydium-amm.js";
import { ammVaultAmount } from "./raydium-amm-vault.js";
import { decodeRaydiumClmmPool, RAYDIUM_CLMM_PROGRAM_ID, CLMM_POOL_SIZE, CLMM_POOL_DISCRIMINATOR } from "./raydium-clmm.js";

/**
 * The same pair, priced on several venues from chain state.
 *
 * Each venue is read with the rule its curve requires: reserves for constant product, sqrt price for
 * concentrated liquidity, the active bin for DLMM. The point is not that the numbers are equal - fees
 * and range position make them differ - but that a difference can be traced to a curve rule instead of to
 * an index guess. All four prices come from one bank, so none of the difference is time between reads.
 */

export interface ChainQuote {
  venue: "raydium-amm-v4" | "raydium-clmm" | "orca-whirlpool" | "meteora-dlmm";
  pool: string;
  price: number;
}

const RAYDIUM_AMM_POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";

export const SOL_USDC_VENUES = [
  { venue: "raydium-amm-v4" as const, pool: RAYDIUM_AMM_POOL },
  { venue: "raydium-clmm" as const, pool: "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv" },
  { venue: "orca-whirlpool" as const, pool: "3PRT79bw3hoMd9S4uC8mPTKvJVgqGa2NuS7ZLX92RFNn" },
  { venue: "meteora-dlmm" as const, pool: "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6" },
];

function priceRange(prices: number[]): { low: number; high: number } {
  if (prices.length < 2) throw new Error("a spread needs at least two prices");
  let low = Infinity;
  let high = -Infinity;
  for (const price of prices) {
    if (!Number.isFinite(price) || price <= 0) throw new Error("every price must be positive and finite");
    low = Math.min(low, price);
    high = Math.max(high, price);
  }
  return { low, high };
}

export function spreadBps(prices: number[]): number {
  const { low, high } = priceRange(prices);
  return ((high - low) / low) * 10_000;
}

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL_DECIMALS = 9;
const USDC_DECIMALS = 6;

function poolBytes(account: RpcAccountInfo | null, pool: string, contract: ProgramAccountDataContract): Uint8Array {
  if (account === null) throw new Error("no account at " + pool);
  return readProgramAccountData(account, contract);
}

function raydiumAmmPool(account: RpcAccountInfo | null): RaydiumAmmV4Pool {
  // AMM v4 has no discriminator; the program and fixed packed size disambiguate its layout.
  return decodeRaydiumAmmV4(poolBytes(account, RAYDIUM_AMM_POOL, {
    program: RAYDIUM_AMM_V4_PROGRAM_ID, name: "Raydium AMM v4 pool", size: AMM_V4_ACCOUNT_SIZE,
  }));
}

/**
 * Prices the SOL/USDC venues from one bank, keeping the decoders' own price rules.
 *
 * The Raydium AMM pool names its two vaults, so it is read first, for those addresses only. One
 * getMultipleAccounts request then reads the four pools and both vaults, and every price comes from that
 * answer alone. One bad account refuses the whole set. Vault addresses that changed between the requests
 * refuse it too, because the balances read would not be the pool's.
 */
export async function readSolUsdcChainQuotes(rpc: SolanaRpc): Promise<ChainQuote[]> {
  const named = raydiumAmmPool(await rpc.getAccountInfo(RAYDIUM_AMM_POOL));
  const pools = SOL_USDC_VENUES.map((entry) => entry.pool);
  const bank = await rpc.getMultipleAccountsAt([...pools, named.coinVault, named.pcVault], "confirmed");
  const [coinVault, pcVault] = bank.value.slice(pools.length);

  const priceOf = (venue: ChainQuote["venue"], pool: string, account: RpcAccountInfo | null): number => {
    if (venue === "raydium-amm-v4") {
      const state = raydiumAmmPool(account);
      if (state.coinVault !== named.coinVault || state.pcVault !== named.pcVault) {
        throw new Error("Raydium AMM v4 pool " + pool + ": its vaults changed between the two reads");
      }
      return priceFromReserves(
        ammVaultAmount(coinVault, "coin", state.coinVault, state.coinMint),
        ammVaultAmount(pcVault, "pc", state.pcVault, state.pcMint),
        state.coinDecimals, state.pcDecimals,
      );
    }
    if (venue === "raydium-clmm") {
      const state = decodeRaydiumClmmPool(poolBytes(account, pool, {
        program: RAYDIUM_CLMM_PROGRAM_ID, name: "Raydium CLMM pool", size: CLMM_POOL_SIZE,
        discriminator: CLMM_POOL_DISCRIMINATOR,
      }));
      return clmmPriceFromSqrtPrice(state.sqrtPriceX64, state.mintDecimals0, state.mintDecimals1);
    }
    if (venue === "orca-whirlpool") {
      const state = decodeOrcaWhirlpool(poolBytes(account, pool, {
        program: ORCA_WHIRLPOOL_PROGRAM_ID, name: "Orca Whirlpool", size: WHIRLPOOL_ACCOUNT_SIZE,
        discriminator: WHIRLPOOL_DISCRIMINATOR,
      }));
      // A Whirlpool stores no decimals. The two mints prove them, so no mint or vault has to be read.
      if (state.tokenMintA !== NATIVE_SOL_MINT || state.tokenMintB !== USDC_MINT) {
        throw new Error("Orca Whirlpool " + pool + ": expected SOL/USDC, but it pairs " + state.tokenMintA + " with " + state.tokenMintB);
      }
      return clmmPriceFromSqrtPrice(state.sqrtPrice, SOL_DECIMALS, USDC_DECIMALS);
    }
    const state = decodeMeteoraLbPair(poolBytes(account, pool, {
      program: METEORA_DLMM_PROGRAM_ID, name: "Meteora DLMM pair", size: LB_PAIR_SIZE,
      discriminator: LB_PAIR_DISCRIMINATOR,
    }));
    return dlmmPriceFromActiveId(state.activeId, state.binStep, SOL_DECIMALS, USDC_DECIMALS);
  };
  return SOL_USDC_VENUES.map(({ venue, pool }, index) => ({ venue, pool, price: priceOf(venue, pool, bank.value[index]) }));
}

export function summarizeQuotes(quotes: ChainQuote[]): { low: number; high: number; spreadBps: number } {
  const prices = quotes.map((quote) => quote.price);
  const { low, high } = priceRange(prices);
  return { low, high, spreadBps: ((high - low) / low) * 10_000 };
}

export type { VenueSpotPrice };
