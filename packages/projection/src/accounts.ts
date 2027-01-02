import { decodeBondingCurve, decodeGlobalConfig, decodeTradeEvent, PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { decodePool, PUMPSWAP_PROGRAM_ID } from "@bark/pumpswap";
import { decodeDbcVirtualPool, decodeDammV2Pool, METEORA_DBC_PROGRAM_ID, METEORA_DAMM_V2_PROGRAM_ID,
  decodeDbcMigration, decodeDammV2PoolInitialization, type DbcVirtualPool, type DammV2Pool } from "@bark/bags";
import { decodeRaydiumLaunchPool, RAYDIUM_LAUNCHLAB_PROGRAM_ID, type RaydiumLaunchPool,
  decodeRaydiumCpmmPool, RAYDIUM_CPMM_PROGRAM_ID, type RaydiumCpmmPool,
  decodeLaunchLabMigration, decodeCpmmPoolInitialization } from "@bark/venues";
import type { FixtureEvent, FixturePayload, AccountKind } from "./source.js";

/** An adapter for another venue can carry labelled decoded fields without changing the fold. */
export interface OtherVenueFact {
  readonly venue: "other";
  readonly fields: Readonly<Record<string, string | boolean | number | bigint>>;
}
interface UnknownTail {
  readonly length: number;
  readonly sha256: string;
}
interface ExtendedLayoutFact {
  readonly layout: "extended-unknown";
  readonly unknownTail: UnknownTail;
}
export type CurveFact =
  | { readonly venue: "pumpfun"; readonly layout: "v1" | "v2" | "extended-unknown"; readonly unknownTail?: UnknownTail; readonly complete: boolean;
      readonly virtualTokenReserves: bigint; readonly virtualQuoteReserves: bigint;
      readonly realTokenReserves: bigint; readonly realQuoteReserves: bigint; readonly tokenTotalSupply: bigint }
  | ({ readonly venue: "meteora-dbc" } & Readonly<DbcVirtualPool>)
  | ({ readonly venue: "raydium-launchlab" } & Readonly<RaydiumLaunchPool>)
  | OtherVenueFact;

export type PoolFact =
  | { readonly venue: "pumpswap"; readonly baseMint: string; readonly quoteMint: string;
      readonly lpSupply: bigint; readonly extension?: ExtendedLayoutFact }
  | ({ readonly venue: "meteora-damm-v2" } & Omit<Readonly<DammV2Pool>, "tokenAAmount" | "tokenBAmount"> &
      ({ readonly tokenAmountsStatus: "observed"; readonly tokenAAmount: bigint; readonly tokenBAmount: bigint }
        | { readonly tokenAmountsStatus: "unavailable"; readonly tokenAAmount: null; readonly tokenBAmount: null;
            readonly tokenAmountsUnavailableReason: string }))
  | ({ readonly venue: "raydium-cpmm" } & Readonly<RaydiumCpmmPool>)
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
  /** Only an explicit quote mint from the decoded trade layout. */
  readonly quoteMint?: string;
  readonly side?: "buy" | "sell";
  readonly block0Fee?: bigint;
  readonly extension?: ExtendedLayoutFact;
  /** Explicit participant from the decoded log, not account ownership. */
  readonly trader?: string;
}

/** Raw identities from observed instruction bytes and resolved account lists.
 * These are not evidence of transaction success. Pool initializers use native
 * ordered mints, not a claim about economic base/quote orientation. */
export interface VenueInstructionIdentity {
  readonly kind: "migration" | "pool-initialization";
  readonly programId: string;
  readonly slot: number;
  readonly signature: string;
  readonly poolId: string;
  readonly baseMint: string;
  readonly quoteMint: string;
  readonly layoutVersion: string | number;
  readonly curveId?: string;
  readonly mintOrder?: string;
}
export type VenueInstructionResult =
  | { readonly status: "decoded"; readonly value: VenueInstructionIdentity }
  | { readonly status: "unsupported"; readonly reason: string };
export interface VenueInstructionInput {
  readonly programId: string;
  readonly slot: number;
  readonly signature: string;
  readonly data: Uint8Array;
  readonly accounts: readonly string[];
}
export type InstructionPayload = Extract<FixturePayload, {type: "venue-instruction"}>;

export interface VenueDefinition {
  readonly programId: string;
  readonly name: string;
  readonly role: "curve" | "pool";
  readonly accounts: Readonly<Partial<Record<AccountKind, (event: FixtureEvent, payload: AccountPayload) => AccountFact>>>;
  readonly decodeTrade?: (event: FixtureEvent, data: Uint8Array) => DecodedTradeFact;
  readonly decodeInstruction?: (input: VenueInstructionInput) => VenueInstructionResult;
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
          ...(c.unknownTail === undefined ? {} : {unknownTail: c.unknownTail}),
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
      // Never fall back to SOL merely because the known v2 prefix has an unknown tail.
      return { baseSize: trade.tokenAmount, quoteSize: trade.layout !== "v1" ? trade.quoteAmount : trade.solAmount,
        ...(trade.layout !== "v1" && trade.quoteMint !== null ? {quoteMint: trade.quoteMint.toString()} : {}),
        ...(trade.layout === "extended-unknown" && trade.unknownTail !== undefined
          ? {extension: {layout: trade.layout, unknownTail: trade.unknownTail}} : {}),
        side: trade.isBuy ? "buy" : "sell", trader: trade.user.toString() };
    },
  },
  {
    programId: PUMPSWAP_PROGRAM_ID.toString(), name: "PumpSwap", role: "pool",
    accounts: {
      pool: (event, payload) => {
        const p = decodePool(payload.address, bytes(payload));
        assertMint(event, p.baseMint.toString(), p.quoteMint.toString());
        return {kind: "pool", value: {venue: "pumpswap", baseMint: p.baseMint.toString(),
          quoteMint: p.quoteMint.toString(), lpSupply: p.lpSupply,
          ...(p.layout === "extended-unknown" && p.unknownTail !== undefined
            ? {extension: {layout: p.layout, unknownTail: p.unknownTail}} : {})}};
      },
    },
  },
  {
    programId: METEORA_DBC_PROGRAM_ID, name: "Meteora DBC", role: "curve",
    decodeInstruction: decodeDbcMigration,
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
    decodeInstruction: decodeDammV2PoolInitialization,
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
    decodeInstruction: decodeLaunchLabMigration,
    accounts: {
      curve: (event, payload) => {
        const c = decodeRaydiumLaunchPool(bytes(payload));
        assertMint(event, c.baseMint);
        return {kind: "curve", value: {venue: "raydium-launchlab", ...c}};
      },
    },
  },
  {
    programId: RAYDIUM_CPMM_PROGRAM_ID, name: "Raydium CPMM", role: "pool",
    decodeInstruction: decodeCpmmPoolInitialization,
    accounts: {
      pool: (event, payload) => {
        const p = decodeRaydiumCpmmPool(bytes(payload));
        assertMint(event, p.token0Mint, p.token1Mint);
        return {kind: "pool", value: {venue: "raydium-cpmm", ...p}};
      },
    },
  },
];

/** Program-specific routes; do not infer the destination from the mint pair. */
export function migrationDestination(programId: string): string | null {
  switch (programId) {
    case METEORA_DBC_PROGRAM_ID: return METEORA_DAMM_V2_PROGRAM_ID;
    case RAYDIUM_LAUNCHLAB_PROGRAM_ID: return RAYDIUM_CPMM_PROGRAM_ID;
    default: return null;
  }
}

/** Instruction data that is not whole hexadecimal text. The code says what is wrong, never the data. */
export class VenueInstructionHexError extends Error {
  override readonly name = "VenueInstructionHexError";
  constructor(readonly code: "not-text" | "not-hex" | "odd-length", eventId: string) {
    super("Venue instruction data is not whole hexadecimal text (" + code + "): " + eventId);
  }
}
/** Buffer.from(text, "hex") stops at the first bad digit and drops an odd last one, so a broken tail
 * would leave a shorter instruction that still decodes. Empty text is whole: zero bytes. */
function instructionData(event: FixtureEvent, payload: InstructionPayload): Uint8Array {
  const dataHex: unknown = payload.dataHex;
  if (typeof dataHex !== "string") throw new VenueInstructionHexError("not-text", event.id);
  if (/[^0-9a-fA-F]/.test(dataHex)) throw new VenueInstructionHexError("not-hex", event.id);
  if (dataHex.length % 2 !== 0) throw new VenueInstructionHexError("odd-length", event.id);
  return Buffer.from(dataHex, "hex");
}

/** Shared admission for both deterministic pipeline quarantine and direct replay. The data is checked
 * here too, for a caller that skipped payload admission: broken text throws VenueInstructionHexError.
 * A program or source that is not admitted is refused before its data is even read. */
export function decodeVenueInstruction(event: FixtureEvent, payload: InstructionPayload,
  venue: VenueDefinition | undefined): VenueInstructionResult {
  if (!venue?.decodeInstruction) return {status: "unsupported", reason: "No registered venue instruction decoder"};
  const meteora = event.programId === METEORA_DBC_PROGRAM_ID || event.programId === METEORA_DAMM_V2_PROGRAM_ID;
  const raydium = event.programId === RAYDIUM_LAUNCHLAB_PROGRAM_ID || event.programId === RAYDIUM_CPMM_PROGRAM_ID;
  if ((meteora && event.source !== "meteora" && event.source !== "bags") || (raydium && event.source !== "raydium")) {
    return {status: "unsupported", reason: "Venue instruction source does not match program"};
  }
  const result = venue.decodeInstruction({programId: event.programId, slot: event.slot, signature: event.signature,
    data: instructionData(event, payload), accounts: payload.accounts});
  if (result.status === "unsupported") return result;
  const fact = result.value;
  if (fact.programId !== event.programId || fact.signature !== event.signature || fact.slot !== event.slot ||
      (event.pool !== undefined && fact.poolId !== event.pool) || fact.baseMint === fact.quoteMint ||
      (fact.kind === "migration"
        ? (venue.role !== "curve" || event.kind !== "graduation" || fact.baseMint !== event.mint ||
           !fact.curveId || fact.curveId === fact.poolId || migrationDestination(fact.programId) === null)
        : (fact.kind !== "pool-initialization" || venue.role !== "pool" || event.kind !== "launch" ||
           ![fact.baseMint, fact.quoteMint].includes(event.mint)))) {
    return {status: "unsupported", reason: "Decoded venue instruction does not match observation binding"};
  }
  return result;
}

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
