import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileEventStore } from "../src/store.js";
import { marketFromStore } from "../src/market.js";
import type { EventEnvelope } from "@bark/stream";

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
