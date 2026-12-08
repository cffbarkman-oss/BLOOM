import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertEvents,
  canonicalEventId,
  dedupe,
  eventId,
  orderEvents,
  slotGaps,
  validateEvent,
  type EventEnvelope,
} from "../src/events.js";
import { tradeFromEvent, tradesFromEvents, type TradePayload } from "../src/trades.js";

function event(overrides: Partial<EventEnvelope<TradePayload>> = {}): EventEnvelope<TradePayload> {
  const signature = overrides.signature ?? "sig-1";
  const index = overrides.index ?? 0;
  return {
    id: eventId(signature, index),
    kind: "trade",
    source: "pumpfun",
    slot: 100,
    index,
    blockTime: 1_700_000_000,
    signature,
    payload: { price: 1.5, baseSize: 10n, quoteSize: 15n },
    ...overrides,
  };
}

test("ids are deterministic and unique per transaction index", () => {
  assert.equal(eventId("abc", 2), "abc:2");
  assert.notEqual(eventId("abc", 2), eventId("abc", 3));
  assert.notEqual(eventId("abc", 2), eventId("abd", 2));
});

test("qualified ids distinguish sources, event kinds and occurrence ordinals", () => {
  const id = eventId("abc", 2, "pumpfun", "trade");
  assert.equal(id, "abc:pumpfun:trade:2");
  assert.notEqual(id, eventId("abc", 2, "pumpswap", "trade"));
  assert.notEqual(id, eventId("abc", 2, "pumpfun", "launch"));
  assert.notEqual(id, eventId("abc", 3, "pumpfun", "trade"));
  assert.notEqual(id, eventId("abd", 2, "pumpfun", "trade"));
});

test("qualified ids validate only against their complete occurrence identity", () => {
  const qualified = event({ id: eventId("sig-1", 0, "pumpfun", "trade") });
  assert.deepEqual(validateEvent(qualified), []);
  for (const changed of [{ source: "pumpswap" }, { kind: "launch" }, { signature: "sig-2" }, { index: 1 }] as const) {
    assert.ok(validateEvent({ ...qualified, ...changed }).some((e) => e.code === "id-mismatch"));
  }
});

test("a well-formed event validates", () => {
  assert.deepEqual(validateEvent(event()), []);
});

test("transaction position may be unknown, but a supplied position must be a nonnegative integer", () => {
  assert.deepEqual(validateEvent({ ...event(), transactionIndex: 0 }), []);
  for (const transactionIndex of [-1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.ok(validateEvent({ ...event(), transactionIndex }).some((e) => e.code === "invalid-transaction-index"));
  }
});

test("both id formats reject event ordinals outside the nonnegative safe integer range", () => {
  for (const ordinal of [-1, 0.5, Infinity, -Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    const legacy = event({ index: ordinal });
    const qualified = { ...legacy, id: eventId(legacy.signature, ordinal, legacy.source, legacy.kind) };
    for (const invalid of [legacy, qualified]) {
      assert.ok(validateEvent(invalid).some((e) => e.code === "negative-index"), `index ${ordinal}`);
      assert.throws(() => assertEvents([event(), invalid]), /invalid event/);
    }
  }
});

test("slots must be nonnegative safe integers", () => {
  for (const slot of [-1, 0.5, Infinity, -Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    const legacy = event({ slot });
    const qualified = { ...legacy, id: eventId(legacy.signature, legacy.index, legacy.source, legacy.kind) };
    for (const invalid of [legacy, qualified]) {
      assert.ok(validateEvent(invalid).some((e) => e.code === "negative-slot"), `slot ${slot}`);
      assert.throws(() => assertEvents([event(), invalid]), /invalid event/);
    }
  }
});

test("valid ordinal boundaries validate and legacy ids alias qualified ids", () => {
  for (const ordinal of [0, Number.MAX_SAFE_INTEGER]) {
    const legacy = event({ slot: ordinal, index: ordinal, transactionIndex: ordinal });
    const qualified = { ...legacy, id: eventId(legacy.signature, ordinal, legacy.source, legacy.kind) };
    assert.doesNotThrow(() => assertEvents([legacy, qualified]));
    assert.deepEqual(dedupe([legacy, qualified]), [qualified]);
  }
});

test("both id formats require a known event source", () => {
  const legacy = event({ source: "unknown" as EventEnvelope["source"] });
  const qualified = { ...legacy, id: eventId(legacy.signature, legacy.index, legacy.source, legacy.kind) };
  for (const invalid of [legacy, qualified]) {
    assert.ok(validateEvent(invalid).length > 0);
    assert.throws(() => assertEvents([invalid]), /invalid event/);
  }
});

test("validation names each malformed field", () => {
  assert.equal(validateEvent(event({ signature: "", id: "" }))[0]?.code, "empty-signature");
  assert.ok(validateEvent(event({ slot: -1 })).some((e) => e.code === "negative-slot"));
  assert.ok(validateEvent(event({ index: -1, id: "sig-1:-1" })).some((e) => e.code === "negative-index"));
  assert.ok(validateEvent(event({ blockTime: 0 })).some((e) => e.code === "invalid-time"));
  assert.ok(
    validateEvent(event({ kind: "nonsense" as unknown as EventEnvelope<TradePayload>["kind"] })).some(
      (e) => e.code === "unknown-kind",
    ),
  );
});

test("an id that does not match its signature is refused", () => {
  assert.ok(validateEvent(event({ id: "something-else" })).some((e) => e.code === "id-mismatch"));
});

test("a batch with one bad event is refused whole", () => {
  assert.doesNotThrow(() => assertEvents([event(), event({ signature: "sig-2" })]));
  assert.throws(() => assertEvents([event(), event({ slot: -5 })]), /invalid event/);
});

test("deduplication keeps the first occurrence", () => {
  const first = event({ payload: { price: 1, baseSize: 1n, quoteSize: 1n } });
  const duplicate = event({ payload: { price: 99, baseSize: 9n, quoteSize: 9n } });
  const unique = dedupe([first, duplicate, event({ signature: "sig-2" })]);
  assert.equal(unique.length, 2);
  assert.deepEqual(unique[0]?.payload, { price: 1, baseSize: 1n, quoteSize: 1n });
});

test("deduplication aliases complete legacy identities while preserving other sources and kinds", () => {
  const legacy = event();
  const replay = event({ id: eventId("sig-1", 0, "pumpfun", "trade"), payload: { price: 9, baseSize: 9n, quoteSize: 81n } });
  const otherVenue = event({ source: "pumpswap" });
  const otherKind = event({ kind: "launch" });
  const unique = dedupe([legacy, replay, otherVenue, otherKind]);
  assert.deepEqual(unique, [
    { ...legacy, id: "sig-1:pumpfun:trade:0" },
    { ...otherVenue, id: "sig-1:pumpswap:trade:0" },
    { ...otherKind, id: "sig-1:pumpfun:launch:0" },
  ]);
  assert.equal(legacy.id, "sig-1:0", "legacy input is not mutated");
  assert.equal(canonicalEventId({ id: legacy.id }), legacy.id, "opaque legacy id has insufficient identity");
  assert.equal(canonicalEventId({ ...legacy, id: "external" }), "external", "unrelated ids are preserved");
  assert.deepEqual(dedupe([replay, legacy]), [replay]);
});

test("ordering is by slot then transaction index", () => {
  const ordered = orderEvents([
    event({ slot: 101, signature: "c", id: "c:0" }),
    event({ slot: 100, signature: "b", index: 2, id: "b:2" }),
    event({ slot: 100, signature: "a", index: 1, id: "a:1" }),
  ]);
  assert.deepEqual(ordered.map((e) => e.id), ["a:1", "b:2", "c:0"]);
});

test("same-slot replay orders by transaction position before event ordinal, independent of delivery", () => {
  const events = [
    { ...event({ signature: "a", index: 0 }), transactionIndex: 8 },
    { ...event({ signature: "z", index: 10 }), transactionIndex: 0 },
    { ...event({ signature: "a", index: 1 }), transactionIndex: 8 },
    { ...event({ signature: "z", index: 2 }), transactionIndex: 0 },
  ];
  const expected = ["z:2", "z:10", "a:0", "a:1"];
  assert.deepEqual(orderEvents(events).map((e) => e.id), expected);
  assert.deepEqual(orderEvents([...events].reverse()).map((e) => e.id), expected);
});

test("unknown transaction positions have a stable fallback, without interleaving transaction events", () => {
  const events = [
    event({ signature: "b", index: 0 }),
    event({ signature: "a", index: 10 }),
    { ...event({ signature: "z", index: 1 }), transactionIndex: 0 },
    event({ signature: "a", index: 2 }),
  ];
  const expected = ["z:1", "a:2", "a:10", "b:0"];
  assert.deepEqual(orderEvents(events).map((e) => e.id), expected);
  assert.deepEqual(orderEvents([...events].reverse()).map((e) => e.id), expected);
});

test("gaps are reported, because a missing slot is usually a stream failure", () => {
  const gaps = slotGaps([
    event({ slot: 100, signature: "a", id: "a:0" }),
    event({ slot: 101, signature: "b", id: "b:0" }),
    event({ slot: 105, signature: "c", id: "c:0" }),
  ]);
  assert.deepEqual(gaps, [{ from: 102, to: 104 }]);
  assert.deepEqual(slotGaps([event()]), []);
});

test("a trade event becomes a chart trade", () => {
  const trade = tradeFromEvent(event());
  assert.equal(trade.timestamp, 1_700_000_000);
  assert.equal(trade.price, 1.5);
  assert.equal(trade.baseSize, 10n);
});

test("non-trade events and impossible trades are refused", () => {
  assert.throws(() => tradeFromEvent(event({ kind: "launch" })), /not a trade/);
  assert.throws(
    () => tradeFromEvent(event({ payload: { price: 0, baseSize: 1n, quoteSize: 1n } })),
    /non-positive price/,
  );
  assert.throws(
    () => tradeFromEvent(event({ payload: { price: 1, baseSize: 0n, quoteSize: 1n } })),
    /non-positive base size/,
  );
});

test("a mixed batch yields only its trades", () => {
  const trades = tradesFromEvents([
    event(),
    event({ signature: "sig-2", kind: "graduation" }),
    event({ signature: "sig-3", index: 1, id: "sig-3:1" }),
  ]);
  assert.equal(trades.length, 2);

  // decoders-021: the indexer emits price null for an unknown quote. Skip that row, keep the rest.
  const unpriced = event({
    signature: "sig-4", id: "sig-4:0",
    payload: { price: null, baseSize: 1n, quoteSize: 1n, quoteMint: "unknown" } as unknown as TradePayload,
  });
  const batch = [event(), unpriced, event({ signature: "sig-5", id: "sig-5:0", payload: { price: 2, baseSize: 1n, quoteSize: 2n } })];
  const priced = tradesFromEvents(batch);
  assert.deepEqual(priced.map((t) => t.price), [1.5, 2]);
  assert.equal(batch.filter((e) => e.kind === "trade").length - priced.length, 1, "skipped count is trade events in minus trades out");
  assert.throws(() => tradeFromEvent(unpriced), /non-positive price/, "a single unpriced trade is still refused");
  assert.throws(() => tradesFromEvents([event(), event({ signature: "sig-6", id: "sig-6:0", payload: { price: 0, baseSize: 1n, quoteSize: 1n } })]),
    /non-positive price/, "other invalid prices still fail the batch");
});

test("chart trade conversion preserves chain order for equal timestamps", () => {
  const events = [
    {
      ...event({ signature: "a", payload: { price: 3, baseSize: 1n, quoteSize: 3n } }),
      transactionIndex: 2,
    },
    {
      ...event({ signature: "z", index: 10, payload: { price: 2, baseSize: 1n, quoteSize: 2n } }),
      transactionIndex: 1,
    },
    {
      ...event({ signature: "z", index: 2, payload: { price: 1, baseSize: 1n, quoteSize: 1n } }),
      transactionIndex: 1,
    },
  ];
  assert.deepEqual(tradesFromEvents(events).map((t) => t.price), [1, 2, 3]);
});
