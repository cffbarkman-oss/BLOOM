import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  buildCandles, buildTradeGraduationMarkers, INTERVAL_SECONDS, markersInWindow, MAX_MARKER_EVENTS, type GraduationMarkerEvent,
  type Interval, type Marker, type MarkerEvent, type MarkerSourceReading, type Trade, type TradeGraduationMarkerInput,
  type TradeGraduationMarkers, type TradeMarkerEvent,
} from "../src/index.js";

// Synthetic events only. No test opens a connection or reads a real clock.
const T0 = 1_800_000_000;
const NOW = T0 + 600;
const READ: MarkerSourceReading = { coverage: "complete", observedAt: NOW };

/** A finalized buy of the viewer, `at` seconds after T0. Its slot follows from the time. */
function trade(n: number, at: number, more: Partial<TradeMarkerEvent> = {}): TradeMarkerEvent {
  return {
    type: "trade", network: "devnet", id: "sig" + n + ":pumpswap:trade:0", signature: "sig" + n, slot: 1_000 + at * 2, blockTime: T0 + at,
    commitment: "finalized", mint: "MINT", trader: "WALLET", outcome: "buy", baseSize: 1_000n, ...more,
  };
}
function graduated(n: number, at: number, more: Partial<GraduationMarkerEvent> = {}): GraduationMarkerEvent {
  return {
    type: "graduation", network: "devnet", id: "sig" + n + ":pumpswap:graduation:0", signature: "sig" + n, slot: 1_000 + at * 2,
    blockTime: T0 + at, commitment: "finalized", mint: "MINT", verified: true, pool: "POOL", ...more,
  };
}
const rollback = (slot: number, network = "devnet"): MarkerEvent => ({ type: "rollback", network, slot });
const removed = (n: number, network = "devnet"): MarkerEvent => ({ type: "removed", network, id: "sig" + n + ":pumpswap:trade:0" });

function build(events: readonly MarkerEvent[], more: Partial<TradeGraduationMarkerInput> = {}): TradeGraduationMarkers {
  return buildTradeGraduationMarkers({
    network: "devnet", mint: "MINT", wallet: "WALLET", interval: "1m", candles: [], events, trades: READ, graduations: READ, asOf: NOW,
    maxAgeSeconds: 60, ...more,
  });
}
const labels = (view: TradeGraduationMarkers): string[] => view.markers.map(({ label }) => label);
const reasons = (view: TradeGraduationMarkers): string[] => view.withheld.map(({ type, reason }) => type + " " + reason);
const bad = <T>(value: unknown): T => value as T;

test("buys, sells and the graduation sit on the candle that holds their second", () => {
  // The first second of a minute, the last one, and the first of the next minute.
  const events = [
    trade(1, 0), trade(2, 59, { outcome: "sell", baseSize: 7n }), trade(3, 60), graduated(4, 119), trade(5, 120, { outcome: "sell" }),
  ];
  const trades: Trade[] = [0, 59, 60, 119, 120].map((at) => ({ timestamp: T0 + at, price: 2, baseSize: 1n, quoteSize: 2n }));
  const view = build(events, { candles: buildCandles(trades, "1m") });
  assert.deepEqual(view.markers.map(({ kind, time, candleTime, hasCandle }) => [kind, time - T0, candleTime - T0, hasCandle]), [
    ["buy", 0, 0, true], ["sell", 59, 0, true], ["buy", 60, 60, true], ["graduation", 119, 60, true], ["sell", 120, 120, true],
  ]);
  assert.deepEqual(view.markers[1], {
    id: "sig2:pumpswap:trade:0", network: "devnet", mint: "MINT", signature: "sig2", slot: 1_118, time: T0 + 59, evidence: "finalized",
    candleTime: T0, hasCandle: true, audience: "private", kind: "sell", label: "sell", amount: 7n,
  });
  assert.deepEqual(view.markers[3], {
    id: "sig4:pumpswap:graduation:0", network: "devnet", mint: "MINT", signature: "sig4", slot: 1_238, time: T0 + 119,
    evidence: "finalized", candleTime: T0 + 60, hasCandle: true, audience: "public", kind: "graduation", label: "graduation", pool: "POOL",
  });
  assert.deepEqual([view.withheld, view.trades, view.graduation], [
    [], { complete: true, labels: [], observedAt: NOW }, { complete: true, labels: [], observedAt: NOW },
  ]);
});

test("every interval gives the marker the bar that buildCandles made from the same trade", () => {
  for (const interval of Object.keys(INTERVAL_SECONDS) as Interval[]) {
    const start = T0 - (T0 % INTERVAL_SECONDS[interval]);
    for (const time of [start, start + INTERVAL_SECONDS[interval] - 1, start + INTERVAL_SECONDS[interval]]) {
      const candles = buildCandles([{ timestamp: time, price: 1, baseSize: 1n, quoteSize: 1n }], interval);
      const view = build([trade(1, 0, { blockTime: time })], { interval, candles, asOf: time });
      assert.deepEqual(view.markers.map(({ candleTime, hasCandle }) => [candleTime, hasCandle]), [[candles[0]!.time, true]], interval);
    }
  }
});

test("a bucket without a candle keeps its marker and says so", () => {
  const candles = [{ time: T0 }, { time: T0 + 120 }];
  const view = build([trade(1, 70), graduated(2, 180), trade(3, 125)], { candles });
  assert.deepEqual(view.markers.map(({ kind, candleTime, hasCandle }) => [kind, candleTime - T0, hasCandle]), [
    ["buy", 60, false], ["buy", 120, true], ["graduation", 180, false],
  ]);
  assert.deepEqual(build([trade(1, 0)]).markers.map(({ hasCandle }) => hasCandle), [false]);
});

test("duplicate and out-of-order events create no second marker", () => {
  const events = [
    trade(1, 10, { commitment: "processed" }), trade(1, 10, { commitment: "confirmed" }), trade(1, 10), trade(1, 10),
    trade(2, 5, { outcome: "sell" }), trade(2, 5, { outcome: "sell" }), graduated(3, 20, { commitment: "confirmed" }), graduated(3, 20),
  ];
  const expected = build(events);
  assert.deepEqual(expected.markers.map(({ kind, time, evidence }) => [kind, time - T0, evidence]), [
    ["sell", 5, "finalized"], ["buy", 10, "finalized"], ["graduation", 20, "finalized"],
  ]);
  assert.deepEqual(build([...events].reverse()), expected);
  fc.assert(fc.property(fc.shuffledSubarray([...events, ...events], { minLength: events.length * 2 }), (shuffled) => {
    assert.deepEqual(build(shuffled), expected);
  }), { numRuns: 60, seed: 7 });
});

test("two trades of one second stay two markers, in the order of time and then slot", () => {
  const [first, second] = [trade(1, 10), trade(2, 10, { outcome: "sell", slot: 1_019 })];
  for (const events of [[first, second], [second, first]]) assert.deepEqual(labels(build(events)), ["sell", "buy"]);
  // Block times are estimates, so a later slot can state an earlier second. The time axis goes first.
  const earlier = trade(3, 9, { slot: 1_030 });
  assert.deepEqual(build([first, earlier]).markers.map(({ time }) => time - T0), [9, 10]);
});

test("a rollback removes the markers above its slot and no others", () => {
  const confirmed = { commitment: "confirmed" } as const;
  const events = [trade(1, 550, confirmed), trade(2, 560, confirmed), graduated(3, 570, confirmed)];
  assert.deepEqual(build(events).markers.map(({ id }) => id.slice(0, 4)), ["sig1", "sig2", "sig3"]);
  // Trade 1 is in slot 2100 itself, and the cluster left the fork above that slot.
  const after = build([...events, rollback(2_100)]);
  assert.deepEqual(after.markers.map(({ id }) => id.slice(0, 4)), ["sig1"]);
  assert.deepEqual(after.withheld, []);
  assert.deepEqual(build([...events, rollback(2_099)]).markers, []);
  // The lowest notice counts, whichever came first.
  assert.equal(build([...events, rollback(2_100), rollback(9_999)]).markers.length, 1);
  assert.equal(build([...events, rollback(9_999), rollback(2_100)]).markers.length, 1);
  assert.equal(build([...events, rollback(0, "localnet")]).markers.length, 3);
});

test("a removed trade disappears, and one that lands again shows its new place once", () => {
  const first = trade(1, 550, { commitment: "confirmed" });
  assert.deepEqual(build([first, removed(1)]).markers, []);
  assert.equal(build([first, removed(1, "localnet"), removed(2)]).markers.length, 1);
  const again = trade(1, 565, { commitment: "confirmed" });
  for (const notice of [removed(1), rollback(2_000)]) {
    const view = build([first, notice, again]);
    assert.deepEqual(view.markers.map(({ time, slot, evidence }) => [time - T0, slot, evidence]), [[565, 2_130, "provisional"]]);
  }
});

test("a late copy of a rolled-back event stays away until its block is proven", () => {
  const confirmed = { commitment: "confirmed" } as const;
  const processed = { commitment: "processed" } as const;
  for (const notice of [rollback(2_000), removed(1)]) {
    const gone = [trade(1, 550, confirmed), notice];
    for (const late of [trade(1, 550, confirmed), trade(1, 550, processed)]) {
      const view = build([...gone, late, late]);
      assert.deepEqual([view.markers, reasons(view), view.trades.labels], [[], ["trade rolled-back"], ["partial"]]);
      assert.deepEqual(labels(build([...gone, late, trade(1, 550)])), ["buy"], "a finalized copy proves the block");
    }
    // Another transaction of the same slot is not under suspicion.
    assert.deepEqual(labels(build([...gone, trade(2, 550, confirmed)])), ["buy, not final yet"]);
    // The notice took back less than a confirmed copy states.
    assert.deepEqual(labels(build([trade(1, 550, processed), notice, trade(1, 550, confirmed)])), ["buy, not final yet"]);
    // A finalized trade that was contradicted is not repaired by a weaker copy from its own block.
    assert.deepEqual(labels(build([trade(1, 550), notice, trade(1, 550, confirmed)])), ["buy, outcome unknown"]);
  }
  // The second program reports the same dead transaction, and it reports it late.
  const curve = graduated(1, 550, { ...confirmed, id: "sig1:pumpfun:graduation:0" });
  const view = build([graduated(1, 550, confirmed), rollback(2_000), curve]);
  assert.deepEqual([view.markers, reasons(view)], [[], ["graduation rolled-back"]]);
  const stranger = trade(1, 550, { ...confirmed, trader: "STRANGER" });
  assert.deepEqual(build([stranger, rollback(2_000), stranger]).withheld, []);
});

test("random deliveries and notices never show more than the evidence allows", () => {
  const LEVELS = ["processed", "confirmed", "finalized"] as const;
  const delivery = fc.record({ n: fc.integer({ min: 1, max: 3 }), at: fc.integer({ min: 550, max: 553 }), level: fc.integer({ min: 0, max: 2 }) });
  const step = fc.oneof(
    { weight: 4, arbitrary: delivery }, { weight: 1, arbitrary: fc.integer({ min: 2_099, max: 2_107 }) },
    { weight: 1, arbitrary: fc.integer({ min: 1, max: 3 }).map((gone) => ({ gone })) });
  const seen: Record<string, number> = {};
  fc.assert(fc.property(fc.array(step, { minLength: 1, maxLength: 14 }), (steps) => {
    const view = build(steps.map((each) => typeof each === "number" ? rollback(each)
      : "gone" in each ? removed(each.gone) : trade(each.n, each.at, { commitment: LEVELS[each.level]! })));
    const copies = steps.flatMap((each, place) => {
      if (typeof each === "number" || "gone" in each) return [];
      const slot = 1_000 + each.at * 2;
      const hit = steps.some((later, when) => when > place
        && (typeof later === "number" ? slot > later : "gone" in later && later.gone === each.n));
      return [{ ...each, slot, hit }];
    });
    assert.equal(new Set(view.markers.map(({ id }) => id)).size, view.markers.length);
    for (const n of [1, 2, 3]) {
      const own = copies.filter((copy) => copy.n === n);
      const standing = own.filter(({ hit }) => !hit);
      const id = trade(n, 0).id;
      const marker = view.markers.find((each) => each.id === id);
      const reason = view.withheld.find((each) => each.id === id)?.reason;
      const outcome = marker?.evidence ?? reason ?? "nothing";
      seen[outcome] = (seen[outcome] ?? 0) + 1;
      if (marker?.evidence === "finalized") assert.ok(standing.some(({ level, slot }) => level === 2 && slot === marker.slot));
      if (marker?.evidence === "unknown") assert.ok(own.some(({ level, slot, hit }) => hit && level === 2 && slot === marker.slot));
      if (marker?.evidence === "provisional") {
        assert.ok(standing.some(({ level, slot }) => level === 1 && slot === marker.slot));
        assert.ok(!own.some(({ level, slot, hit }) => hit && level > 0 && slot === marker.slot), "its block was not taken back");
        assert.ok(!standing.some(({ level }) => level === 2), "a final copy would have won");
      }
      // Nothing that still stands is dropped without a word, and nothing that is gone is mentioned.
      const contradicted = own.some(({ level, hit }) => hit && level === 2);
      assert.equal(outcome === "nothing", standing.length === 0 && !contradicted);
    }
  }), { numRuns: 1_500, seed: 30 });
  // Every outcome really came up, so no branch above is empty.
  assert.deepEqual(Object.keys(seen).sort(), ["conflict", "finalized", "nothing", "provisional", "rolled-back", "unconfirmed", "unknown"]);
});

test("a finalized trade survives a notice against it, but is no longer called final", () => {
  for (const notice of [rollback(5), removed(1)]) {
    const view = build([trade(1, 550), notice]);
    assert.deepEqual([labels(view), view.markers[0]!.evidence], [["buy, outcome unknown"], "unknown"]);
    assert.deepEqual(view.trades, { complete: false, labels: ["unknown"], observedAt: NOW });
    // Evidence that arrives after the notice counts in full.
    assert.deepEqual(labels(build([trade(1, 550), notice, trade(1, 550)])), ["buy"]);
    const moved = build([trade(1, 550), notice, trade(1, 580, { commitment: "confirmed" })]);
    assert.deepEqual(moved.markers.map(({ time, evidence }) => [time - T0, evidence]), [[580, "provisional"]]);
  }
  assert.deepEqual(labels(build([trade(1, 550), rollback(2_100)])), ["buy"], "the notice is about later slots only");
});

test("another mint, network or wallet gives no marker and no report", () => {
  const elsewhere = [
    trade(1, 10, { mint: "OTHER" }), graduated(2, 10, { mint: "OTHER" }), trade(3, 10, { network: "localnet" }),
    trade(4, 10, { network: "mainnet-beta" }), graduated(5, 10, { network: "mainnet-beta" }), trade(6, 10, { trader: "STRANGER" }),
    trade(7, 10, { mint: "OTHER", commitment: "processed" }), trade(8, 10, { trader: "STRANGER", commitment: "processed" }),
    // The amount of another token is not this chart's business, so a wrong one does not matter.
    trade(9, 10, { mint: "OTHER", baseSize: 0n }),
  ];
  const view = build(elsewhere);
  assert.deepEqual([view.markers, view.withheld, view.trades.complete, view.graduation.complete], [[], [], true, true]);
  assert.equal(build([...elsewhere, trade(10, 10)]).markers.length, 1);
});

test("a stronger commitment wins and a weaker late copy moves nothing", () => {
  const final = trade(1, 60);
  const old = trade(1, 5, { commitment: "confirmed", outcome: "sell", baseSize: 9n });
  for (const events of [[final, old], [old, final]]) {
    const { markers, withheld } = build(events);
    assert.deepEqual(markers.map(({ kind, slot, evidence }) => [kind, slot, evidence]), [["buy", 1_120, "finalized"]]);
    assert.deepEqual(withheld, []);
  }
});

test("equal copies that disagree withhold the trade until a finalized copy settles it", () => {
  const confirmed = (more: Partial<TradeMarkerEvent>): TradeMarkerEvent => trade(1, 550, { commitment: "confirmed", ...more });
  const differences: Partial<TradeMarkerEvent>[] = [
    { outcome: "sell" }, { baseSize: 2n }, { slot: 2_101 }, { blockTime: T0 + 551 }, { signature: "sigX" }, { mint: "OTHER" },
    { trader: "STRANGER" }, { outcome: "failed" },
  ];
  for (const difference of differences) {
    for (const events of [[confirmed({}), confirmed(difference)], [confirmed(difference), confirmed({})]]) {
      const view = build(events);
      assert.deepEqual([view.markers, reasons(view)], [[], ["trade conflict"]], Object.keys(difference)[0]);
      assert.deepEqual(view.trades, { complete: false, labels: ["partial"], observedAt: NOW });
      assert.deepEqual(labels(build([...events, trade(1, 550)])), ["buy"]);
    }
  }
  assert.deepEqual(reasons(build([confirmed({ disputed: true })])), ["trade conflict"]);
  assert.deepEqual(labels(build([confirmed({ disputed: false })])), ["buy, not final yet"]);
});

test("a copy of the same block fills what the strongest copy leaves open", () => {
  const open = trade(1, 550, { blockTime: null, baseSize: null, outcome: "unknown-side", mint: null, trader: null });
  const full = trade(1, 550, { commitment: "confirmed", baseSize: 5n });
  for (const events of [[open, full], [full, open]]) {
    const [marker, ...others] = build(events).markers;
    assert.deepEqual(others, []);
    assert.ok(marker?.kind === "buy");
    assert.deepEqual([marker.time - T0, marker.amount, marker.evidence], [550, 5n, "finalized"]);
  }
  // The other copy is from another block, so it proves nothing about this one.
  const elsewhere = { ...full, slot: 2_099 };
  assert.deepEqual(reasons(build([open, elsewhere])), ["trade unknown-mint"]);
});

test("a failed transaction is no trade and nothing unknown", () => {
  const view = build([trade(1, 10, { outcome: "failed", baseSize: null, blockTime: null })]);
  assert.deepEqual([view.markers, view.withheld, view.trades.complete], [[], [], true]);
  // The confirmed copy was from a block that did not last. On the final chain the transaction failed.
  assert.deepEqual(build([trade(1, 550, { commitment: "confirmed" }), trade(1, 551, { outcome: "failed" })]).markers, []);
});

test("a source that is unknown, partial or stale is labelled so and never complete", () => {
  const cases: [MarkerSourceReading | null | undefined, string[]][] = [
    [undefined, ["unknown"]],
    [null, ["unknown"]],
    [{ coverage: "unknown", observedAt: NOW }, ["unknown"]],
    [{ coverage: "complete", observedAt: null }, ["unknown"]],
    [{ coverage: "complete", observedAt: NOW + 61 }, ["unknown"]],
    [{ coverage: "partial", observedAt: NOW }, ["partial"]],
    [{ coverage: "complete", observedAt: NOW - 61 }, ["stale"]],
    [{ coverage: "partial", observedAt: NOW - 61 }, ["partial", "stale"]],
    [{ coverage: "unknown", observedAt: NOW - 61 }, ["stale", "unknown"]],
    [{ coverage: "partial", observedAt: null }, ["partial", "unknown"]],
  ];
  for (const [reading, expected] of cases) {
    for (const events of [[], [trade(1, 10), graduated(2, 20)]]) {
      const view = build(events, { trades: reading, graduations: reading });
      const status = { complete: false, labels: expected, observedAt: reading?.observedAt ?? null };
      assert.deepEqual([view.trades, view.graduation], [status, status], JSON.stringify(reading));
      // What is final stays final, however old the reading is.
      assert.deepEqual(labels(view), events.length === 0 ? [] : ["buy", "graduation"]);
    }
  }
  for (const observedAt of [NOW - 60, NOW, NOW + 60]) {
    assert.equal(build([], { trades: { coverage: "complete", observedAt } }).trades.complete, true);
  }
  const mixed = build([], { trades: null });
  assert.deepEqual([mixed.trades.complete, mixed.graduation.complete], [false, true], "each source has its own status");
});

test("an event that is not final says so in its evidence and label", () => {
  const events = [trade(1, 540, { commitment: "confirmed" }), graduated(2, 545, { commitment: "confirmed" })];
  const seen = (more: Partial<TradeGraduationMarkerInput>): unknown[] => {
    const view = build(events, more);
    assert.deepEqual(new Set(view.markers.map(({ evidence }) => evidence)).size, 1);
    return [view.markers[0]!.evidence, ...labels(view), view.trades.labels.join(), view.graduation.labels.join()];
  };
  assert.deepEqual(seen({}), ["provisional", "buy, not final yet", "graduation, not final yet", "", ""]);
  // Both sources are fresh, but nobody saw the events become final.
  const late = { coverage: "complete", observedAt: NOW + 6 } as const;
  assert.deepEqual(seen({ asOf: NOW + 6, trades: late, graduations: late }),
    ["stale", "buy, stale: not seen final", "graduation, stale: not seen final", "stale", "stale"]);
  const old = { coverage: "complete", observedAt: NOW - 61 } as const;
  assert.deepEqual(seen({ trades: old, graduations: old }),
    ["stale", "buy, stale: not seen final", "graduation, stale: not seen final", "stale", "stale"]);
  assert.deepEqual(seen({ trades: null, graduations: null }),
    ["unknown", "buy, outcome unknown", "graduation, outcome unknown", "unknown", "unknown"]);
});

test("an event with an open question is withheld with its reason and makes the source partial", () => {
  const cases: [MarkerEvent, string][] = [
    [trade(1, 590, { commitment: "processed" }), "trade unconfirmed"],
    [trade(1, 590, { mint: null }), "trade unknown-mint"],
    [trade(1, 590, { mint: undefined }), "trade unknown-mint"],
    [trade(1, 590, { trader: null }), "trade unknown-trader"],
    [trade(1, 590, { outcome: "unknown-side" }), "trade unknown-side"],
    [trade(1, 590, { blockTime: null }), "trade unknown-time"],
    [trade(1, 661), "trade unknown-time"],
    [graduated(1, 590, { commitment: "processed" }), "graduation unconfirmed"],
    [graduated(1, 590, { mint: undefined }), "graduation unknown-mint"],
    [graduated(1, 590, { blockTime: undefined }), "graduation unknown-time"],
    [graduated(1, 661), "graduation unknown-time"],
    [graduated(1, 590, { verified: false }), "graduation unverified"],
  ];
  for (const [event, reason] of cases) {
    const view = build([event]);
    assert.deepEqual([view.markers, reasons(view)], [[], [reason]]);
    const [affected, other] = event.type === "trade" ? [view.trades, view.graduation] : [view.graduation, view.trades];
    assert.deepEqual([affected.complete, affected.labels, other.complete], [false, ["partial"], true], reason);
  }
  // Two processed copies on two forks are still only unconfirmed.
  const processed = { commitment: "processed" } as const;
  assert.deepEqual(reasons(build([trade(1, 590, processed), trade(1, 591, processed)])), ["trade unconfirmed"]);
  assert.equal(build([trade(1, 660)]).markers.length, 1, "a block time a little ahead of the clock is normal");
});

test("an unknown amount is null and named, never zero", () => {
  for (const baseSize of [null, undefined]) {
    const [marker] = build([trade(1, 10, { baseSize })]).markers;
    assert.ok(marker?.kind === "buy");
    assert.deepEqual([marker.amount, marker.label], [null, "buy, amount unknown"]);
  }
  const stale = build([trade(1, 10, { baseSize: null, commitment: "confirmed" })]);
  assert.deepEqual(labels(stale), ["buy, stale: not seen final, amount unknown"]);
});

test("one graduation that two programs report is one marker", () => {
  const curve = graduated(1, 50, { id: "sig1:pumpfun:graduation:0", pool: null });
  for (const events of [[curve, graduated(1, 50)], [graduated(1, 50), curve]]) {
    const { markers } = build(events);
    assert.deepEqual(markers.map((marker) => [marker.id, marker.kind === "graduation" && marker.pool]), [["sig1:pumpfun:graduation:0", "POOL"]]);
  }
});

test("only one verified transaction can be the graduation", () => {
  const rival = graduated(2, 580, { pool: "RIVAL" });
  const view = build([graduated(1, 550), rival]);
  assert.deepEqual([view.markers, reasons(view)], [[], ["graduation conflict", "graduation conflict"]]);
  assert.deepEqual(view.graduation.labels, ["partial"]);
  // A finalized report beats a confirmed one, and nothing of the weaker one leaks into it.
  const final = build([graduated(1, 550, { pool: null }), { ...rival, slot: 2_100, commitment: "confirmed" }]);
  assert.deepEqual(final.markers.map((marker) => [marker.signature, marker.kind === "graduation" && marker.pool]), [["sig1", null]]);
  assert.deepEqual(final.withheld, []);
});

test("a pool that anyone could create never passes for the graduation", () => {
  const pool = graduated(1, 10, { verified: false, pool: "ANY" });
  const alone = build([pool]);
  assert.deepEqual([alone.markers, alone.graduation.complete], [[], false]);
  const both = build([pool, graduated(2, 20)]);
  assert.deepEqual(both.markers.map((marker) => marker.kind === "graduation" && marker.pool), ["POOL"]);
  assert.deepEqual([both.withheld, both.graduation.complete], [[], true], "the real one is known, so the other leaves no doubt");
});

test("the viewer's trades cannot pass for public markers", () => {
  const { markers } = build([trade(1, 10), graduated(2, 20), trade(3, 200)]);
  // @ts-expect-error A trade of the viewer is no public Marker, so a token page refuses the list.
  const mixed: Marker[] = [...markers];
  assert.equal(mixed.length, 3);
  const open: Marker[] = markers.filter((marker) => marker.audience === "public");
  assert.deepEqual(open.map(({ kind }) => kind), ["graduation"]);
  // The window filter of the chart takes the new markers too, and keeps what they are.
  const visible = markersInWindow(markers, T0 + 20, T0 + 200);
  assert.deepEqual(visible.map(({ kind, evidence }) => [kind, evidence]), [["graduation", "finalized"], ["buy", "finalized"]]);
});

test("a viewer without a wallet sees the graduation and no claim about trades", () => {
  const view = build([trade(1, 10), trade(2, 10, { trader: null }), graduated(3, 20)], { wallet: null });
  assert.deepEqual([labels(view), view.withheld], [["graduation"], []]);
  assert.deepEqual(view.trades, { complete: false, labels: ["unknown"], observedAt: null });
});

test("malformed input is refused by name", () => {
  const refuse = (events: unknown, message: RegExp, more: Record<string, unknown> = {}): void => {
    assert.throws(() => build(bad(events), bad(more)), (error: unknown) => {
      assert.ok(error instanceof RangeError || error instanceof TypeError);
      assert.match(error.message, message);
      return true;
    });
  };
  for (const network of ["mainnet-beta", "", undefined]) refuse([], /for devnet, localnet or synthetic events/, { network });
  for (const mint of ["", undefined, 5, "M".repeat(257)]) refuse([], /chart mint must be a string/, { mint });
  refuse([], /viewer wallet must be a string/, { wallet: "" });
  refuse([], /unsupported candle interval/, { interval: "2m" });
  for (const asOf of [Number.NaN, -1, 1.5]) refuse([], /asOf must be a nonnegative safe integer/, { asOf });
  refuse([], /maxAgeSeconds must be/, { maxAgeSeconds: Infinity });
  refuse([], /candles must be an array/, { candles: null });
  refuse([], /candle 1 must be an object/, { candles: Object.assign([{ time: 0 }], { length: 4_000_000_000 }) });
  refuse([], /strictly increasing/, { candles: [{ time: T0 }, { time: T0 }] });
  refuse([], /does not start on the chart's interval/, { candles: [{ time: T0 + 30 }] });
  refuse([], /trades reading coverage must be/, { trades: { coverage: "full", observedAt: NOW } });
  refuse([], /graduations reading observedAt must be/, { graduations: { coverage: "complete", observedAt: -1 } });
  refuse({}, /marker events must be an array/);
  refuse(Object.assign([], { length: MAX_MARKER_EVENTS + 1 }), /marker events must hold at most 100000 entries/);
  refuse(Object.assign([], { length: 2 }), /marker event 1 must be an object/);
  refuse([{ ...trade(1, 1), type: "swap" }], /marker event 0 has an unknown type/);
  refuse([{ ...trade(1, 1), network: undefined }], /marker event 0 network must be a string/);
  refuse([{ ...trade(1, 1), id: "" }], /marker event 0 id must be a string/);
  refuse([{ ...trade(1, 1), signature: undefined }], /marker event 0 signature must be a string/);
  refuse([{ ...trade(1, 1), slot: 1.5 }], /marker event 0 slot must be/);
  refuse([{ ...trade(1, 1), commitment: "final" }], /unknown commitment/);
  refuse([{ ...trade(1, 1), outcome: "hold" }], /marker event 0 outcome must be/);
  refuse([{ ...trade(1, 1), disputed: "no" }], /marker event 0 disputed must be a boolean/);
  for (const blockTime of [-1, T0 + 0.5, String(T0)]) refuse([trade(1, 1, bad({ blockTime }))], /marker event 0 block time must be/);
  for (const baseSize of [0n, -1n, 2n ** 64n, 5]) refuse([trade(1, 1, bad({ baseSize }))], /base size must be a bigint from 1/);
  refuse([graduated(1, 1, bad({ verified: undefined }))], /marker event 0 verified must be a boolean/);
  refuse([trade(1, 1), rollback(-1)], /marker event 1 slot must be/);
  refuse([{ type: "removed", network: "devnet" }], /marker event 0 id must be a string/);
  assert.equal(build([trade(1, 1, { baseSize: 2n ** 64n - 1n })]).markers.length, 1);
});

test("hostile objects cannot change what was checked", () => {
  const reads: Record<string, number> = {};
  const counted = new Proxy(trade(1, 10), {
    get(target, key) {
      const name = String(key);
      reads[name] = (reads[name] ?? 0) + 1;
      // A second read would answer something else.
      return reads[name] === 1 ? Reflect.get(target, key) as unknown : "changed";
    },
  });
  const events = [counted, trade(2, 20)];
  events[Symbol.iterator] = () => { throw new Error("the iterator must not be used"); };
  assert.deepEqual(labels(build(events)), ["buy", "buy"]);
  assert.deepEqual(Object.values(reads).filter((count) => count !== 1), []);

  const names = ["__proto__", "constructor", "toString"];
  const view = build([...names.map((id, at) => trade(at, at, { id })), { type: "removed", network: "devnet", id: "hasOwnProperty" }]);
  assert.deepEqual(view.markers.map(({ id }) => id), names);
  const gone = build([trade(1, 590, { id: "__proto__", commitment: "confirmed" }), { type: "removed", network: "devnet", id: "__proto__" }]);
  assert.deepEqual(gone.markers, []);
});

test("the input stays as it was and the result is frozen", () => {
  const events = Object.freeze([trade(2, 20), trade(1, 10), graduated(3, 30), rollback(5_000)].map((event) => Object.freeze(event)));
  const candles = Object.freeze([Object.freeze({ time: T0 })]);
  const view = build(events, { candles });
  assert.deepEqual(build(events, { candles }), view, "the same events give the same markers after a restart");
  for (const part of [view, view.markers, ...view.markers, view.withheld, view.trades, view.trades.labels, view.graduation]) {
    assert.ok(Object.isFrozen(part));
  }
});
