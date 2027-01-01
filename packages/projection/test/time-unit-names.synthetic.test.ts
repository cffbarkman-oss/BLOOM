import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import fc from "fast-check";
import { encodeBase58, NATIVE_SOL_MINT } from "@bark/solana";
import { eventId, type EventEnvelope } from "@bark/stream";
import {
  epochMillisecondsFromUnixSeconds, LiveProjectionFeed, liveTradeFromIndexer, liveTradeTimes, unknown,
  type LiveTradeBinding, type LiveTradeRecord, type Observation,
} from "../src/index.js";
import { liveTrack, liveTradeView } from "../src/projection-live-trade-pipeline.js";
import { PUMP } from "./fixtures/replay.synthetic.js";

// Every event here is hand-built. Addresses and signatures are hashes of a label, not chain data.
const signature = (label: string): string => encodeBase58(createHash("sha512").update("signature " + label).digest());
const address = (label: string): string => encodeBase58(createHash("sha256").update("address " + label).digest());
const MINT = address("mint");
/** One instant in both units, and a sighting 2,345 ms after it. */
const SECONDS = 1_800_000_123, MILLISECONDS = 1_800_000_123_000, SEEN = 1_800_000_125_345;
/** The last second that a `Date` can hold. */
const LAST_SECOND = 8_640_000_000_000;
const NOT_FINITE = [Number.NaN, Infinity, -Infinity];

function event(blockTime: number = SECONDS, label = "one"): EventEnvelope {
  return { id: eventId(signature(label), 0, "pumpfun", "trade"), kind: "trade", source: "pumpfun", slot: 100, index: 0, blockTime,
    signature: signature(label), mint: MINT,
    payload: { price: 0.5, baseSize: 10n, quoteSize: 5n, quoteMint: NATIVE_SOL_MINT, trader: address("alice"), side: "buy" } };
}
const binding = (observedAt: number = SEEN): LiveTradeBinding =>
  ({ programId: PUMP, sources: ["pumpfun"], commitment: "finalized", observedAt });
function record(from = event(), seenAt = SEEN): LiveTradeRecord {
  const made = liveTradeFromIndexer(from, binding(seenAt));
  assert.ok(typeof made !== "string", "the adapter must accept this event, but it said " + String(made));
  return made;
}
function value<T>(observation: Observation<T>): T {
  assert.equal(observation.status, "observed");
  return (observation as { value: T }).value;
}
const trackOf = (...trades: readonly LiveTradeRecord[]) => liveTrack({ chain: "solana-devnet", mint: MINT, commitment: "finalized", trades,
  maxTrades: 10, tradesDropped: false, holders: () => unknown("finalized"), isCurve: () => true, view: liveTradeView });

test("one instant passes through the adapter and the read model with the same value", () => {
  const made = record();
  assert.deepEqual(liveTradeTimes(made),
    { blockTimeSeconds: SECONDS, blockTimeMilliseconds: MILLISECONDS, observedAtMilliseconds: SEEN });

  const track = trackOf(made);
  const [shown] = value(track.tradeHistory);
  assert.ok(shown);
  assert.equal(shown.value.blockTimeSeconds, SECONDS);
  assert.equal(shown.value.blockTime, SECONDS, "the existing field keeps its value and its unit");
  assert.equal(Date.parse(value(track.lastObservedActivity)), liveTradeTimes(made).blockTimeMilliseconds);
  assert.equal(Date.parse(shown.observedAt), liveTradeTimes(made).observedAtMilliseconds);
});

test("the unit names in a feed follow the fields they stand for", () => {
  const live = new LiveProjectionFeed({ network: "devnet", now: () => SEEN });
  live.observe({ commitment: "finalized", programId: PUMP, events: [event()] });
  const track = live.read().projects.get("solana-devnet:" + MINT)?.finalized;
  assert.ok(track);
  const [shown] = value(track.tradeHistory);
  assert.ok(shown);
  assert.deepEqual([shown.value.blockTime, shown.value.blockTimeSeconds, Date.parse(shown.observedAt)], [SECONDS, SECONDS, SEEN]);

  // The feed replaces `observedAt` when it learns of an earlier sighting. The names must follow the field.
  const moved = { ...record(), observedAt: MILLISECONDS };
  assert.equal(liveTradeTimes(moved).observedAtMilliseconds, MILLISECONDS);
  assert.equal(liveTradeTimes(moved).blockTimeMilliseconds, liveTradeTimes(moved).observedAtMilliseconds);
});

test("the adapter keeps seconds as seconds and converts only at the documented boundary", () => {
  const made = record();
  assert.equal(made.blockTime, SECONDS);
  assert.equal(made.observedAt, SEEN);
  // No other field of the record holds the converted time, so nothing can convert it a second time.
  assert.deepEqual(Object.entries(made).filter(([, field]) => field === MILLISECONDS), []);
  assert.equal(epochMillisecondsFromUnixSeconds(made.blockTime), MILLISECONDS);
  // A time that is in milliseconds already is far outside the dates when it is read as seconds.
  assert.equal(epochMillisecondsFromUnixSeconds(MILLISECONDS * 1000), null);
});

test("whole seconds convert exactly up to the last date, and nothing is rounded", () => {
  fc.assert(fc.property(fc.integer({ min: -LAST_SECOND, max: LAST_SECOND }), seconds => {
    const milliseconds = epochMillisecondsFromUnixSeconds(seconds);
    assert.ok(milliseconds !== null);
    assert.equal(BigInt(milliseconds), BigInt(seconds) * 1000n);
  }), { examples: [[0], [1], [SECONDS], [LAST_SECOND], [-LAST_SECOND]] });
  for (const seconds of [LAST_SECOND + 1, -LAST_SECOND - 1, Number.MAX_SAFE_INTEGER, 1.5, 0.001, Number.MIN_VALUE]) {
    assert.equal(epochMillisecondsFromUnixSeconds(seconds), null, String(seconds));
  }
  for (const other of ["1800000123", 1_800_000_123n, null, undefined, true, new Date(MILLISECONDS), { valueOf: () => SECONDS }]) {
    assert.equal(epochMillisecondsFromUnixSeconds(other), null, typeof other);
  }
});

test("a time that is not finite is refused by the adapter and unknown under its unit name", () => {
  for (const time of NOT_FINITE) {
    assert.equal(epochMillisecondsFromUnixSeconds(time), null);
    assert.equal(liveTradeFromIndexer(event(time), binding()), "invalid-event");
    assert.throws(() => liveTradeFromIndexer(event(), binding(time)), RangeError);

    // Each time is unknown on its own. The other one stays known.
    assert.deepEqual(liveTradeTimes({ blockTime: time, observedAt: SEEN }),
      { blockTimeSeconds: null, blockTimeMilliseconds: null, observedAtMilliseconds: SEEN });
    assert.deepEqual(liveTradeTimes({ blockTime: SECONDS, observedAt: time }),
      { blockTimeSeconds: SECONDS, blockTimeMilliseconds: MILLISECONDS, observedAtMilliseconds: null });
    assert.equal(trackOf({ ...record(), blockTime: time }).lastObservedActivity.status, "unknown");
  }
  // The same holds for finite numbers that are no time in their unit.
  assert.equal(liveTradeFromIndexer(event(1.5), binding()), "invalid-event");
  assert.equal(liveTradeFromIndexer(event(LAST_SECOND + 1), binding()), "invalid-event");
  assert.equal(record(event(LAST_SECOND)).blockTime, LAST_SECOND);
  for (const observedAt of [LAST_SECOND * 1000 + 1, String(SEEN), null, undefined]) {
    assert.throws(() => liveTradeFromIndexer(event(), { ...binding(), observedAt: observedAt as number }), RangeError, String(observedAt));
  }
});

test("each time is read once, so a changing getter cannot give two instants", () => {
  let reads = 0;
  const flipping = { get blockTime() { return SECONDS + reads++; }, get observedAt() { return SEEN + reads++; } };
  assert.deepEqual(liveTradeTimes(flipping),
    { blockTimeSeconds: SECONDS, blockTimeMilliseconds: MILLISECONDS, observedAtMilliseconds: SEEN + 1 });
  assert.equal(reads, 2);

  let asked = 0;
  const host: LiveTradeBinding = { programId: PUMP, sources: ["pumpfun"], commitment: "finalized",
    get observedAt() { return asked++ === 0 ? SEEN : Number.NaN; } };
  const made = liveTradeFromIndexer(event(), host);
  assert.ok(typeof made !== "string");
  assert.equal(made.observedAt, SEEN);
  assert.equal(asked, 1);
});
