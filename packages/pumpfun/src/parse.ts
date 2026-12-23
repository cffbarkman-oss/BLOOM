import { decodeBase58, programDataLines, PublicKey, type RpcInstruction, type RpcTransaction } from "@bark/solana";
import { DISCRIMINATORS, hexToDiscriminator, PUMP_PROGRAM_ID, PUMP_ROUTER_PROGRAM_ID } from "./programs.js";
import {
  decodePumpEvent,
  type CreateEvent,
  type Shareholder,
  type TradeEvent,
} from "./events.js";
import type { UnknownTail } from "./layout.js";

/**
 * Transaction parsing.
 *
 * Strategy: decode the program's own events, never its instruction arguments.
 * The instruction surface changes between versions and now routes through a
 * second program; the event payload stays decodable.
 *
 * Current transactions carry each event twice - once as a base64
 * "Program data:" log line, once inside an emit_cpi instruction. Only data
 * attributed to an accepted active program is decoded; inner-instruction
 * copies supplement the attributed log occurrences without double counting.
 */

export interface PumpTrade {
  signature: string;
  slot: number;
  blockTime: number | null;
  kind: "buy" | "sell";
  mint: PublicKey;
  user: PublicKey;
  creator: PublicKey | null;
  feeRecipient: PublicKey;
  solAmount: bigint;
  tokenAmount: bigint;
  feeBasisPoints: number;
  fee: bigint;
  creatorFeeBasisPoints: number;
  creatorFee: bigint;
  quoteMint: PublicKey | null;
  quoteAmount: bigint;
  virtualSolReserves: bigint;
  virtualTokenReserves: bigint;
  realSolReserves: bigint;
  realTokenReserves: bigint;
  virtualQuoteReserves: bigint;
  realQuoteReserves: bigint;
  timestamp: number;
  ixName: string;
  mayhemMode: boolean;
  cashback: bigint;
  buybackFee: bigint;
  shareholders: Shareholder[];
  layout: "v1" | "v2" | "extended-unknown";
  prefixLayout?: "v2";
  unknownTail?: UnknownTail;
  block0FeeRaw?: Uint8Array;
}

export interface PumpCreate {
  signature: string;
  slot: number;
  blockTime: number | null;
  name: string;
  symbol: string;
  uri: string;
  mint: PublicKey;
  bondingCurve: PublicKey;
  user: PublicKey;
  creator: PublicKey;
  tokenProgram: PublicKey;
  timestamp: number;
  virtualQuoteReserves: bigint;
  virtualTokenReserves: bigint;
  realTokenReserves: bigint;
  tokenTotalSupply: bigint;
  quoteMint: PublicKey | null;
  creatorFeeBps: bigint;
  isMayhemMode: boolean;
  isCashbackEnabled: boolean;
  isHolderReward: boolean;
  depth: number;
  layout?: "extended-unknown";
  prefixLayout?: "known";
  unknownTail?: UnknownTail;
}

export interface PumpCompletion {
  signature: string;
  slot: number;
  blockTime: number | null;
  mint: PublicKey;
  bondingCurve: PublicKey;
  user: PublicKey;
  timestamp: number;
  quoteMint: PublicKey | null;
  layout?: "extended-unknown";
  prefixLayout?: "known";
  unknownTail?: UnknownTail;
}

export interface ParsedPumpTransaction {
  signature: string;
  slot: number;
  blockTime: number | null;
  failed: boolean;
  computeUnits: number | null;
  /** Data lines outside an established accepted program invocation. */
  unattributed: number;
  /**
   * Accepted-program frames that could not be decoded: a data line or emit_cpi event that is cut
   * short, malformed or in a layout the decoder refuses, or inner-instruction data that is not
   * base58. DecodeResult.unreadable is the same count over the log lines of a landed transaction.
   *
   * Equal undecodable bytes in a log line and an emit_cpi instruction are two copies of one event
   * and count once. This counts frames, not lost events, so a cut log line counts even when its
   * intact CPI copy decodes. An event type this package does not know is not counted.
   *
   * Above zero, the lists below may be missing events. Zero means every frame present was read, not
   * that the trace is complete. The parser always sets it; on a record built elsewhere, absent means
   * not reported, never zero.
   */
  unreadable?: number;
  trades: PumpTrade[];
  creates: PumpCreate[];
  completions: PumpCompletion[];
}

/** What the parser itself returns: the undecodable count is always reported. */
type ParserResult = ParsedPumpTransaction & { unreadable: number };

/** The emit_cpi prefix as bytes, decoded once: it is compared with every accepted inner instruction. */
const EVENT_CPI_PREFIX = hexToDiscriminator(DISCRIMINATORS.eventCpi);

interface Context {
  signature: string;
  slot: number;
  blockTime: number | null;
}

function toTrade(event: TradeEvent, context: Context): PumpTrade {
  const base = {
    signature: context.signature,
    slot: context.slot,
    blockTime: context.blockTime,
    kind: (event.isBuy ? "buy" : "sell") as "buy" | "sell",
    mint: event.mint,
    user: event.user,
    feeRecipient: event.feeRecipient,
    solAmount: event.solAmount,
    tokenAmount: event.tokenAmount,
    virtualSolReserves: event.virtualSolReserves,
    virtualTokenReserves: event.virtualTokenReserves,
    realSolReserves: event.realSolReserves,
    realTokenReserves: event.realTokenReserves,
    timestamp: event.timestamp,
    layout: event.layout,
  };

  if (event.layout === "v1") {
    return {
      ...base,
      creator: null,
      feeBasisPoints: 0,
      fee: event.feeAmount,
      creatorFeeBasisPoints: 0,
      creatorFee: event.creatorFee,
      quoteMint: null,
      quoteAmount: event.solAmount,
      virtualQuoteReserves: event.virtualSolReserves,
      realQuoteReserves: event.realSolReserves,
      ixName: event.isBuy ? "buy" : "sell",
      mayhemMode: false,
      cashback: 0n,
      buybackFee: 0n,
      shareholders: [],
    };
  }

  return {
    ...base,
    creator: event.creator,
    feeBasisPoints: event.feeBasisPoints,
    fee: event.fee,
    creatorFeeBasisPoints: event.creatorFeeBasisPoints,
    creatorFee: event.creatorFee,
    quoteMint: event.quoteMint,
    quoteAmount: event.quoteAmount,
    virtualQuoteReserves: event.virtualQuoteReserves,
    realQuoteReserves: event.realQuoteReserves,
    ixName: event.ixName,
    mayhemMode: event.mayhemMode,
    cashback: event.cashback,
    buybackFee: event.buybackFee,
    shareholders: event.shareholders,
    ...(event.layout === "extended-unknown" ? {
      prefixLayout: event.prefixLayout, unknownTail: event.unknownTail,
    } : {}),
    ...(event.block0FeeRaw === null ? {} : { block0FeeRaw: event.block0FeeRaw }),
  };
}

/** Builds the public launch record from a CreateEvent. */
export function toCreate(event: CreateEvent, context: Context): PumpCreate {
  return {
    signature: context.signature,
    slot: context.slot,
    blockTime: context.blockTime,
    name: event.name,
    symbol: event.symbol,
    uri: event.uri,
    mint: event.mint,
    bondingCurve: event.bondingCurve,
    user: event.user,
    creator: event.creator,
    tokenProgram: event.tokenProgram,
    timestamp: event.timestamp,
    virtualQuoteReserves: event.virtualQuoteReserves,
    virtualTokenReserves: event.virtualTokenReserves,
    realTokenReserves: event.realTokenReserves,
    tokenTotalSupply: event.tokenTotalSupply,
    quoteMint: event.quoteMint,
    creatorFeeBps: event.creatorFeeBps,
    isMayhemMode: event.isMayhemMode,
    isCashbackEnabled: event.isCashbackEnabled,
    isHolderReward: event.isHolderReward,
    depth: event.depth,
    ...(event.layout === "extended-unknown" ? {
      layout: event.layout, prefixLayout: event.prefixLayout, unknownTail: event.unknownTail,
    } : {}),
  };
}

function decodeBase64(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64"));
}

export interface ParseOptions {
  /** Override for tests; defaults to the known pump.fun program ids. */
  programIds?: PublicKey[];
}

/**
 * Parses a confirmed transaction into typed pump.fun activity.
 *
 * Returns empty arrays for unrelated transactions rather than throwing -
 * callers routinely stream every transaction of a wallet or block.
 * An event that cannot be decoded does not throw either: it is counted in
 * `unreadable`, and the events around it are still returned.
 * When both log and CPI traces are present, matches equal-payload copies by
 * occurrence count. Retains log order followed by unmatched CPI occurrences;
 * a partial trace does not establish the chronological order between sources.
 */
export function parsePumpTransaction(
  transaction: RpcTransaction,
  options: ParseOptions = {},
): ParserResult {
  const signature = transaction.transaction.signatures[0] ?? "";
  const slot = transaction.slot;
  const blockTime = transaction.blockTime ?? null;
  const meta = transaction.meta;
  const logs = meta?.logMessages ?? [];
  const context: Context = { signature, slot, blockTime };

  const trades: PumpTrade[] = [];
  const creates: PumpCreate[] = [];
  const completions: PumpCompletion[] = [];
  let unattributed = 0;
  let unreadable = 0;
  const acceptedPrograms = new Set((options.programIds ?? [PUMP_PROGRAM_ID, PUMP_ROUTER_PROGRAM_ID]).map(id => id.toBase58()));
  // Match copies across the two event sources one occurrence at a time.
  // Equal payloads at distinct CPI positions are still distinct occurrences.
  const logOccurrences = new Map<string, number>();

  const ingest = (payload: Uint8Array, source: "log" | "cpi"): void => {
    let decoded: ReturnType<typeof decodePumpEvent> | null = null;
    try {
      // Under 8 bytes the event type itself is cut: the frame is unreadable, not of an unknown type.
      if (payload.length >= 8) decoded = decodePumpEvent(payload);
    } catch {
      // Counted below, after its log and CPI copies are matched like those of any other event.
    }
    if (decoded?.kind === "unknown") return;
    const key = Buffer.from(payload).toString("base64");
    const logged = logOccurrences.get(key) ?? 0;
    if (source === "log") {
      logOccurrences.set(key, logged + 1);
    } else if (logged > 0) {
      logOccurrences.set(key, logged - 1);
      return;
    }
    if (decoded === null) {
      unreadable += 1;
      return;
    }

    if (decoded.kind === "trade") {
      trades.push(toTrade(decoded.event, context));
      return;
    }
    if (decoded.kind === "create") {
      creates.push(toCreate(decoded.event, context));
      return;
    }
    if (decoded.kind === "complete") {
      completions.push({
        signature,
        slot,
        blockTime,
        mint: decoded.event.mint,
        bondingCurve: decoded.event.bondingCurve,
        user: decoded.event.user,
        timestamp: decoded.event.timestamp,
        quoteMint: decoded.event.quoteMint,
        ...(decoded.event.layout === "extended-unknown" ? {
          layout: decoded.event.layout, prefixLayout: decoded.event.prefixLayout, unknownTail: decoded.event.unknownTail,
        } : {}),
      });
    }
  };

  for (const line of programDataLines(logs)) {
    if (line.programId === null || !acceptedPrograms.has(line.programId)) {
      unattributed += 1;
      continue;
    }
    ingest(decodeBase64(line.encoded), "log");
  }

  // Preserve log order, then append missing occurrences in inner-instruction
  // order. Partial traces need not establish the relative order across sources.
  collectFromInnerInstructions(transaction, options, (payload) => ingest(payload, "cpi"), () => {
    unreadable += 1;
  });

  return {
    signature,
    slot,
    blockTime,
    failed: meta?.err !== null && meta?.err !== undefined,
    computeUnits: meta?.computeUnitsConsumed ?? null,
    unattributed,
    unreadable,
    trades,
    creates,
    completions,
  };
}

function collectFromInnerInstructions(
  transaction: RpcTransaction,
  options: ParseOptions,
  ingest: (payload: Uint8Array) => void,
  onUnreadable: () => void,
): void {
  const accepted = (options.programIds ?? [PUMP_PROGRAM_ID, PUMP_ROUTER_PROGRAM_ID]).map((id) =>
    id.toBase58(),
  );
  const groups = transaction.meta?.innerInstructions ?? [];
  for (const group of groups) {
    for (const instruction of group.instructions ?? []) {
      const typed = instruction as RpcInstruction;
      if (typed.programId === undefined || !accepted.includes(typed.programId)) {
        continue;
      }
      if (typeof typed.data !== "string") {
        continue;
      }
      let payload: Uint8Array;
      try {
        payload = decodeBase58(typed.data);
      } catch {
        // Its bytes are lost, so it may have been an event.
        onUnreadable();
        continue;
      }
      // A prefix with no event after it is a cut frame, which ingest counts.
      if (EVENT_CPI_PREFIX.every((byte, i) => payload[i] === byte)) {
        ingest(payload.slice(EVENT_CPI_PREFIX.length));
      }
    }
  }
}

/** Convenience wrapper for callers that only have the raw log array. */
export function parsePumpLogs(
  logs: string[],
  context: { signature: string; slot: number; blockTime?: number | null },
): ParserResult {
  return parsePumpTransaction({
    slot: context.slot,
    blockTime: context.blockTime ?? null,
    meta: { err: null, fee: 0, preBalances: [], postBalances: [], logMessages: logs },
    transaction: {
      message: { accountKeys: [], instructions: [] },
      signatures: [context.signature],
    },
  });
}
