import { isProxy } from "node:util/types";
import { marketplaceReceiptView, type MarketplaceReceiptView } from "./marketplace-receipt-view.js";
import { FileTradeJournal, type OwnTrade, type OwnTradeIntent } from "./trade-journal.js";

// Wire vocabulary of server-trade-status.ts. Never infer order progress from a journal entry.
const reasons = {
  "awaiting-review": ["review", "wallet-approval"],
  submitted: ["sent"],
  processed: ["in-block", "reverting", "contradicted"],
  confirmed: ["confirmed", "reverting", "contradicted"],
  finalized: ["finalized", "contradicted"],
  failed: ["reverted", "contradicted", "wallet-rejected", "refused"],
  expired: ["quote-expired", "not-executed"],
  unknown: ["signed", "outcome-unknown", "unrecognized"],
};
type Status = keyof typeof reasons;

/** The server's tradeStatus(record). The history never forwards free text. */
export interface HistoryTradeStatus {
  readonly requestId: string;
  readonly status: Status;
  readonly reason: string;
  readonly final: boolean;
  readonly signature: string | null;
  readonly slot: number | null;
  readonly revision: number;
  readonly updatedAt: number;
}

/**
 * The host supplies the wallet binding and the current devnet order.
 * Use record.history.length and record.updatedAt from the authoritative read.
 * A cached status must match both, even after restart.
 */
export interface HistoryOrder extends Pick<OwnTradeIntent, "owner" | "cluster" | "requestId"> {
  readonly principal: string | null;
  readonly revision: number;
  readonly updatedAt: number;
  readonly tradeStatus: HistoryTradeStatus | null;
  readonly venueFeeBps?: number | null;
}

const noAmounts = {
  tokenUnits: "unknown", quoteUnits: "unknown", venueFeeBps: "unknown", barkFeeBps: "unknown", barkFeeUnits: "unknown",
} as const;
type Filled = Pick<Extract<MarketplaceReceiptView, { status: "filled" }>, keyof typeof noAmounts>;
const withoutFill = ["unknown", "missing-receipt", "disputed", "stale", "unavailable", "failed", "expired"] as const;
type Withheld = "unavailable" | "stale" | "disputed";
type OrderFields = Pick<HistoryTradeStatus, "status" | "reason" | "revision" | "updatedAt" | "slot" | "final">;

/** Withhold all order fields when the sources cannot establish current progress. */
export type OwnTradeHistoryRow = OwnTradeIntent & { readonly startedAtMs: number } & (
  | (OrderFields & Filled & { readonly status: "finalized"; readonly outcome: "filled" })
  | (OrderFields & typeof noAmounts & { readonly outcome: Exclude<typeof withoutFill[number], Withheld> })
  | ({ readonly [K in keyof OrderFields]: null } & typeof noAmounts & { readonly outcome: Withheld })
);

export interface OwnTradeHistoryQuery {
  readonly limit?: number;
  /** Opaque continuation from this snapshot with the same filters. */
  readonly cursor?: string;
  readonly side?: OwnTradeIntent["side"];
  readonly tokenMint?: string;
  readonly status?: Status;
  readonly outcome?: OwnTradeHistoryRow["outcome"];
}

export interface OwnTradeHistoryPage {
  readonly rows: readonly OwnTradeHistoryRow[];
  readonly nextCursor: string | null;
}

// Copy plain own data only. Unexpected fields might qualify the evidence.
function snapshot<T extends object>(value: T, keys: readonly string[]): T | null {
  if (!value || typeof value !== "object" || isProxy(value) || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) return null;
  const copy = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !keys.includes(key)) return null;
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field?.enumerable || !Object.hasOwn(field, "value")) return null;
    copy[key] = field.value;
  }
  return copy;
}

function isStatus(value: unknown): value is Status {
  return typeof value === "string" && Object.hasOwn(reasons, value);
}

function natural(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0);
}

// A trade can have a server signature before the journal has recorded it.
// As in trade-journal.ts, each leading '1' encodes one zero byte.
function identifier(value: string, width: 32 | 64): boolean {
  if (typeof value !== "string" || value.length > 88 || !/^1*[2-9A-HJ-NP-Za-km-z][1-9A-HJ-NP-Za-km-z]*$/.test(value)) return false;
  let number = 0n;
  for (const digit of value) number = number * 58n + BigInt("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(digit));
  return value.search(/[^1]/) + Math.ceil(number.toString(16).length / 2) === width;
}

function valid(status: HistoryTradeStatus): boolean {
  const { status: name, reason, final, signature, slot, revision, updatedAt } = status;
  if (!isStatus(name) || !reasons[name].includes(reason) || !natural(revision) || revision === 0 ||
      !natural(updatedAt) || (slot !== null && !natural(slot)) ||
      final !== (name === "finalized" || name === "failed" || reason === "quote-expired")) return false;
  if (name === "awaiting-review" || reason === "wallet-rejected" || reason === "refused" || reason === "quote-expired") {
    return signature === null && slot === null;
  }
  if (signature === null) return reason === "not-executed" || (name === "unknown" && reason !== "signed");
  if (!identifier(signature, 64)) return false;
  if (name === "submitted" || reason === "signed") return slot === null;
  return slot !== null || name === "unknown" || name === "expired";
}

function joinTrade(trade: OwnTrade, order: HistoryOrder): OwnTradeHistoryRow {
  const { owner, cluster, requestId, startedAtMs, side, tokenMint, quoteMint } = trade;
  const intent = { owner, cluster, requestId, startedAtMs, side, tokenMint, quoteMint };
  const withheld = (outcome: Withheld): OwnTradeHistoryRow =>
    ({ ...intent, status: null, reason: null, revision: null, updatedAt: null, slot: null, final: null, outcome, ...noAmounts });
  if (trade.status === "disputed") return withheld("disputed");
  const { tradeStatus } = order;
  const current = tradeStatus && snapshot(tradeStatus,
    ["requestId", "status", "reason", "message", "final", "signature", "slot", "revision", "updatedAt"]);
  if (!current || current.requestId !== requestId || !valid(current) ||
      !natural(order.revision) || order.revision === 0 || !natural(order.updatedAt)) return withheld("unavailable");
  const { status, reason, signature, slot, revision, updatedAt, final } = current;
  if (revision !== order.revision || updatedAt !== order.updatedAt) return withheld("stale");
  // The host journals intent before asking the wallet. A quote may predate it.
  if (updatedAt < startedAtMs && status !== "awaiting-review") return withheld("stale");
  if (trade.signature !== null && trade.signature !== signature) return withheld("disputed");

  const facts = { ...intent, status, reason, slot, revision, updatedAt, final };
  // Weaker progress cannot supersede a final journal result.
  if (trade.status !== "unknown" && !final) return withheld("stale");
  if (trade.status === "failed" && (status !== "failed" || slot !== trade.slot)) return withheld("disputed");
  if (trade.status === "recorded" && status !== "finalized") return withheld("disputed");
  if (status !== "finalized") {
    const outcome = status === "failed" || status === "expired" ? status : "unknown";
    return { ...facts, outcome, ...noAmounts };
  }

  // Replay the journal receipt against the order's independent signature and slot.
  if (signature === null || slot === null) return withheld("unavailable");
  const request = { cluster, requestId, signature, side, tokenMint, quoteMint };
  const result = marketplaceReceiptView(request, {
    cluster, requestId, signature, commitment: "finalized", confirmation: { outcome: "confirmed", slot, retry: false },
    receipt: trade.status === "recorded" ? trade.receipt : null, venueFeeBps: order.venueFeeBps,
  });
  if (result.status === "missing-receipt") return { ...facts, outcome: result.status, ...noAmounts };
  if (result.status !== "filled") return withheld("disputed");
  const { tokenUnits, quoteUnits, venueFeeBps, barkFeeBps, barkFeeUnits } = result;
  return { ...facts, status, outcome: result.status, tokenUnits, quoteUnits, venueFeeBps, barkFeeBps, barkFeeUnits };
}

/**
 * One immutable snapshot per authenticated wallet and principal. Use a fresh snapshot after changes.
 * A null lookup means no visible order. A visible order may itself lack a status.
 * Read errors abort the snapshot. No partial page can replace the last good read.
 */
export function ownTradeHistory(
  journal: FileTradeJournal, owner: string, principal: string, readOrder: (requestId: string) => HistoryOrder | null,
): { readonly page: (query?: OwnTradeHistoryQuery) => OwnTradeHistoryPage } {
  if (typeof principal !== "string" || !principal.trim()) throw new Error("Missing trade principal");
  // Only the journal can supply this frozen, deduplicated list.
  const trades = FileTradeJournal.prototype.trades.call(journal, owner);
  const visible = trades.flatMap(trade => {
    const source = readOrder(trade.requestId);
    if (source === null) return [];
    const order = snapshot(source, ["owner", "principal", "cluster", "requestId", "revision", "updatedAt", "tradeStatus", "venueFeeBps"]);
    if (!order || order.owner !== owner || order.principal !== principal || order.cluster !== trade.cluster ||
        order.requestId !== trade.requestId) return [];
    return [Object.freeze(joinTrade(trade, order))];
  });

  function page(query: OwnTradeHistoryQuery = {}): OwnTradeHistoryPage {
    const options = snapshot(query, ["limit", "cursor", "side", "tokenMint", "status", "outcome"]);
    if (!options) throw new Error("Invalid trade history query");
    const { limit = 25, cursor, side, tokenMint, status, outcome } = options;
    if (!natural(limit) || limit < 1 || limit > 100 ||
        (side !== undefined && side !== "buy" && side !== "sell") ||
        (tokenMint !== undefined && !identifier(tokenMint, 32)) ||
        (status !== undefined && !isStatus(status)) ||
        (outcome !== undefined && outcome !== "filled" && !withoutFill.includes(outcome))) {
      throw new Error("Invalid trade history filter or limit");
    }
    const matches = (row: OwnTradeHistoryRow) =>
      (side === undefined || row.side === side) && (tokenMint === undefined || row.tokenMint === tokenMint) &&
      (status === undefined || row.status === status) && (outcome === undefined || row.outcome === outcome);

    // Count from the oldest intent. Appends and clock ties cannot shift an existing anchor.
    const anchor = (at: number) => at + ":" + visible[at].requestId;
    let end = visible.length;
    if (cursor !== undefined) {
      end = typeof cursor === "string" ? Number(cursor.split(":", 1)[0]) : NaN;
      if (!natural(end) || end >= visible.length || cursor !== anchor(end) || !matches(visible[end])) {
        throw new Error("Invalid trade history cursor");
      }
    }
    const result: OwnTradeHistoryRow[] = [];
    let last = end;
    for (let at = end - 1; at >= 0; at--) {
      const row = visible[at];
      if (!matches(row)) continue;
      if (result.length === limit) return Object.freeze({ rows: Object.freeze(result), nextCursor: anchor(last) });
      result.push(row);
      last = at;
    }
    return Object.freeze({ rows: Object.freeze(result), nextCursor: null });
  }
  return Object.freeze({ page });
}
