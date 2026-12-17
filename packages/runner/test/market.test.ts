import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileEventStore } from "../src/store.js";
import { marketFromStore, type MarketSnapshot } from "../src/market.js";
import type { EventEnvelope } from "@bark/stream";
import { indexTransactions, type DecodedTrade, type RpcTransaction } from "@bark/indexer";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const NOW = 1_700_000_000;

function store(): FileEventStore {
  return new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-market-")), "events.jsonl"));
}

function event(overrides: Partial<EventEnvelope> = {}): EventEnvelope {
  return {
    id: "sig:0",
    kind: "trade",
    source: "pumpfun",
    slot: 100,
    index: 0,
    blockTime: NOW - 10,
    signature: "sig",
    mint: MINT,
    payload: { price: 1.5, baseSize: 10n, quoteSize: 15n },
    ...overrides,
  };
}

test("an empty store yields no price and no event", () => {
  const snapshot = marketFromStore(store(), MINT, NOW);
  // CLAUDE-execution-003: the snapshot names the mint it was built for, even when it has nothing else
  assert.deepEqual(snapshot, { mint: MINT, now: NOW, migrationSupport: "unsupported" });
  assert.equal(marketFromStore(store(), "other", NOW).mint, "other");
});

test("the price is the most recent stored trade", async (t) => {
  const s = store();
  s.append([
    event({ id: "a:0", slot: 100, payload: { price: 1.1, baseSize: 1n, quoteSize: 1n } }),
    event({ id: "b:0", slot: 200, payload: { price: 2.2, baseSize: 1n, quoteSize: 1n } }),
  ]);
  assert.equal(marketFromStore(s, MINT, NOW).price, 2.2);

  const SOL = "So11111111111111111111111111111111111111112";
  const poolA = { quoteMint: SOL, venue: "pumpswap", pool: "SYNTHETIC-pool-A" };
  const empty = { mint: MINT, now: NOW, migrationSupport: "unsupported" };

  await t.test("exec-02: the snapshot carries the quote asset, venue and pool of the trade it used", () => {
    // The post-merge review's probe stores prints of 30 on pool A, then 150 on pool B (same mint and quote).
    const two = store();
    two.append([
      event({ id: "a:0", source: "pumpswap", pool: "SYNTHETIC-pool-A", slot: 100, payload: { price: 30, baseSize: 1n, quoteSize: 30n, quoteMint: SOL } }),
      event({ id: "b:0", source: "pumpswap", pool: "SYNTHETIC-pool-B", slot: 200, payload: { price: 150, baseSize: 1n, quoteSize: 150n, quoteMint: SOL } }),
    ]);
    // the last trade is pool B's and the snapshot says so, so the keeper can refuse it for an order bound to pool A
    assert.deepEqual(marketFromStore(two, MINT, NOW), {
      ...empty, price: 150, priceObservedAt: NOW - 10, priceSlot: 200, quoteMint: SOL, venue: "pumpswap", pool: "SYNTHETIC-pool-B",
    });
    // with an order's binding only that quote mint, venue and pool's trades are read: no pool is ranked or merged
    assert.deepEqual(marketFromStore(two, MINT, NOW, poolA), {
      ...empty, price: 30, priceObservedAt: NOW - 10, priceSlot: 100, ...poolA,
    });
    for (const other of [{ ...poolA, quoteMint: "SYNTHETIC-quote-usdc" }, { ...poolA, venue: "pumpfun" }, { ...poolA, pool: "SYNTHETIC-pool-C" },
      { ...poolA, pool: "" }, { ...poolA, quoteMint: undefined as never }, null as never, "SYNTHETIC-pool-A" as never]) {
      assert.deepEqual(marketFromStore(two, MINT, NOW, other), empty, JSON.stringify(other));
    }
    // the binding narrows the trades and nothing else: the mint and the clock still decide first
    assert.deepEqual(marketFromStore(two, "other", NOW, poolA), { ...empty, mint: "other" });
    assert.deepEqual(marketFromStore(two, MINT, NOW - 11, poolA), { ...empty, now: NOW - 11 });
  });

  await t.test("exec-02: a label the stored trade does not name stays absent, never guessed", () => {
    // the shared fixture is a pump.fun trade that names no pool and no quote mint
    const plain = store();
    plain.append([event()]);
    const snapshot = marketFromStore(plain, MINT, NOW);
    assert.deepEqual(snapshot, { ...empty, price: 1.5, priceObservedAt: NOW - 10, priceSlot: 100, venue: "pumpfun" });
    // and no binding matches a trade that does not name all three
    assert.equal(marketFromStore(plain, MINT, NOW, { ...poolA, venue: "pumpfun" }).price, undefined);
    // the indexer's "unknown" quote asset is not a quote asset, and is matched by no binding
    const unknown = store();
    unknown.append([event({ pool: "SYNTHETIC-pool-A", payload: { price: 1.5, baseSize: 10n, quoteSize: 15n, quoteMint: "unknown" } })]);
    assert.equal(Object.hasOwn(marketFromStore(unknown, MINT, NOW), "quoteMint"), false);
    assert.equal(marketFromStore(unknown, MINT, NOW, { quoteMint: "unknown", venue: "pumpfun", pool: "SYNTHETIC-pool-A" }).price, undefined);
    // the labels describe a price: a last trade with no usable price sets none of them
    const unpriced = store();
    unpriced.append([event({ pool: "SYNTHETIC-pool-A", payload: { price: 0, baseSize: 1n, quoteSize: 1n, quoteMint: SOL } })]);
    assert.deepEqual(marketFromStore(unpriced, MINT, NOW), empty);
  });
});

test("the read-only market snapshot uses the last transaction position within a slot", () => {
  const s = store();
  const earlier = { ...event({ id: "z:10", signature: "z", index: 10 }), transactionIndex: 1 };
  const later = {
    ...event({ id: "a:0", signature: "a", payload: { price: 2.2, baseSize: 10n, quoteSize: 22n } }),
    transactionIndex: 2,
  };
  s.append([later, earlier]);
  assert.equal(marketFromStore(s, MINT, NOW).price, 2.2);
  assert.equal(s.tradesFor(MINT).at(-1)?.price, 2.2);
});

test("a trade for another mint does not set the price", async (t) => {
  const s = store();
  s.append([event({ mint: "So11111111111111111111111111111111111111112" })]);
  assert.equal(marketFromStore(s, MINT, NOW).price, undefined);

  await t.test("test-exec-04 M2: in a mixed-mint store the snapshot keeps the asked mint's label, price and event", () => {
    // A snapshot whose mint label came from the last stored event, not from its argument, is the
    // CLAUDE-execution-003 failure moved into the snapshot builder; the gated tests used to assert the label
    // only on stores with no event for the asked mint (post-merge review of #48, M2). Here the other mint's
    // trade and graduation are stored last and replay last (highest slots, latest times), so any label,
    // price or event read from "the last stored event" is the other mint's.
    const SOL = "So11111111111111111111111111111111111111112";
    const OTHER = "SYNTHETIC-mint-B";
    const trade = (signature: string, mint: string, slot: number, blockTime: number, price: number, pool: string): EventEnvelope =>
      event({ id: signature + ":0", signature, mint, slot, blockTime, source: "pumpswap", pool,
        payload: { price, baseSize: 1n, quoteSize: 1n, quoteMint: SOL } });
    const graduation = (signature: string, mint: string, slot: number, blockTime: number): EventEnvelope =>
      event({ id: signature + ":0", signature, mint, slot, blockTime, kind: "graduation", payload: {} });
    const mixed = store();
    mixed.append([
      trade("a1", MINT, 100, NOW - 30, 3, "SYNTHETIC-pool-A"),
      trade("b1", OTHER, 150, NOW - 25, 70, "SYNTHETIC-pool-B"),
      trade("a2", MINT, 200, NOW - 20, 4, "SYNTHETIC-pool-A"),
      graduation("ga", MINT, 210, NOW - 15),
      trade("b2", OTHER, 300, NOW - 5, 90, "SYNTHETIC-pool-B"),
      graduation("gb", OTHER, 310, NOW - 2),
    ]);
    // the store holds both mints, and its last event is the other mint's
    assert.deepEqual(mixed.all().map((stored) => stored.mint), [MINT, OTHER, MINT, MINT, OTHER, OTHER]);

    const base = { now: NOW, migrationSupport: "unsupported", quoteMint: SOL, venue: "pumpswap" };
    const own = {
      ...base, mint: MINT, price: 4, priceObservedAt: NOW - 20, priceSlot: 200, pool: "SYNTHETIC-pool-A",
      lastEvent: { kind: "graduation", at: NOW - 15 },
    };
    assert.deepEqual(marketFromStore(mixed, MINT, NOW), own);
    // with the order's own binding (exec-02) the label and price are still the asked mint's
    assert.deepEqual(marketFromStore(mixed, MINT, NOW, { quoteMint: SOL, venue: "pumpswap", pool: "SYNTHETIC-pool-A" }), own);
    // the other mint's snapshot is its own as well
    assert.deepEqual(marketFromStore(mixed, OTHER, NOW), {
      ...base, mint: OTHER, price: 90, priceObservedAt: NOW - 5, priceSlot: 300, pool: "SYNTHETIC-pool-B",
      lastEvent: { kind: "graduation", at: NOW - 2 },
    });
    // a mint with nothing stored keeps its own label, and borrows no price or event
    assert.deepEqual(marketFromStore(mixed, "SYNTHETIC-mint-C", NOW), { mint: "SYNTHETIC-mint-C", now: NOW, migrationSupport: "unsupported" });
  });
});

test("a graduation event becomes the last event", () => {
  const s = store();
  s.append([event({ id: "g:0", kind: "graduation", slot: 300, payload: {} })]);
  const snapshot = marketFromStore(s, MINT, NOW);
  assert.deepEqual(snapshot.lastEvent, { kind: "graduation", at: NOW - 10 });
});

test("events in the future are ignored", async (t) => {
  const s = store();
  s.append([event({ id: "g:0", kind: "graduation", blockTime: NOW + 60, payload: {} })]);
  assert.equal(marketFromStore(s, MINT, NOW).lastEvent, undefined);

  await t.test("test-exec-04: an event in the clock's own second has happened and is reported", () => {
    // "at or before now": `>=` in the graduation filter used to pass every gated test
    const atNow = store();
    atNow.append([event({ id: "g:0", kind: "graduation", blockTime: NOW, payload: {} })]);
    assert.deepEqual(marketFromStore(atNow, MINT, NOW).lastEvent, { kind: "graduation", at: NOW });
    assert.equal(marketFromStore(atNow, MINT, NOW - 1).lastEvent, undefined);
  });
});

test("the latest graduation wins", () => {
  const s = store();
  s.append([
    event({ id: "g1:0", kind: "graduation", blockTime: NOW - 500, payload: {} }),
    event({ id: "g2:0", kind: "graduation", blockTime: NOW - 50, payload: {} }),
  ]);
  assert.deepEqual(marketFromStore(s, MINT, NOW).lastEvent, { kind: "graduation", at: NOW - 50 });
});

test("a non-positive stored price is not passed on", () => {
  const s = store();
  s.append([event({ payload: { price: 0, baseSize: 1n, quoteSize: 1n } })]);
  assert.equal(marketFromStore(s, MINT, NOW).price, undefined);
});

test("AUD-047: snapshot retains price time and slot through outage and recovery", () => {
  const s = store();
  s.append([event({ blockTime: 100 })]);
  const stale = marketFromStore(s, MINT, 86500);
  assert.equal(stale.priceObservedAt, 100);
  assert.equal(stale.priceSlot, 100);
  s.append([event({ id: "new:0", signature: "new", blockTime: 86501, slot: 101 })]);
  assert.equal(marketFromStore(s, MINT, 86500).priceObservedAt, 100);
  assert.equal(marketFromStore(s, MINT, 86501).priceObservedAt, 86501);
});

test("AUD-106: adapter explicitly reports migration observations unsupported", () => {
  const s = store();
  s.append([event({ kind: "graduation" })]);
  assert.equal(marketFromStore(s, MINT, NOW).lastEvent?.kind, "graduation");
  assert.equal(marketFromStore(s, MINT, NOW).migrationSupport, "unsupported");
});

test("AUD-159: mint-specific graduation requires positive attribution", () => {
  const s = store();
  s.append([event({ kind: "graduation", mint: undefined })]);
  for (const mint of [MINT, "other"]) assert.equal(marketFromStore(s, mint, NOW).lastEvent, undefined);

  // F10 empty-mint edge: a graduation stored under an empty mint is not adopted by an empty query
  // (the !mint guard in latestEventOf). Positive control first, so the negative cannot be vacuous.
  const empty = store();
  const emptyGraduation: EventEnvelope & { synthetic: true } = {
    ...event({ id: "e:0", kind: "graduation", mint: "", payload: {} }),
    synthetic: true,
  };
  empty.append([emptyGraduation]);
  assert.equal(empty.all().length, 1);
  assert.equal(marketFromStore(empty, "", NOW).lastEvent, undefined);
  assert.equal(marketFromStore(empty, MINT, NOW).lastEvent, undefined);
});

test("F17: replay selects the same occurrence in both delivery orders", () => {
  const z = event({ id: "z:10", signature: "z", index: 10, transactionIndex: 1 });
  const a = event({ id: "a:0", signature: "a", transactionIndex: 2, payload: { price: 2.2 } });
  for (const transactionIndex of [1, undefined]) {
    const earlier = { ...z, transactionIndex };
    for (const delivery of [[earlier, a], [a, earlier]]) {
      const s = store();
      s.append(delivery);
      assert.equal(marketFromStore(s, MINT, NOW).price, transactionIndex === undefined ? 1.5 : 2.2);
    }
  }
});

// decoders-02: exec-02 decides a bound order only on a price from its own quote mint, venue and pool,
// and only the decoders can name the pool. This runs the whole path on recorded 8 Nov captures: the
// real decoders, the indexer, this store and marketFromStore, then the real keeper. The decoders,
// captures and keeper are loaded from their own built packages (the runner does not depend on them;
// the cli tests load pump.fun fixtures the same way). No stored trade below is given a pool by hand:
// each pool comes from a decoded event or a recorded account list. Transactions are synthetic
// reductions of the captures: the recorded events framed under their program.
describe("decoders-02: an order bound to a decoded trade's pool fires on it, and on no other pool", () => {
  const WSOL = "So11111111111111111111111111111111111111112";

  test("PumpSwap: the recorded sell fires the bound stop, and the other pool's print is refused", async () => {
    const real = await realChain();
    const { AMM_CAPTURE, AMM_BUY_CAPTURE } = real;
    const recorded = real.decodePool(AMM_CAPTURE.pool, Buffer.from(AMM_CAPTURE.poolHex, "hex"));
    const [mint, quoteMint] = [recorded.baseMint.toBase58(), recorded.quoteMint.toBase58()];
    // right for the recorded pool; the buy capture is another pool, and pairing it with these mints is synthetic
    const mintsForPool = () => ({ baseMint: mint, quoteMint });
    const swap = (signature: string, slot: number, blockTime: number, hex: string): RpcTransaction => ({
      signature, slot, blockTime, transaction: { message: { accountKeys: [] } },
      meta: { err: null, logMessages: framed(real.PUMPSWAP_PROGRAM_ID.toBase58(), hex) },
    });
    const s = store();
    s.append(indexTransactions([
      swap(AMM_CAPTURE.signature, AMM_CAPTURE.slot, AMM_CAPTURE.blockTime, AMM_CAPTURE.sellEventHex),
      // the buy capture records no block time: a synthetic one, a minute after the sell
      swap(AMM_BUY_CAPTURE.signature, AMM_BUY_CAPTURE.slot, AMM_CAPTURE.blockTime + 60, AMM_BUY_CAPTURE.buyEventHex),
    ], { source: "pumpswap", decode: (tx) => real.decodePumpswapTransaction(tx, { mintsForPool }).trades }).events);
    const [sold, bought] = s.all();
    assert.equal(sold?.pool, AMM_CAPTURE.pool);
    assert.equal(typeof bought?.pool, "string");
    assert.notEqual(bought?.pool, sold?.pool);

    const now = AMM_CAPTURE.blockTime + 70;
    const binding = { quoteMint, venue: "pumpswap", pool: AMM_CAPTURE.pool };
    const soldPrice = (sold?.payload as { price: number }).price;
    const bound = marketFromStore(s, mint, now, binding);
    assert.deepEqual([bound.price, bound.quoteMint, bound.venue, bound.pool], [soldPrice, quoteMint, "pumpswap", AMM_CAPTURE.pool]);
    const stop = boundStop(mint, binding, soldPrice * 2);
    const fired = real.tick([stop], bound, real.emptyState());
    assert.deepEqual([fired.fired.map((f) => f.order.id), fired.refused], [["stop"], []]);
    // the latest print of the mint is the other pool's: the same stop is refused on it, never fired
    const latest = marketFromStore(s, mint, now);
    assert.equal(latest.pool, bought?.pool);
    const refused = real.tick([stop], latest, real.emptyState());
    assert.deepEqual(refused.fired, []);
    assert.deepEqual(refused.refused.map((r) => r.evaluation.reason), ["price pool is " + bought?.pool + ", not this order's pool " + AMM_CAPTURE.pool]);
  });

  test("pump.fun: a stop bound to the launch curve fires; another pool or no pool is refused", async () => {
    const real = await realChain();
    const { LAUNCH_CAPTURE, AMM_CAPTURE } = real;
    const created = real.decodeCreateEvent(Buffer.from(LAUNCH_CAPTURE.createEventHex, "hex"));
    const [mint, curve, creator] = [created.mint.toBase58(), created.bondingCurve.toBase58(), created.user.toBase58()];
    const launch = (accountKeys: string[]): RpcTransaction => ({
      signature: LAUNCH_CAPTURE.signature, slot: LAUNCH_CAPTURE.slot, blockTime: LAUNCH_CAPTURE.blockTime,
      transaction: { message: { accountKeys } },
      meta: { err: null, logMessages: framed(real.PUMP_PROGRAM_ID.toBase58(), LAUNCH_CAPTURE.createEventHex, LAUNCH_CAPTURE.buyEventHex) },
    });
    const indexed = (tx: RpcTransaction) => indexTransactions([tx], { source: "pumpfun", decode: (seen) => real.decodePumpfunTransaction(seen) }).events;
    const s = store();
    s.append(indexed(launch([creator, mint, curve])));

    const now = LAUNCH_CAPTURE.blockTime + 10;
    const binding = { quoteMint: WSOL, venue: "pumpfun", pool: curve };
    const bound = marketFromStore(s, mint, now, binding);
    assert.deepEqual([bound.quoteMint, bound.venue, bound.pool], [WSOL, "pumpfun", curve]);
    assert.equal(typeof bound.price, "number");
    const stop = boundStop(mint, binding, bound.price! * 2);
    assert.deepEqual(real.tick([stop], bound, real.emptyState()).fired.map((f) => f.order.id), ["stop"]);

    // another pool: a later PumpSwap print of the same mint (the recorded sell, paired with this mint synthetically)
    s.append(indexTransactions([{
      signature: AMM_CAPTURE.signature, slot: AMM_CAPTURE.slot, blockTime: AMM_CAPTURE.blockTime, transaction: { message: { accountKeys: [] } },
      meta: { err: null, logMessages: framed(real.PUMPSWAP_PROGRAM_ID.toBase58(), AMM_CAPTURE.sellEventHex) },
    }], { source: "pumpswap", decode: (tx) => real.decodePumpswapTransaction(tx, { mintsForPool: () => ({ baseMint: mint, quoteMint: WSOL }) }).trades }).events);
    const latest = marketFromStore(s, mint, AMM_CAPTURE.blockTime + 10);
    assert.deepEqual([latest.venue, latest.pool], ["pumpswap", AMM_CAPTURE.pool]);
    const onOther = real.tick([stop], latest, real.emptyState());
    assert.deepEqual([onOther.fired, onOther.refused.map((r) => r.evaluation.reason)], [[], ["price venue is pumpswap, not this order's venue pumpfun"]]);

    // no pool: the same launch, its curve not in the account list, is stored with no pool and binds nothing
    const unshown = store();
    unshown.append(indexed(launch([creator, mint])));
    assert.equal(marketFromStore(unshown, mint, now, binding).price, undefined);
    const noPool = marketFromStore(unshown, mint, now);
    assert.deepEqual([noPool.price, noPool.pool], [bound.price, undefined]);
    const onUnknown = real.tick([stop], noPool, real.emptyState());
    assert.deepEqual([onUnknown.fired, onUnknown.refused.map((r) => r.evaluation.reason)],
      [[], ["price pool unknown: the market input does not name the pool of its price"]]);
  });
});

function framed(program: string, ...hex: string[]): string[] {
  return [`Program ${program} invoke [1]`, ...hex.map((data) => "Program data: " + Buffer.from(data, "hex").toString("base64")), `Program ${program} success`];
}

/** A sell stop the user set against one quote mint, venue and pool (exec-02), due below `below`. */
function boundStop(mint: string, quote: { quoteMint: string; venue: string; pool: string }, below: number) {
  return {
    id: "stop", mint, side: "sell", sizeLamports: 1_000_000n, trigger: { kind: "price", op: "below", price: below },
    settings: { slippageBps: 300, priorityLamports: 1_000n, maxPriceAgeSeconds: 600 }, createdAt: 1_000, status: "open", quote,
  };
}

interface Key { toBase58(): string }
interface Ticked { fired: Array<{ order: { id: string } }>; refused: Array<{ order: { id: string }; evaluation: { reason: string } }> }

/** The real decoders, recorded captures and keeper, from the built packages next to this one. */
async function realChain() {
  const [pumpfunTx, pumpfunEvents, pumpfunPrograms, pumpfunFixtures, pumpswapTx, pumpswapPool, pumpswapPrograms, pumpswapFixtures, keeper] = await Promise.all([
    import(new URL("../../../pumpfun/dist/src/decode-transaction.js", import.meta.url).href),
    import(new URL("../../../pumpfun/dist/src/events.js", import.meta.url).href),
    import(new URL("../../../pumpfun/dist/src/programs.js", import.meta.url).href),
    import(new URL("../../../pumpfun/dist/test/fixtures.js", import.meta.url).href),
    import(new URL("../../../pumpswap/dist/src/decode-transaction.js", import.meta.url).href),
    import(new URL("../../../pumpswap/dist/src/pool.js", import.meta.url).href),
    import(new URL("../../../pumpswap/dist/src/programs.js", import.meta.url).href),
    import(new URL("../../../pumpswap/dist/test/fixtures.js", import.meta.url).href),
    import(new URL("../../../orders/dist/src/keeper.js", import.meta.url).href),
  ]) as [
    { decodePumpfunTransaction(tx: RpcTransaction): DecodedTrade[] },
    { decodeCreateEvent(data: Uint8Array): { mint: Key; bondingCurve: Key; user: Key } },
    { PUMP_PROGRAM_ID: Key },
    { LAUNCH_CAPTURE: { signature: string; slot: number; blockTime: number; createEventHex: string; buyEventHex: string } },
    { decodePumpswapTransaction(tx: RpcTransaction, options: { mintsForPool(pool: string): { baseMint: string; quoteMint: string } | undefined }): { trades: DecodedTrade[] } },
    { decodePool(address: string, data: Uint8Array): { baseMint: Key; quoteMint: Key } },
    { PUMPSWAP_PROGRAM_ID: Key },
    {
      AMM_CAPTURE: { signature: string; slot: number; blockTime: number; pool: string; poolHex: string; sellEventHex: string };
      AMM_BUY_CAPTURE: { signature: string; slot: number; buyEventHex: string };
    },
    { tick(orders: object[], market: MarketSnapshot, state: unknown): Ticked; emptyState(): unknown },
  ];
  return {
    ...pumpfunTx, ...pumpfunEvents, ...pumpfunPrograms, ...pumpswapTx, ...pumpswapPool, ...pumpswapPrograms, ...keeper,
    LAUNCH_CAPTURE: pumpfunFixtures.LAUNCH_CAPTURE, AMM_CAPTURE: pumpswapFixtures.AMM_CAPTURE, AMM_BUY_CAPTURE: pumpswapFixtures.AMM_BUY_CAPTURE,
  };
}
