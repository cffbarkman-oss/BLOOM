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

test("the price is the most recent stored trade", () => {
  const s = store();
  s.append([
    event({ id: "a:0", slot: 100, payload: { price: 1.1, baseSize: 1n, quoteSize: 1n } }),
    event({ id: "b:0", slot: 200, payload: { price: 2.2, baseSize: 1n, quoteSize: 1n } }),
  ]);
  assert.equal(marketFromStore(s, MINT, NOW).price, 2.2);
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

test("a trade for another mint does not set the price", () => {
  const s = store();
  s.append([event({ mint: "So11111111111111111111111111111111111111112" })]);
  assert.equal(marketFromStore(s, MINT, NOW).price, undefined);
});

test("a graduation event becomes the last event", () => {
  const s = store();
  s.append([event({ id: "g:0", kind: "graduation", slot: 300, payload: {} })]);
  const snapshot = marketFromStore(s, MINT, NOW);
  assert.deepEqual(snapshot.lastEvent, { kind: "graduation", at: NOW - 10 });
});

test("events in the future are ignored", () => {
  const s = store();
  s.append([event({ id: "g:0", kind: "graduation", blockTime: NOW + 60, payload: {} })]);
  assert.equal(marketFromStore(s, MINT, NOW).lastEvent, undefined);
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
