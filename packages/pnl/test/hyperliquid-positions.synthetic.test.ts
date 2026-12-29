import assert from "node:assert/strict";
import { test } from "node:test";
import * as positionsModule from "../src/hyperliquid-positions.js";
import {
  hyperliquidPositionsView,
  type HyperliquidMarkProblem, type HyperliquidPositionMark, type HyperliquidPositionView,
} from "../src/hyperliquid-positions.js";
import { PnlError } from "../src/pnl.js";

// Invented accounts and prices, shaped like the venue's `clearinghouseState` answer. No network.
const ACCOUNT_TIME = 1_798_555_043_282;
const MARK_TIME = ACCOUNT_TIME + 1_250;

type Json = Record<string, unknown>;

/** A long of 0.0335 ETH that is 1.34 down. Every field that the venue sends is there. */
const LONG: Json = {
  coin: "ETH", szi: "0.0335", leverage: { type: "cross", value: 20 }, entryPx: "2986.3",
  positionValue: "98.70105", unrealizedPnl: "-1.34", returnOnEquity: "-0.2678902", liquidationPx: "2417.77",
  marginUsed: "4.935052", maxLeverage: 25,
  cumFunding: { allTime: "514.085417", sinceOpen: "0.271828", sinceChange: "0.0" },
};

/** An isolated short of 1500 DOGE that is 12.75 up. */
const SHORT: Json = {
  coin: "DOGE", szi: "-1500.0", leverage: { type: "isolated", value: 5, rawUsd: "262.5" }, entryPx: "0.1435",
  positionValue: "202.5", unrealizedPnl: "12.75", returnOnEquity: "0.2961672", liquidationPx: "0.1666",
  marginUsed: "60.0", maxLeverage: 10,
  cumFunding: { allTime: "-3.1", sinceOpen: "-3.1", sinceChange: "0.0" },
};

function account(...positions: unknown[]): Json {
  const summary = { accountValue: "1000.0", totalNtlPos: "301.20105", totalRawUsd: "698.79895", totalMarginUsed: "64.935052" };
  return {
    marginSummary: summary, crossMarginSummary: summary, crossMaintenanceMarginUsed: "1.97", withdrawable: "935.064948",
    assetPositions: positions.map((position) => ({ type: "oneWay", position })), time: ACCOUNT_TIME,
  };
}

const mark = (coin: string, price: string): HyperliquidPositionMark =>
  ({ state: "observed", coin, price, receivedAtMs: MARK_TIME });
const MARKS = [mark("BTC", "93211.0"), mark("DOGE", "0.135"), mark("ETH", "2946.3")];

const MISSING = { status: "unknown", reason: "missing" };
const observed = (value: string) => ({ status: "observed", value });

/** The view of an account with exactly one open position. */
function only(position: Json, marks: readonly HyperliquidPositionMark[] = MARKS): HyperliquidPositionView {
  const { positions } = hyperliquidPositionsView({ account: account(position), marks });
  assert.equal(positions.length, 1);
  return positions[0]!;
}

const without = (position: Json, field: string): Json =>
  Object.fromEntries(Object.entries(position).filter(([name]) => name !== field));

function refuses(read: () => unknown, message: RegExp, label: string): void {
  assert.throws(read, (error: unknown) => {
    assert.ok(error instanceof PnlError, label);
    assert.match(error.message, message, label);
    return true;
  }, label);
}

test("a long shows the exact figures of the snapshot", () => {
  assert.deepEqual(hyperliquidPositionsView({ account: account(LONG), marks: MARKS }), {
    venueTimeMs: ACCOUNT_TIME,
    positions: [{
      coin: "ETH", side: "long", size: "0.0335", entry: observed("2986.3"),
      mark: { ...observed("2946.3"), receivedAtMs: MARK_TIME },
      margin: observed("4.935052"), marginMode: "cross", unrealizedPnl: observed("-1.34"),
    }],
  });
});

test("a short shows its size without the sign, and a fallen price as profit", () => {
  assert.deepEqual(only(SHORT), {
    coin: "DOGE", side: "short", size: "1500.0", entry: observed("0.1435"),
    mark: { ...observed("0.135"), receivedAtMs: MARK_TIME },
    margin: observed("60.0"), marginMode: "isolated", unrealizedPnl: observed("12.75"),
  });
});

test("a missing mark is unknown and leaves the other figures alone", () => {
  const { mark: known, ...rest } = only(LONG);
  assert.equal(known.status, "observed");
  // Not read at all, read for other coins only, and a price of zero.
  for (const marks of [[], [mark("BTC", "93211.0")], [mark("ETH", "0")], [mark("ETH", "0.0")]]) {
    assert.deepEqual(only(LONG, marks), { ...rest, mark: MISSING });
  }
  const problems: HyperliquidMarkProblem[] = ["missing", "stale", "clock-skew", "delisted", "not-listed"];
  for (const reason of problems) {
    // The market data client also sends its arrival time here. Without a price it means nothing.
    const unknown = { state: "unknown", coin: "ETH", reason, receivedAtMs: MARK_TIME } as const;
    assert.deepEqual(only(LONG, [unknown]), { ...rest, mark: { status: "unknown", reason } });
  }
});

test("an empty position list is a known answer, and an unreadable one is refused", () => {
  assert.deepEqual(hyperliquidPositionsView({ account: account(), marks: MARKS }),
    { venueTimeMs: ACCOUNT_TIME, positions: [] });

  for (const answer of [null, undefined, "", 0, [], {}]) {
    refuses(() => hyperliquidPositionsView({ account: answer, marks: MARKS }), /account|position list/, String(answer));
  }
  for (const list of [null, undefined, {}, "", 0]) {
    refuses(() => hyperliquidPositionsView({ account: { ...account(), assetPositions: list }, marks: MARKS }),
      /position list must be an array/, String(list));
  }
});

test("missing margin, entry price and PnL are unknown, never zero", () => {
  const cases = [["marginUsed", "margin"], ["entryPx", "entry"], ["unrealizedPnl", "unrealizedPnl"]] as const;
  for (const [field, shown] of cases) {
    const expected = { ...only(LONG), [shown]: MISSING };
    assert.deepEqual(only({ ...LONG, [field]: null }), expected, field);
    assert.deepEqual(only(without(LONG, field)), expected, field);
  }
});

test("a zero that the venue sent stays an observed zero", () => {
  const flat = only({ ...LONG, marginUsed: "0.0", unrealizedPnl: "0.0" });
  assert.deepEqual([flat.margin, flat.unrealizedPnl], [observed("0.0"), observed("0.0")]);
  // A minus sign would read as a loss.
  assert.deepEqual(only({ ...LONG, unrealizedPnl: "-0.0" }).unrealizedPnl, observed("0.0"));
  // An entry price of zero cannot be real.
  assert.deepEqual(only({ ...LONG, entryPx: "0.0" }).entry, MISSING);
});

test("an isolated margin below zero keeps its sign", () => {
  assert.deepEqual(only({ ...SHORT, marginUsed: "-3.25" }).margin, observed("-3.25"));
});

test("every digit survives, also where a float would round", () => {
  const long = only({
    ...LONG, szi: "12345678901234567.0123456789", entryPx: "0.1000000000000000055",
    marginUsed: "9007199254740993.000001", unrealizedPnl: "-9007199254740993.000001",
  }, [mark("ETH", "0.30000000000000004441")]);
  assert.deepEqual(
    [long.size, long.entry, long.mark, long.margin, long.unrealizedPnl],
    ["12345678901234567.0123456789", observed("0.1000000000000000055"),
      { ...observed("0.30000000000000004441"), receivedAtMs: MARK_TIME },
      observed("9007199254740993.000001"), observed("-9007199254740993.000001")],
  );
});

test("the PnL is the figure of the venue and is not worked out from the prices", () => {
  // From the entry price and the mark this would be a loss of 1.34.
  assert.deepEqual(only({ ...LONG, unrealizedPnl: "-1.338817" }).unrealizedPnl, observed("-1.338817"));
  assert.deepEqual(only({ ...LONG, unrealizedPnl: null }).unrealizedPnl, MISSING);
});

test("no liquidation price is shown or worked out", () => {
  const fields = ["coin", "entry", "margin", "marginMode", "mark", "side", "size", "unrealizedPnl"];
  for (const position of [LONG, SHORT, { ...LONG, liquidationPx: null }, without(SHORT, "liquidationPx")]) {
    assert.deepEqual(Object.keys(only(position)).sort(), fields);
  }
});

test("a margin mode that is absent or new is unknown", () => {
  for (const leverage of [undefined, null, {}, { type: null }, { type: "portfolio", value: 3 }]) {
    assert.deepEqual(only({ ...LONG, leverage }), { ...only(LONG), marginMode: "unknown" });
  }
});

test("each position gets the mark of its own coin, in the venue's order", () => {
  const builder = { ...LONG, coin: "abc:ETH" };
  const { positions } = hyperliquidPositionsView({
    account: account(SHORT, builder, LONG, { ...LONG, coin: "eth" }), marks: [...MARKS, mark("abc:ETH", "7.5")],
  });
  assert.deepEqual(positions.map((position) =>
    [position.coin, position.mark.status === "observed" ? position.mark.value : position.mark.reason]),
  [["DOGE", "0.135"], ["abc:ETH", "7.5"], ["ETH", "2946.3"], ["eth", "missing"]]);
});

test("a position of size zero is closed and left out", () => {
  for (const szi of ["0.0", "0", "-0.0"]) {
    const { positions } = hyperliquidPositionsView({ account: account({ ...LONG, szi }, SHORT), marks: MARKS });
    assert.deepEqual(positions.map(({ coin }) => coin), ["DOGE"]);
  }
});

test("a malformed figure refuses the whole answer without repeating it", () => {
  const malformed = [
    0, 1.5, "", " 1", "1 ", "+1", "--1", "01", ".5", "1.", "1e3", "0x10", "1,000", "1.5\n", "NaN", "Infinity", "<b>9</b>",
    true, {}, ["1"],
  ];
  const cases = [
    ["szi", /position size/], ["entryPx", /entry price/], ["marginUsed", /margin/], ["unrealizedPnl", /unrealized PnL/],
  ] as const;
  for (const [field, name] of cases) {
    for (const value of malformed) {
      const read = () => hyperliquidPositionsView({ account: account(SHORT, { ...LONG, [field]: value }), marks: MARKS });
      refuses(read, name, field + " " + JSON.stringify(value));
      assert.throws(read, { message: /^Hyperliquid positions refused: [a-zA-Z ]+ must be a plain decimal string$/ });
    }
  }
  for (const value of malformed) {
    refuses(() => only(LONG, [mark("ETH", value as string)]), /mark price/, "mark " + JSON.stringify(value));
  }
  refuses(() => only({ ...LONG, entryPx: "-2986.3" }), /entry price must not be negative/, "negative entry");
  refuses(() => only(LONG, [mark("ETH", "-2946.3")]), /mark price must not be negative/, "negative mark");
});

test("a position without a coin, a size or a readable shape is refused", () => {
  for (const coin of [undefined, null, "", 7]) refuses(() => only({ ...LONG, coin }), /no coin/, "coin " + String(coin));
  for (const szi of [undefined, null]) refuses(() => only({ ...LONG, szi }), /position size/, "size " + String(szi));
  refuses(() => only({ ...LONG, leverage: "cross" }), /leverage must be an object/, "leverage");
  for (const entry of [null, "ETH", {}, { type: "oneWay", position: null }]) {
    refuses(() => hyperliquidPositionsView({ account: { ...account(), assetPositions: [entry] }, marks: MARKS }),
      /position/, JSON.stringify(entry));
  }
});

test("two positions or two marks for one coin are refused", () => {
  // The two are not neighbours in the list.
  refuses(() => hyperliquidPositionsView({ account: account(LONG, SHORT, { ...LONG, szi: "-2.0" }), marks: MARKS }),
    /two positions/, "positions");
  refuses(() => only(LONG, [...MARKS, mark("ETH", "2946.4")]), /two marks/, "marks");
});

test("a time that is not whole Unix milliseconds is refused", () => {
  for (const time of [undefined, null, "1798555043282", 0, -1, 1.5, NaN, Infinity, 2 ** 53]) {
    refuses(() => hyperliquidPositionsView({ account: { ...account(LONG), time }, marks: MARKS }), /account time/, String(time));
    refuses(() => only(LONG, [{ ...mark("ETH", "2946.3"), receivedAtMs: time } as HyperliquidPositionMark]),
      /mark arrival time/, String(time));
  }
  refuses(() => only(LONG, [{ ...mark("ETH", "2946.3"), state: "live" } as unknown as HyperliquidPositionMark]),
    /neither observed nor unknown/, "state");
});

test("the module only reads: one pure function, and the snapshot is left as it was", () => {
  assert.deepEqual(Object.keys(positionsModule), ["hyperliquidPositionsView"]);
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  // Fresh copies, because freezing the shared fixtures would also change the other tests.
  const snapshot = freeze(structuredClone({ account: account(SHORT, LONG), marks: MARKS }));
  const first = hyperliquidPositionsView(snapshot);
  assert.deepEqual(hyperliquidPositionsView(snapshot), first);
  assert.deepEqual(first.positions.map(({ coin }) => coin), ["DOGE", "ETH"]);
});
