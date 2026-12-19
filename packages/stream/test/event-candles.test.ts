import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { buildCandles } from "@bark/chart";
import { ReplayConflictError } from "../src/backfill.js";
import {
  buildEventCandles,
  rebuildEventCandlesAfterRollback,
  type EventCandleSeries,
  type TradeEventPayload,
} from "../src/event-candles.js";
import { eventId, type EventEnvelope, type EventKind } from "../src/events.js";
import { applyRollback, type CommittedEvent, type StreamCommitment } from "../src/rollback.js";
import { tradesFromEvents, type TradePayload } from "../src/trades.js";

// Bucket starts aligned to one minute, so offsets below 60 stay in one bar.
const B0 = 1_699_999_980;
const B1 = B0 + 60;
const B2 = B0 + 120;

type Observation = CommittedEvent<EventEnvelope<TradeEventPayload>>;

interface TradeSpec {
  slot: number;
  /** null for an unpriced trade. */
  price: number | null;
  base: bigint;
  quote?: bigint;
  time?: number;
  transactionIndex?: number;
  index?: number;
  /** Use the legacy signature:index id, as an older live feed does. */
  legacyId?: boolean;
  kind?: EventKind;
  mint?: string;
  payload?: Record<string, unknown>;
}

function trade(signature: string, spec: TradeSpec): EventEnvelope<TradeEventPayload> {
  const index = spec.index ?? 0;
  const kind = spec.kind ?? "trade";
  const payload: TradeEventPayload = spec.price === null
    ? { price: null, baseSize: spec.base, quoteMint: "unknown" }
    : { price: spec.price, baseSize: spec.base, quoteSize: spec.quote ?? BigInt(Math.round(spec.price * Number(spec.base))) };
  return {
    id: spec.legacyId === true ? eventId(signature, index) : eventId(signature, index, "pumpswap", kind),
    kind,
    source: "pumpswap",
    slot: spec.slot,
    index,
    blockTime: spec.time ?? B0,
    signature,
    mint: spec.mint ?? "mint-a",
    payload: { ...payload, ...spec.payload } as TradeEventPayload,
    ...(spec.transactionIndex === undefined ? {} : { transactionIndex: spec.transactionIndex }),
  };
}

function seen(event: EventEnvelope<TradeEventPayload>, commitment: StreamCommitment): Observation {
  return { event, commitment };
}

/** Every ordering of a small list, to check delivery-order independence exhaustively. */
function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

function refusal(build: () => unknown): ReplayConflictError {
  try {
    build();
  } catch (error) {
    assert.ok(error instanceof ReplayConflictError, "expected ReplayConflictError, got " + String(error));
    return error;
  }
  assert.fail("expected the build to be refused");
}

describe("buildEventCandles: one trade, one count", () => {
  test("events seen once give the same OHLC and volume as the chart path", () => {
    const events = [
      trade("sig-a", { slot: 100, price: 2, base: 10n, time: B0 + 1, transactionIndex: 0 }),
      trade("sig-b", { slot: 100, price: 5, base: 3n, time: B0 + 1, transactionIndex: 1 }),
      trade("sig-c", { slot: 101, price: 1, base: 7n, time: B0 + 30, transactionIndex: 0 }),
      trade("sig-d", { slot: 160, price: 4, base: 2n, time: B1 + 5, transactionIndex: 0 }),
    ];
    const series = buildEventCandles(events.map((e) => seen(e, "finalized")), "1m");
    const plain = buildCandles(tradesFromEvents(events as EventEnvelope<TradePayload>[]), "1m");
    // Only the event facts are added. Every chart field equals the bar of the plain chart path.
    const chartFields = series.candles.map(
      ({ unpricedTrades, unpricedVolumeBase, volumeComplete, commitment, provisional, ...candle }) => candle);
    assert.deepEqual(chartFields, plain);
    assert.deepEqual(series.candles[0], {
      time: B0, open: 2, high: 5, low: 1, close: 1, volumeBase: 20n, volumeQuote: 42n, trades: 3,
      unpricedTrades: 0, unpricedVolumeBase: 0n, volumeComplete: true, commitment: "finalized", provisional: false,
    });
    assert.deepEqual(series.unpricedBuckets, []);
    assert.deepEqual(series.counts, {
      observations: 4, nonTrade: 0, trades: 4, priced: 4, unpriced: 0, copies: 0, superseded: 0,
    });
  });

  test("a retry and a live plus backfill overlap give exactly the bars of each event seen once", () => {
    // Backfill: finalized, canonical ids, transaction positions and traders known.
    const backfill = [
      trade("sig-a", { slot: 100, price: 2, base: 10n, time: B0 + 1, transactionIndex: 4, payload: { trader: "wallet-1" } }),
      trade("sig-b", { slot: 100, price: 3, base: 1n, time: B0 + 1, transactionIndex: 2 }),
      trade("sig-c", { slot: 102, price: 6, base: 5n, time: B0 + 50, transactionIndex: 0 }),
    ];
    // Live: confirmed, legacy ids, no transaction position, no trader. Overlaps sig-a and sig-b.
    const live = [
      trade("sig-a", { slot: 100, price: 2, base: 10n, time: B0 + 1, legacyId: true }),
      trade("sig-b", { slot: 100, price: 3, base: 1n, time: B0 + 1, legacyId: true }),
    ];
    const once = buildEventCandles(backfill.map((e) => seen(e, "finalized")), "1m");
    const overlapped = buildEventCandles([
      ...live.map((e) => seen(e, "confirmed")),
      ...backfill.map((e) => seen(e, "finalized")),
      seen(backfill[2]!, "finalized"), // a retry of the same delivery
    ], "1m");
    assert.deepEqual(overlapped.candles, once.candles);
    assert.deepEqual(overlapped.unpricedBuckets, once.unpricedBuckets);
    // Position 2 (sig-b) trades before position 4 (sig-a): the bucket opens at 3 and closes at 6.
    assert.equal(overlapped.candles[0]!.open, 3);
    assert.equal(overlapped.candles[0]!.volumeBase, 16n);
    assert.equal(overlapped.candles[0]!.provisional, false, "the finalized copy decides the commitment");
    assert.deepEqual(overlapped.counts, {
      observations: 6, nonTrade: 0, trades: 3, priced: 3, unpriced: 0, copies: 3, superseded: 0,
    });
  });

  test("the plain chart path counts an overlapping copy twice and the event path once", () => {
    const event = trade("sig-a", { slot: 100, price: 2, base: 10n, time: B0 + 1, transactionIndex: 0 });
    const twice = [event, { ...event, id: eventId("sig-a", 0) }];
    assert.equal(buildCandles(tradesFromEvents(twice as EventEnvelope<TradePayload>[]), "1m")[0]!.volumeBase, 20n);
    const series = buildEventCandles(twice.map((e) => seen(e, "finalized")), "1m");
    assert.equal(series.candles[0]!.volumeBase, 10n);
    assert.equal(series.candles[0]!.trades, 1);
  });

  test("bars and counts do not depend on delivery order", () => {
    const a = trade("sig-a", { slot: 100, price: 2, base: 10n, time: B0 + 1, transactionIndex: 1 });
    const b = trade("sig-b", { slot: 100, price: 7, base: 1n, time: B0 + 1, transactionIndex: 0 });
    const c = trade("sig-c", { slot: 101, price: null, base: 4n, time: B0 + 20 });
    const observations: Observation[] = [
      seen(a, "finalized"),
      seen({ ...a, id: eventId("sig-a", 0), transactionIndex: undefined } as EventEnvelope<TradeEventPayload>, "confirmed"),
      seen(b, "confirmed"),
      seen(c, "processed"),
      seen(trade("sig-d", { slot: 170, price: 3, base: 2n, time: B1 + 2 }), "finalized"),
    ];
    const expected = buildEventCandles(observations, "1m");
    assert.equal(expected.candles[0]!.open, 7, "transaction position 0 opens the bar");
    let checked = 0;
    for (const order of permutations(observations)) {
      assert.deepEqual(buildEventCandles(order, "1m"), expected);
      checked += 1;
    }
    assert.equal(checked, 120);
  });

  test("a copy that changes a price, size or time is refused, naming each event and field", () => {
    const a = trade("sig-a", { slot: 100, price: 2, base: 10n, time: B0 + 1 });
    const b = trade("sig-b", { slot: 100, price: 3, base: 4n, time: B0 + 2 });
    const error = refusal(() => buildEventCandles([
      seen(a, "finalized"),
      seen(b, "finalized"),
      seen({ ...b, payload: { ...b.payload, baseSize: 5n } as TradeEventPayload }, "confirmed"),
      seen({ ...a, blockTime: B0 + 9, payload: { ...a.payload, price: 2.5 } as TradeEventPayload }, "finalized"),
    ], "1m"));
    assert.deepEqual(error.conflicts, [
      { id: "sig-a:pumpswap:trade:0", fields: ["/blockTime", "/payload/price"], firstSlot: 100, incomingSlot: 100 },
      { id: "sig-b:pumpswap:trade:0", fields: ["/payload/baseSize"], firstSlot: 100, incomingSlot: 100 },
    ]);
  });

  test("a legacy-id copy that disagrees with its canonical copy is the same event and is refused", () => {
    const a = trade("sig-a", { slot: 100, price: 2, base: 10n });
    const error = refusal(() => buildEventCandles([
      seen(a, "finalized"),
      seen(trade("sig-a", { slot: 100, price: 2, base: 10n, quote: 21n, legacyId: true }), "confirmed"),
    ], "1m"));
    assert.deepEqual(error.conflicts.map((c) => [c.id, c.fields]), [["sig-a:pumpswap:trade:0", ["/payload/quoteSize"]]]);
  });

  test("confirmed and finalized copies in different slots are refused: those slots are fixed", () => {
    const error = refusal(() => buildEventCandles([
      seen(trade("sig-a", { slot: 100, price: 2, base: 10n }), "confirmed"),
      seen(trade("sig-a", { slot: 101, price: 2, base: 10n }), "finalized"),
    ], "1m"));
    assert.deepEqual(error.conflicts, [{ id: "sig-a:pumpswap:trade:0", fields: ["/slot"], firstSlot: 101, incomingSlot: 100 }]);
  });

  test("a processed copy from another fork slot is superseded by a confirmed copy", () => {
    const series = buildEventCandles([
      seen(trade("sig-a", { slot: 101, price: 9, base: 1n, time: B0 + 3 }), "processed"),
      seen(trade("sig-a", { slot: 102, price: 2, base: 10n, time: B0 + 4 }), "confirmed"),
    ], "1m");
    assert.equal(series.candles.length, 1);
    assert.equal(series.candles[0]!.open, 2);
    assert.equal(series.candles[0]!.volumeBase, 10n);
    assert.equal(series.counts.superseded, 1);
    assert.equal(series.counts.copies, 0);
    assert.equal(series.candles[0]!.commitment, "confirmed");
  });

  test("a processed copy in the same slot as a stronger copy must still agree with it", () => {
    const error = refusal(() => buildEventCandles([
      seen(trade("sig-a", { slot: 101, price: 9, base: 1n }), "processed"),
      seen(trade("sig-a", { slot: 101, price: 2, base: 10n }), "finalized"),
    ], "1m"));
    assert.deepEqual(error.conflicts[0]!.fields, ["/payload/baseSize", "/payload/price", "/payload/quoteSize"]);
  });

  test("two processed copies in different slots with nothing stronger are refused", () => {
    const error = refusal(() => buildEventCandles([
      seen(trade("sig-a", { slot: 101, price: 2, base: 10n }), "processed"),
      seen(trade("sig-a", { slot: 102, price: 2, base: 10n }), "processed"),
    ], "1m"));
    assert.deepEqual(error.conflicts, [{ id: "sig-a:pumpswap:trade:0", fields: ["/slot"], firstSlot: 101, incomingSlot: 102 }]);
  });

  test("a trade and a fee claim with one signature and ordinal are two events", () => {
    const series = buildEventCandles([
      seen(trade("sig-a", { slot: 100, price: 2, base: 10n }), "finalized"),
      seen(trade("sig-a", { slot: 100, price: 2, base: 10n, kind: "fee-claim" }), "finalized"),
    ], "1m");
    assert.equal(series.candles[0]!.trades, 1);
    assert.deepEqual([series.counts.nonTrade, series.counts.copies], [1, 0]);
  });
});

describe("rebuildEventCandlesAfterRollback", () => {
  const kept100 = trade("sig-a", { slot: 100, price: 2, base: 10n, time: B0 + 1 });
  const kept101 = trade("sig-b", { slot: 101, price: 3, base: 4n, time: B0 + 2 });
  const gone103 = trade("sig-c", { slot: 103, price: 8, base: 6n, time: B0 + 3 });
  const gone104 = trade("sig-d", { slot: 104, price: 5, base: 2n, time: B1 + 1 });
  const goneUnpriced = trade("sig-e", { slot: 105, price: null, base: 9n, time: B2 + 1 });
  const observations = [
    seen(kept100, "finalized"),
    seen(kept101, "confirmed"),
    seen(gone103, "confirmed"),
    seen(gone104, "processed"),
    seen(goneUnpriced, "processed"),
  ];

  test("bars are rebuilt from kept events only and the buckets that held a removed trade are named", () => {
    const before = buildEventCandles(observations, "1m");
    assert.deepEqual(before.candles.map((c) => [c.time, c.high, c.volumeBase]), [[B0, 8, 20n], [B1, 5, 2n]]);
    assert.deepEqual(before.unpricedBuckets.map((b) => b.time), [B2]);

    const rebuilt = rebuildEventCandlesAfterRollback(observations, { slot: 101 }, "1m");
    const fromKeptOnly = buildEventCandles([seen(kept100, "finalized"), seen(kept101, "confirmed")], "1m");
    assert.deepEqual(rebuilt.series.candles, fromKeptOnly.candles);
    assert.deepEqual(rebuilt.series.candles.map((c) => [c.time, c.high, c.close, c.volumeBase, c.trades]), [[B0, 3, 3, 14n, 2]]);
    assert.deepEqual(rebuilt.series.unpricedBuckets, [], "the unpriced-only bucket left with its trade");
    assert.deepEqual(rebuilt.removed, ["sig-c:pumpswap:trade:0", "sig-d:pumpswap:trade:0", "sig-e:pumpswap:trade:0"]);
    assert.deepEqual(rebuilt.affectedBuckets, [B0, B1, B2]);
    assert.deepEqual(rebuilt.finalizedAboveSlot, []);

    const kept = applyRollback(observations, { slot: 101 }).kept.map((o) => o.event.id);
    assert.equal(rebuilt.series.counts.trades, kept.length, "the same events applyRollback keeps");
  });

  test("applying the same notice twice changes no bar and names no bucket at all", () => {
    const first = rebuildEventCandlesAfterRollback(observations, { slot: 101 }, "1m");
    const survivors = observations.filter((o) => o.event.slot <= 101);
    const again = rebuildEventCandlesAfterRollback(survivors, { slot: 101 }, "1m");
    assert.deepEqual(again.series, first.series);
    assert.deepEqual([again.removed, again.affectedBuckets], [[], []]);
  });

  test("a finalized trade above the rollback slot stays in its bar and is reported", () => {
    const finalizedAbove = trade("sig-f", { slot: 106, price: 4, base: 1n, time: B0 + 4 });
    const rebuilt = rebuildEventCandlesAfterRollback([...observations, seen(finalizedAbove, "finalized")], { slot: 101 }, "1m");
    assert.deepEqual(rebuilt.finalizedAboveSlot, ["sig-f:pumpswap:trade:0"]);
    assert.equal(rebuilt.series.candles[0]!.close, 4);
    assert.equal(rebuilt.series.candles[0]!.trades, 3);
    assert.equal(rebuilt.series.candles[0]!.provisional, true, "sig-b is still only confirmed");
  });

  test("an event also seen at or below the slot survives with no bucket named", () => {
    const rebuilt = rebuildEventCandlesAfterRollback([
      seen(kept100, "finalized"),
      seen(trade("sig-g", { slot: 101, price: 6, base: 1n, time: B0 + 5 }), "processed"),
      seen(trade("sig-g", { slot: 104, price: 6, base: 1n, time: B0 + 5 }), "processed"),
    ], { slot: 101 }, "1m");
    assert.deepEqual([rebuilt.removed, rebuilt.affectedBuckets], [[], []]);
    assert.equal(rebuilt.series.candles[0]!.close, 6);
    assert.equal(rebuilt.series.candles[0]!.commitment, "processed");
  });

  test("a rollback settles a fork that the plain build refuses", () => {
    const forked = [
      seen(kept100, "finalized"),
      seen(trade("sig-h", { slot: 102, price: 6, base: 1n, time: B0 + 5 }), "processed"),
      seen(trade("sig-h", { slot: 104, price: 7, base: 1n, time: B0 + 6 }), "processed"),
    ];
    assert.throws(() => buildEventCandles(forked, "1m"), ReplayConflictError);
    const rebuilt = rebuildEventCandlesAfterRollback(forked, { slot: 103 }, "1m");
    assert.equal(rebuilt.series.candles[0]!.close, 6, "only the copy below the notice slot is left");
    assert.deepEqual(rebuilt.removed, []);
  });

  test("surviving copies are still compared, so a rollback hides no conflict", () => {
    const error = refusal(() => rebuildEventCandlesAfterRollback([
      seen(kept100, "finalized"),
      seen(kept101, "confirmed"),
      seen({ ...kept101, payload: { ...kept101.payload, price: 9 } as TradeEventPayload }, "confirmed"),
      seen(gone103, "confirmed"),
    ], { slot: 101 }, "1m"));
    assert.deepEqual(error.conflicts.map((c) => [c.id, c.fields]), [["sig-b:pumpswap:trade:0", ["/payload/price"]]]);
  });

  test("a malformed notice or interval is refused before anything is built", () => {
    assert.throws(() => rebuildEventCandlesAfterRollback(observations, { slot: -1 }, "1m"), /rollback slot/);
    assert.throws(() => rebuildEventCandlesAfterRollback(observations, { slot: 1.5 }, "1m"), /rollback slot/);
    assert.throws(() => rebuildEventCandlesAfterRollback(observations, { slot: 101 }, "2m" as never), /unsupported candle interval/);
  });
});

describe("unpriced trades", () => {
  test("an unpriced trade is counted, flags its bar and stays out of OHLC, trades and volume", () => {
    const series = buildEventCandles([
      seen(trade("sig-a", { slot: 100, price: 2, base: 10n, time: B0 + 1, transactionIndex: 0 }), "finalized"),
      seen(trade("sig-b", { slot: 100, price: null, base: 1_000n, time: B0 + 1, transactionIndex: 1 }), "finalized"),
      seen(trade("sig-c", { slot: 101, price: 3, base: 5n, time: B0 + 2, transactionIndex: 0 }), "finalized"),
      seen(trade("sig-d", { slot: 160, price: 4, base: 1n, time: B1 + 1 }), "finalized"),
    ], "1m");
    assert.deepEqual(series.candles[0], {
      time: B0, open: 2, high: 3, low: 2, close: 3, volumeBase: 15n, volumeQuote: 35n, trades: 2,
      unpricedTrades: 1, unpricedVolumeBase: 1_000n, volumeComplete: false, commitment: "finalized", provisional: false,
    });
    assert.equal(series.candles[1]!.volumeComplete, true, "a bucket without unpriced trades stays complete");
    assert.deepEqual([series.counts.priced, series.counts.unpriced, series.counts.trades], [3, 1, 4]);
  });

  test("a bucket with only unpriced trades is listed, never drawn as a bar and never dropped", () => {
    const series = buildEventCandles([
      seen(trade("sig-a", { slot: 100, price: 2, base: 10n, time: B0 + 1 }), "finalized"),
      seen(trade("sig-b", { slot: 160, price: null, base: 7n, time: B1 + 1 }), "finalized"),
      seen(trade("sig-c", { slot: 161, price: null, base: 8n, time: B1 + 2 }), "confirmed"),
    ], "1m");
    assert.deepEqual(series.candles.map((c) => c.time), [B0]);
    assert.deepEqual(series.unpricedBuckets, [{
      time: B1, unpricedTrades: 2, unpricedVolumeBase: 15n, volumeComplete: false, commitment: "confirmed", provisional: true,
    }]);
  });

  test("unpriced trades with an unknown quote asset pass the single quote mint rule", () => {
    const series = buildEventCandles([
      seen(trade("sig-a", { slot: 100, price: 2, base: 10n, payload: { quoteMint: "quote-a", quoteDecimals: 9 } }), "finalized"),
      seen(trade("sig-b", { slot: 100, price: null, base: 1n }), "finalized"),
    ], "1m");
    assert.equal(series.candles[0]!.quoteMint, "quote-a");
    assert.equal(series.candles[0]!.unpricedTrades, 1);
  });

  test("only an explicit null price means unpriced, and any other bad price is refused", () => {
    for (const price of [undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, "2"]) {
      const event = trade("sig-a", { slot: 100, price: 2, base: 10n, payload: { price } });
      assert.throws(() => buildEventCandles([seen(event, "finalized")], "1m"), /non-positive price/, String(price));
    }
  });

  test("an unpriced trade needs a positive bigint base size", () => {
    for (const baseSize of [0n, -1n, 5, undefined]) {
      const event = trade("sig-a", { slot: 100, price: null, base: 1n, payload: { baseSize } });
      assert.throws(() => buildEventCandles([seen(event, "finalized")], "1m"), /positive bigint base size/, String(baseSize));
    }
  });
});

describe("provisional bars", () => {
  const finalized = (signature: string, time: number): Observation =>
    seen(trade(signature, { slot: 100, price: 2, base: 1n, time }), "finalized");

  test("a bar mixing confirmed and finalized trades is provisional at the confirmed level", () => {
    const series = buildEventCandles([
      finalized("sig-a", B0 + 1),
      seen(trade("sig-b", { slot: 101, price: 3, base: 1n, time: B0 + 2 }), "confirmed"),
      finalized("sig-c", B1 + 1),
    ], "1m");
    assert.deepEqual(series.candles.map((c) => [c.time, c.commitment, c.provisional]), [
      [B0, "confirmed", true],
      [B1, "finalized", false],
    ]);
  });

  test("one processed trade makes the bar provisional at the processed level", () => {
    const series = buildEventCandles([
      finalized("sig-a", B0 + 1),
      seen(trade("sig-b", { slot: 101, price: 3, base: 1n, time: B0 + 2 }), "confirmed"),
      seen(trade("sig-c", { slot: 102, price: 4, base: 1n, time: B0 + 3 }), "processed"),
    ], "1m");
    assert.deepEqual([series.candles[0]!.commitment, series.candles[0]!.provisional], ["processed", true]);
  });

  test("an unpriced confirmed trade makes an otherwise finalized bar provisional", () => {
    const series = buildEventCandles([
      finalized("sig-a", B0 + 1),
      seen(trade("sig-b", { slot: 101, price: null, base: 1n, time: B0 + 2 }), "confirmed"),
    ], "1m");
    assert.deepEqual([series.candles[0]!.commitment, series.candles[0]!.provisional], ["confirmed", true]);
  });

  test("a later finalized copy of the same trade promotes its bar to final", () => {
    const confirmed = seen(trade("sig-a", { slot: 100, price: 2, base: 1n, time: B0 + 1 }), "confirmed");
    assert.equal(buildEventCandles([confirmed], "1m").candles[0]!.provisional, true);
    const promoted = buildEventCandles([confirmed, { ...confirmed, commitment: "finalized" }], "1m");
    assert.deepEqual([promoted.candles[0]!.provisional, promoted.candles[0]!.trades, promoted.counts.copies], [false, 1, 1]);
  });
});

describe("refusals and edges", () => {
  const good = seen(trade("sig-a", { slot: 100, price: 2, base: 10n }), "finalized");

  test("an empty input gives an empty series", () => {
    const series: EventCandleSeries = buildEventCandles([], "5m");
    assert.deepEqual(series, {
      interval: "5m",
      candles: [],
      unpricedBuckets: [],
      counts: { observations: 0, nonTrade: 0, trades: 0, priced: 0, unpriced: 0, copies: 0, superseded: 0 },
    });
  });

  test("non-trade events are ignored and counted", () => {
    const launch = seen(trade("sig-l", { slot: 99, price: 1, base: 1n, kind: "launch" }), "finalized");
    const series = buildEventCandles([launch, good], "1m");
    assert.deepEqual([series.candles.length, series.counts.nonTrade, series.counts.trades], [1, 1, 1]);
  });

  test("an invalid envelope, commitment, interval or observation is refused", () => {
    assert.throws(() => buildEventCandles([good], "2m" as never), /unsupported candle interval/);
    assert.throws(() => buildEventCandles([{ ...good, commitment: "rooted" as never }], "1m"), /unknown commitment/);
    assert.throws(() => buildEventCandles([seen({ ...good.event, slot: -1 }, "finalized")], "1m"), /negative-slot/);
    assert.throws(() => buildEventCandles([seen({ ...good.event, id: "forged" }, "finalized")], "1m"), /id-mismatch/);
    assert.throws(() => buildEventCandles([seen({ ...good.event, blockTime: 0 }, "finalized")], "1m"), /invalid-time/);
    assert.throws(() => buildEventCandles([null as never], "1m"), /needs an event envelope/);
    assert.throws(() => buildEventCandles([seen({ ...good.event, payload: null as never }, "finalized")], "1m"), /has no payload/);
    assert.throws(() => buildEventCandles("events" as never, "1m"), /must be an array/);
  });

  test("trades of different mints never share a series", () => {
    assert.throws(() => buildEventCandles([
      good,
      seen(trade("sig-b", { slot: 100, price: null, base: 1n, mint: "mint-b" }), "finalized"),
    ], "1m"), /different mints/);
  });

  test("priced trades in two different quote assets are refused by the chart rule", () => {
    assert.throws(() => buildEventCandles([
      seen(trade("sig-a", { slot: 100, price: 2, base: 1n, payload: { quoteMint: "quote-a" } }), "finalized"),
      seen(trade("sig-b", { slot: 100, price: 2, base: 1n, payload: { quoteMint: "quote-b" } }), "finalized"),
    ], "1m"), /different quote mints/);
  });

  test("the input observations and envelopes are not mutated", () => {
    const legacy = seen(trade("sig-a", { slot: 100, price: 2, base: 10n, legacyId: true }), "confirmed");
    const input = [good, legacy];
    const snapshot = structuredClone(input);
    buildEventCandles(input, "1m");
    rebuildEventCandlesAfterRollback(input, { slot: 50 }, "1m");
    assert.deepEqual(input, snapshot);
  });

  test("volumes are exact far beyond the float range", () => {
    const huge = 2n ** 80n;
    const series = buildEventCandles([
      seen(trade("sig-a", { slot: 100, price: 1, base: huge, quote: huge + 1n }), "finalized"),
      seen(trade("sig-b", { slot: 100, price: 1, base: huge + 3n, quote: 1n, index: 1 }), "finalized"),
      seen(trade("sig-c", { slot: 100, price: null, base: huge }), "finalized"),
    ], "1m");
    assert.equal(series.candles[0]!.volumeBase, 2n * huge + 3n);
    assert.equal(series.candles[0]!.volumeQuote, huge + 2n);
    assert.equal(series.candles[0]!.unpricedVolumeBase, huge);
  });

  // Pure module: scratch records are not stored data. Run from the repo root.
  test("the module allocates nothing that the privacy data map gate counts as storage", async () => {
    const gate = await import(pathToFileURL(join(process.cwd(), "scripts/privacy-data-map.mjs")).href) as {
      storageSignals: (path: string, source: string) => string[];
    };
    const path = "packages/stream/src/event-candles.ts";
    assert.deepEqual(gate.storageSignals(path, readFileSync(join(process.cwd(), path), "utf8")), []);
  });
});
