/** Synthetic local read observations only; no execution, signing, or provider calls. */
import type { FileEventStore } from "@bark/runner";
import type { ServerOptions } from "@bark/server";
import { hashKey, KeyStore, type ApiKey } from "@bark/auth";
import { eventId } from "@bark/stream";

/** The stored order the route reads (`@bark/execution`, reached through the server options). */
type OrderRecord = NonNullable<ReturnType<NonNullable<ServerOptions["orders"]>["get"]>>;

export function legacyFixture(store: FileEventStore, clock: () => number = () => 1_700_000_000) {
  const now = clock();
  const mint = "synthetic-contract-token";
  const quoteMint = "synthetic-contract-quote";
  const owner = "synthetic-contract-wallet";
  const orderId = "synthetic-contract-order";
  const token = "bk_synthetic-contract-legacy";
  // The orders below are bound to this key id, and an order answers only to the key that created
  // it. The scope and rate contract test serves this fixture's orders with keys of its own, issued
  // under this same id (`credentialId` in scope-rate-contract.synthetic.test.ts), so the id is
  // shared: with any other id that test's keys would get 404 for these orders.
  const key: ApiKey = { id: "synthetic-policy-contract-id", prefix: "synthetic", hash: hashKey(token),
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
  // One synthetic order per state the order route can return, shaped as the reconciler stores it
  // (packages/execution/src/order-state.ts). Signatures are labels, not chain signatures. Each order
  // is bound to the fixture key, the only key that can read it.
  type Step = { state: OrderRecord["state"]; note?: string };
  const unknown = "Outcome unknown. Don't retry.";
  const order = (requestId: string, steps: Step[], patch: Partial<OrderRecord> = {}): OrderRecord => ({
    requestId, principal: key.id,
    state: steps.at(-1)!.state, signature: steps.length > 1 ? requestId + "-signature" : null, slot: null, error: null,
    lastValidBlockHeight: 9007199254740993n, createdAt: now, updatedAt: now + steps.length - 1,
    history: steps.map((step, i) => ({ ...step, at: now + i })), ...patch,
  });
  const signed: Step[] = [{ state: "quoted" }, { state: "signed" }];
  const submitted: Step[] = [...signed, { state: "submitted" }];
  const parked: Step[] = [...submitted, { state: "unknown-pending-reconciliation", note: unknown }];
  const provisional: Step[] = [...submitted, { state: "pending", note: "processed, awaiting confirmation" }];
  const records: OrderRecord[] = [
    order(orderId, [{ state: "quoted" }]),
    order(orderId + "-signed", signed),
    order(orderId + "-submitted", submitted),
    // A parked order: the first lookup after the send was empty (6 Dec #7).
    order(orderId + "-parked", parked, { replaceable: false }),
    // Landed after the unknown outcome: the held state stays in history for good.
    order(orderId + "-landed-after-unknown", [...parked, { state: "landed", note: "confirmed at slot 3" }], { replaceable: false, slot: 3 }),
    order(orderId + "-reconciled-absent", [...parked, { state: "reconciled-absent", note: "Finalized reconciliation found no execution." }],
      { replaceable: false }),
    order(orderId + "-pending", provisional, { slot: 3, error: { synthetic: "provisional" } }),
    // Parked after a provisional error: the stored upstream error is kept and shown as a bounded code.
    order(orderId + "-parked-after-pending", [...provisional, { state: "unknown-pending-reconciliation", note: unknown }],
      { replaceable: false, slot: 3, error: { synthetic: "provisional" } }),
    order(orderId + "-failed", [...submitted, { state: "failed", note: "landed and reverted" }], { slot: 3, error: { synthetic: "reverted" } }),
    order(orderId + "-expired", [{ state: "quoted" }, { state: "expired" }], { signature: null }),
    order(orderId + "-rejected", [{ state: "quoted" }, { state: "rejected", note: "synthetic sender refusal" }],
      { signature: null, error: "synthetic sender refusal" }),
  ];
  const orders = new Map(records.map(record => [record.requestId, record]));
  /** Order reads beyond the one documented example: each must pass the schema check as well. */
  const orderCases = records.slice(1).map(record => ({ path: "/orders/:requestId", params: { requestId: record.requestId }, token }));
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
    orders: { get: id => orders.get(id) ?? null },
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
  return { synthetic: true as const, options, cases, orderCases, key, token };
}
