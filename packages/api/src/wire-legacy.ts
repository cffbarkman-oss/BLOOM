import { array, bool, choices, decimal, int, literal, nullable, nonnegative, num, obj, pagination, query, ref, str, unknown,
  type WireRoute, type WireSchema } from "./wire-schema.js";

const count = nullable(nonnegative);
const time = nullable(num);
const state = choices("ok", "degraded", "unknown");
const units: WireSchema = { ...decimal, pattern: "^(0|[1-9][0-9]*)$" };
const lamports: WireSchema = { ...units, description: "Exact lamports (native SOL base units, 9 decimals)." };
const signedLamports: WireSchema = { ...decimal, description: "Exact signed lamports (native SOL base units, 9 decimals)." };
const denomination = obj({ mint: str, decimals: nullable(nonnegative) });
// The quote asset of a wallet amount. Unlike `denomination`, its mint can be unknown too.
const walletQuote: WireSchema = { ...obj({ mint: nullable(str), decimals: nullable(nonnegative) }),
  description: "The quote asset of these amounts. Null means the indexed trades never said; it is not SOL and not zero." };
const price = obj({ open: num, last: num, high: num, low: num });
const source = choices("pumpfun", "pumpswap", "bags", "raydium", "meteora", "bark");
const interval = choices("1m", "5m", "15m", "1h", "4h", "1d");
const historyPaging = { limit: query({ ...int, minimum: 1, maximum: 500 }), cursor: query(str) };
const historyContinuation = { partial: literal(true), nextCursor: str, stale: literal(true) };
const optionalContinuation = ["partial", "nextCursor", "stale"];
// Every state the order route can return: the store's names (packages/execution/src/order-state.ts),
// including the held unknown outcome and the reconciled absence.
const orderState = choices("quoted", "signed", "submitted", "unknown-pending-reconciliation", "reconciled-absent",
  "pending", "landed", "failed", "expired", "rejected");
// The route's bounded error codes in place of a stored upstream error (packages/server/src/server.ts orderView).
const orderError = nullable(choices("transaction-reverted", "sender-rejected", "provisional-error", "upstream-error"));
const risk = obj({ id: str, severity: choices("low", "medium", "high"), sentence: str, evidence: str }, ["evidence"]);
const marker = obj({ time: num, kind: choices("launch", "graduation", "fee-change", "reserve-release"), label: str, amount: units }, ["amount"]);
const label = obj({ address: str, label: str, kind: choices("exchange", "creator", "fund", "bot", "team", "personal", "contract", "behavior"),
  source: str, confidence: num, observedAt: num, evidence: str }, ["evidence"]);
const concentration = obj({
  identity: choices("owner", "token-account", "mixed", "unknown"), holderCount: nonnegative,
  snapshotSupply: units, observedSupply: units, totalSupply: units, whaleThreshold: units, whaleCount: nonnegative,
  top: array(obj({ owner: str, identity: choices("owner", "token-account"), amount: units, share: num })),
  topShares: obj({}, [], num), hhi: num, effectiveHolders: num, gini: num,
});
const batch = obj({
  seen: count, indexed: count, failed: count, unclassified: count,
  unclassifiedReasons: nullable(obj({}, [], nonnegative)), deduped: count, stored: count,
  duplicates: count, unverifiedMint: count, versions: nullable(obj({}, [], nonnegative)),
});
export const legacySchemas = {
  LegacyHistory: obj({ status: literal("unknown"), finality: literal("unverified"),
    unknownIntervals: array(obj({ from: nonnegative, to: nonnegative, status: literal("unknown") })),
    unknownExtent: bool, orderingUncertain: bool, malformedRows: nonnegative, conflicts: nonnegative, quarantined: nonnegative }),
  LegacyHealth: obj({ status: state, events: count, history: nullable(ref("LegacyHistory")), lastEventAt: time,
    lastAppendedAt: time, newestEventTime: time,
    indexer: nullable(obj({ running: nullable(bool), runs: count, consecutiveFailures: count, lastSuccessAt: time,
      lagSeconds: count, freshnessWindowMs: count, lastError: nullable(literal("internal")),
      lastBatch: nullable(batch), pendingTransactions: count })),
    components: obj({ store: obj({ state: choices("ok", "degraded", "unknown", "stale-unknown") }),
      indexer: obj({ state: choices("ok", "starting", "stopped", "failed", "stale", "unknown") }),
      pipeline: obj({ state, lagSlots: count, lastCheckpointAgeSeconds: count }) }) }),
  LegacyCandle: obj({ time: num, open: num, high: num, low: num, close: num,
    volumeBase: units, volumeQuote: units, quoteMint: str, quoteDecimals: nullable(nonnegative), trades: nonnegative }, ["quoteMint", "quoteDecimals"]),
  LegacyTokenPage: obj({ page: obj({
    identity: obj({ mint: str, symbol: str, name: str, decimals: nonnegative }), phase: choices("curve", "target-reached", "graduated", "unknown"),
    candles: array(ref("LegacyCandle")), markers: array(marker),
    cost: obj({ platformFeeBps: nonnegative, priorityLamports: lamports, rentLamports: lamports, totalLamports: lamports }),
    risks: array(risk), highestRisk: nullable(risk), concentration: obj({ holders: nonnegative, top10Bps: num, hhi: num }),
    flow: obj({ lateBuyerNetLamports: signedLamports, earlyBuyerNetLamports: signedLamports, topClusterVolumeBps: num }),
    launch: obj({ targetLamports: lamports, raisedLamports: lamports, reservedReleasedBps: num }),
    authenticity: obj({ verified: bool, warnings: array(str) }), generatedAt: num,
  }), missing: array(str), ...historyContinuation }, optionalContinuation),
  LegacyCandles: obj({ mint: str, interval, candles: array(ref("LegacyCandle")), orderingUncertain: bool,
    ...historyContinuation }, optionalContinuation),
  LegacyTokenMetrics: obj({ mint: str, trades: nonnegative, buys: nonnegative, sells: nonnegative,
    volumeQuote: nullable(units), quoteDenomination: nullable(denomination),
    quoteUnavailable: nullable(choices("mixed-denomination", "unknown-denomination", "missing-amount", "no-trades")),
    unknownQuoteTrades: nonnegative, byQuote: array(obj({ mint: str, decimals: nullable(nonnegative), trades: nonnegative,
      volume: nullable(ref("DenominatedAmount")), price })), attributed: nonnegative, unattributed: nonnegative,
    amountIncomplete: nonnegative, malformed: nonnegative, uniqueTraders: nonnegative,
    firstTradeAt: time, lastTradeAt: time, orderUnknown: bool, price: nullable(price), concentration: nullable(concentration) }),
  DenominatedAmount: obj({ mint: str, decimals: nullable(nonnegative), amount: units }),
  LegacyMarkers: obj({ mint: str, markers: array(obj({ time: num,
    kind: choices("launch", "graduation", "liquidity", "settlement", "fee-claim"), label: str, source, amount: units }, ["amount"])),
    events: nonnegative, ...historyContinuation }, optionalContinuation),
  LegacySearch: obj({ query: str, results: array(obj({ mint: str, trades: nonnegative, lastTradeAt: num })), total: nonnegative }),
  // The persisted event payload is opaque: historical incomplete/malformed rows can still be returned.
  LegacyTradeEvent: obj({ id: str, kind: literal("trade"), source, slot: nonnegative, transactionIndex: nonnegative,
    index: nonnegative, blockTime: num, signature: str, mint: str, pool: str, payload: unknown, synthetic: literal(true) },
    ["transactionIndex", "mint", "pool", "synthetic"], true),
  LegacyTrades: obj({ items: array(ref("LegacyTradeEvent")), ...historyContinuation }, optionalContinuation),
  LegacyLaunches: obj({ launches: array(obj({ mint: str, firstTradeAt: num, lastTradeAt: num, trades: nonnegative,
    creator: nullable(str), sources: array(source) })), total: nonnegative, missing: array(str), nextCursor: str }, ["nextCursor"]),
  LegacyWallet: obj({ wallet: str, fills: nonnegative, unattributedTrades: nonnegative, malformedTrades: nonnegative, unknownCostTrades: nonnegative,
    positions: array(obj({ mint: str, wallet: str, baseHeld: units, costBasis: units, averageCost: units,
      realizedPnl: decimal, oversold: bool, orderUnknown: bool, quote: walletQuote })),
    realizedPnl: decimal,
    realizedPnlByQuote: { ...array(obj({ quote: walletQuote, positions: nonnegative, realizedPnl: decimal })),
      description: "Realized PnL per quote asset, in the order the positions first name them. Never add two entries: each has its own unit. With a null mint the asset of that total is unknown." },
    labels: nullable(obj({ best: nullable(label), conflicts: array(label), stale: bool,
      considered: array(label), coverage: obj({ status: choices("no-rejections", "partial"),
        acceptedRows: nonnegative, rejectedRows: nonnegative, duplicateRows: nonnegative }) }, ["coverage"])), missing: array(str) }),
  // The route answers only the API key that created the order (packages/server/src/server.ts).
  LegacyOrder: { ...obj({ requestId: str, state: orderState, signature: nullable(str), slot: count, error: orderError,
    lastValidBlockHeight: units, createdAt: num, updatedAt: num, history: array(obj({ state: orderState, at: num, note: str }, ["note"])) }),
    description: "An order, returned only to the API key that created it. Any other key gets the 404 that an unknown request id gets." },
} satisfies Readonly<Record<string, WireSchema>>;

export const legacyWire: Readonly<Record<string, WireRoute>> = {
  "/health": { response: ref("LegacyHealth") },
  "/tokens/:mint": { response: ref("LegacyTokenPage"), query: historyPaging },
  "/tokens/:mint/page": { response: str, query: historyPaging },
  "/tokens/:mint/candles": { response: ref("LegacyCandles"), query: { interval: query(interval), ...historyPaging } },
  "/metrics": { response: str },
  "/tokens/:mint/metrics": { response: ref("LegacyTokenMetrics") },
  "/tokens/:mint/chart.svg": { response: str, query: { interval: query(interval), ...historyPaging } },
  "/tokens/:mint/markers": { response: ref("LegacyMarkers"), query: historyPaging },
  "/tokens/search": { response: ref("LegacySearch"), query: { q: query(str), limit: query({ ...int, minimum: 1, maximum: 100 }) } },
  "/trades": { response: ref("LegacyTrades"), query: { mint: query(str), ...pagination } },
  "/launches": { response: ref("LegacyLaunches"), query: { ...pagination } },
  "/wallets/:address": { response: ref("LegacyWallet") },
  "/orders": {},
  "/orders/:requestId": { response: ref("LegacyOrder") },
};
