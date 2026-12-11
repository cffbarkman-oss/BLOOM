/** Synthetic local read observations only; no execution, signing, or provider calls. */
import type { FileEventStore } from "@bark/runner";
import type { ServerOptions } from "@bark/server";
import { hashKey, KeyStore, type ApiKey } from "@bark/auth";
import { eventId } from "@bark/stream";

export function legacyFixture(store: FileEventStore, clock: () => number = () => 1_700_000_000) {
  const now = clock();
  const mint = "synthetic-contract-token";
  const quoteMint = "synthetic-contract-quote";
  const owner = "synthetic-contract-wallet";
  const orderId = "synthetic-contract-order";
  const token = "bk_synthetic-contract-legacy";
  const key: ApiKey = { id: "synthetic-contract-legacy-key", prefix: "synthetic", hash: hashKey(token),
    scopes: ["read", "trade", "admin"], label: "synthetic contract fixture", createdAt: now, expiresAt: null };
  const launch = {
    synthetic: true, id: eventId("synthetic-contract-launch", 0, "bark", "launch"), kind: "launch" as const,
    source: "bark" as const, blockTime: now - 100, signature: "synthetic-contract-launch", slot: 1,
    transactionIndex: 0, index: 0, mint, payload: { creator: owner, label: "synthetic launch" },
  };
  const trade = {
    synthetic: true, id: eventId("synthetic-contract-trade", 0, "bark", "trade"), kind: "trade" as const,
    source: "bark" as const, blockTime: now - 60, signature: "synthetic-contract-trade", slot: 2,
    transactionIndex: 0, index: 0, mint, payload: {
      price: 1, baseSize: 9007199254740993n, quoteSize: 9007199254740993n, quoteMint, quoteDecimals: 9,
      trader: owner, side: "buy" as const,
    },
  };
  store.append([launch, trade]);
  const options: Partial<ServerOptions> = {
    keys: new KeyStore([key]),
    pages: new Map([[mint, {
      identity: { mint, symbol: "SYN", name: "Synthetic token", decimals: 6 },
      cost: { platformFeeBps: 0, priorityLamports: 1n, rentLamports: 2n, totalLamports: 3n },
      concentration: { holders: 1, top10Bps: 0, hhi: 0 }, flow: {
        lateBuyerNetLamports: 1n, earlyBuyerNetLamports: -1n, topClusterVolumeBps: 0,
      },
      launch: { targetLamports: 10n, raisedLamports: 1n, reservedReleasedBps: 0 },
      authenticity: { verified: false, warnings: [] },
    }]]),
    orders: { get: id => id !== orderId ? null : ({
      requestId: id, state: "quoted", signature: null, slot: null, error: null,
      lastValidBlockHeight: 9007199254740993n, createdAt: now, updatedAt: now, history: [{ state: "quoted", at: now }],
    }) },
    now: clock,
  };
  const cases: Array<{ path: string; params?: Record<string, string>; query?: Record<string, number | string>; token?: string }> = [
    { path: "/health" },
    { path: "/tokens/:mint", params: { mint } },
    { path: "/tokens/:mint/page", params: { mint } },
    { path: "/tokens/:mint/candles", params: { mint }, query: { interval: "1m" } },
    { path: "/metrics", token },
    { path: "/tokens/:mint/metrics", params: { mint } },
    { path: "/tokens/:mint/chart.svg", params: { mint }, query: { limit: 1 } },
    { path: "/tokens/:mint/markers", params: { mint } },
    { path: "/tokens/search", query: { q: mint } },
    { path: "/trades", query: { mint, limit: 1 } },
    { path: "/launches" },
    { path: "/wallets/:address", params: { address: owner }, token },
    { path: "/orders/:requestId", params: { requestId: orderId }, token },
  ];
  return { synthetic: true as const, options, cases, key, token };
}
