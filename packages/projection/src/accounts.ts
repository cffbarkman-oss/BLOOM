import { decodeBondingCurve, decodeGlobalConfig, decodeTradeEvent, PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { decodePool, PUMPSWAP_PROGRAM_ID } from "@bark/pumpswap";
import { decodeDbcVirtualPool, decodeDammV2Pool, METEORA_DBC_PROGRAM_ID, METEORA_DAMM_V2_PROGRAM_ID,
  type DbcVirtualPool, type DammV2Pool } from "@bark/bags";
import { decodeRaydiumLaunchPool, RAYDIUM_LAUNCHLAB_PROGRAM_ID, type RaydiumLaunchPool } from "@bark/venues";
import type { FixtureEvent, FixturePayload, AccountKind } from "./source.js";

/** An adapter for another venue can carry labelled decoded fields without changing the fold. */
export interface OtherVenueFact {
  readonly venue: "other";
  readonly fields: Readonly<Record<string, string | boolean | number | bigint>>;
}
export type CurveFact =
  | { readonly venue: "pumpfun"; readonly layout: "v1" | "v2"; readonly complete: boolean;
      readonly virtualTokenReserves: bigint; readonly virtualQuoteReserves: bigint;
      readonly realTokenReserves: bigint; readonly realQuoteReserves: bigint; readonly tokenTotalSupply: bigint }
  | ({ readonly venue: "meteora-dbc" } & Readonly<DbcVirtualPool>)
  | ({ readonly venue: "raydium-launchlab" } & Readonly<RaydiumLaunchPool>)
  | OtherVenueFact;

export type PoolFact =
  | { readonly venue: "pumpswap"; readonly baseMint: string; readonly quoteMint: string;
      readonly lpSupply: bigint }
  | ({ readonly venue: "meteora-damm-v2" } & Omit<Readonly<DammV2Pool>, "tokenAAmount" | "tokenBAmount"> &
      ({ readonly tokenAmountsStatus: "observed"; readonly tokenAAmount: bigint; readonly tokenBAmount: bigint }
        | { readonly tokenAmountsStatus: "unavailable"; readonly tokenAAmount: null; readonly tokenBAmount: null;
            readonly tokenAmountsUnavailableReason: string }))
  | OtherVenueFact;

export type SwapState = "swaps paused" | "swaps not paused";
export type AccountPayload = Extract<FixturePayload, {type: "account"}>;
export type AccountFact =
  | { kind: "curve"; value: CurveFact; block0?: {createdAtSlot: bigint | null; taxExemptCreator: string | null} }
  | { kind: "pool"; value: PoolFact; swapState?: SwapState; swapStateUnavailable?: string }
  | { kind: "global"; block0TaxBps: bigint | null; minConfigurableCreatorFeeBps: bigint | null };
export interface DecodedTradeFact {
  readonly baseSize: bigint;
  readonly quoteSize: bigint;
  readonly side?: "buy" | "sell";
  readonly block0Fee?: bigint;
}

export interface VenueDefinition {
  readonly programId: string;
  readonly name: string;
  readonly role: "curve" | "pool";
  readonly accounts: Readonly<Partial<Record<AccountKind, (event: FixtureEvent, payload: AccountPayload) => AccountFact>>>;
  readonly decodeTrade?: (event: FixtureEvent, data: Uint8Array) => DecodedTradeFact;
}
export type VenueRegistry = ReadonlyMap<string, VenueDefinition>;

function assertMint(event: FixtureEvent, ...mints: string[]): void {
  if (!mints.includes(event.mint)) throw new Error("Decoded mint does not match project binding: " + event.id);
}
const bytes = (payload: AccountPayload) => Buffer.from(payload.dataHex, "hex");

/** Registry data, not a choice of Bark launch venue. TODO(Q01): Bark launch venue. */
const referenceVenues: readonly VenueDefinition[] = [
  {
    programId: PUMP_PROGRAM_ID.toString(), name: "pump.fun", role: "curve",
    accounts: {
      curve: (_event, payload) => {
        const c = decodeBondingCurve(payload.address, bytes(payload));
        // Do not expose missing legacy extension fields as decoder-default zero/false.
        return { kind: "curve", value: { venue: "pumpfun", layout: c.layout, complete: c.complete,
          virtualTokenReserves: c.virtualTokenReserves, virtualQuoteReserves: c.virtualQuoteReserves,
          realTokenReserves: c.realTokenReserves, realQuoteReserves: c.realQuoteReserves, tokenTotalSupply: c.tokenTotalSupply },
          block0: {createdAtSlot: c.createdAtSlot, taxExemptCreator: c.taxExemptCreator?.toString() ?? null} };
      },
      global: (_event, payload) => {
        const g = decodeGlobalConfig(payload.address, bytes(payload));
        return {kind: "global", block0TaxBps: g.block0TaxBps, minConfigurableCreatorFeeBps: g.minConfigurableCreatorFeeBps};
      },
    },
    decodeTrade: (event, data) => {
      const trade = decodeTradeEvent(data);
      assertMint(event, trade.mint.toString());
      return { baseSize: trade.tokenAmount, quoteSize: trade.layout === "v2" ? trade.quoteAmount : trade.solAmount,
        side: trade.isBuy ? "buy" : "sell",
        ...(trade.layout === "v2" && trade.block0Fee !== null ? {block0Fee: trade.block0Fee} : {}) };
    },
  },
  {
    programId: PUMPSWAP_PROGRAM_ID.toString(), name: "PumpSwap", role: "pool",
    accounts: {
      pool: (event, payload) => {
        const p = decodePool(payload.address, bytes(payload));
        assertMint(event, p.baseMint.toString(), p.quoteMint.toString());
        return {kind: "pool", value: {venue: "pumpswap", baseMint: p.baseMint.toString(),
          quoteMint: p.quoteMint.toString(), lpSupply: p.lpSupply}};
      },
    },
  },
  {
    programId: METEORA_DBC_PROGRAM_ID, name: "Meteora DBC", role: "curve",
    accounts: {
      curve: (event, payload) => {
        const c = decodeDbcVirtualPool(bytes(payload));
        assertMint(event, c.baseMint);
        return {kind: "curve", value: {venue: "meteora-dbc", ...c}};
      },
    },
  },
  {
    programId: METEORA_DAMM_V2_PROGRAM_ID, name: "Meteora DAMM v2", role: "pool",
    accounts: {
      pool: (event, payload) => {
        const p = decodeDammV2Pool(bytes(payload));
        assertMint(event, p.tokenAMint, p.tokenBMint);
        // The pinned IDL tracks token_a_amount and token_b_amount only in layout v1.
        // Raw bytes at those offsets in v0 (or an undocumented version) are not balance evidence.
        const value: PoolFact = p.layoutVersion === 1
          ? {venue: "meteora-damm-v2", ...p, tokenAmountsStatus: "observed"}
          : {venue: "meteora-damm-v2", ...p, tokenAmountsStatus: "unavailable", tokenAAmount: null,
            tokenBAmount: null, tokenAmountsUnavailableReason: "Token amounts not established for DAMM v2 layout " + p.layoutVersion};
        // Prompt 00 did not establish a circuit-breaker bitmask. Do not infer an exit is available.
        return {kind: "pool", value,
          swapStateUnavailable: "DAMM v2 circuit-breaker bitmask not decoded (TODO(frontier: F15))"};
      },
    },
  },
  {
    programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID, name: "Raydium LaunchLab", role: "curve",
    accounts: {
      curve: (event, payload) => {
        const c = decodeRaydiumLaunchPool(bytes(payload));
        assertMint(event, c.baseMint);
        return {kind: "curve", value: {venue: "raydium-launchlab", ...c}};
      },
    },
  },
];

/** Fresh registry per caller. Exclude entries or add a pure decoder definition as data. */
export function createVenueRegistry(venues: readonly VenueDefinition[] = referenceVenues): VenueRegistry {
  const registry = new Map<string, VenueDefinition>();
  for (const venue of venues) {
    if (!venue.programId.trim() || registry.has(venue.programId)) throw new Error("Duplicate or empty venue program id");
    // Copy descriptors so deleting or editing a caller's registry cannot mutate module defaults.
    registry.set(venue.programId, {...venue, accounts: {...venue.accounts}});
  }
  return registry;
}
