import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { Trade } from "@bark/chart";
import { eventId, orderEvents, type EventEnvelope } from "../src/events.js";
import { tradeFromEvent, tradesFromEvents, type TradePayload } from "../src/trades.js";

// Synthetic events only: made-up signatures and mint labels, no chain data. Property runs use a fixed seed.
const SEED = 20261220;
const QUOTE_MINT = "synthetic-quote-mint";
const BLOCK_TIME = 1_700_000_000;

type TradeEvent = EventEnvelope<TradePayload>;

function tradeEvent(signature = "sig-1", slot = 100): TradeEvent {
  return {
    id: eventId(signature, 0, "pumpfun", "trade"),
    kind: "trade",
    source: "pumpfun",
    slot,
    index: 0,
    blockTime: BLOCK_TIME,
    signature,
    payload: { price: 1.5, baseSize: 10n, quoteSize: 15n },
  };
}

/** A valid trade event with some payload fields (and optionally envelope fields) replaced, unchecked. */
function patched(payload: Record<string, unknown>, envelope: Record<string, unknown> = {}): TradeEvent {
  const base = tradeEvent();
  return { ...base, ...envelope, payload: { ...base.payload, ...payload } } as unknown as TradeEvent;
}

/** A valid trade event whose payload lacks the named key altogether. */
function without(field: keyof TradePayload): TradeEvent {
  const base = tradeEvent();
  const payload: Record<string, unknown> = { ...base.payload };
  delete payload[field];
  return { ...base, payload } as unknown as TradeEvent;
}

const asEvent = (value: unknown): TradeEvent => value as TradeEvent;
const asEvents = (value: unknown): TradeEvent[] => value as TradeEvent[];

function refuses(run: () => unknown, kind: typeof RangeError | typeof TypeError, message: RegExp, label: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof kind, `${label}: expected ${kind.name}, got ${String(error)}`);
    assert.match(error.message, message, label);
    return true;
  });
}

/** Defines `name` on `target` so its first read returns `first`, every later read `later`, and counts reads. */
function twoFaced(target: object, name: string, first: unknown, later: unknown, reads: Record<string, number>): void {
  reads[name] = 0;
  Object.defineProperty(target, name, {
    enumerable: true,
    get() {
      reads[name] = (reads[name] ?? 0) + 1;
      return reads[name] === 1 ? first : later;
    },
  });
}

test("tradeFromEvent refuses a negative quote size instead of charting negative volume", () => {
  // origin/main returned each of these as a trade, copying the negative quote size through.
  for (const quoteSize of [-1n, -5n, -(2n ** 64n)]) {
    refuses(() => tradeFromEvent(patched({ quoteSize })), RangeError, /has a negative quote size/, `quoteSize ${quoteSize}`);
  }
});

test("tradeFromEvent refuses base and quote sizes that are not bigints, with no coercion", () => {
  // origin/main charted a number, a numeric string or a missing base size, because `10 <= 0n` is false there.
  const notBigints: Array<[string, unknown]> = [
    ["number", 10],
    ["fraction", 1.5],
    ["numeric string", "10"],
    ["null", null],
    ["undefined", undefined],
    ["boolean", true],
    ["object", {}],
  ];
  for (const [label, value] of notBigints) {
    refuses(() => tradeFromEvent(patched({ baseSize: value })), TypeError, /base size must be a bigint/, `baseSize ${label}`);
    refuses(() => tradeFromEvent(patched({ quoteSize: value })), TypeError, /quote size must be a bigint/, `quoteSize ${label}`);
  }
  refuses(() => tradeFromEvent(without("baseSize")), TypeError, /base size must be a bigint/, "baseSize key absent");
  refuses(() => tradeFromEvent(without("quoteSize")), TypeError, /quote size must be a bigint/, "quoteSize key absent");
  // The older refusals keep their messages.
  assert.throws(() => tradeFromEvent(patched({ baseSize: 0n })), /non-positive base size/);
  assert.throws(() => tradeFromEvent(patched({ baseSize: -3n })), /non-positive base size/);
  assert.throws(() => tradeFromEvent(patched({ price: Number.NaN })), /non-positive price/);
});

test("tradeFromEvent refuses a blockTime outside the non-negative safe integers", () => {
  // origin/main used each of these as the chart timestamp.
  const outOfDomain: Array<[string, number]> = [
    ["NaN", Number.NaN],
    ["infinity", Number.POSITIVE_INFINITY],
    ["negative infinity", Number.NEGATIVE_INFINITY],
    ["negative", -1],
    ["fraction", BLOCK_TIME + 0.5],
    ["first unsafe", Number.MAX_SAFE_INTEGER + 1],
    ["huge", 1e300],
  ];
  for (const [label, blockTime] of outOfDomain) {
    refuses(() => tradeFromEvent(patched({}, { blockTime })), RangeError, /blockTime must be a non-negative safe integer/, label);
  }
  const wrongTypes: Array<[string, unknown]> = [
    ["numeric string", String(BLOCK_TIME)],
    ["bigint", BigInt(BLOCK_TIME)],
    ["null", null],
    ["undefined", undefined],
    ["boxed number", Object(BLOCK_TIME)],
  ];
  for (const [label, blockTime] of wrongTypes) {
    refuses(() => tradeFromEvent(patched({}, { blockTime })), TypeError, /blockTime must be a number/, label);
  }
});

test("tradeFromEvent refuses any declared quote precision outside the integers from 0 to 18", () => {
  const outOfDomain: Array<[string, number]> = [
    ["19", 19],
    ["u8 maximum", 255],
    ["negative", -1],
    ["fraction", 9.5],
    ["NaN", Number.NaN],
    ["infinity", Number.POSITIVE_INFINITY],
  ];
  for (const [label, quoteDecimals] of outOfDomain) {
    refuses(() => tradeFromEvent(patched({ quoteDecimals })), RangeError, /quote decimals must be an integer from 0 to 18/, label);
  }
  const wrongTypes: Array<[string, unknown]> = [
    ["numeric string", "9"],
    ["bigint", 9n],
    ["boolean", true],
    ["object", {}],
    ["array", [9]],
  ];
  for (const [label, quoteDecimals] of wrongTypes) {
    refuses(() => tradeFromEvent(patched({ quoteDecimals })), TypeError, /quote decimals must be a number/, label);
  }
});

test("tradeFromEvent keeps every in-domain edge value exactly", () => {
  const huge = 2n ** 200n + 1n;
  assert.deepEqual(
    tradeFromEvent(patched({ baseSize: huge, quoteSize: 0n, quoteMint: QUOTE_MINT, quoteDecimals: 18 }, { blockTime: 0 })),
    { timestamp: 0, price: 1.5, baseSize: huge, quoteSize: 0n, quoteMint: QUOTE_MINT, quoteDecimals: 18 },
  );
  assert.deepEqual(
    tradeFromEvent(patched({ baseSize: 1n, quoteSize: huge, quoteDecimals: 0 }, { blockTime: Number.MAX_SAFE_INTEGER })),
    { timestamp: Number.MAX_SAFE_INTEGER, price: 1.5, baseSize: 1n, quoteSize: huge, quoteDecimals: 0 },
  );
  // Unknown precision: null stays null, and an absent or undefined precision stays absent.
  assert.deepEqual(tradeFromEvent(patched({ quoteDecimals: null })), {
    timestamp: BLOCK_TIME, price: 1.5, baseSize: 10n, quoteSize: 15n, quoteDecimals: null,
  });
  const plain = tradeFromEvent(tradeEvent());
  assert.deepEqual(plain, { timestamp: BLOCK_TIME, price: 1.5, baseSize: 10n, quoteSize: 15n });
  assert.equal(Object.hasOwn(plain, "quoteDecimals"), false);
  assert.equal(Object.hasOwn(tradeFromEvent(patched({ quoteDecimals: undefined })), "quoteDecimals"), false);
  // Trader and side stay on the event; the chart contract does not carry them.
  assert.deepEqual(tradeFromEvent(patched({ trader: "synthetic-wallet", side: "buy" })), plain);
});

test("tradeFromEvent refuses a missing or non-object event or payload with a named TypeError", () => {
  const notObjects: Array<[string, unknown]> = [
    ["null", null],
    ["undefined", undefined],
    ["string", "trade"],
    ["number", 1],
    ["bigint", 1n],
    ["boolean", true],
  ];
  for (const [label, value] of notObjects) {
    refuses(() => tradeFromEvent(asEvent(value)), TypeError, /a trade event must be an object/, `event ${label}`);
    refuses(() => tradeFromEvent(asEvent({ ...tradeEvent(), payload: value })), TypeError, /needs a payload object/, `payload ${label}`);
  }
  // The kind check still comes first and keeps its message, so a launch with no payload is a launch.
  assert.throws(() => tradeFromEvent(asEvent({ ...tradeEvent(), kind: "launch", payload: null })), /is a launch, not a trade/);
});

test("tradeFromEvent reads each field once and builds the trade from the values it checked", () => {
  // Each getter answers with a valid value once, then with an invalid one. origin/main read several fields
  // twice, so it charted the second answers: price NaN, base size -1n and 99 quote decimals.
  const reads: Record<string, number> = {};
  const payload = {};
  twoFaced(payload, "price", 2, Number.NaN, reads);
  twoFaced(payload, "baseSize", 3n, -1n, reads);
  twoFaced(payload, "quoteSize", 6n, -6n, reads);
  twoFaced(payload, "quoteMint", QUOTE_MINT, "other-mint", reads);
  twoFaced(payload, "quoteDecimals", 9, 99, reads);
  const event = { ...tradeEvent() } as Record<string, unknown>;
  twoFaced(event, "kind", "trade", "launch", reads);
  twoFaced(event, "blockTime", BLOCK_TIME, -1, reads);
  twoFaced(event, "payload", payload, payload, reads);

  const trade = tradeFromEvent(asEvent(event));
  assert.deepEqual(trade, {
    timestamp: BLOCK_TIME, price: 2, baseSize: 3n, quoteSize: 6n, quoteMint: QUOTE_MINT, quoteDecimals: 9,
  });
  for (const [name, count] of Object.entries(reads)) assert.equal(count, 1, `${name} read ${count} times`);
});

test("tradesFromEvents refuses a batch that is not a real array, including iterables and array-likes", () => {
  const one = tradeEvent();
  const notArrays: Array<[string, unknown]> = [
    ["null", null],
    ["undefined", undefined],
    ["single event", one],
    ["array-like", { length: 1, 0: one }],
    ["string", "trade"],
    ["set", new Set([one])],
    ["generator", (function* () { yield one; })()],
  ];
  for (const [label, value] of notArrays) {
    refuses(() => tradesFromEvents(asEvents(value)), TypeError, /trade events must be an array/, label);
  }
});

test("tradesFromEvents refuses a sparse batch instead of silently dropping the hole", () => {
  // origin/main skipped every hole below and returned the remaining trades as if the batch were whole.
  const a = tradeEvent("sig-a");
  const b = tradeEvent("sig-b");
  const longer = [a];
  longer.length = 2;
  const deleted = [a, b];
  delete deleted[0];
  // The prototype fills the hole for `in` and iteration, but it is not the caller's own entry.
  const inherited = asEvents([a, , b]);
  Object.setPrototypeOf(inherited, Object.assign(Object.create(Array.prototype), { 1: b }));
  assert.equal(1 in inherited, true);
  const sparse: Array<[string, unknown, number]> = [
    ["literal hole", [a, , b], 1],
    ["leading hole", [, a], 0],
    ["length grown", longer, 1],
    ["deleted entry", deleted, 0],
    ["inherited entry", inherited, 1],
  ];
  for (const [label, value, hole] of sparse) {
    refuses(() => tradesFromEvents(asEvents(value)), TypeError, new RegExp(`must not be sparse \\(hole at index ${hole}\\)`), label);
  }
});

test("tradesFromEvents refuses an element that is not an object before reading its kind", () => {
  // origin/main dropped a number or a string as "not a trade" and crashed on null with a bare property read.
  const notObjects: Array<[string, unknown]> = [
    ["null", null],
    ["undefined", undefined],
    ["number", 5],
    ["string", "trade"],
    ["bigint", 5n],
    ["boolean", true],
  ];
  for (const [label, value] of notObjects) {
    refuses(() => tradesFromEvents(asEvents([tradeEvent(), value])), TypeError, /trade event at index 1 must be an object/, label);
  }
});

test("tradesFromEvents fails a trade with no payload object but still drops a non-trade event", () => {
  const noPayload = asEvent({ ...tradeEvent("sig-x"), payload: null });
  refuses(() => tradesFromEvents([tradeEvent(), noPayload]), TypeError, /needs a payload object/, "trade without payload");
  const launch = asEvent({ ...tradeEvent("sig-l"), kind: "launch", payload: null });
  assert.deepEqual(tradesFromEvents([launch, tradeEvent()]), [tradeFromEvent(tradeEvent())]);
});

test("tradesFromEvents fails the whole batch on one out-of-domain trade and leaves the input alone", () => {
  const invalid: Array<[string, TradeEvent, typeof RangeError | typeof TypeError, RegExp]> = [
    ["negative quote size", patched({ quoteSize: -5n }), RangeError, /negative quote size/],
    ["NaN blockTime", patched({}, { blockTime: Number.NaN }), RangeError, /blockTime must be a non-negative safe integer/],
    ["precision 19", patched({ quoteDecimals: 19 }), RangeError, /quote decimals must be an integer from 0 to 18/],
    ["number base size", patched({ baseSize: 10 }), TypeError, /base size must be a bigint/],
  ];
  for (const [label, event, kind, message] of invalid) {
    refuses(() => tradesFromEvents([tradeEvent("sig-a"), event, tradeEvent("sig-b")]), kind, message, label);
  }

  // Delivery order here is the reverse of replay order; the result is replay-ordered and the input untouched.
  const late = { ...tradeEvent("sig-late", 101), payload: { price: 2, baseSize: 1n, quoteSize: 2n } };
  const early = { ...tradeEvent("sig-early", 100), payload: { price: 1, baseSize: 1n, quoteSize: 1n } };
  const batch = [late, early];
  let reads = 0;
  Object.defineProperty(batch, 0, { enumerable: true, get: () => { reads += 1; return late; } });
  assert.deepEqual(tradesFromEvents(batch).map((trade) => trade.price), [1, 2]);
  assert.equal(reads, 1, "each element is read once");
  assert.equal(batch[1], early);
  assert.equal(batch.length, 2);
});

/** The conversion origin/main applied to a valid batch, written out as the reference for the property below. */
function reference(events: TradeEvent[]): Trade[] {
  return orderEvents(events.filter((e) => e.kind === "trade" && e.payload.price !== null)).map((e) => ({
    timestamp: e.blockTime,
    price: e.payload.price,
    baseSize: e.payload.baseSize,
    quoteSize: e.payload.quoteSize,
    ...(e.payload.quoteMint === undefined ? {} : { quoteMint: e.payload.quoteMint }),
    ...(e.payload.quoteDecimals === undefined ? {} : { quoteDecimals: e.payload.quoteDecimals }),
  }));
}

test("tradesFromEvents converts every valid batch exactly as before (seeded property)", () => {
  const amount = (min: bigint) => fc.bigInt({ min, max: 2n ** 128n });
  const entry = fc.record({
    kind: fc.constantFrom<"trade" | "launch">("trade", "trade", "launch"),
    slot: fc.nat(20),
    blockTime: fc.oneof(fc.constant(0), fc.constant(Number.MAX_SAFE_INTEGER), fc.nat()),
    price: fc.oneof(fc.constant(null), fc.double({ min: 1e-12, max: 1e12, noNaN: true })),
    baseSize: amount(1n),
    quoteSize: amount(0n),
    quoteMint: fc.option(fc.constant(QUOTE_MINT), { nil: undefined }),
    quoteDecimals: fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer({ min: 0, max: 18 })),
  });
  fc.assert(fc.property(fc.array(entry, { maxLength: 12 }), (entries) => {
    const events = entries.map(({ kind, slot, blockTime, ...payload }, position) => {
      const signature = "sig-" + position;
      return asEvent({ ...tradeEvent(signature, slot), id: eventId(signature, 0, "pumpfun", kind), kind, blockTime, payload });
    });
    const before = [...events];
    assert.deepEqual(tradesFromEvents(events), reference(events));
    assert.deepEqual(events, before);
  }), { seed: SEED, numRuns: 300 });
});

test("tradeFromEvent refuses every out-of-domain quote size, blockTime and precision (seeded property)", () => {
  const options = { seed: SEED, numRuns: 300 };
  fc.assert(fc.property(fc.bigInt({ min: -(2n ** 128n), max: -1n }), (quoteSize) => {
    refuses(() => tradeFromEvent(patched({ quoteSize })), RangeError, /negative quote size/, String(quoteSize));
  }), options);
  const badTime = fc.oneof(fc.integer({ min: -(2 ** 31), max: -1 }), fc.double().filter((d) => !(Number.isSafeInteger(d) && d >= 0)));
  fc.assert(fc.property(badTime, (blockTime) => {
    refuses(() => tradeFromEvent(patched({}, { blockTime })), RangeError, /blockTime must be a non-negative safe integer/, String(blockTime));
  }), options);
  const badDecimals = fc.oneof(
    fc.integer({ min: 19, max: 2 ** 31 - 1 }),
    fc.integer({ min: -(2 ** 31), max: -1 }),
    fc.double().filter((d) => !(Number.isInteger(d) && d >= 0 && d <= 18)),
  );
  fc.assert(fc.property(badDecimals, (quoteDecimals) => {
    refuses(() => tradeFromEvent(patched({ quoteDecimals })), RangeError, /quote decimals must be an integer from 0 to 18/, String(quoteDecimals));
  }), options);
});
