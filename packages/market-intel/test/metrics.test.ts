import assert from "node:assert/strict";
import { test } from "node:test";
import { NATIVE_SOL_MINT } from "@bark/solana";
import { deriveTokenMetrics, type MetricEvent } from "../src/metrics.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const ALICE = "Alice1111111111111111111111111111111111111111";
const BOB = "Bob111111111111111111111111111111111111111111";

function trade(overrides: Partial<MetricEvent> & { payload?: Record<string, unknown> } = {}): MetricEvent {
  const { payload, ...fields } = overrides;
  return {
    id: "t",
    kind: "trade",
    mint: MINT,
    blockTime: 1_700_000_000,
    ...fields,
    payload: { quoteMint: NATIVE_SOL_MINT, ...(payload ?? { price: 2, baseSize: 100n, quoteSize: 200n, trader: ALICE, side: "buy" }) },
  } as MetricEvent;
}

test("buys and sells are counted separately with volume", () => {
  const metrics = deriveTokenMetrics(
    [
      trade({ id: "a" }),
      trade({ id: "b", blockTime: 1_700_000_060, payload: { price: 3, baseSize: 50n, quoteSize: 150n, trader: ALICE, side: "sell" } }),
    ],
    MINT,
  );
  assert.equal(metrics.trades, 2);
  assert.equal(metrics.buys, 1);
  assert.equal(metrics.sells, 1);
  assert.equal(metrics.volumeQuote, 350n);
  assert.equal(metrics.price?.last, 3);
});

test("open and last prices follow block time, not append order", () => {
  const earlier = trade({ id: "early", blockTime: 10, payload: { price: 1 } });
  const later = trade({ id: "late", blockTime: 20, payload: { price: 2 } });
  const events = [later, earlier];
  const metrics = deriveTokenMetrics(events, MINT);
  assert.equal(metrics.firstTradeAt, 10);
  assert.equal(metrics.lastTradeAt, 20);
  assert.deepEqual(metrics.price, { open: 1, last: 2, high: 2, low: 1 });
  assert.deepEqual(events, [later, earlier]);
});

test("a zero opening price is not replaced by the next trade", () => {
  const metrics = deriveTokenMetrics([
    trade({ id: "early", blockTime: 10, payload: { price: 0 } }),
    trade({ id: "late", blockTime: 20, payload: { price: 2 } }),
  ], MINT);
  assert.deepEqual(metrics.price, { open: 0, last: 2, high: 2, low: 0 });
});

test("same-time prices follow deterministic replay order in either append order", () => {
  const early = trade({ payload: { price: 1 } });
  const late = trade({ payload: { price: 2 } });
  const pairs = [
    [{ ...early, id: "z", slot: 1 }, { ...late, id: "a", slot: 2 }],
    [{ ...early, id: "z", slot: 1, transactionIndex: 3 }, { ...late, id: "a", slot: 1, transactionIndex: 10 }],
    [{ ...early, id: "z", slot: 1, transactionIndex: 10 }, { ...late, id: "a", slot: 1 }],
    [{ ...early, id: "s:2", slot: 1, signature: "s", index: 2 }, { ...late, id: "s:10", slot: 1, signature: "s", index: 10 }],
    [{ ...early, id: "s:2" }, { ...late, id: "s:10" }],
    [{ ...early, id: "a:0" }, { ...late, id: "z:0" }],
  ];
  for (const [first, last] of pairs) {
    for (const events of [[first, last], [last, first]]) {
      assert.deepEqual(deriveTokenMetrics(events, MINT).price, { open: 1, last: 2, high: 2, low: 1 });
    }
  }
});

test("invalid optional slots use the unknown-slot fallback for same-time prices", () => {
  const known = trade({ id: "z", slot: 2, payload: { price: 1 } });
  const unknown = trade({ id: "a", payload: { price: 2 } });
  const laterUnknown = trade({ id: "b", payload: { price: 3 } });
  for (const slot of [NaN, -Infinity, Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const invalid = { ...unknown, slot };
    for (const events of [[known, invalid, laterUnknown], [laterUnknown, invalid, known]]) {
      assert.deepEqual(deriveTokenMetrics(events, MINT).price, { open: 1, last: 3, high: 3, low: 1 });
    }
  }
});

test("attribution counts what the payload actually carries", () => {
  const metrics = deriveTokenMetrics(
    [
      trade({ id: "a" }),
      trade({ id: "b", payload: { price: 2, baseSize: 10n, quoteSize: 20n, side: "buy" } }),
      trade({ id: "c", payload: { price: 2, baseSize: 10n, quoteSize: 20n, trader: BOB } }),
    ],
    MINT,
  );
  assert.equal(metrics.attributed, 1);
  assert.equal(metrics.unattributed, 2);
});

test("malformed trade payloads have no attribution or price statistics", () => {
  const payloads = [
    {},
    undefined,
    null,
    { price: "2" },
    { price: NaN },
    { price: Infinity },
    { price: -Infinity },
    { price: 2, quoteSize: 200 },
    { price: 2, baseSize: 100, trader: ALICE, side: "buy" },
    { price: 2, trader: null, side: "buy" },
    { price: 2, trader: "", side: "buy" },
    { price: 2, side: "unknown" },
  ];
  for (const payload of payloads) {
    const metrics = deriveTokenMetrics([{ ...trade(), payload }], MINT);
    assert.deepEqual(metrics, {
      mint: MINT,
      trades: 1,
      buys: 0,
      sells: 0,
      volumeQuote: null,
      quoteDenomination: null,
      quoteUnavailable: "no-trades",
      unknownQuoteTrades: 0,
      byQuote: [],
      attributed: 0,
      unattributed: 0,
      amountIncomplete: 0,
      malformed: 1,
      uniqueTraders: 0,
      firstTradeAt: null,
      lastTradeAt: null,
      orderUnknown: false,
      price: null,
      concentration: null,
    });
  }
});

test("malformed trades are counted separately without skewing usable trade metrics", () => {
  const valid = [
    trade({ id: "a", blockTime: 20 }),
    trade({ id: "b", blockTime: 30, payload: { price: 3, baseSize: 10n, quoteSize: 30n, side: "sell" } }),
    trade({ id: "c", blockTime: 40, payload: { price: 4 } }),
  ];
  const malformed = [
    trade({ id: "d", blockTime: 10, payload: {} }),
    trade({ id: "e", blockTime: 50, payload: { price: Infinity, baseSize: 100n, quoteSize: 999n, trader: BOB, side: "buy" } }),
  ];
  const usable = deriveTokenMetrics(valid, MINT);
  assert.equal(usable.attributed, 1);
  assert.equal(usable.unattributed, 2);
  const metrics = deriveTokenMetrics([...malformed, ...valid], MINT);
  assert.deepEqual(metrics, { ...usable, trades: 5, malformed: 2 });
});

test("invalid trade times do not determine the opening or closing price", () => {
  const usable = [trade({ id: "valid", blockTime: 20 })];
  const invalid = [NaN, Infinity, -Infinity, -1, 0].map((blockTime) =>
    trade({ id: "invalid", blockTime, payload: { price: 999, baseSize: 10n, quoteSize: 9990n } }));
  const expected = { ...deriveTokenMetrics(usable, MINT), trades: 6, malformed: 5 };
  assert.deepEqual(deriveTokenMetrics([...invalid, ...usable], MINT), expected);
  assert.deepEqual(deriveTokenMetrics([...usable, ...invalid], MINT), expected);
});

test("concentration is computed over net base held per trader", () => {
  const metrics = deriveTokenMetrics(
    [
      trade({ id: "a", payload: { price: 1, baseSize: 900n, quoteSize: 900n, trader: ALICE, side: "buy" } }),
      trade({ id: "b", payload: { price: 1, baseSize: 100n, quoteSize: 100n, trader: BOB, side: "buy" } }),
      trade({ id: "c", payload: { price: 1, baseSize: 50n, quoteSize: 50n, trader: BOB, side: "sell" } }),
    ],
    MINT,
  );
  assert.equal(metrics.uniqueTraders, 2);
  assert.ok(metrics.concentration !== null);
  assert.equal(metrics.concentration!.holderCount, 2);
  const owners = metrics.concentration!.top.map((holder) => holder.owner);
  assert.deepEqual(owners, [ALICE, BOB]);
  assert.ok(metrics.concentration!.top[0]!.share > 0.9);
});

test("a trader who sold everything is not a holder", () => {
  const metrics = deriveTokenMetrics(
    [
      trade({ id: "a", payload: { price: 1, baseSize: 10n, quoteSize: 10n, trader: ALICE, side: "buy" } }),
      trade({ id: "b", payload: { price: 1, baseSize: 10n, quoteSize: 10n, trader: ALICE, side: "sell" } }),
    ],
    MINT,
  );
  assert.equal(metrics.uniqueTraders, 1);
  assert.equal(metrics.concentration?.holderCount ?? 0, 0);
});

test("no trades means no price and no concentration", () => {
  const metrics = deriveTokenMetrics([], MINT);
  assert.equal(metrics.trades, 0);
  assert.equal(metrics.price, null);
  assert.equal(metrics.concentration, null);
  assert.equal(metrics.firstTradeAt, null);
});
