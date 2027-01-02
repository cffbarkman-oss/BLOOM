import assert from "node:assert/strict";
import { test } from "node:test";
import * as positionsModule from "../src/hyperliquid-positions.js";
import {
  hyperliquidPositionsView, readHyperliquidPositions,
  type HyperliquidMarkProblem, type HyperliquidPositionMark, type HyperliquidPositionsView, type HyperliquidPositionView,
} from "../src/hyperliquid-positions.js";
import { PnlError } from "../src/pnl.js";

// Invented accounts and prices, shaped like the venue's `clearinghouseState` answer. No network.
const ACCOUNT_TIME = 1_798_555_043_282;
const MARK_TIME = ACCOUNT_TIME + 1_250;
const NOW = ACCOUNT_TIME + 1_500;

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

const mark = (coin: string, price: string, receivedAtMs = MARK_TIME): HyperliquidPositionMark =>
  ({ state: "observed", coin, price, receivedAtMs });
const MARKS = [mark("BTC", "93211.0"), mark("DOGE", "0.135"), mark("ETH", "2946.3")];

const MISSING = { status: "unknown", reason: "missing" };
const observed = (value: string) => ({ status: "observed", value });
const times = (value: number) => ({ status: "observed", value });

const viewOf = (answer: unknown, marks: readonly HyperliquidPositionMark[] = MARKS, nowMs = NOW): HyperliquidPositionsView =>
  hyperliquidPositionsView({ account: answer, marks, nowMs });

function positionsOf(view: HyperliquidPositionsView): readonly HyperliquidPositionView[] {
  assert.ok(view.status === "observed", "the account is observed");
  return view.positions;
}

/** The view of an account with exactly one open position. */
function only(position: Json, marks: readonly HyperliquidPositionMark[] = MARKS, nowMs = NOW): HyperliquidPositionView {
  const positions = positionsOf(viewOf(account(position), marks, nowMs));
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
  assert.deepEqual(viewOf(account(LONG)), {
    scope: "main-dex", venueTimeMs: ACCOUNT_TIME, status: "observed",
    positions: [{
      coin: "ETH", side: "long", size: "0.0335", entry: observed("2986.3"),
      mark: { ...observed("2946.3"), receivedAtMs: MARK_TIME },
      margin: observed("4.935052"), marginMode: "cross", unrealizedPnl: observed("-1.34"),
      liquidationPrice: observed("2417.77"), leverage: times(20), maxLeverage: times(25),
    }],
  });
});

test("a short shows its size without the sign, and a fallen price as profit", () => {
  assert.deepEqual(only(SHORT), {
    coin: "DOGE", side: "short", size: "1500.0", entry: observed("0.1435"),
    mark: { ...observed("0.135"), receivedAtMs: MARK_TIME },
    margin: observed("60.0"), marginMode: "isolated", unrealizedPnl: observed("12.75"),
    liquidationPrice: observed("0.1666"), leverage: times(5), maxLeverage: times(10),
  });
});

test("a missing mark is unknown and leaves the other figures alone", () => {
  const { mark: known, ...rest } = only(LONG);
  assert.equal(known.status, "observed");
  // Not read at all, read for other coins only, and a price of zero.
  for (const marks of [[], [mark("BTC", "93211.0")], [mark("ETH", "0")], [mark("ETH", "0.0")]]) {
    assert.deepEqual(only(LONG, marks), { ...rest, mark: MISSING });
  }
  // The last three are the gaps of the live client. The type keeps this list complete.
  const problems: Record<HyperliquidMarkProblem, true> = {
    missing: true, stale: true, "clock-skew": true, delisted: true, "not-listed": true,
    "not-followed": true, "no-snapshot": true, refused: true,
  };
  for (const reason of Object.keys(problems) as HyperliquidMarkProblem[]) {
    // The market data client also sends its arrival time here. Without a price it means nothing.
    const unknown = { state: "unknown", coin: "ETH", reason, receivedAtMs: MARK_TIME } as const;
    assert.deepEqual(only(LONG, [unknown]), { ...rest, mark: { status: "unknown", reason } });
    // The live client sends its gaps without a time.
    assert.deepEqual(only(LONG, [{ state: "unknown", coin: "ETH", reason }]), { ...rest, mark: { status: "unknown", reason } });
  }
  for (const reason of [undefined, null, "", "live", "toString", 7]) {
    refuses(() => only(LONG, [{ state: "unknown", coin: "ETH", reason } as unknown as HyperliquidPositionMark]),
      /without a known reason$/, "reason " + String(reason));
  }
});

test("an account answer gives figures for ten seconds, and only its age after that", () => {
  const fresh = positionsOf(viewOf(account(LONG, SHORT)));
  const about = { scope: "main-dex", venueTimeMs: ACCOUNT_TIME };
  for (const ageMs of [-2_000, -1, 0, 1, 9_999, 10_000]) {
    const now = ACCOUNT_TIME + ageMs;
    // The marks are always new, so only the account can be at fault.
    const view = viewOf(account(LONG, SHORT), MARKS.map((one) => ({ ...one, receivedAtMs: now })), now);
    const positions = fresh.map((position) => ({ ...position, mark: { ...position.mark, receivedAtMs: now } }));
    assert.deepEqual(view, { ...about, status: "observed", positions }, String(ageMs));
  }
  for (const [ageMs, reason] of [
    [10_001, "stale"], [60_000, "stale"], [86_400_000, "stale"], [-2_001, "clock-skew"], [-86_400_000, "clock-skew"],
  ] as const) {
    const now = ACCOUNT_TIME + ageMs;
    const view = viewOf(account(LONG, SHORT), MARKS.map((one) => ({ ...one, receivedAtMs: now })), now);
    // Nothing else is in there: no position, no figure and no count.
    assert.deepEqual(view, { ...about, status: "unknown", reason }, String(ageMs));
  }
});

test("an empty answer that is too old is stale, never an account without positions", () => {
  const about = { scope: "main-dex", venueTimeMs: ACCOUNT_TIME };
  // A closed position leaves the list just as empty.
  for (const empty of [account(), account({ ...LONG, szi: "0.0" })]) {
    assert.deepEqual(viewOf(empty, [], ACCOUNT_TIME + 10_000), { ...about, status: "observed", positions: [] });
    assert.deepEqual(viewOf(empty, [], ACCOUNT_TIME + 10_001), { ...about, status: "unknown", reason: "stale" });
    assert.deepEqual(viewOf(empty, [], ACCOUNT_TIME - 2_001), { ...about, status: "unknown", reason: "clock-skew" });
  }
});

test("each mark is judged by its own age, and the figures of a fresh account stay", () => {
  const cases = [
    [-2_001, "clock-skew"], [-2_000, undefined], [0, undefined], [10_000, undefined], [10_001, "stale"], [3_600_000, "stale"],
  ] as const;
  for (const [ageMs, reason] of cases) {
    const at = NOW - ageMs, marks = [mark("DOGE", "0.135", NOW), mark("ETH", "2946.3", at)];
    const [long, short] = positionsOf(viewOf(account(LONG, SHORT), marks));
    assert.deepEqual(long, {
      ...only(LONG),
      mark: reason === undefined ? { ...observed("2946.3"), receivedAtMs: at } : { status: "unknown", reason },
    }, String(ageMs));
    assert.deepEqual(long!.unrealizedPnl, observed("-1.34"));
    // An old mark says nothing about the mark of another coin.
    assert.deepEqual(short!.mark, { ...observed("0.135"), receivedAtMs: NOW });
  }
  // A new mark does not make an old account current.
  assert.equal(viewOf(account(LONG), [mark("ETH", "2946.3", NOW + 60_000)], NOW + 60_000).status, "unknown");
});

test("one snapshot turns stale as time passes, and a late older answer is not made current by a newer one", () => {
  const older = account(LONG), newer = { ...account(), time: ACCOUNT_TIME + 9_000 };
  const states = [older, newer, older].map((answer) => viewOf(answer, [], ACCOUNT_TIME + 12_000));
  assert.deepEqual(states.map((view) => [view.venueTimeMs, view.status]),
    [[ACCOUNT_TIME, "unknown"], [ACCOUNT_TIME + 9_000, "observed"], [ACCOUNT_TIME, "unknown"]]);
  const later = [0, 5_000, 10_000, 10_001, 20_000].map((ageMs) => viewOf(older, [], ACCOUNT_TIME + ageMs).status);
  assert.deepEqual(later, ["observed", "observed", "observed", "unknown", "unknown"]);
});

test("a snapshot without a usable clock is refused", () => {
  for (const nowMs of [undefined, null, String(NOW), new Date(NOW), 0, -1, NOW + 0.5, NaN, Infinity, 2 ** 53]) {
    refuses(() => hyperliquidPositionsView({ account: account(LONG), marks: MARKS, nowMs: nowMs as number }),
      /current time must be whole Unix milliseconds$/, String(nowMs));
  }
});

test("an unreadable answer is refused, also when it is too old", () => {
  const old = ACCOUNT_TIME + 3_600_000;
  refuses(() => viewOf(account({ ...LONG, szi: "1e3" }), [], old), /position size/, "size");
  refuses(() => viewOf(account(LONG, LONG), [], old), /two positions/, "twice");
  refuses(() => viewOf({ ...account(), assetPositions: null }, [], old), /position list/, "list");
  refuses(() => only(LONG, [mark("ETH", "NaN", 1)]), /mark price/, "old mark");
});

test("a position on a builder's dex is refused, as the view is only for the main dex", () => {
  for (const coin of ["abc:ETH", ":ETH", "abc:"]) {
    refuses(() => viewOf(account(LONG, { ...LONG, coin })), /refused: a position is on another dex$/, coin);
    refuses(() => viewOf(account({ ...LONG, coin }), [], NOW + 60_000), /another dex$/, "old " + coin);
  }
});

test("the portfolio's reader takes any dex and leaves every age to its caller", () => {
  const builder = { ...LONG, coin: "abc:ETH" }, old = mark("abc:ETH", "7.5", 1);
  assert.deepEqual(readHyperliquidPositions(account(builder), [old]), {
    venueTimeMs: ACCOUNT_TIME,
    positions: [{ ...only(LONG), coin: "abc:ETH", mark: { ...observed("7.5"), receivedAtMs: 1 } }],
  });
});

test("every field of the snapshot is read once, so two readings cannot be mixed", () => {
  const reads: string[] = [];
  const watched = <T extends object>(value: T, path: string): T => new Proxy(value, {
    get(target, name, receiver) {
      const found: unknown = Reflect.get(target, name, receiver), at = path + "." + String(name);
      reads.push(at);
      return typeof found === "object" && found !== null ? watched(found, at) : found;
    },
  });
  const plain = { account: account(SHORT, LONG), marks: MARKS, nowMs: NOW };
  assert.deepEqual(hyperliquidPositionsView(watched(plain, "snapshot")), hyperliquidPositionsView(plain));
  assert.deepEqual(reads.filter((at, index) => reads.indexOf(at) !== index), []);
  const position = "snapshot.account.assetPositions.0.position";
  for (const at of [
    "snapshot.nowMs", "snapshot.account.time", "snapshot.marks.2.receivedAtMs",
    position + ".liquidationPx", position + ".maxLeverage", position + ".leverage", position + ".leverage.value",
  ]) assert.ok(reads.includes(at), at);

  // A list with its own iterator and methods still shows what is in it.
  const list = Object.assign([{ type: "oneWay", position: LONG }], {
    [Symbol.iterator]: () => [][Symbol.iterator](), map: () => [], flatMap: () => [], filter: () => [],
  });
  assert.deepEqual(viewOf({ ...account(), assetPositions: list }), viewOf(account(LONG)));
  refuses(() => viewOf({ ...account(), assetPositions: new Array(1) }), /position entry must be an object/, "a hole");
});

test("an empty position list is a known answer, and an unreadable one is refused", () => {
  assert.deepEqual(viewOf(account()), { scope: "main-dex", venueTimeMs: ACCOUNT_TIME, status: "observed", positions: [] });

  for (const answer of [null, undefined, "", 0, [], {}]) {
    refuses(() => viewOf(answer), /account|position list/, String(answer));
  }
  for (const list of [null, undefined, {}, "", 0, { length: 0 }]) {
    refuses(() => viewOf({ ...account(), assetPositions: list }), /position list must be an array/, String(list));
    const marks = list as unknown as readonly HyperliquidPositionMark[];
    refuses(() => hyperliquidPositionsView({ account: account(), marks, nowMs: NOW }), /mark list must be an array/, String(list));
  }
  for (const value of [null, undefined, "ETH", 5]) {
    refuses(() => only(LONG, [value as unknown as HyperliquidPositionMark]), /a mark must be an object/, String(value));
  }
});

test("a missing figure is unknown, never zero", () => {
  const cases = [
    ["marginUsed", "margin"], ["entryPx", "entry"], ["unrealizedPnl", "unrealizedPnl"],
    ["liquidationPx", "liquidationPrice"], ["maxLeverage", "maxLeverage"],
  ] as const;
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
    marginUsed: "9007199254740993.000001", unrealizedPnl: "-9007199254740993.000001", liquidationPx: "0.0700000000000000067",
  }, [mark("ETH", "0.30000000000000004441")]);
  assert.deepEqual(
    [long.size, long.entry, long.mark, long.margin, long.unrealizedPnl, long.liquidationPrice],
    ["12345678901234567.0123456789", observed("0.1000000000000000055"),
      { ...observed("0.30000000000000004441"), receivedAtMs: MARK_TIME },
      observed("9007199254740993.000001"), observed("-9007199254740993.000001"), observed("0.0700000000000000067")],
  );
});

test("the PnL is the figure of the venue and is not worked out from the prices", () => {
  // From the entry price and the mark this would be a loss of 1.34.
  assert.deepEqual(only({ ...LONG, unrealizedPnl: "-1.338817" }).unrealizedPnl, observed("-1.338817"));
  assert.deepEqual(only({ ...LONG, unrealizedPnl: null }).unrealizedPnl, MISSING);
});

test("the liquidation price is the figure of the venue and is never worked out", () => {
  // No other figure of the position fits these prices. Each one is even on the wrong side of the mark.
  for (const [position, liquidationPx] of [[LONG, "9999.5"], [SHORT, "0.0001"]] as const) {
    assert.deepEqual(only({ ...position, liquidationPx }), { ...only(position), liquidationPrice: observed(liquidationPx) });
  }
  // Everything that an estimate would need is there, but the venue sent no price. A zero is not a price either.
  for (const position of [LONG, SHORT]) {
    for (const none of [{ ...position, liquidationPx: null }, without(position, "liquidationPx"), { ...position, liquidationPx: "0.0" }]) {
      assert.deepEqual(only(none), { ...only(position), liquidationPrice: MISSING });
    }
  }
});

test("an answer that is too old gives no liquidation price and no leverage", () => {
  const text = JSON.stringify(viewOf(account(LONG, SHORT), MARKS, ACCOUNT_TIME + 10_001));
  assert.doesNotMatch(text, /liquidation|everage|2417|0\.1666/);
  assert.match(text, /"status":"unknown","reason":"stale"/);
});

test("a leverage that is not a whole number above zero refuses the whole answer", () => {
  for (const value of [0, -0, -1, 1.5, "20", "", "cross", NaN, Infinity, 2 ** 53, true, {}, [20]]) {
    const label = typeof value + " " + String(value);
    refuses(() => viewOf(account(SHORT, { ...LONG, leverage: { type: "cross", value } })),
      /refused: leverage must be a whole number above zero$/, label);
    refuses(() => viewOf(account(SHORT, { ...LONG, maxLeverage: value })),
      /refused: maximum leverage must be a whole number above zero$/, label);
  }
  // The venue can lower its limit below the setting of an open position, so the two are not compared.
  const { leverage, maxLeverage } = only({ ...LONG, leverage: { type: "cross", value: 1 }, maxLeverage: 1 });
  assert.deepEqual([leverage, maxLeverage], [times(1), times(1)]);
  assert.deepEqual(only({ ...LONG, maxLeverage: 3 }).leverage, times(20));
});

test("a margin mode or a leverage that is absent or new is unknown", () => {
  for (const leverage of [undefined, null, {}, { type: null, value: null }]) {
    assert.deepEqual(only({ ...LONG, leverage }), { ...only(LONG), marginMode: "unknown", leverage: MISSING });
  }
  assert.deepEqual(only({ ...LONG, leverage: { type: "portfolio", value: 3 } }), { ...only(LONG), marginMode: "unknown", leverage: times(3) });
  assert.deepEqual(only({ ...LONG, leverage: { type: "cross" } }), { ...only(LONG), leverage: MISSING });
});

test("each position gets the mark of its own coin, in the venue's order", () => {
  const shown = (positions: readonly HyperliquidPositionView[]) => positions.map((position) =>
    [position.coin, position.mark.status === "observed" ? position.mark.value : position.mark.reason]);
  const lower = { ...LONG, coin: "eth" }, builder = { ...LONG, coin: "abc:ETH" }, marks = [...MARKS, mark("abc:ETH", "7.5")];
  assert.deepEqual(shown(positionsOf(viewOf(account(SHORT, LONG, lower), marks))),
    [["DOGE", "0.135"], ["ETH", "2946.3"], ["eth", "missing"]]);
  assert.deepEqual(shown(readHyperliquidPositions(account(SHORT, builder, LONG, lower), marks).positions),
    [["DOGE", "0.135"], ["abc:ETH", "7.5"], ["ETH", "2946.3"], ["eth", "missing"]]);
});

test("a position of size zero is closed and left out", () => {
  for (const szi of ["0.0", "0", "-0.0"]) {
    assert.deepEqual(positionsOf(viewOf(account({ ...LONG, szi }, SHORT))).map(({ coin }) => coin), ["DOGE"]);
  }
});

test("a malformed figure refuses the whole answer without repeating it", () => {
  const malformed = [
    0, 1.5, "", " 1", "1 ", "+1", "--1", "01", ".5", "1.", "1e3", "0x10", "1,000", "1.5\n", "NaN", "Infinity", "<b>9</b>",
    true, {}, ["1"],
  ];
  const cases = [
    ["szi", /position size/], ["entryPx", /entry price/], ["marginUsed", /margin/], ["unrealizedPnl", /unrealized PnL/],
    ["liquidationPx", /liquidation price/],
  ] as const;
  for (const [field, name] of cases) {
    for (const value of malformed) {
      const read = () => viewOf(account(SHORT, { ...LONG, [field]: value }));
      refuses(read, name, field + " " + JSON.stringify(value));
      assert.throws(read, { message: /^Hyperliquid positions refused: [a-zA-Z ]+ must be a plain decimal string$/ });
    }
  }
  for (const value of malformed) {
    refuses(() => only(LONG, [mark("ETH", value as string)]), /mark price/, "mark " + JSON.stringify(value));
  }
  refuses(() => only({ ...LONG, entryPx: "-2986.3" }), /entry price must not be negative/, "negative entry");
  refuses(() => only({ ...LONG, liquidationPx: "-2417.77" }), /liquidation price must not be negative/, "negative liquidation price");
  refuses(() => only(LONG, [mark("ETH", "-2946.3")]), /mark price must not be negative/, "negative mark");
});

test("a position without a coin, a size or a readable shape is refused", () => {
  for (const coin of [undefined, null, "", 7]) refuses(() => only({ ...LONG, coin }), /no coin/, "coin " + String(coin));
  for (const szi of [undefined, null]) refuses(() => only({ ...LONG, szi }), /position size/, "size " + String(szi));
  refuses(() => only({ ...LONG, leverage: "cross" }), /leverage must be an object/, "leverage");
  for (const entry of [null, "ETH", {}, { type: "oneWay", position: null }]) {
    refuses(() => viewOf({ ...account(), assetPositions: [entry] }), /position/, JSON.stringify(entry));
  }
});

test("two positions or two marks for one coin are refused", () => {
  // The two are not neighbours in the list.
  refuses(() => viewOf(account(LONG, SHORT, { ...LONG, szi: "-2.0" })), /two positions/, "positions");
  refuses(() => only(LONG, [...MARKS, mark("ETH", "2946.4")]), /two marks/, "marks");
});

test("a time that is not whole Unix milliseconds is refused", () => {
  for (const time of [undefined, null, "1798555043282", 0, -1, 1.5, NaN, Infinity, 2 ** 53]) {
    refuses(() => viewOf({ ...account(LONG), time }), /account time/, String(time));
    refuses(() => only(LONG, [{ ...mark("ETH", "2946.3"), receivedAtMs: time } as HyperliquidPositionMark]),
      /mark arrival time/, String(time));
  }
  refuses(() => only(LONG, [{ ...mark("ETH", "2946.3"), state: "live" } as unknown as HyperliquidPositionMark]),
    /neither observed nor unknown/, "state");
});

test("the module only reads: two pure functions, and the snapshot is left as it was", () => {
  // The second one is for the portfolio. The test of the package entry shows that no other package gets it.
  assert.deepEqual(Object.keys(positionsModule), ["hyperliquidPositionsView", "readHyperliquidPositions"]);
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  // Fresh copies, because freezing the shared fixtures would also change the other tests.
  const snapshot = freeze(structuredClone({ account: account(SHORT, LONG), marks: MARKS, nowMs: NOW }));
  const first = hyperliquidPositionsView(snapshot);
  assert.deepEqual(hyperliquidPositionsView(snapshot), first);
  assert.deepEqual(positionsOf(first).map(({ coin }) => coin), ["DOGE", "ETH"]);
});
