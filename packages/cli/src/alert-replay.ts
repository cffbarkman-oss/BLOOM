import { canonicalEventId, compareEvents, eventId, mergeReplayOccurrence, type EventOrderKey, type EventSource } from "@bark/stream";
import { quoteDenomination, UNKNOWN_QUOTE_MINT } from "@bark/solana";
import { isSolanaAddress, type AlertEvent } from "@bark/alerts";

type TradeObservation = Omit<EventOrderKey, "slot"> & {
  slot?: number;
  kind: "trade";
  mint: string;
  pool?: string;
  blockTime: number;
  payload: Record<string, unknown> & { quoteSize: string; trader?: string };
};

const SOURCES = new Set<EventSource>(["pumpfun", "pumpswap", "bags", "raydium", "meteora", "bark"]);
const NON_TRADE = new Set(["launch", "graduation", "liquidity", "settlement", "fee-claim"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isOrdinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isSource(value: unknown): value is EventSource {
  return typeof value === "string" && SOURCES.has(value as EventSource);
}

function isQuoteMint(value: unknown): value is string {
  return typeof value === "string" && value.length >= 32 && value.length <= 44 && isSolanaAddress(value);
}

function parseTrade(row: Record<string, unknown>): TradeObservation | null {
  const { mint, pool, blockTime, payload, id, signature, source, index, slot, transactionIndex } = row;
  if (!isNonempty(mint) || (pool !== undefined && !isNonempty(pool)) ||
      typeof blockTime !== "number" || blockTime <= 0 || !Number.isFinite(new Date(blockTime * 1000).getTime()) ||
      !isRecord(payload) || typeof payload.quoteSize !== "string" || !/^(0|[1-9][0-9]*)$/.test(payload.quoteSize) ||
      (payload.trader !== undefined && !isNonempty(payload.trader)) ||
      (signature !== undefined && !isNonempty(signature)) || (source !== undefined && !isSource(source)) ||
      (index !== undefined && !isOrdinal(index)) || (slot !== undefined && !isOrdinal(slot)) ||
      (transactionIndex !== undefined && !isOrdinal(transactionIndex)) ||
      (id !== undefined && !isNonempty(id))) return null;

  const { quoteMint, quoteDecimals } = payload;
  if ((quoteMint !== undefined && quoteMint !== null && quoteMint !== UNKNOWN_QUOTE_MINT && !isQuoteMint(quoteMint)) ||
      (quoteDecimals !== undefined && quoteDecimals !== null && (!isOrdinal(quoteDecimals) || quoteDecimals > 255)) ||
      (isQuoteMint(quoteMint) && quoteDenomination(quoteMint, quoteDecimals).mint === UNKNOWN_QUOTE_MINT)) return null;

  let rawId = id;
  if (signature !== undefined && index !== undefined) {
    const legacy = eventId(signature, index);
    const qualified = source === undefined ? undefined : eventId(signature, index, source, "trade");
    // An explicitly supplied identity must agree with the observed signature and ordinal.
    if (rawId !== undefined && rawId !== legacy && rawId !== qualified) return null;
    rawId ??= qualified; // Full identity may supply an absent ID; a partial row may not.
  }
  if (rawId === undefined) return null;
  const canonical = canonicalEventId({ id: rawId, signature, source, index, kind: "trade" });
  return {
    id: canonical, kind: "trade", mint, pool, blockTime, signature, source, index, slot, transactionIndex,
    payload: { ...payload, quoteSize: payload.quoteSize, trader: payload.trader },
  };
}

function replayKey(row: TradeObservation): EventOrderKey {
  return { ...row, slot: row.slot ?? Infinity };
}

function chainBefore(a: TradeObservation, b: TradeObservation): boolean {
  if (a.slot === undefined || b.slot === undefined) return false;
  if (a.slot !== b.slot) return a.slot < b.slot;
  if (a.transactionIndex !== undefined && b.transactionIndex !== undefined && a.transactionIndex !== b.transactionIndex) {
    return a.transactionIndex < b.transactionIndex && (a.signature === undefined || b.signature === undefined || a.signature !== b.signature);
  }
  if (a.transactionIndex !== b.transactionIndex) return false;
  // Within one transaction, only source-local occurrences establish a numeric order.
  return a.signature !== undefined && a.signature === b.signature && a.source !== undefined && a.source === b.source
    && a.index !== undefined && b.index !== undefined && a.index < b.index;
}

function uncertainOrder(rows: TradeObservation[]): boolean {
  let previousKnown: TradeObservation | undefined;
  return rows.some((row, index) => {
    if (row.slot !== undefined) {
      if (previousKnown !== undefined && !chainBefore(previousKnown, row)) return true;
      previousKnown = row;
    }
    const previous = rows[index - 1];
    return previous !== undefined && previous.blockTime === row.blockTime && !chainBefore(previous, row);
  });
}

/**
 * Offline historical replay. Canonicalize before sorting, merge only compatible observations and
 * retain the first accepted occurrence across conflicts, as persisted history does.
 */
export function readAlertReplay(text: string) {
  const accepted = new Map<string, TradeObservation>();
  let malformed = 0, skippedNonTrade = 0, duplicates = 0, conflictingTrades = 0;
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const value: unknown = JSON.parse(line);
      if (!isRecord(value)) { malformed++; continue; }
      if (typeof value.kind === "string" && NON_TRADE.has(value.kind)) { skippedNonTrade++; continue; }
      const row = value.kind === "trade" ? parseTrade(value) : null;
      if (row === null) { malformed++; continue; }

      const first = accepted.get(row.id);
      if (first === undefined) accepted.set(row.id, row);
      else {
        // The shared merge accepts a required slot. For lightweight rows supply the known
        // counterpart's slot, or a temporary sentinel when neither observation knows it.
        const slot = first.slot ?? row.slot ?? Infinity;
        const merged = mergeReplayOccurrence({ ...first, slot: first.slot ?? slot }, { ...row, slot: row.slot ?? slot });
        if (merged.conflictFields.length > 0) { malformed++; conflictingTrades++; }
        else {
          duplicates++;
          accepted.set(row.id, { ...merged.event, slot: merged.event.slot === Infinity ? undefined : merged.event.slot });
        }
      }
    } catch {
      malformed++;
    }
  }

  const rows = [...accepted.values()].sort((a, b) => a.blockTime - b.blockTime
    || compareEvents(replayKey(a), replayKey(b)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const orderUnknown = uncertainOrder(rows);
  const identityIncomplete = rows.filter(row => row.signature === undefined || row.source === undefined || row.index === undefined).length;
  const trades = rows.map(row => {
    const denomination = quoteDenomination(row.payload.quoteMint, row.payload.quoteDecimals);
    const event: AlertEvent = {
      mint: row.mint, quoteSize: BigInt(row.payload.quoteSize), at: row.blockTime,
      wallet: row.payload.trader,
      ...(denomination.mint === UNKNOWN_QUOTE_MINT ? {} : { quoteMint: denomination.mint }),
      ...(denomination.decimals === null ? {} : { quoteDecimals: denomination.decimals }),
    };
    return { id: row.id, event };
  });
  return { trades, malformed, skippedNonTrade, duplicates, conflictingTrades, orderUnknown, identityIncomplete };
}
