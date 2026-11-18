import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertEvents,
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

test("a well-formed event validates", () => {
  assert.deepEqual(validateEvent(event()), []);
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

test("ordering is by slot then transaction index", () => {
  const ordered = orderEvents([
    event({ slot: 101, signature: "c", id: "c:0" }),
    event({ slot: 100, signature: "b", index: 2, id: "b:2" }),
    event({ slot: 100, signature: "a", index: 1, id: "a:1" }),
  ]);
  assert.deepEqual(ordered.map((e) => e.id), ["a:1", "b:2", "c:0"]);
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
});
