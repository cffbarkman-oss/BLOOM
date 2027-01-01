import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import fc from "fast-check";
import { assertCandles, buildCandles, markersInWindow, MAX_MARKER_EVENTS, type Trade } from "../src/index.js";
import {
  marketplaceFillMarkers, type MarketplaceFillMarkerInput, type MarketplaceFillMarkers, type MarketplaceTapeLabel,
  type RecordedMarketplaceFill,
} from "../src/marketplace-fill-markers.js";

// Synthetic fills only. No test opens a connection or reads a real clock.
const T0 = 1_800_000_000;
/** Above 2^53, where a float loses the last unit. */
const HUGE = 9_007_199_254_740_993n;

/** A confirmed buy of 10 for 20, `at` seconds after T0. The slot follows from it. */
function fill(n: number, at: number, more: Partial<RecordedMarketplaceFill> = {}): RecordedMarketplaceFill {
  return {
    id: "sig" + n + ":pumpswap:trade:0", signature: "sig" + n, slot: 1_000 + at * 2, blockTime: T0 + at, mint: "MINT", pool: "POOL",
    side: "buy", status: "confirmed", baseSize: 10n, quoteSize: 20n, quoteMint: "SOL", price: 2, disputed: false, layout: null,
    simulated: false, ...more,
  };
}
type Given = Partial<MarketplaceFillMarkerInput> & { readonly label?: MarketplaceTapeLabel };
function place(fills: readonly RecordedMarketplaceFill[], { label = "live", ...more }: Given = {}): MarketplaceFillMarkers {
  const network = more.network ?? "devnet";
  return marketplaceFillMarkers({
    network, market: { mint: "MINT", quoteMint: "SOL" }, interval: "1m", candles: [],
    recorded: { network, freshness: { label }, fills }, ...more,
  });
}
const labels = (view: MarketplaceFillMarkers): string[] => view.markers.map(({ label }) => label);
const reasons = (view: MarketplaceFillMarkers): string[] => view.withheld.map(({ reason }) => reason);
const nothing = (view: MarketplaceFillMarkers): unknown[] => [view.markers, view.withheld, view.unknown];
const bad = <T>(value: unknown): T => value as T;

test("a priced buy and a priced sell become distinct markers at their own prices", () => {
  const view = place([
    fill(1, 5), fill(2, 65, { side: "sell", baseSize: 4n, quoteSize: 2n, price: 0.5, status: "finalized" }),
  ], { candles: [{ time: T0 }] });
  assert.deepEqual(view, {
    network: "devnet", mint: "MINT", interval: "1m", tape: "live", withheld: [], unknown: 0,
    markers: [
      {
        id: "sig1:pumpswap:trade:0", network: "devnet", mint: "MINT", signature: "sig1", slot: 1_010, candleTime: T0, hasCandle: true,
        kind: "buy", time: T0 + 5, price: 2, baseSize: 10n, quoteSize: 20n, status: "confirmed", simulated: false,
        label: "buy, confirmed",
      },
      {
        id: "sig2:pumpswap:trade:0", network: "devnet", mint: "MINT", signature: "sig2", slot: 1_130, candleTime: T0 + 60,
        hasCandle: false, kind: "sell", time: T0 + 65, price: 0.5, baseSize: 4n, quoteSize: 2n, status: "finalized", simulated: false,
        label: "sell, finalized",
      },
    ],
  });
});

test("an unpriced fill is omitted and counted unknown, not drawn at price zero", () => {
  const unpriced: Partial<RecordedMarketplaceFill>[] = [
    { price: null, quoteSize: null, quoteMint: null }, { price: null }, { price: 0 }, { price: -1 }, { price: NaN }, { price: Infinity },
    { price: bad(undefined) }, { quoteSize: null }, { quoteSize: 0n }, { quoteSize: -5n }, { quoteSize: 2n ** 64n }, { baseSize: null },
    { baseSize: 0n }, { baseSize: 2n ** 64n }, { quoteMint: null },
  ];
  for (const [n, more] of unpriced.entries()) {
    const view = place([fill(1, 0), fill(2, 1, more), fill(3, 2, { side: "sell" })]);
    assert.deepEqual(view.markers.map(({ signature, price }) => [signature, price]), [["sig1", 2], ["sig3", 2]], "case " + n);
    assert.deepEqual([view.withheld, view.unknown], [[{ id: "sig2:pumpswap:trade:0", reason: "unknown-price" }], 1], "case " + n);
  }
  // The largest amounts that a token account can hold still have a price.
  assert.equal(place([fill(1, 0, { baseSize: 2n ** 64n - 1n, quoteSize: 1n })]).markers[0]!.price, 2 ** -64);
});

test("a fill for another mint, quote token or pool is omitted without being counted", () => {
  const pooled: Given = { market: { mint: "MINT", quoteMint: "SOL", pool: "POOL" } };
  assert.deepEqual(nothing(place([fill(1, 0, { mint: "OTHER" })])), [[], [], 0]);
  assert.deepEqual(nothing(place([fill(1, 0, { quoteMint: "USDC", price: 150 })])), [[], [], 0]);
  assert.deepEqual(nothing(place([fill(1, 0, { pool: "POOL2" })], pooled)), [[], [], 0]);
  // What else such a fill leaves open does not matter to this chart.
  assert.deepEqual(nothing(place([fill(1, 0, { mint: "OTHER", price: null, side: "unknown", status: "rolled-back" })])), [[], [], 0]);
  // Without a pool, the chart shows all pools of the pair.
  assert.deepEqual(labels(place([fill(1, 0), fill(2, 1, { pool: "POOL2" }), fill(3, 2, { pool: null })])), Array(3).fill("buy, confirmed"));
  assert.deepEqual(labels(place([fill(1, 0), fill(2, 1, { pool: "POOL2" })], pooled)), ["buy, confirmed"]);
});

test("a fill that may be of this market but does not say so is counted unknown", () => {
  const view = place([fill(1, 0, { mint: null }), fill(2, 1, { pool: null })], { market: { mint: "MINT", quoteMint: "SOL", pool: "POOL" } });
  assert.deepEqual([view.markers, reasons(view), view.unknown], [[], ["unknown-mint", "unknown-pool"], 2]);
});

test("unclear facts give no marker, and the first reason is named", () => {
  const unclear: [Partial<RecordedMarketplaceFill>, string][] = [
    [{ side: "unknown" }, "unknown-side"], [{ disputed: true }, "disputed"], [{ layout: "extended-unknown" }, "unknown-layout"],
    [{ layout: bad(undefined) }, "unknown-layout"], [{ blockTime: null }, "unknown-time"], [{ blockTime: 0 }, "unknown-time"],
    [{ blockTime: -60 }, "unknown-time"], [{ blockTime: T0 + 0.5 }, "unknown-time"], [{ blockTime: NaN }, "unknown-time"],
    [{ side: "unknown", price: null, blockTime: null }, "unknown-side"], [{ disputed: true, side: "unknown" }, "disputed"],
    [{ mint: null, disputed: true }, "unknown-mint"], [{ status: "rolled-back", mint: null, price: null }, "rolled-back"],
  ];
  for (const [more, reason] of unclear) {
    const view = place([fill(1, 0, more)]);
    assert.deepEqual([view.markers, reasons(view), view.unknown], [[], [reason], reason === "rolled-back" ? 0 : 1], reason);
  }
});

test("each marker states the status of its own fill, and rolled-back fills have none", () => {
  const view = place([
    fill(1, 0, { status: "processed" }), fill(2, 1), fill(3, 2, { status: "finalized", side: "sell" }), fill(4, 3, { status: "stale" }),
    fill(5, 4, { status: "rolled-back" }), fill(6, 5, { price: null }),
  ]);
  assert.deepEqual(view.markers.map(({ signature, status, label }) => [signature, status, label]), [
    ["sig1", "processed", "buy, processed"], ["sig2", "confirmed", "buy, confirmed"], ["sig3", "finalized", "sell, finalized"],
    ["sig4", "stale", "buy, stale"],
  ]);
  // The rolled-back fill is named, but it is not an unknown.
  assert.deepEqual([reasons(view), view.unknown], [["rolled-back", "unknown-price"], 1]);
});

test("once the tape is stale, only finalized fills keep their status", () => {
  const fills = [fill(1, 0, { status: "processed" }), fill(2, 1, { side: "sell" }), fill(3, 2, { status: "finalized" })];
  for (const label of ["stale", "empty", "unknown"] as const) {
    const view = place(fills, { label });
    assert.deepEqual([view.tape, labels(view)], [label, ["buy, stale", "sell, stale", "buy, finalized"]]);
    assert.deepEqual(view.markers.map(({ status }) => status), ["stale", "stale", "finalized"]);
  }
  // A gap, a rollback or an awaited transaction elsewhere leaves these fills alone. The tape marks the ones it touches.
  for (const label of ["live", "partial", "awaiting", "rolled-back"] as const) {
    const view = place(fills, { label });
    assert.deepEqual([view.tape, labels(view)], [label, ["buy, processed", "sell, confirmed", "buy, finalized"]]);
  }
});

test("made-up trades say so in every label", () => {
  const made = place([fill(1, 0, { simulated: true })]);
  assert.deepEqual([made.markers[0]!.simulated, labels(made)], [true, ["buy, confirmed, simulated"]]);
  // On a synthetic chart nothing is real, whatever a fill says.
  const synthetic = place([fill(1, 0)], { network: "synthetic" });
  assert.deepEqual([synthetic.markers[0]!.simulated, labels(synthetic)], [true, ["buy, confirmed, simulated"]]);
});

test("the height is the exact ratio of the amounts, not the stated price", () => {
  const baseSize = HUGE;
  const quoteSize = HUGE + 2n;
  // Rounding each amount to a float first gives a float that is too high.
  assert.equal(Number(quoteSize) / Number(baseSize), 1.0000000000000004);
  const exact = place([fill(1, 0, { baseSize, quoteSize, price: 7 })]).markers[0]!;
  assert.deepEqual([exact.price, exact.baseSize, exact.quoteSize], [1.0000000000000002, baseSize, quoteSize]);
  assert.equal(place([fill(1, 0, { baseSize: 3n, quoteSize: 1n, price: 0.33 })]).markers[0]!.price, 1 / 3);
});

test("a marker sits in the bucket of its second, inside the candle of the same trades", () => {
  const fills = [0, 59, 60, 179].map((at, n) => fill(n, at, { quoteSize: BigInt(10 + n * 5), side: n % 2 === 0 ? "buy" : "sell" }));
  const trades = fills.map(({ blockTime, baseSize, quoteSize }): Trade =>
    ({ timestamp: blockTime!, price: Number(quoteSize) / Number(baseSize), baseSize: baseSize!, quoteSize: quoteSize! }));
  const candles = buildCandles(trades, "1m");
  assertCandles(candles);
  const { markers } = place(fills, { candles });
  assert.deepEqual(markers.map(({ candleTime, hasCandle }) => [candleTime - T0, hasCandle]), [[0, true], [0, true], [60, true], [120, true]]);
  for (const { candleTime, price } of markers) {
    const candle = candles.find(({ time }) => time === candleTime)!;
    assert.ok(price >= candle.low && price <= candle.high);
  }
  // A candle that is not on the chart is never replaced by its neighbour.
  const { markers: partly } = place(fills, { candles: candles.slice(1, 2) });
  assert.deepEqual(partly.map(({ candleTime, hasCandle }) => [candleTime - T0, hasCandle]), [[0, false], [0, false], [60, true], [120, false]]);
  assert.deepEqual(place(fills, { interval: "1h" }).markers.map(({ candleTime }) => candleTime), Array(4).fill(T0));
  assert.equal(markersInWindow(markers, T0 + 59, T0 + 60).length, 2);
});

test("markers are ordered by time and slot, and ties keep the tape's order", () => {
  const same = { slot: 50, blockTime: T0 + 9 };
  const view = place([fill(4, 30), fill(3, 9, same), fill(1, 9, same), fill(2, 9, { slot: 49 }), fill(5, 1)]);
  assert.deepEqual(view.markers.map(({ signature }) => signature), ["sig5", "sig2", "sig3", "sig1", "sig4"]);
});

test("malformed input is refused instead of drawn", () => {
  const good = fill(1, 0);
  const recorded = { network: "devnet", freshness: { label: "live" }, fills: [good] } as const;
  const refused: [Given, RegExp][] = [
    [{ network: bad("mainnet") }, /chart network must be one of devnet/],
    [{ recorded: { ...recorded, network: "localnet" } }, /another network/],
    [{ recorded: { ...recorded, network: bad("mainnet") } }, /another network/],
    [{ recorded: { ...recorded, freshness: { label: bad("fresh") } } }, /tape label/],
    [{ recorded: { ...recorded, freshness: bad(null) } }, /tape freshness must be an object/],
    [{ recorded: bad(null) }, /recorded fills must be an object/],
    [{ recorded: { ...recorded, fills: bad({ length: 1, 0: good }) } }, /must be an array/],
    [{ recorded: { ...recorded, fills: bad(Object.assign([], { length: MAX_MARKER_EVENTS + 1 })) } }, /at most 100000/],
    [{ recorded: { ...recorded, fills: bad([good, , fill(2, 1)]) } }, /fill 1 must be an object/],
    [{ recorded: { ...recorded, fills: [good, fill(2, 1), { ...good, side: "sell" }] } }, /fill 2 has the id of an earlier fill/],
    [{ market: { mint: "", quoteMint: "SOL" } }, /chart mint/],
    [{ market: { mint: "MINT", quoteMint: bad(undefined) } }, /chart quote mint/],
    [{ interval: bad("2m") }, /unsupported candle interval/],
    [{ candles: [{ time: T0 + 1 }] }, /does not start/],
    [{ candles: [{ time: NaN }] }, /does not start/],
    [{ candles: bad([undefined]) }, /candle must be an object/],
  ];
  for (const [more, message] of refused) assert.throws(() => place([good], more), message);
  assert.throws(() => place([], { interval: bad("2m") }), /unsupported candle interval/);
  const broken: Record<string, unknown>[] = [
    { id: "" }, { id: 7 }, { id: "x".repeat(257) }, { signature: null }, { slot: -1 }, { slot: 1.5 }, { slot: null }, { side: "long" },
    { side: null }, { status: "landed" }, { status: undefined }, { disputed: undefined }, { simulated: "no" }, { mint: 5 }, { price: "2" },
    { baseSize: 10 }, { quoteSize: "20" }, { blockTime: "1800000000" },
  ];
  for (const more of broken) {
    const name = Object.keys(more)[0]!.replace(/[A-Z]/g, (letter) => " " + letter.toLowerCase());
    assert.throws(() => place([fill(9, 9), { ...good, ...more }]), new RegExp("^(Type|Range)Error: fill 1 " + name + " must"));
  }
  // One that names another mint is not read any further.
  assert.deepEqual(nothing(place([{ ...good, mint: "OTHER", slot: -1, price: bad("2") }])), [[], [], 0]);
});

test("hostile objects cannot change what was checked", () => {
  const reads: Record<string, number> = {};
  const lying = new Proxy(fill(1, 0), {
    get(target, key) {
      const name = String(key);
      reads[name] = (reads[name] ?? 0) + 1;
      if (reads[name] > 1) return name === "side" ? "sell" : name === "quoteSize" ? 999n : undefined;
      return Reflect.get(target, key);
    },
  });
  const fills = [lying, fill(2, 1, { id: "__proto__", side: "sell" }), fill(3, 2, { id: "constructor" })];
  Object.defineProperty(fills, Symbol.iterator, { value: () => { throw new Error("the iterator was used"); } });
  Object.defineProperty(fills, "map", { value: () => { throw new Error("the list's own method was used"); } });
  const view = place(fills);
  assert.deepEqual(view.markers.map(({ id, label, price }) => [id, label, price]), [
    ["sig1:pumpswap:trade:0", "buy, confirmed", 2], ["__proto__", "sell, confirmed", 2], ["constructor", "buy, confirmed", 2],
  ]);
  assert.deepEqual(Object.values(reads).filter((count) => count !== 1), []);
  assert.throws(() => place([fill(1, 0, { id: "__proto__" }), fill(2, 1, { id: "__proto__" })]), /fill 1 has the id of an earlier fill/);
});

test("the input stays as it was, and the result is frozen", () => {
  const fills = Object.freeze([fill(2, 5), fill(1, 0), fill(3, 6, { price: null })].map((each) => Object.freeze(each)));
  const view = place(fills);
  assert.deepEqual(view, place(fills));
  for (const part of [view, view.markers, view.withheld, ...view.markers, ...view.withheld]) assert.ok(Object.isFrozen(part));
});

test("the module only imports from its own package and names no network call", () => {
  const source = readFileSync(new URL("../src/marketplace-fill-markers.js", import.meta.url), "utf8");
  const imported = [...source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((match) => match[1]!);
  assert.ok(imported.length >= 3);
  assert.deepEqual(imported.filter((name) => !name.startsWith("./")), []);
  assert.doesNotMatch(source, /\b(?:fetch|WebSocket|XMLHttpRequest|EventSource|require|process)\b/);
});

test("every fill is drawn truthfully, withheld with a reason, or of another market", () => {
  /** Mostly a usable value, and sometimes one of the others. Each defect is rare, so many fills have none. */
  const mostly = <T>(usable: fc.Arbitrary<T>, ...others: T[]): fc.Arbitrary<T> =>
    fc.oneof({ weight: 12, arbitrary: usable }, { weight: 1, arbitrary: fc.constantFrom(...others) });
  const amount = mostly<bigint | null>(fc.bigInt({ min: 1n, max: 2n ** 64n - 1n }), null, 0n, 2n ** 64n);
  const some = fc.record({
    at: fc.integer({ min: 0, max: 400 }), slot: fc.integer({ min: 0, max: 50 }),
    mint: mostly<string | null>(fc.constant("MINT"), "OTHER", null), pool: mostly<string | null>(fc.constant("POOL"), "POOL2", null),
    quoteMint: mostly<string | null>(fc.constant("SOL"), "USDC", null), side: mostly<string>(fc.constantFrom("buy", "sell"), "unknown"),
    status: mostly<string>(fc.constantFrom("processed", "confirmed", "finalized", "stale"), "rolled-back"),
    baseSize: amount, quoteSize: amount, price: mostly<number | null>(fc.constantFrom(1, 2.5), null, 0),
    timed: mostly(fc.constant(true), false), disputed: mostly(fc.constant(false), true),
  });
  let drawn = 0;
  let unknown = 0;
  fc.assert(fc.property(
    fc.array(some, { maxLength: 30, size: "max" }), fc.constantFrom<MarketplaceTapeLabel>("live", "partial", "stale", "awaiting", "rolled-back", "empty", "unknown"),
    fc.boolean(),
    (given, label, pooled) => {
      const fills = given.map(({ at, timed, disputed, ...facts }, n) => fill(n, at, {
        ...facts, disputed, ...(timed ? {} : { blockTime: null }),
      } as Partial<RecordedMarketplaceFill>));
      const view = place(fills, { label, market: { mint: "MINT", quoteMint: "SOL", ...(pooled ? { pool: "POOL" } : {}) } });
      const markers = new Map(view.markers.map((marker) => [marker.id, marker]));
      const withheld = new Map(view.withheld.map(({ id, reason }) => [id, reason]));
      assert.equal(markers.size + withheld.size, view.markers.length + view.withheld.length);
      for (const each of fills) {
        const marker = markers.get(each.id);
        const elsewhere = each.mint === "OTHER" || each.quoteMint === "USDC" || (pooled && each.pool === "POOL2");
        assert.equal(Number(marker !== undefined) + Number(withheld.has(each.id)), elsewhere ? 0 : 1);
        if (marker === undefined) continue;
        drawn += 1;
        const { baseSize, quoteSize } = each;
        assert.ok(marker.price > 0 && baseSize !== null && baseSize > 0n && quoteSize !== null && quoteSize > 0n && each.price !== null);
        assert.ok(Math.abs(marker.price / (Number(quoteSize) / Number(baseSize)) - 1) < 1e-15);
        assert.deepEqual(
          [marker.kind, marker.time, marker.slot, marker.baseSize, marker.quoteSize, each.disputed, each.mint],
          [each.side, each.blockTime, each.slot, baseSize, quoteSize, false, "MINT"],
        );
        const aged = ["stale", "empty", "unknown"].includes(label) && each.status !== "finalized";
        assert.equal(marker.status, aged ? "stale" : each.status);
        assert.equal(marker.label, marker.kind + ", " + marker.status);
      }
      const undone = fills.filter((each) => withheld.has(each.id) && each.status === "rolled-back").length;
      assert.equal(view.unknown, view.withheld.length - undone);
      unknown += view.unknown;
    },
  ), { numRuns: 300, seed: 71 });
  // The run proves something only if it met both outcomes many times over.
  assert.ok(drawn > 500 && unknown > 500, drawn + " drawn, " + unknown + " unknown");
});
