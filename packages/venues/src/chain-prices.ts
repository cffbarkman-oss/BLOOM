import { readProgramAccountData, type SolanaRpc } from "@bark/solana";
import { clmmPriceFromSqrtPrice, dlmmPriceFromActiveId, raydiumAmmSpotPrice, type VenueSpotPrice } from "./onchain-price.js";
import { decodeMeteoraLbPair, METEORA_DLMM_PROGRAM_ID, LB_PAIR_SIZE, LB_PAIR_DISCRIMINATOR } from "./meteora-dlmm.js";
import { decodeRaydiumClmmPool, RAYDIUM_CLMM_PROGRAM_ID, CLMM_POOL_SIZE, CLMM_POOL_DISCRIMINATOR } from "./raydium-clmm.js";

/**
 * The same pair, priced on several venues from chain state.
 *
 * Each venue is read with the rule its curve requires: reserves for constant product, sqrt price for
 * concentrated liquidity, the active bin for DLMM. The point is not that the numbers are equal - fees,
 * range position and staleness make them differ - but that a difference can be traced to a curve rule
 * instead of to an index guess.
 */

export interface ChainQuote {
  venue: "raydium-amm-v4" | "raydium-clmm" | "orca-whirlpool" | "meteora-dlmm";
  pool: string;
  price: number;
}

export const SOL_USDC_VENUES = [
  { venue: "raydium-amm-v4" as const, pool: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2" },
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

/** Reads the SOL/USDC venues in parallel, keeping the decoders' own price rules. */
export async function readSolUsdcChainQuotes(rpc: SolanaRpc): Promise<ChainQuote[]> {
  const read = async (venue: ChainQuote["venue"], pool: string): Promise<ChainQuote> => {
    if (venue === "raydium-amm-v4") {
      const spot = await raydiumAmmSpotPrice(rpc, pool);
      return { venue, pool, price: spot.price };
    }
    const account = await rpc.getAccountInfo(pool);
    if (account === null) throw new Error("no account at " + pool);
    if (venue === "raydium-clmm") {
      const bytes = readProgramAccountData(account, {
        program: RAYDIUM_CLMM_PROGRAM_ID, name: "Raydium CLMM pool", size: CLMM_POOL_SIZE,
        discriminator: CLMM_POOL_DISCRIMINATOR,
      });
      const state = decodeRaydiumClmmPool(bytes);
      return { venue, pool, price: clmmPriceFromSqrtPrice(state.sqrtPriceX64, state.mintDecimals0, state.mintDecimals1) };
    }
    if (venue === "orca-whirlpool") {
      const { orcaWhirlpoolSpotPrice } = await import("./onchain-price.js");
      const spot = await orcaWhirlpoolSpotPrice(rpc, pool);
      return { venue, pool, price: spot.price };
    }
    const pair = decodeMeteoraLbPair(readProgramAccountData(account, {
      program: METEORA_DLMM_PROGRAM_ID, name: "Meteora DLMM pair", size: LB_PAIR_SIZE,
      discriminator: LB_PAIR_DISCRIMINATOR,
    }));
    return { venue, pool, price: dlmmPriceFromActiveId(pair.activeId, pair.binStep, 9, 6) };
  };
  return Promise.all(SOL_USDC_VENUES.map((entry) => read(entry.venue, entry.pool)));
}

export function summarizeQuotes(quotes: ChainQuote[]): { low: number; high: number; spreadBps: number } {
  const prices = quotes.map((quote) => quote.price);
  const { low, high } = priceRange(prices);
  return { low, high, spreadBps: ((high - low) / low) * 10_000 };
}

export type { VenueSpotPrice };
