import assert from "node:assert/strict";
import test from "node:test";
import { eventId, type EventEnvelope, type TradePayload } from "@bark/stream";
import { fixtureTradeFromIndexer, FixtureReplaySource, projectEvents, type FixtureTradeBinding } from "../src/index.js";
import { blockTime, key, PUMP, PUMP_MINT, time } from "./fixtures/replay.synthetic.js";

const UNBOUND = { name: "Error", message: "Expected an explicitly bound synthetic indexer trade" };
const MALFORMED = { name: "Error", message: "Invalid synthetic indexer trade payload" };
const BAD_METADATA = { name: "Error", message: "Expected synthetic event with explicit project identity and observation metadata" };

const SLOT = 105;
const SIGNATURE = "synthetic-adapter-trade";
// Above Number.MAX_SAFE_INTEGER, so any pass through a float would change the last unit.
const BASE_SIZE = 9_007_199_254_740_993n;

/** The envelope as the indexer emits it: no synthetic marker and no project identity. */
function envelope(overrides: Record<string, unknown> = {}): EventEnvelope {
  return {
    id: eventId(SIGNATURE, 2, "pumpfun", "trade"), signature: SIGNATURE, slot: SLOT, index: 2, transactionIndex: 4,
    blockTime: blockTime(SLOT), kind: "trade", source: "pumpfun", mint: PUMP_MINT, payload: payload(), ...overrides,
  } as EventEnvelope;
}
function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const full: TradePayload = {
    price: 0.375, baseSize: BASE_SIZE, quoteSize: 7n, quoteMint: key(30), quoteDecimals: 9, trader: key(40), side: "sell",
  };
  return { ...full, ...overrides };
}
function binding(overrides: Record<string, unknown> = {}): FixtureTradeBinding {
  return {
    synthetic: true, projectId: "project-pump", chain: "solana-localnet", mint: PUMP_MINT, programId: PUMP,
    commitment: "confirmed", observedAt: time(blockTime(SLOT) + 10), ...overrides,
  } as FixtureTradeBinding;
}
function without(value: object, field: string): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...value };
  assert.ok(Object.hasOwn(copy, field), "the case must remove a field that exists: " + field);
  delete copy[field];
  return copy;
}
function deepFreeze<T extends object>(value: T): T {
  for (const child of Object.values(value)) if (typeof child === "object" && child !== null) deepFreeze(child);
  return Object.freeze(value);
}
const show = (value: unknown) => typeof value + " " + String(value);

test("indexer adapter: a bound trade gains the binding identity and keeps all indexed values exactly", () => {
  assert.deepEqual(fixtureTradeFromIndexer(envelope(), binding()), {
    id: SIGNATURE + ":pumpfun:trade:2", signature: SIGNATURE, slot: SLOT, index: 2, transactionIndex: 4,
    blockTime: blockTime(SLOT), kind: "trade", source: "pumpfun",
    synthetic: true, projectId: "project-pump", chain: "solana-localnet", mint: PUMP_MINT, programId: PUMP,
    commitment: "confirmed", observedAt: time(blockTime(SLOT) + 10),
    payload: { type: "trade", price: 0.375, baseSize: BASE_SIZE, quoteSize: 7n, quoteMint: key(30), quoteDecimals: 9,
      trader: key(40), side: "sell" },
  });
});

test("indexer adapter: absent optional fields stay absent and are never filled in", () => {
  const minimal = { price: Number.MIN_VALUE, baseSize: 1n, quoteSize: 0n };
  const expected = { type: "trade", ...minimal };
  assert.deepEqual(fixtureTradeFromIndexer(envelope({ payload: minimal }), binding()).payload, expected);
  // An explicit undefined means the same as an absent field. It adds no key.
  const explicit = { ...minimal, quoteMint: undefined, quoteDecimals: undefined, trader: undefined, side: undefined };
  const result = fixtureTradeFromIndexer(envelope({ payload: explicit }), binding());
  assert.deepEqual(Object.keys(result.payload).sort(), ["baseSize", "price", "quoteSize", "type"]);
  const unpositioned = fixtureTradeFromIndexer(without(envelope(), "transactionIndex") as unknown as EventEnvelope, binding());
  assert.equal("transactionIndex" in unpositioned, false);
});

test("indexer adapter: quote precision keeps zero, eighteen and an explicit unknown", () => {
  for (const quoteDecimals of [0, 18, null]) {
    const result = fixtureTradeFromIndexer(envelope({ payload: payload({ quoteDecimals }) }), binding());
    assert.equal(result.payload.quoteDecimals, quoteDecimals);
  }
});

test("indexer adapter: a missing event or binding is refused as unbound", () => {
  for (const missing of [undefined, null, "synthetic", 1, true]) {
    assert.throws(() => fixtureTradeFromIndexer(missing as unknown as EventEnvelope, binding()), UNBOUND, "event " + show(missing));
    assert.throws(() => fixtureTradeFromIndexer(envelope(), missing as unknown as FixtureTradeBinding), UNBOUND, "binding " + show(missing));
  }
  assert.throws(() => fixtureTradeFromIndexer(envelope(), {} as FixtureTradeBinding), UNBOUND);
});

test("indexer adapter: only a literal true marks a binding or a marked event as synthetic", () => {
  const unmarked = without(binding(), "synthetic") as unknown as FixtureTradeBinding;
  assert.throws(() => fixtureTradeFromIndexer(envelope(), unmarked), UNBOUND);
  // A marker on the event cannot stand in for the binding's own marker.
  assert.throws(() => fixtureTradeFromIndexer(envelope({ synthetic: true }), unmarked), UNBOUND);
  for (const synthetic of [false, undefined, null, 1, "true"]) {
    assert.throws(() => fixtureTradeFromIndexer(envelope(), binding({ synthetic })), UNBOUND, "binding " + show(synthetic));
    assert.throws(() => fixtureTradeFromIndexer(envelope({ synthetic }), binding()), UNBOUND, "event " + show(synthetic));
  }
  assert.equal(fixtureTradeFromIndexer(envelope({ synthetic: true }), binding()).synthetic, true);
});

test("indexer adapter: another event kind or another mint is unbound", () => {
  for (const kind of ["launch", "graduation", "liquidity", "Trade", undefined]) {
    assert.throws(() => fixtureTradeFromIndexer(envelope({ kind }), binding()), UNBOUND, "kind " + show(kind));
  }
  for (const mint of [key(12), PUMP_MINT + " ", PUMP_MINT.toLowerCase(), "", undefined, null]) {
    assert.throws(() => fixtureTradeFromIndexer(envelope({ mint }), binding()), UNBOUND, "event mint " + show(mint));
    assert.throws(() => fixtureTradeFromIndexer(envelope(), binding({ mint })), UNBOUND, "binding mint " + show(mint));
  }
  // Two absent or blank mints are equal, but they identify nothing.
  for (const mint of [undefined, null, "", " "]) {
    assert.throws(() => fixtureTradeFromIndexer(envelope({ mint }), binding({ mint })), UNBOUND, "both mints " + show(mint));
  }
});

test("indexer adapter: a payload that is not a trade object is malformed", () => {
  for (const value of [undefined, null, "trade", 1, 1n, true, [], {}, () => payload()]) {
    assert.throws(() => fixtureTradeFromIndexer(envelope({ payload: value }), binding()), MALFORMED, show(value));
  }
  assert.throws(() => fixtureTradeFromIndexer(without(envelope(), "payload") as unknown as EventEnvelope, binding()), MALFORMED);
});

test("indexer adapter: each required amount must be present, exactly typed and in range", () => {
  const invalid: Record<string, readonly unknown[]> = {
    // The indexer emits a null price when the quote is unknown; it must not become a priced trade.
    price: [undefined, null, "0.375", 1n, NaN, Infinity, -Infinity, 0, -0, -0.375],
    baseSize: [undefined, null, "17", 17, 17.5, 0n, -1n],
    quoteSize: [undefined, null, "7", 7, 0, -1n],
  };
  for (const [field, values] of Object.entries(invalid)) {
    assert.throws(() => fixtureTradeFromIndexer(envelope({ payload: without(payload(), field) }), binding()), MALFORMED, field + " absent");
    for (const value of values) {
      assert.throws(() => fixtureTradeFromIndexer(envelope({ payload: payload({ [field]: value }) }), binding()),
        MALFORMED, field + " " + show(value));
    }
  }
});

test("indexer adapter: a supplied optional field must be valid rather than dropped", () => {
  const invalid: Record<string, readonly unknown[]> = {
    quoteMint: [null, "", " ", 30, key(30) + " ", "two words", "tab\tmint", PUMP_MINT],
    quoteDecimals: ["9", 9n, -1, 19, 8.5, NaN, Infinity],
    trader: [null, "", " \n", 40, " " + key(40), "two words"],
    side: [null, "", "BUY", "hold", 0, true],
  };
  for (const [field, values] of Object.entries(invalid)) {
    for (const value of values) {
      assert.throws(() => fixtureTradeFromIndexer(envelope({ payload: payload({ [field]: value }) }), binding()),
        MALFORMED, field + " " + show(value));
    }
  }
});

test("indexer adapter: bad identity or position metadata still fails closed", () => {
  for (const field of ["chain", "programId", "commitment", "observedAt"]) {
    assert.throws(() => fixtureTradeFromIndexer(envelope(), without(binding(), field) as unknown as FixtureTradeBinding), BAD_METADATA, field);
  }
  assert.throws(() => fixtureTradeFromIndexer(envelope(), without(binding(), "projectId") as unknown as FixtureTradeBinding),
    { name: "FixtureProjectIdError", code: "invalid-project-id" });
  // Processed observations can be rolled back, so the fixture contract has no such commitment.
  assert.throws(() => fixtureTradeFromIndexer(envelope(), binding({ commitment: "processed" })), BAD_METADATA);
  assert.throws(() => fixtureTradeFromIndexer(envelope({ slot: 1.5 }), binding()), BAD_METADATA);
  assert.throws(() => fixtureTradeFromIndexer(envelope({ id: SIGNATURE + ":pumpfun:trade:3" }), binding()), /id-mismatch/);
});

test("indexer adapter: the binding decides identity over conflicting fields on the event", () => {
  const conflicting = envelope({ synthetic: true, projectId: "project-other", chain: "other-chain", programId: key(50),
    commitment: "finalized", observedAt: time(blockTime(SLOT) + 99) });
  assert.deepEqual(fixtureTradeFromIndexer(conflicting, binding()), fixtureTradeFromIndexer(envelope(), binding()));
});

test("indexer adapter: repeated calls agree and leave frozen inputs untouched", () => {
  const event = deepFreeze(envelope());
  const bound = deepFreeze(binding());
  const first = fixtureTradeFromIndexer(event, bound);
  const second = fixtureTradeFromIndexer(event, bound);
  assert.deepEqual(first, second);
  assert.deepEqual(event, envelope());
  assert.deepEqual(bound, binding());
  assert.notEqual(first, second);
  assert.notEqual(first.payload, second.payload);
});

test("indexer adapter: later edits never cross between input and result", () => {
  const input = payload();
  const event = envelope({ payload: input });
  const bound = binding();
  const result = fixtureTradeFromIndexer(event, bound);
  input.baseSize = 1n;
  (bound as { projectId: string }).projectId = "project-other";
  assert.deepEqual(result, fixtureTradeFromIndexer(envelope(), binding()));
  (result.payload as { quoteSize: bigint }).quoteSize = 99n;
  assert.equal(input.quoteSize, 7n);
});

test("indexer adapter: a changing getter cannot swap an amount after validation", () => {
  let reads = 0;
  const shifting = Object.defineProperty(payload(), "baseSize", {
    enumerable: true, get: () => (reads++ === 0 ? BASE_SIZE : -1n),
  });
  const result = fixtureTradeFromIndexer(envelope({ payload: shifting }), binding());
  assert.equal(result.payload.baseSize, BASE_SIZE);
  assert.equal(reads, 1);
});

test("indexer adapter: the replay source and projection accept the adapted trade unchanged", () => {
  const adapted = fixtureTradeFromIndexer(envelope(), binding());
  const source = new FixtureReplaySource([adapted]);
  assert.deepEqual(source.read(), [adapted]);
  const history = projectEvents(source).projects.get("project-pump")!.confirmed.tradeHistory;
  assert.equal(history.status, "observed");
  assert.equal(history.value.length, 1);
  const trade = history.value[0]!.value;
  assert.deepEqual([trade.baseSize, trade.quoteSize, trade.quoteMint, trade.trader], [BASE_SIZE, 7n, key(30), key(40)]);
});
