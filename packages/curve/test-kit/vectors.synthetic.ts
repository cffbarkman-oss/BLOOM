import type { CurveParams, CurveState } from "../src/types.js";

/** §4 Reference vectors; §5a Case matrix and worked vectors A/E.
 * The fixture re-encodes the documented toy inputs and outputs in bigint.
 * Service-only is the explicitly selected 1,000 bps toy rate.
 */
export const toy = {
  synthetic: true,
  params: {
    maxSupply: 15n, saleInventory: 12n, teamTokens: 0n,
    netPoolTokens: 3n, grossPoolTokens: 3n, netQuoteTarget: 9n,
    tokenDecimals: 0, quoteAsset: { assetId: "synthetic-quote", decimals: 0 },
    openingPrice: { numerator: 3n, denominator: 16n },
    terminalPrice: { numerator: 3n, denominator: 1n },
    feeRates: { serviceBps: 1000, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
  } satisfies CurveParams,
  opening: { tokensSold: 0n, virtualTokenReserve: 16n, virtualQuoteReserve: 3n, actualQuoteReserve: 0n },
  afterBuy2: { tokensSold: 4n, virtualTokenReserve: 12n, virtualQuoteReserve: 4n, actualQuoteReserve: 1n },
  afterBuy5: { tokensSold: 9n, virtualTokenReserve: 7n, virtualQuoteReserve: 7n, actualQuoteReserve: 4n },
  afterRoundTrip: { tokensSold: 0n, virtualTokenReserve: 16n, virtualQuoteReserve: 4n, actualQuoteReserve: 1n },
  terminalOneShot: { tokensSold: 12n, virtualTokenReserve: 4n, virtualQuoteReserve: 12n, actualQuoteReserve: 9n },
  terminalSplit: { tokensSold: 12n, virtualTokenReserve: 4n, virtualQuoteReserve: 13n, actualQuoteReserve: 10n },
} as const;

/** §4 preferred_integer_synthetic_6x6; §4 ideal_a_endpoints.
 * The 6x6 unit assignment preserves the documented ideal price ratios.
 */
export const preferred = {
  synthetic: true,
  params: {
    maxSupply: 1_000_000_000_000_000n, saleInventory: 800000000000000n, teamTokens: 0n,
    netPoolTokens: 200000000000000n, grossPoolTokens: 200000000000000n, netQuoteTarget: 25000000000n,
    tokenDecimals: 6, quoteAsset: { assetId: "synthetic-quote", decimals: 6 },
    openingPrice: { numerator: 1n, denominator: 128000n },
    terminalPrice: { numerator: 1n, denominator: 8000n },
    feeRates: { serviceBps: 60, creatorBps: 3, restrictedSupportBps: 5, poolBps: 12 },
  } satisfies CurveParams,
  opening: {
    tokensSold: 0n, virtualTokenReserve: 1066666666666666n,
    virtualQuoteReserve: 8333333334n, actualQuoteReserve: 0n,
  } satisfies CurveState,
  terminal: {
    tokensSold: 800000000000000n, virtualTokenReserve: 266666666666666n,
    virtualQuoteReserve: 33333333337n, actualQuoteReserve: 25000000003n,
  } satisfies CurveState,
} as const;
