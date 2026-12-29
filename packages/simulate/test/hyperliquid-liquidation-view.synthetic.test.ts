import assert from "node:assert/strict";
import { test } from "node:test";
import * as liquidationModule from "../src/hyperliquid-liquidation-view.js";
import {
  hyperliquidLiquidationView, type HyperliquidLiquidationInput, type HyperliquidMarkReading,
} from "../src/hyperliquid-liquidation-view.js";

// Synthetic values in the shape of the public info endpoint. No test here opens any connection.
const NOW = 1_800_000_000_000;
const SNAPSHOT = NOW - 400;
const ARRIVED = NOW - 50;
const MAX_AGE = 10_000;
const AHEAD = 2_000;

/** One `assetPositions[n].position` with every field that the venue sends. */
const position = (more: object = {}) => ({
  coin: "ETH", szi: "0.0335", entryPx: "2986.3", liquidationPx: "2866.26936529",
  leverage: { type: "isolated", value: 20, rawUsd: "-95.059824" },
  positionValue: "100.51675", unrealizedPnl: "0.4757", returnOnEquity: "0.0951", marginUsed: "5.456926", maxLeverage: 50,
  cumFunding: { allTime: "514.085417", sinceOpen: "0.0", sinceChange: "0.0" },
  ...more,
});
const observed = (price: string, more: object = {}) =>
  ({ state: "observed", coin: "ETH", price, receivedAtMs: ARRIVED, ...more }) as HyperliquidMarkReading;
const MARK = observed("3000.5");

/** The view of `position(more)`, which goes through JSON as the venue's answer does. */
const view = (more: object = {}, mark: HyperliquidMarkReading | null = MARK, rest: Partial<HyperliquidLiquidationInput> = {}) =>
  hyperliquidLiquidationView({
    position: JSON.parse(JSON.stringify(position(more))) as unknown, snapshotTimeMs: SNAPSHOT, mark, nowMs: NOW, ...rest,
  });
/** A refusal names the field and repeats nothing from the input. */
const refusal = (detail: string) => ({ name: "Error", message: "Hyperliquid liquidation view refused: " + detail });

const LIQUIDATION = { state: "observed", price: "2866.26936529", venueTimeMs: SNAPSHOT };
const MARKED = { state: "observed", price: "3000.5", receivedAtMs: ARRIVED };
const NOT_PROVIDED = { state: "unknown", reason: "not-provided" };
const UNKNOWN = { state: "unknown" };

/** Everything that is not a plain decimal string, though several convert to a number. */
const NOT_DECIMAL = [
  2866, 0, true, [], ["1.0"], {}, "", " ", "1e5", "+1.0", " 1.0", "1.0 ", "1.0\n", "1.", ".5", ".", "01.0", "1,000.0",
  "1_000", "0x10", "1.0.0", "NaN", "Infinity", "\u0661.0", "null", "--1.0", "1".repeat(41), "0." + "1".repeat(39),
];

test("a long shows the venue's liquidation price and the room below the mark", () => {
  assert.deepEqual(view(), {
    coin: "ETH", side: "long", marginMode: "isolated", liquidationPrice: LIQUIDATION, markPrice: MARKED,
    distance: { state: "observed", amount: "134.23063471", percentOfMark: "4.47" },
  });
});

test("a short shows the room above the mark", () => {
  const short = view(
    { coin: "BTC", szi: "-0.01", liquidationPx: "51234.5", leverage: { type: "cross", value: 10 } },
    observed("48358.0", { coin: "BTC" }),
  );
  assert.deepEqual(short, {
    coin: "BTC", side: "short", marginMode: "cross",
    liquidationPrice: { state: "observed", price: "51234.5", venueTimeMs: SNAPSHOT },
    markPrice: { state: "observed", price: "48358.0", receivedAtMs: ARRIVED },
    // 5.948... percent: rounding to the nearest would overstate it.
    distance: { state: "observed", amount: "2876.5", percentOfMark: "5.94" },
  });
  // The venue lists prices far above the mark for shorts with spare margin.
  assert.deepEqual(view({ szi: "-1.0", liquidationPx: "9001.5" }).distance, { state: "observed", amount: "6001", percentOfMark: "200" });
});

test("an absent liquidation price is unknown and is never estimated", () => {
  const unknown = { coin: "ETH", side: "long", marginMode: "isolated", liquidationPrice: NOT_PROVIDED, markPrice: MARKED, distance: UNKNOWN };
  // JSON drops the undefined field, so the second case is a missing key.
  for (const liquidationPx of [null, undefined, "0.0", "0"]) assert.deepEqual(view({ liquidationPx }), unknown, String(liquidationPx));
  assert.equal("liquidationPx" in (JSON.parse(JSON.stringify(position({ liquidationPx: undefined }))) as object), false);

  // Size, entry, margin and leverage are all there. No value of them may turn into a price.
  for (const more of [
    { szi: "250.0" }, { entryPx: "1.0" }, { marginUsed: "0.0" }, { marginUsed: "999999.0" }, { unrealizedPnl: "-5.4" },
    { maxLeverage: 3 }, { leverage: { type: "isolated", value: 50, rawUsd: "-99.9" } },
  ]) assert.deepEqual(view({ liquidationPx: null, ...more }), unknown, JSON.stringify(more));
  assert.deepEqual(view({ liquidationPx: null, szi: "-2.0" }), { ...unknown, side: "short" });
});

test("a missing mark leaves the distance unknown but not the liquidation price itself", () => {
  const without = (reason: string) => ({
    coin: "ETH", side: "long", marginMode: "isolated", liquidationPrice: LIQUIDATION, markPrice: { state: "unknown", reason }, distance: UNKNOWN,
  });
  assert.deepEqual(view({}, null), without("missing"));
  assert.deepEqual(view({}, undefined, { mark: undefined as never }), without("missing"));
  for (const zero of ["0.0", "0"]) assert.deepEqual(view({}, observed(zero)), without("missing"));
  for (const reason of ["stale", "clock-skew", "missing", "delisted", "not-listed"] as const) {
    // A reader that leaves the last price on an unknown mark does not bring it back.
    const mark = { state: "unknown", coin: "ETH", reason, price: "3000.5", receivedAtMs: ARRIVED } as HyperliquidMarkReading;
    assert.deepEqual(view({}, mark), without(reason));
  }
  // The position alone holds enough to derive a mark, but that would be an older one.
  assert.deepEqual(view({ liquidationPx: null }, null), { ...without("missing"), liquidationPrice: NOT_PROVIDED });
});

test("at or past the liquidation price there is no distance left", () => {
  const REACHED = { state: "reached" };
  const cases = [
    ["0.5", "100.0", "100.0"], ["0.5", "100", "100.000"], ["0.5", "100.0", "99.9999999999"], ["0.5", "100.0", "0.0001"],
    ["-0.5", "100.0", "100.0"], ["-0.5", "100.000", "100"], ["-0.5", "100.0", "100.0000000001"], ["-0.5", "100.0", "9999.0"],
  ] as const;
  for (const [szi, liquidationPx, price] of cases) {
    const reached = view({ szi, liquidationPx }, observed(price));
    assert.deepEqual(reached.distance, REACHED, szi + " at " + price);
    // Both prices stay visible, so a user can check the state.
    assert.deepEqual([reached.liquidationPrice, reached.markPrice], [
      { state: "observed", price: liquidationPx, venueTimeMs: SNAPSHOT }, { state: "observed", price, receivedAtMs: ARRIVED },
    ]);
  }
});

test("the distance is exact where floats are not", () => {
  // As floats, the two prices of the first pair are equal.
  assert.equal(Number("100000000.0000000002"), Number("100000000.0000000001"));
  assert.deepEqual(view({ liquidationPx: "100000000.0000000001" }, observed("100000000.0000000002")).distance,
    { state: "observed", amount: "0.0000000001", percentOfMark: "0" });
  assert.notEqual(0.3 - 0.1, 0.2);
  assert.deepEqual(view({ liquidationPx: "0.1" }, observed("0.3")).distance, { state: "observed", amount: "0.2", percentOfMark: "66.66" });
  // The longest accepted text still works, 40 characters.
  const longest = "0." + "0".repeat(37) + "1";
  assert.equal(longest.length, 40);
  assert.deepEqual(view({ liquidationPx: longest }, observed("1")).distance,
    { state: "observed", amount: "0." + "9".repeat(38), percentOfMark: "99.99" });
});

test("amount and percent agree with integer arithmetic over a price grid", () => {
  const text = (units: bigint, places: number): string => {
    const digits = units.toString().padStart(places + 1, "0");
    return places === 0 ? digits : digits.slice(0, -places) + "." + digits.slice(-places);
  };
  /** Reads back a plain decimal as units of 10^-10. It fails on a sign, an exponent or a trailing zero. */
  const units = (value: string): bigint => {
    const match = /^(0|[1-9][0-9]*)(?:\.([0-9]*[1-9]))?$/.exec(value);
    assert.ok(match, value);
    return BigInt(match[1]! + (match[2] ?? "").padEnd(10, "0"));
  };
  const grid = [1n, 2n, 3n, 7n, 10n, 99n, 100n, 101n, 9_999n, 10_000n, 48_358n, 483_580_001n, 123_456_789_012n];
  const seen = { observed: 0, reached: 0 };
  for (const markPlaces of [0, 4, 10]) for (const liquidationPlaces of [0, 3, 10]) for (const m of grid) for (const l of grid) {
    const mark = m * 10n ** BigInt(10 - markPlaces), liquidation = l * 10n ** BigInt(10 - liquidationPlaces);
    for (const [szi, room] of [["1.0", mark - liquidation], ["-1.0", liquidation - mark]] as const) {
      const { distance } = view({ szi, liquidationPx: text(l, liquidationPlaces) }, observed(text(m, markPlaces)));
      const at = [szi, text(l, liquidationPlaces), text(m, markPlaces)].join(" ");
      assert.equal(distance.state, room > 0n ? "observed" : "reached", at);
      if (distance.state === "observed") {
        assert.equal(units(distance.amount), room, at);
        // Hundredths of a percent, at most the true share and less than one step below it.
        const share = units(distance.percentOfMark) / 10n ** 8n;
        assert.ok(share * mark <= room * 10_000n && (share + 1n) * mark > room * 10_000n, at);
        seen.observed += 1;
      } else seen.reached += 1;
    }
  }
  // Every pair is seen from both sides. At most one of them has room.
  assert.equal(seen.observed + seen.reached, 2 * 9 * grid.length ** 2);
  assert.ok(seen.reached > seen.observed && seen.observed > 1_000, JSON.stringify(seen));
});

test("an old reading is unknown at once, and so is one from the future", () => {
  const cases = [
    [NOW - MAX_AGE, undefined], [NOW - MAX_AGE - 1, "stale"], [1, "stale"],
    [NOW + AHEAD, undefined], [NOW + AHEAD + 1, "clock-skew"], [Number.MAX_SAFE_INTEGER, "clock-skew"],
  ] as const;
  for (const [atMs, reason] of cases) {
    const oldSnapshot = view({}, MARK, { snapshotTimeMs: atMs });
    assert.deepEqual(oldSnapshot.liquidationPrice, reason ? { state: "unknown", reason } : { ...LIQUIDATION, venueTimeMs: atMs });
    assert.deepEqual(oldSnapshot.markPrice, MARKED);
    const oldMark = view({}, observed("3000.5", { receivedAtMs: atMs }));
    assert.deepEqual(oldMark.markPrice, reason ? { state: "unknown", reason } : { ...MARKED, receivedAtMs: atMs });
    assert.deepEqual(oldMark.liquidationPrice, LIQUIDATION);
    for (const { distance } of [oldSnapshot, oldMark]) assert.equal(distance.state, reason ? "unknown" : "observed", String(atMs));
  }
  // An old answer does not show that the venue sends no price now.
  assert.deepEqual(view({ liquidationPx: null }, MARK, { snapshotTimeMs: NOW - MAX_AGE - 1 }).liquidationPrice, { state: "unknown", reason: "stale" });
});

test("malformed venue data is refused and not repeated", () => {
  for (const bad of NOT_DECIMAL) {
    const label = JSON.stringify(bad);
    assert.throws(() => view({ liquidationPx: bad }), refusal("liquidation price"), label);
    assert.throws(() => view({ szi: bad }), refusal("position size"), label);
    assert.throws(() => view({}, observed(bad as string)), refusal("mark price"), label);
  }
  // Only a size has a sign. A negative price is not a price.
  assert.throws(() => view({ liquidationPx: "-1.0" }), refusal("liquidation price"));
  assert.throws(() => view({}, observed("-1.0")), refusal("mark price"));
  assert.throws(() => view({ szi: undefined }), refusal("position size"));
  for (const szi of ["0.0", "-0.0", "0"]) assert.throws(() => view({ szi }), refusal("position size is zero"), szi);
  // An old answer gets no pass either.
  assert.throws(() => view({ liquidationPx: "1e5" }, MARK, { snapshotTimeMs: 1 }), refusal("liquidation price"));

  for (const bad of [null, undefined, "ETH", 1, [], [position()]]) {
    assert.throws(() => view({}, MARK, { position: bad }), refusal("position"), JSON.stringify(bad));
    assert.throws(() => view({ leverage: bad }), refusal("position leverage"), JSON.stringify(bad));
  }
  for (const type of [undefined, null, "", "Cross", "portfolio", 1]) {
    assert.throws(() => view({ leverage: { type, value: 5 } }), refusal("margin mode"), String(type));
  }
  for (const coin of [undefined, null, 7, "", " ETH", "PURR/USDC", "@107", "#10", "dex:ETH"]) {
    assert.throws(() => view({ coin }), refusal("not a perpetual coin name"), String(coin));
  }
});

test("a mark for another coin or in no known form is not accepted", () => {
  for (const coin of ["BTC", "eth", "ETH ", "", undefined]) {
    assert.throws(() => view({}, observed("3000.5", { coin })), refusal("the mark is for another coin"), String(coin));
    const unknown = { state: "unknown", coin, reason: "stale" } as HyperliquidMarkReading;
    assert.throws(() => view({}, unknown), refusal("the mark is for another coin"), String(coin));
  }
  for (const state of [undefined, null, "", "Observed", "ok"]) {
    assert.throws(() => view({}, observed("3000.5", { state })), refusal("mark state"), String(state));
  }
});

test("a time that is not whole positive milliseconds is refused", () => {
  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, String(NOW), null, undefined]) {
    assert.throws(() => view({}, MARK, { nowMs: bad as number }), refusal("current time"), String(bad));
    assert.throws(() => view({}, MARK, { snapshotTimeMs: bad as number }), refusal("snapshot time"), String(bad));
    assert.throws(() => view({}, observed("3000.5", { receivedAtMs: bad })), refusal("mark arrival time"), String(bad));
  }
});

test("the module offers one pure function and nothing that acts", () => {
  // There is no call for an order, a close or a leverage change.
  assert.deepEqual(Object.keys(liquidationModule), ["hyperliquidLiquidationView"]);
  const leverage = Object.freeze({ type: "cross", value: 3 });
  const input = Object.freeze({ position: Object.freeze(position({ leverage })), snapshotTimeMs: SNAPSHOT, mark: Object.freeze(MARK), nowMs: NOW });
  const before = JSON.stringify(input);
  const first = hyperliquidLiquidationView(input);
  assert.deepEqual(hyperliquidLiquidationView(input), first);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(Object.keys(first).sort(), ["coin", "distance", "liquidationPrice", "marginMode", "markPrice", "side"]);
  // Plain JSON data: no function, bigint or undefined.
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first);
});
