import assert from "node:assert/strict";
import { test } from "node:test";
import { perpRiskNotice, type PerpRiskNotice } from "../src/perp-risk-notice.js";

// Each position is here twice: as the venue's JSON and as `HyperliquidPositionView` of the pnl package.
// All figures are synthetic. Messaging does not depend on that package, so the views are spelled out.
const NOW = Date.UTC(2027, 0, 15, 8, 0, 0, 900);
const READ_AT = NOW - 1_000;
const MAX_AGE = 10_000;
const AHEAD = 2_000;

type Json = Record<string, unknown>;

/** An isolated long. */
const RAW_LONG: Json = {
  coin: "ETH", szi: "0.0335", leverage: { type: "isolated", value: 20, rawUsd: "-95.059824" }, entryPx: "2986.3",
  positionValue: "100.51675", unrealizedPnl: "0.4757", returnOnEquity: "0.0951", liquidationPx: "2866.26936529",
  marginUsed: "5.456926", maxLeverage: 25, cumFunding: { allTime: "514.085417", sinceOpen: "0.0", sinceChange: "0.0" },
};
const LONG_VIEW: Json = {
  coin: "ETH", side: "long", size: "0.0335", entry: { status: "observed", value: "2986.3" },
  mark: { status: "observed", value: "3000.5", receivedAtMs: NOW }, margin: { status: "observed", value: "5.456926" },
  marginMode: "isolated", unrealizedPnl: { status: "observed", value: "0.4757" },
};
/** A cross short. */
const RAW_SHORT: Json = {
  ...RAW_LONG, coin: "DOGE", szi: "-1500.0", leverage: { type: "cross", value: 5 }, entryPx: "0.1435",
  positionValue: "202.5", liquidationPx: "0.1666", marginUsed: "40.5",
};
const SHORT_VIEW: Json = {
  ...LONG_VIEW, coin: "DOGE", side: "short", size: "1500.0", entry: { status: "observed", value: "0.1435" },
  mark: { status: "unknown", reason: "stale" }, margin: { status: "observed", value: "40.5" }, marginMode: "cross",
};
/** The views with the venue's liquidation price beside them, which a view alone does not hold. */
const PARSED_LONG: Json = { ...LONG_VIEW, liquidationPx: "2866.26936529" };
const PARSED_SHORT: Json = { ...SHORT_VIEW, liquidationPx: "0.1666" };

const observed = (value: unknown) => ({ status: "observed", value });
const notice = (position: unknown, more: { coin?: string; nowMs?: number; venueTimeMs?: unknown } = {}): PerpRiskNotice => {
  const { coin = "ETH", nowMs = NOW, venueTimeMs = READ_AT } = more;
  return perpRiskNotice({ coin, nowMs }, { position, venueTimeMs });
};
const lines = (...text: string[]): PerpRiskNotice => ({ state: "notice", text: text.join("\n") });
const unavailable = (reason: string) => ({ state: "unavailable", reason });

const BELOW = "At about this mark price or below, the venue can liquidate the position.";
const ESTIMATE = "The venue estimates this price, and funding can move it.";
const TOO_OLD = "This reading is too old, so its figures are not shown.";
const NO_AGE = "The age of this reading is unknown, so its figures are not shown.";
const NOT_SAFE = "Unknown does not mean zero, and it does not mean safe.";
const TIME = "Venue time of this reading: 2027-01-15 07:59:59 UTC";

const LONG_NOTICE = lines(
  "ETH perpetual on Hyperliquid", "Position: long 0.0335 ETH", "Margin: 5.456926 USDC", "Margin mode: isolated",
  "Liquidation price: 2866.26936529", BELOW, ESTIMATE, TIME,
);
const SHORT_NOTICE = lines(
  "DOGE perpetual on Hyperliquid", "Position: short 1500.0 DOGE", "Margin: 40.5 USDC", "Margin mode: cross",
  "With cross margin, the position can lose more than this margin.", "Liquidation price: 0.1666",
  "At about this mark price or above, the venue can liquidate the position.", ESTIMATE,
  "With cross margin, other positions can move it too.", TIME,
);
const hidden = (problem: string, time: string) => lines(
  "ETH perpetual on Hyperliquid", "Position: unknown", "Margin: unknown", "Margin mode: unknown", "Liquidation price: unknown",
  problem, NOT_SAFE, "Venue time of this reading: " + time + " UTC",
);

test("raw and parsed forms of one position give the same notice", () => {
  assert.deepEqual(notice(RAW_LONG), LONG_NOTICE);
  assert.deepEqual(notice(PARSED_LONG), LONG_NOTICE);
  assert.deepEqual(notice(RAW_SHORT, { coin: "DOGE" }), SHORT_NOTICE);
  assert.deepEqual(notice(PARSED_SHORT, { coin: "DOGE" }), SHORT_NOTICE);

  // Each change of the venue's JSON, with the same change of the parsed form.
  const missing = { status: "unknown", reason: "missing" };
  const changes: readonly (readonly [raw: Json, parsed: Json])[] = [
    [{}, {}],
    [{ marginUsed: null }, { margin: missing }],
    [{ marginUsed: null }, { margin: { status: "unknown", reason: "stale", value: "5.0" } }],
    [{ marginUsed: "0.0" }, { margin: observed("0.0") }],
    [{ marginUsed: "-0.0" }, { margin: observed("0.0") }],
    [{ marginUsed: "-3.25" }, { margin: observed("-3.25") }],
    [{ marginUsed: "9007199254740993.000001" }, { margin: observed("9007199254740993.000001") }],
    [{ leverage: null }, { marginMode: "unknown" }],
    [{ leverage: { type: "portfolio" } }, { marginMode: "unknown" }],
    [{ leverage: { type: "cross" } }, { marginMode: "cross" }],
    [{ szi: "-12345678901234567.0123456789" }, { side: "short", size: "12345678901234567.0123456789" }],
    [{ liquidationPx: null }, { liquidationPx: null }],
    [{ liquidationPx: "0.0" }, { liquidationPx: "0.0" }],
    [{ liquidationPx: "0.1000000000000000055" }, { liquidationPx: "0.1000000000000000055" }],
  ];
  const texts = new Set<string>();
  for (const [raw, parsed] of changes) for (const age of [1_000, MAX_AGE, MAX_AGE + 1, 0, -AHEAD, -AHEAD - 1]) {
    for (const [rawBase, parsedBase, coin] of [[RAW_LONG, PARSED_LONG, "ETH"], [RAW_SHORT, PARSED_SHORT, "DOGE"]] as const) {
      const more = { coin, venueTimeMs: NOW - age }, expected = notice({ ...rawBase, ...raw }, more);
      assert.deepEqual(notice({ ...parsedBase, ...parsed }, more), expected, JSON.stringify([coin, age, raw]));
      texts.add(expected.state === "notice" ? expected.text : assert.fail(expected.reason));
    }
  }
  // The changes must show in the text, or the comparison above would prove nothing. At each of the 4 usable ages there
  // are 10 texts for the long and 9 for the short. At each of the 2 others, one text per coin.
  assert.equal(texts.size, 4 * (10 + 9) + 2 * 2);
});

test("a parsed position without a liquidation price shows it as unknown", () => {
  const expected = lines(
    "ETH perpetual on Hyperliquid", "Position: long 0.0335 ETH", "Margin: 5.456926 USDC", "Margin mode: isolated",
    "Liquidation price: unknown", NOT_SAFE, TIME,
  );
  assert.deepEqual(notice(LONG_VIEW), expected);
  assert.deepEqual(notice({ ...RAW_LONG, liquidationPx: null }), expected);
  // The mark, the entry price and the PnL are no substitute for it, and none of them is printed.
  for (const more of [{ mark: { status: "unknown", reason: "stale" } }, { entry: observed("1.0") }, { unrealizedPnl: null }]) {
    assert.deepEqual(notice({ ...LONG_VIEW, ...more }), expected, JSON.stringify(more));
    assert.deepEqual(notice({ ...PARSED_LONG, ...more }), LONG_NOTICE, JSON.stringify(more));
  }
});

test("an invalid parsed position is refused", () => {
  assert.equal(notice(PARSED_LONG).state, "notice");
  const refused: readonly (readonly [change: Json, reason: string])[] = [
    // No direction, or one that only looks right. A wrong guess would swap "above" and "below".
    ...[undefined, null, "", "Long", "SHORT", "B", 1, ["long"]].map((side) => [{ side }, "invalid-response"] as const),
    ...[undefined, null, "0", "0.0"].map((size) => [{ size }, "invalid-response"] as const),
    // The side carries the direction, so a size with a sign contradicts it.
    ...["-0.0335", "-0.0", 0.0335, 1, "", "1e5", "+1.0", " 1.0", "1.", ".5", "01.0", "NaN", ["1.0"], {}]
      .map((size) => [{ size }, "invalid-decimal"] as const),
    // Not the shape of a figure. The raw margin text in its place is refused too.
    ...[
      undefined, null, "5.456926", 5, [], {}, { value: "5.0" }, { status: "stale", value: "5.0" },
      { status: "observed" }, observed(null),
    ].map((margin) => [{ margin }, "invalid-response"] as const),
    ...[5.4, "", "1e5", "--1.0", "5 USDC", true]
      .map((value) => [{ margin: observed(value) }, "invalid-decimal"] as const),
    ...["-1.0", 2866, "1e3", observed("2866.2")]
      .map((liquidationPx) => [{ liquidationPx }, "invalid-decimal"] as const),
  ];
  for (const [change, reason] of refused) for (const side of ["long", "short"]) {
    const broken = { ...PARSED_LONG, side, ...change };
    assert.deepEqual(notice(broken), unavailable(reason), JSON.stringify(broken));
    // Old age hides the figures of a sound position. It does not repair a broken one.
    assert.deepEqual(notice(broken, { venueTimeMs: 1 }), unavailable(reason), JSON.stringify(broken));
  }
  for (const venueTimeMs of [undefined, null, 0, 1.5, Number.NaN, String(READ_AT)]) {
    assert.deepEqual(perpRiskNotice({ coin: "ETH", nowMs: NOW }, { position: PARSED_LONG, venueTimeMs }),
      unavailable("invalid-response"), String(venueTimeMs));
  }
});

test("a position with the fields of both forms is refused, because they can disagree", () => {
  for (const mixed of [
    { ...RAW_LONG, ...PARSED_LONG }, { ...PARSED_LONG, szi: "-0.0335" },
    { ...RAW_LONG, side: "short" }, { ...RAW_LONG, size: "9.0" },
  ]) assert.deepEqual(notice(mixed), unavailable("invalid-response"), JSON.stringify(mixed));
  // An empty field says nothing, so it does not make a second form.
  assert.deepEqual(notice({ ...RAW_LONG, side: null, size: undefined }), LONG_NOTICE);
  assert.deepEqual(notice({ ...PARSED_LONG, szi: null }), LONG_NOTICE);
});

test("a stale parsed position is labelled stale and shows no figure", () => {
  // A screen keeps one parsed position while its clock runs on.
  const at = (nowMs: number) => notice(PARSED_LONG, { nowMs });
  assert.deepEqual(at(READ_AT + MAX_AGE), LONG_NOTICE);
  assert.deepEqual(at(READ_AT + MAX_AGE + 1), hidden(TOO_OLD, "2027-01-15 07:59:59"));
  assert.deepEqual(at(READ_AT + 86_400_000), hidden(TOO_OLD, "2027-01-15 07:59:59"));
  // A fresh mark in the view does not make the account data younger.
  const freshMark = { ...PARSED_LONG, mark: { status: "observed", value: "2866.3", receivedAtMs: NOW } };
  assert.deepEqual(notice(freshMark, { venueTimeMs: NOW - MAX_AGE - 1 }), hidden(TOO_OLD, "2027-01-15 07:59:50"));

  // A clock that cannot tell the age hides the figures too.
  assert.deepEqual(at(READ_AT - AHEAD), LONG_NOTICE);
  assert.deepEqual(at(READ_AT - AHEAD - 1), hidden(NO_AGE, "2027-01-15 07:59:59"));
  assert.deepEqual(at(Number.NaN), hidden(NO_AGE, "2027-01-15 07:59:59"));

  // An old answer gives a view with only a reason. That is no position.
  for (const reason of ["stale", "clock-skew"]) {
    const view = { scope: "main-dex", venueTimeMs: READ_AT, status: "unknown", reason };
    assert.deepEqual(notice(view), unavailable("invalid-response"), reason);
    assert.deepEqual(notice({ ...view, coin: "ETH" }), unavailable("invalid-response"), reason);
  }
});

test("a parsed position of another coin or dex is never shown", () => {
  assert.deepEqual(notice(PARSED_SHORT, { coin: "DOGE" }), SHORT_NOTICE);
  for (const coin of ["ETH", "doge", "DOG", "kDOGE"]) {
    assert.deepEqual(notice(PARSED_SHORT, { coin }), unavailable("coin-mismatch"), coin);
    assert.deepEqual(notice({ ...PARSED_SHORT, size: "0" }, { coin, venueTimeMs: 1 }), unavailable("coin-mismatch"), coin);
  }
  // The margin of a builder's dex can be in another collateral than USDC.
  assert.deepEqual(notice({ ...PARSED_LONG, coin: "dex:ETH" }, { coin: "dex:ETH" }), unavailable("unsupported-coin"));
});

test("every field of a parsed position is read once and nothing is changed", () => {
  const reads: string[] = [];
  /** Gives each value once. Every later read gives a larger risk figure, or nothing. */
  const once = (name: string, fields: Json): Json => Object.defineProperties({}, Object.fromEntries(
    Object.entries(fields).map(([field, value]) => [field, {
      enumerable: true,
      get: () => {
        const path = name + field, again = reads.includes(path);
        reads.push(path);
        return again ? "999.0" : value;
      },
    }]),
  )) as Json;
  const position = once("", { ...PARSED_LONG, margin: once("margin.", { status: "observed", value: "5.456926" }) });
  assert.deepEqual(notice(position), LONG_NOTICE);
  assert.deepEqual([...reads].sort(),
    ["coin", "liquidationPx", "margin", "margin.status", "margin.value", "marginMode", "side", "size"]);

  const frozen = Object.freeze({ ...PARSED_LONG, margin: Object.freeze({ status: "observed", value: "5.456926" }) });
  assert.deepEqual([notice(frozen), notice(frozen)], [LONG_NOTICE, LONG_NOTICE]);
});
