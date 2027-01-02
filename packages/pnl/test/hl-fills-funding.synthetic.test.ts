import assert from "node:assert/strict";
import { test } from "node:test";
import * as entry from "../src/index.js";
// Through the package entry, the way a consumer gets it.
import {
  PnlError, hyperliquidAccountHistory, hyperliquidPositionsView,
  type HyperliquidAccountHistory, type HyperliquidAccountHistoryOptions, type HyperliquidAccountRequest,
  type HyperliquidCoinResult,
} from "../src/index.js";

// Invented accounts, trades and orders, shaped like answers of the venue. No network.
const DAY = 86_400_000;
const TODAY = 20_816 * DAY;
const NOW = TODAY + 3_600_000;
const USER = "0x" + "Ab".repeat(20);
const OTHER = "0x" + "cd".repeat(20);

type Json = Record<string, unknown>;

/** Opens a long of 2 ETH. Every field that the venue sends is there. */
const FILL: Json = {
  coin: "ETH", px: "3000.5", sz: "2.0", side: "B", time: TODAY + 1_000, startPosition: "0.0", dir: "Open Long",
  closedPnl: "0.0", hash: "0x" + "00".repeat(32), oid: 700, crossed: true, fee: "2.70045", tid: 900, feeToken: "USDC",
  twapId: null,
};
/** Closes it with a loss of 10.25, and earns a rebate. */
const CLOSE: Json = {
  ...FILL, px: "2995.375", side: "A", time: TODAY + 2_000, startPosition: "2.0", dir: "Close Long",
  closedPnl: "-10.25", oid: 701, crossed: false, fee: "-0.100001", tid: 901,
};

function payment(time: number, usdc: string, more: Json = {}): Json {
  const delta = { type: "funding", coin: "ETH", usdc, szi: "2.0", fundingRate: "0.0000125", nSamples: null, ...more };
  return { time, hash: "0x" + "00".repeat(32), delta };
}

const ORDER: Json = {
  coin: "ETH", side: "A", limitPx: "3100.0", sz: "0.5", oid: 800, timestamp: TODAY + 500, origSz: "2.0",
};
/** The same order in the answer that tells a stop from a limit order. */
const described = (order: Json, more: Json = {}): Json => ({
  ...order, isTrigger: false, triggerPx: "0.0", triggerCondition: "N/A", children: [], isPositionTpsl: false,
  reduceOnly: false, orderType: "Limit", tif: "Gtc", cloid: null, ...more,
});

/** `count` fills that open and close one ETH in turn, `perMoment` of them in each millisecond. */
const fillsOf = (count: number, perMoment = 1): Json[] => Array.from({ length: count }, (_, at) => ({
  ...FILL, side: at % 2 === 0 ? "B" : "A", sz: "1.0", startPosition: at % 2 === 0 ? "0.0" : "1.0",
  closedPnl: "0.000001", fee: "0.0", tid: at + 1, oid: at + 1, time: TODAY + Math.floor(at / perMoment),
}));

interface Lists {
  readonly fills?: readonly Json[];
  readonly funding?: readonly Json[];
  readonly orders?: readonly Json[];
  readonly details?: readonly Json[];
  readonly pageLength?: number;
}

/** Serves pages like the venue does. A page has the oldest records in range, up to the page length. */
function venue({ fills = [], funding = [], orders = [], details = [], pageLength = 2_000 }: Lists) {
  const requests: HyperliquidAccountRequest[] = [];
  const answer = (request: HyperliquidAccountRequest): readonly Json[] => {
    if (!("startTime" in request)) return request.type === "openOrders" ? orders : details;
    return (request.type === "userFillsByTime" ? fills : funding)
      .filter(({ time }) => (time as number) >= request.startTime && (time as number) <= request.endTime)
      .slice(0, pageLength);
  };
  // A copy, like the decoded JSON of a new answer.
  const read = async (request: HyperliquidAccountRequest) => {
    requests.push(request);
    return { body: structuredClone(answer(request)) as unknown };
  };
  return { read, requests };
}

const historyOf = (lists: Lists, options: Partial<HyperliquidAccountHistoryOptions> = {}): Promise<HyperliquidAccountHistory> =>
  hyperliquidAccountHistory({ read: venue(lists).read, user: USER, nowMs: () => NOW, ...options });

const complete = (value: string) => ({ status: "complete", value });

function result(history: HyperliquidAccountHistory, coin = "ETH"): HyperliquidCoinResult {
  const found = history.coins.filter((candidate) => candidate.coin === coin);
  assert.equal(found.length, 1, coin);
  return found[0]!;
}

async function refuses(history: Promise<unknown>, message: RegExp, label?: string): Promise<void> {
  await assert.rejects(history, (error: unknown) => {
    assert.ok(error instanceof PnlError, label);
    assert.match(error.message, /^Hyperliquid history refused: [A-Za-z0-9' -]+$/, label);
    assert.match(error.message, message, label);
    return true;
  }, label);
}

test("shows fills, funding, an open order and the exact result of a coin", async () => {
  const funding = [payment(TODAY + 1_500, "-3.625312"), payment(TODAY + 1_800, "0.5")];
  const history = await historyOf({ fills: [FILL, CLOSE], funding, orders: [ORDER], details: [described(ORDER)] });
  const common = { coin: "ETH", size: "2.0", feeAsset: "USDC", liquidated: false };
  const paid = { coin: "ETH", payments: 1, rate: "0.0000125", position: "2.0" };
  assert.deepEqual(history, {
    network: "testnet", user: USER.toLowerCase(), sinceMs: 0, untilMs: NOW, otherMarketFills: 0,
    coins: [{
      coin: "ETH", asset: "USDC", fillCount: 2, closedPnl: complete("-10.25"),
      // 2.70045 - 0.100001, then -3.625312 + 0.5, then -10.25 - 2.600449 - 3.125312.
      fees: complete("2.600449"), funding: complete("-3.125312"), realizedResult: complete("-15.975761"),
    }],
    fills: {
      problems: [],
      records: [
        {
          ...common, timeMs: TODAY + 1_000, tradeId: 900, orderId: 700, side: "buy", direction: "open-long",
          price: "3000.5", positionBefore: "0.0", closedPnl: "0.0", fee: "2.70045", liquidity: "taker",
        },
        {
          ...common, timeMs: TODAY + 2_000, tradeId: 901, orderId: 701, side: "sell", direction: "close-long",
          price: "2995.375", positionBefore: "2.0", closedPnl: "-10.25", fee: "-0.100001", liquidity: "maker",
        },
      ],
    },
    funding: {
      problems: [],
      records: [{ ...paid, timeMs: TODAY + 1_500, amount: "-3.625312" }, { ...paid, timeMs: TODAY + 1_800, amount: "0.5" }],
    },
    mainDexOpenOrders: {
      problems: [],
      records: [{
        coin: "ETH", orderId: 800, placedAtMs: TODAY + 500, side: "sell", type: "limit", limitPrice: "3100.0",
        triggerPrice: null, size: "0.5", reduceOnly: false,
      }],
    },
  });
});

test("the positions view is also exported by the package", () => {
  const account = { time: NOW, assetPositions: [] };
  assert.deepEqual(hyperliquidPositionsView({ account, marks: [], nowMs: NOW }),
    { scope: "main-dex", venueTimeMs: NOW, status: "observed", positions: [] });
  // The reader without an age check stays inside the package.
  assert.equal("readHyperliquidPositions" in entry, false);
});

test("sends only read requests for the public address, and names the testnet each time", async () => {
  const { read, requests } = venue({ fills: [FILL] });
  const networks: string[] = [];
  await hyperliquidAccountHistory({
    user: USER, nowMs: () => NOW,
    read: (request, { network }) => { networks.push(network); return read(request); },
  });
  const user = USER.toLowerCase(), range = { user, endTime: NOW };
  assert.deepEqual(requests, [
    { type: "userFillsByTime", ...range, startTime: 0 }, { type: "userFillsByTime", ...range, startTime: TODAY + 1_000 },
    { type: "userFunding", ...range, startTime: 0 }, { type: "openOrders", user }, { type: "frontendOpenOrders", user },
  ]);
  assert.deepEqual(networks, requests.map(() => "testnet"));
});

test("refuses bad options before any request, without repeating them", async () => {
  const bad: readonly [Json, RegExp][] = [
    [{ network: "mainnet" }, /only the testnet/], [{ network: "" }, /only the testnet/], [{ network: null }, /only the testnet/],
    ...["", "0x12", USER + "00", USER.slice(2), " " + USER, USER + "\n", OTHER.replace("c", "g"), undefined, 7]
      .map((user): [Json, RegExp] => [{ user }, /public address/]),
    // A private key has more digits. It must not get into the message.
    [{ user: "0x" + "11".repeat(32) }, /public address$/],
    ...[TODAY + 1, TODAY + DAY, 0.5].map((sinceMs): [Json, RegExp] => [{ sinceMs }, /the start must be/]),
    ...[-DAY, NaN, Infinity, "0"].map((sinceMs): [Json, RegExp] => [{ sinceMs }, /the start must be/]),
    ...[0, -1, 1.5, NaN, Infinity].map((maxPages): [Json, RegExp] => [{ maxPages }, /page limit/]),
    ...[NaN, 0, 1.5].map((now): [Json, RegExp] => [{ nowMs: () => now }, /clock/]),
  ];
  for (const [options, message] of bad) {
    const { read, requests } = venue({});
    await refuses(historyOf({}, { read, ...options }), message, JSON.stringify(options));
    assert.equal(requests.length, 0);
  }
  // Otherwise a wiring mistake would pass for a failed request.
  await refuses(historyOf({}, { read: null as unknown as HyperliquidAccountHistoryOptions["read"] }), /a reader is needed/);
});

test("reads every record once, whatever the page length", async () => {
  // Three records per moment, so most page ends cut a moment in two.
  const fills = fillsOf(60, 3);
  const funding = Array.from({ length: 40 }, (_, at) =>
    payment(TODAY + Math.floor(at / 3) * 1_000, at % 2 === 0 ? "-0.3" : "0.1", { coin: ["ETH", "BTC", "SOL"][at % 3] }));
  const whole = await historyOf({ fills, funding });
  assert.equal(result(whole).closedPnl.status, "complete");
  assert.deepEqual(result(whole).closedPnl, complete("0.00006"));
  assert.deepEqual(whole.fills.records.map(({ tradeId }) => tradeId), fills.map(({ tid }) => tid));
  assert.equal(whole.funding.records.length, 40);
  // Entries 0, 3, ... 39 are ETH: seven times -0.3 and seven times 0.1.
  assert.deepEqual(result(whole).funding, complete("-1.4"));
  for (const pageLength of [4, 5, 6, 7, 11, 19, 20, 39, 40, 41, 59, 60, 61]) {
    assert.deepEqual(await historyOf({ fills, funding, pageLength }, { maxPages: 100 }), whole, "pages of " + pageLength);
  }
});

test("a record that comes twice on one page counts once", async () => {
  const history = await historyOf({ fills: [FILL, FILL, CLOSE], funding: [payment(NOW, "-1.5"), payment(NOW, "-1.5")] });
  assert.deepEqual([history.fills.records.length, history.funding.records.length], [2, 1]);
  assert.deepEqual(result(history).realizedResult, complete("-14.350449"));
});

test("fills that differ only in their order are both kept", async () => {
  // The account met itself in one trade, so both sides share the time, coin and trade id.
  const history = await historyOf({ fills: [FILL, { ...CLOSE, time: FILL.time, tid: FILL.tid }] });
  assert.deepEqual(history.fills.records.map(({ orderId }) => orderId), [700, 701]);
  assert.deepEqual(history.fills.problems, []);
});

test("two versions of one record are refused", async () => {
  await refuses(historyOf({ fills: [FILL, { ...FILL, closedPnl: "5.0" }] }), /two versions/);
  await refuses(historyOf({ funding: [payment(NOW, "-1.5"), payment(NOW, "1.5")] }), /two versions/);
});

test("sums are exact where a float would round", async () => {
  const fills = [
    { ...FILL, closedPnl: "9007199254740993.000001", fee: "0.1" },
    { ...CLOSE, closedPnl: "0.000000000000000001", fee: "0.2" },
  ];
  const { closedPnl, fees, realizedResult } = result(await historyOf({ fills }));
  assert.deepEqual([closedPnl, fees, realizedResult], [
    complete("9007199254740993.000001000000000001"), complete("0.3"), complete("9007199254740992.700001000000000001"),
  ]);
});

test("rebates and funding can turn a loss into a gain, and a zero has no sign", async () => {
  const fills = [{ ...FILL, fee: "-1.0" }, { ...CLOSE, closedPnl: "-0.5", fee: "-0.0" }];
  const history = await historyOf({ fills, funding: [payment(NOW, "0.25")] }), earned = result(history);
  assert.deepEqual(history.fills.records.map(({ fee }) => fee), ["-1.0", "0.0"]);
  assert.deepEqual([earned.fees, earned.funding, earned.realizedResult], [complete("-1"), complete("0.25"), complete("0.75")]);
  const even = result(await historyOf({ fills, funding: [payment(NOW, "-0.5")] }));
  assert.deepEqual(even.realizedResult, complete("0"));
});

test("a merged funding record keeps its sum and says how many payments it holds", async () => {
  const merged = payment(TODAY - DAY, "72.18532", { nSamples: 24, szi: "-3.3400625" });
  const history = await historyOf({ funding: [merged, payment(TODAY, "-0.1")] }, { sinceMs: TODAY - DAY });
  assert.deepEqual(history.funding.records.map(({ amount, payments, position }) => [amount, payments, position]),
    [["72.18532", 24, "-3.3400625"], ["-0.1", 1, "2.0"]]);
  assert.deepEqual(result(history).funding, complete("72.08532"));
});

/** The result has no full total for the fills, and nothing in it is called `value`. */
function assertPartial(part: HyperliquidCoinResult["fees"], knownValue: string, problems: readonly string[]): void {
  assert.deepEqual(part, { status: "incomplete", knownValue, problems });
}

test("a failed page leaves a marked, partial history", async () => {
  const lists = { fills: fillsOf(6), funding: [payment(NOW, "-2.5")], orders: [ORDER], pageLength: 4 };
  const { read, requests } = venue(lists);
  const history = await historyOf({}, {
    read: (request) => requests.length === 1 ? (requests.push(request), Promise.reject(new Error("429"))) : read(request),
  });
  assert.deepEqual([history.fills.records.length, history.fills.problems], [4, ["read-failed"]]);
  const { closedPnl, fees, funding, realizedResult } = result(history);
  assertPartial(closedPnl, "0.000004", ["read-failed"]);
  assertPartial(fees, "0", ["read-failed"]);
  assertPartial(realizedResult, "-2.499996", ["read-failed"]);
  // Funding was read on its own, and is whole.
  assert.deepEqual([funding, history.funding.problems], [complete("-2.5"), []]);
  assert.equal(history.mainDexOpenOrders.records.length, 1);
});

test("a reader that always fails never looks like an empty account", async () => {
  const failing: readonly HyperliquidAccountHistoryOptions["read"][] = [
    () => Promise.reject(new Error("offline")), () => { throw new Error("offline"); },
    async () => undefined as unknown as { body: unknown },
  ];
  for (const read of failing) {
    const { coins, fills, funding, mainDexOpenOrders } = await historyOf({}, { read });
    const nothing = { records: [], problems: ["read-failed"] };
    assert.deepEqual([coins, fills, funding, mainDexOpenOrders], [[], nothing, nothing, nothing]);
  }
  const empty = { records: [], problems: [] };
  const { fills, funding, mainDexOpenOrders } = await historyOf({});
  assert.deepEqual([fills, funding, mainDexOpenOrders], [empty, empty, empty]);
});

test("failed funding leaves the fill totals complete", async () => {
  const { read } = venue({ fills: [FILL, CLOSE] });
  const history = await historyOf({}, {
    read: (request) => request.type === "userFunding" ? Promise.reject(new Error("offline")) : read(request),
  });
  const { closedPnl, funding, realizedResult } = result(history);
  assert.deepEqual(closedPnl, complete("-10.25"));
  assertPartial(funding, "0", ["read-failed"]);
  assertPartial(realizedResult, "-12.850449", ["read-failed"]);
});

test("the page limit stops a long history and marks it", async () => {
  const { read, requests } = venue({ fills: fillsOf(20), funding: [payment(NOW, "1.0")], pageLength: 4 });
  const history = await historyOf({}, { read, maxPages: 3 });
  assert.equal(requests.filter(({ type }) => type === "userFillsByTime").length, 3);
  // Each page after the first repeats one record.
  assert.deepEqual([history.fills.records.length, history.fills.problems], [10, ["page-limit"]]);
  assertPartial(result(history).closedPnl, "0.00001", ["page-limit"]);
  assert.deepEqual(result(history).funding, complete("1"));
});

test("one problem of both parts is named once in the result", async () => {
  const funding = [1, 2, 3].map((at) => payment(TODAY + at, "0.1"));
  const history = await historyOf({ fills: fillsOf(3), funding }, { maxPages: 1 });
  assertPartial(result(history).realizedResult, "0.300003", ["page-limit"]);
});

test("ten thousand fills are marked, because the venue drops older ones", async () => {
  const under = await historyOf({ fills: fillsOf(9_999) });
  assert.deepEqual([under.fills.records.length, under.fills.problems], [9_999, []]);
  // Fills of other markets count against the same limit.
  const spot = { ...FILL, coin: "@107", time: NOW };
  const over = await historyOf({ fills: [...fillsOf(9_999), spot] });
  assert.deepEqual([over.fills.records.length, over.fills.problems], [9_999, ["venue-limit"]]);
  assertPartial(result(over).closedPnl, "0.009999", ["venue-limit"]);
});

test("a moment with more records than one page is marked, and the reading ends", async () => {
  const at = (count: number) => Array.from({ length: count }, (_, coin) => payment(TODAY, "0.01", { coin: "C" + coin }));
  const { read, requests } = venue({ funding: at(501), pageLength: 500 });
  const crowded = await historyOf({}, { read });
  assert.deepEqual([crowded.funding.records.length, crowded.funding.problems], [500, ["crowded-moment"]]);
  assert.equal(requests.filter(({ type }) => type === "userFunding").length, 2);
  assertPartial(result(crowded, "C0").funding, "0.01", ["crowded-moment"]);
  const fits = await historyOf({ funding: at(499), pageLength: 500 });
  assert.deepEqual([fits.funding.records.length, fits.funding.problems], [499, []]);
});

test("a page that does not repeat the last record is not the end", async () => {
  const fills = fillsOf(6);
  // The next node knows nothing yet, or the venue has merged the record away.
  for (const second of [[], fills.slice(4)]) {
    let pages = 0;
    const { read } = venue({});
    const history = await historyOf({}, {
      read: async (request) => request.type !== "userFillsByTime" ? read(request) : { body: pages++ === 0 ? fills.slice(0, 4) : second },
    });
    assert.deepEqual([history.fills.records.length, history.fills.problems], [4, ["changed"]]);
    assertPartial(result(history).closedPnl, "0.000004", ["changed"]);
  }
});

test("a position that moves without a fill marks only that coin", async () => {
  const other = { ...FILL, coin: "BTC", tid: 1, oid: 1 };
  const history = await historyOf({ fills: [FILL, other, { ...CLOSE, startPosition: "3.0" }], funding: [payment(NOW, "-1.0")] });
  assert.deepEqual(history.fills.problems, ["position-gap"]);
  assertPartial(result(history).closedPnl, "-10.25", ["position-gap"]);
  assertPartial(result(history).realizedResult, "-13.850449", ["position-gap"]);
  assert.deepEqual(result(history).funding, complete("-1"));
  assert.deepEqual(result(history, "BTC").realizedResult, complete("-2.70045"));
});

test("a full history must begin without a position, a later start need not", async () => {
  const all = await historyOf({ fills: [CLOSE] });
  assert.deepEqual(all.fills.problems, ["position-gap"]);
  const { read, requests } = venue({ fills: [FILL, { ...CLOSE, time: TODAY + DAY }] });
  const later = await historyOf({}, { read, sinceMs: TODAY + DAY, nowMs: () => NOW + DAY });
  assert.equal((requests[0] as { startTime: number }).startTime, TODAY + DAY);
  assert.deepEqual([later.sinceMs, later.fills.problems], [TODAY + DAY, []]);
  assert.deepEqual(result(later).closedPnl, complete("-10.25"));
});

test("the direction follows from the position before the fill", async () => {
  const cases = [
    ["0.0", "B", "open-long"], ["1.0", "B", "open-long"], ["2.0", "A", "close-long"], ["5.0", "A", "close-long"],
    ["0.0", "A", "open-short"], ["-1.0", "A", "open-short"], ["-2.0", "B", "close-short"], ["-5.0", "B", "close-short"],
    ["1.0", "A", "long-to-short"], ["-1.0", "B", "short-to-long"], ["-0.0", "A", "open-short"],
  ] as const;
  for (const [startPosition, side, direction] of cases) {
    const { fills } = await historyOf({ fills: [{ ...FILL, startPosition, side }] });
    assert.equal(fills.records[0]!.direction, direction, startPosition + side);
  }
});

test("a liquidation is marked for the account that was liquidated only", async () => {
  for (const [liquidatedUser, liquidated] of [[USER, true], [USER.toLowerCase(), true], [OTHER, false]] as const) {
    const liquidation = { liquidatedUser, markPx: "2995.0", method: "market" };
    const { fills } = await historyOf({ fills: [{ ...FILL, liquidation }] });
    assert.equal(fills.records[0]!.liquidated, liquidated);
  }
});

test("spot and outcome markets are counted but stay out of the perpetual figures", async () => {
  const others = ["@107", "PURR/USDC", "#238460", "+10"];
  const history = await historyOf({
    fills: [FILL, ...others.map((coin, at) => ({ ...CLOSE, coin, tid: at, feeToken: "HYPE" })), CLOSE],
    orders: [ORDER, { ...ORDER, coin: "@107", oid: 5 }],
  });
  assert.deepEqual([history.otherMarketFills, history.coins.map(({ coin }) => coin)], [4, ["ETH"]]);
  assert.deepEqual(result(history).realizedResult, complete("-12.850449"));
  assert.deepEqual(history.mainDexOpenOrders.records.map(({ orderId }) => orderId), [800]);
});

test("a coin on a builder's dex is in the collateral of that dex", async () => {
  const names = ["abc:ETH", "i<3fl:TEST", "__proto__"];
  const history = await historyOf({
    fills: [FILL, { ...FILL, coin: "abc:ETH", feeToken: "USDH", tid: 1 }],
    funding: [payment(NOW, "1.0", { coin: "i<3fl:TEST" })],
  });
  assert.deepEqual(history.coins.map(({ coin, asset }) => [coin, asset]),
    [["ETH", "USDC"], [names[0], "USDH"], [names[1], null]]);
  assert.deepEqual(result(history, names[1]).realizedResult, complete("1"));
  // The fees and the PnL of a coin must share one asset, or their difference means nothing.
  await refuses(historyOf({ fills: [{ ...FILL, feeToken: "HYPE" }] }), /not in its collateral/);
  await refuses(historyOf({
    fills: [{ ...FILL, coin: "abc:ETH", feeToken: "USDH" }, { ...CLOSE, coin: "abc:ETH", feeToken: "USDC" }],
  }), /not in its collateral/);
  for (const coin of [names[2], "", ":", "abc:", ":ETH", "ETH-1", "@x", "#", "a/b/c", "BTC\n"]) {
    await refuses(historyOf({ fills: [{ ...FILL, coin }] }), /coin/, JSON.stringify(coin));
  }
});

test("an order shows its trigger, and an undescribed order is unknown", async () => {
  const stop = { ...ORDER, oid: 801, limitPx: "49847.0", reduceOnly: true };
  const cases = [
    ["Stop Market", "stop-market"], ["Stop Limit", "stop-limit"],
    ["Take Profit Market", "take-profit-market"], ["Take Profit Limit", "take-profit-limit"],
  ] as const;
  for (const [orderType, type] of cases) {
    const details = [described(ORDER), described(stop, { isTrigger: true, triggerPx: "48395.0", orderType, reduceOnly: true })];
    const { records } = (await historyOf({ orders: [stop, ORDER], details })).mainDexOpenOrders;
    assert.deepEqual(records.map((order) => [order.orderId, order.type, order.triggerPrice, order.limitPrice, order.reduceOnly]),
      [[801, type, "48395.0", "49847.0", true], [800, "limit", null, "3100.0", false]]);
  }
  // Not described, or of a new type. Every request worked, so nothing failed here.
  const undescribed = [
    historyOf({ orders: [ORDER] }), historyOf({ orders: [ORDER], details: [described(ORDER, { orderType: "Scale" })] }),
    historyOf({ orders: [ORDER], details: [described(ORDER, { isTrigger: true, triggerPx: "1.0", orderType: "Scale" })] }),
  ];
  for (const history of await Promise.all(undescribed)) {
    const { records: [order], problems } = history.mainDexOpenOrders;
    assert.deepEqual([order!.type, order!.triggerPrice, problems], ["unknown", null, []]);
  }
});

/** Every way in which a reader can fail. */
const FAILURES: readonly (() => Promise<{ body: unknown }>)[] = [
  () => Promise.reject(new Error("offline")), () => { throw new Error("offline"); },
  async () => undefined as unknown as { body: unknown },
];
type RequestType = HyperliquidAccountRequest["type"];

test("a details failure keeps the orders and reports details-failed", async () => {
  // This stop waits for 48395. Without the details, it looks like a limit order at 49847.
  const stop = { ...ORDER, coin: "BTC", oid: 801, limitPx: "49847.0", sz: "0.0", reduceOnly: true };
  const details = [described(stop, { isTrigger: true, triggerPx: "48395.0", orderType: "Stop Market" }), described(ORDER)];
  const lists = { fills: [FILL, CLOSE], funding: [payment(NOW, "0.5")], orders: [stop, ORDER], details };
  const whole = await historyOf(lists);
  assert.deepEqual(whole.mainDexOpenOrders.problems, []);
  assert.deepEqual(whole.mainDexOpenOrders.records.map(({ type, triggerPrice }) => [type, triggerPrice]),
    [["stop-market", "48395.0"], ["limit", null]]);

  for (const fail of FAILURES) {
    const { read } = venue(lists);
    const history = await historyOf({}, { read: (request) => request.type === "frontendOpenOrders" ? fail() : read(request) });
    assert.deepEqual(history, {
      // Fills, funding and results do not depend on it.
      ...whole,
      mainDexOpenOrders: {
        problems: ["details-failed"],
        records: whole.mainDexOpenOrders.records.map((order) => ({ ...order, type: "unknown", triggerPrice: null })),
      },
    });
    // It is named without any order too, because the failure is a fact of its own.
    const none = await historyOf({}, { read: (request) => request.type === "frontendOpenOrders" ? fail() : venue({}).read(request) });
    assert.deepEqual(none.mainDexOpenOrders, { records: [], problems: ["details-failed"] });
  }
});

test("a list failure still reports read-failed", async () => {
  const problemsWithout = async (failing: readonly RequestType[], fail: (typeof FAILURES)[number]) => {
    const { read } = venue({ orders: [ORDER], details: [described(ORDER)] });
    const { mainDexOpenOrders, fills, funding } =
      await historyOf({}, { read: (request) => failing.includes(request.type) ? fail() : read(request) });
    assert.deepEqual([fills.problems, funding.problems], [[], []]);
    return [mainDexOpenOrders.records.length, ...mainDexOpenOrders.problems];
  };
  for (const fail of FAILURES) {
    // The details alone do not make an order. Nobody knows whether it is still open.
    assert.deepEqual(await problemsWithout(["openOrders"], fail), [0, "read-failed"]);
    assert.deepEqual(await problemsWithout(["openOrders", "frontendOpenOrders"], fail), [0, "read-failed"]);
    // Here only the other request failed. The two are told apart.
    assert.deepEqual(await problemsWithout(["frontendOpenOrders"], fail), [1, "details-failed"]);
  }
});

test("the history reads stay sequential, also after a failed one", async () => {
  // Fills and funding take three pages each. The third one shows the end.
  const lists = {
    fills: fillsOf(4), funding: [1, 2, 3, 4].map((at) => payment(TODAY + at, "0.1")), orders: [ORDER],
    details: [described(ORDER)], pageLength: 3,
  };
  const inOrder: readonly RequestType[] = [
    "userFillsByTime", "userFillsByTime", "userFillsByTime", "userFunding", "userFunding", "userFunding", "openOrders",
    "frontendOpenOrders",
  ];
  /** `types` has the requests in order. `most` is how many waited at the same moment. */
  const sentWhile = async (failing: RequestType | undefined) => {
    const { read, requests } = venue(lists);
    let waiting = 0, most = 0;
    const { fills, funding, mainDexOpenOrders } = await historyOf({}, {
      read: async (request) => {
        waiting += 1;
        most = Math.max(most, waiting);
        // Any other request has time to start before this answer.
        await new Promise((resolve) => { setImmediate(resolve); });
        const reply = await read(request);
        waiting -= 1;
        if (request.type === failing) throw new Error("status 429");
        return reply;
      },
    });
    const problems = [fills.problems, funding.problems, mainDexOpenOrders.problems];
    return { most, types: requests.map(({ type }) => type), problems };
  };
  assert.deepEqual(await sentWhile(undefined), { most: 1, types: inOrder, problems: [[], [], []] });
  // A chain ends with its first failure, and the next one begins after that.
  assert.deepEqual(await sentWhile("userFillsByTime"), { most: 1, types: inOrder.slice(2), problems: [["read-failed"], [], []] });
  assert.deepEqual(await sentWhile("userFunding"),
    { most: 1, types: inOrder.filter((type, at) => at < 4 || type !== "userFunding"), problems: [[], ["read-failed"], []] });
  assert.deepEqual(await sentWhile("frontendOpenOrders"), { most: 1, types: inOrder, problems: [[], [], ["details-failed"]] });
});

test("an order without a size has none, and a repeated order is refused", async () => {
  const { records } = (await historyOf({ orders: [{ ...ORDER, sz: "0.0" }] })).mainDexOpenOrders;
  assert.equal(records[0]!.size, null);
  await refuses(historyOf({ orders: [ORDER, { ...ORDER, oid: 5 }, ORDER] }), /listed twice/);
});

test("a malformed answer is refused without repeating it", async () => {
  const notDecimal = [0, null, undefined, "", " 1", "+1", "--1", "01", ".5", "1.", "1e3", "0x10", "1,000", "1\n", "NaN", "<b>",
    "9".repeat(31), "0." + "1".repeat(31)];
  const notWhole = ["1", null, 1.5, -1, NaN, 2 ** 53];
  const bad: readonly [string, readonly unknown[], (value: unknown) => Lists][] = [
    ...["px", "sz", "startPosition", "closedPnl", "fee"].map((field): [string, unknown[], (value: unknown) => Lists] =>
      [field, notDecimal, (value) => ({ fills: [{ ...FILL, [field]: value }] })]),
    ...["px", "sz"].map((field): [string, unknown[], (value: unknown) => Lists] =>
      [field, ["-1.0"], (value) => ({ fills: [{ ...FILL, [field]: value }] })]),
    ["sz", ["0.0"], (sz) => ({ fills: [{ ...FILL, sz }] })],
    ...["tid", "oid"].map((field): [string, unknown[], (value: unknown) => Lists] =>
      [field, notWhole, (value) => ({ fills: [{ ...FILL, [field]: value }] })]),
    ["side", ["b", "buy", null], (side) => ({ fills: [{ ...FILL, side }] })],
    ["crossed", ["true", null, 1], (crossed) => ({ fills: [{ ...FILL, crossed }] })],
    ["feeToken", ["", null, 0], (feeToken) => ({ fills: [{ ...FILL, feeToken }] })],
    ["liquidation", ["yes", {}, { liquidatedUser: 1 }], (liquidation) => ({ fills: [{ ...FILL, liquidation }] })],
    ...["usdc", "szi", "fundingRate"].map((field): [string, unknown[], (value: unknown) => Lists] =>
      [field, notDecimal, (value) => ({ funding: [payment(NOW, "1.0", { [field]: value })] })]),
    ["nSamples", ["1", 0, 1.5, -1], (nSamples) => ({ funding: [payment(NOW, "1.0", { nSamples })] })],
    ["type", ["deposit", null], (type) => ({ funding: [payment(NOW, "1.0", { type })] })],
    ["funding coin", ["@107", "", null], (coin) => ({ funding: [payment(NOW, "1.0", { coin })] })],
    ["delta", [null, "1.0"], (delta) => ({ funding: [{ time: NOW, delta }] })],
    ...["limitPx", "sz"].map((field): [string, unknown[], (value: unknown) => Lists] =>
      [field, [...notDecimal, "-1.0"], (value) => ({ orders: [{ ...ORDER, [field]: value }] })]),
    ...["oid", "timestamp"].map((field): [string, unknown[], (value: unknown) => Lists] =>
      [field, notWhole, (value) => ({ orders: [{ ...ORDER, [field]: value }] })]),
    ["reduceOnly", ["true", null], (reduceOnly) => ({ orders: [{ ...ORDER, reduceOnly }] })],
    ["isTrigger", ["true", null], (isTrigger) => ({ orders: [ORDER], details: [described(ORDER, { isTrigger })] })],
    ["triggerPx", ["-1.0", null], (triggerPx) =>
      ({ orders: [ORDER], details: [described(ORDER, { isTrigger: true, orderType: "Stop Limit", triggerPx })] })],
  ];
  for (const [field, values, lists] of bad) {
    for (const value of values) await refuses(historyOf(lists(value)), /./, field + " " + JSON.stringify(value));
  }
});

test("an answer that is no list, is far too long, or leaves its time range is refused", async () => {
  const requestTypes = ["userFillsByTime", "userFunding", "openOrders", "frontendOpenOrders"] as const;
  for (const type of requestTypes) {
    const answerWith = (body: unknown) => {
      const { read } = venue({ orders: [ORDER] });
      return historyOf({}, { read: async (request) => request.type === type ? { body } : read(request) });
    };
    for (const body of [null, {}, "[]", Array.from({ length: 10_001 }, () => null)]) {
      await refuses(answerWith(body), /must be a list of normal length/, type);
    }
    // Short enough, but not a record.
    await refuses(answerWith([null]), /must be an object/, type);
  }
  const pages: readonly Json[][] = [
    [CLOSE, FILL], [{ ...FILL, time: NOW + 1 }], [{ ...FILL, time: TODAY - 1 }],
  ];
  for (const body of pages) {
    const { read } = venue({});
    await refuses(historyOf({}, {
      sinceMs: TODAY, read: async (request) => request.type === "userFillsByTime" ? { body } : read(request),
    }), /out of order or outside/);
  }
});

test("a venue that never ends is cut off", async () => {
  let time = TODAY, sent = 0;
  const { read } = venue({});
  const history = await historyOf({}, {
    // Every page repeats its last moment and adds a new one.
    read: async (request) => {
      if (request.type !== "userFunding") return read(request);
      sent += 1;
      return { body: [payment(time, "1.0"), payment(time += 1, "1.0")] };
    },
  });
  assert.deepEqual([sent, history.funding.records.length, history.funding.problems], [10, 11, ["page-limit"]]);
});

test("an abort rejects with its reason and sends nothing more", async () => {
  const reason = new Error("the user left");
  const { read, requests } = venue({ fills: [FILL, CLOSE] });
  await assert.rejects(historyOf({}, { read, signal: AbortSignal.abort(reason) }), (error) => error === reason);
  assert.equal(requests.length, 0);

  // During a request, both for a reader that then fails and for one that ignores the signal.
  for (const fails of [true, false]) {
    const controller = new AbortController();
    let sent = 0;
    await assert.rejects(historyOf({}, {
      signal: controller.signal,
      read: async (request, { signal }) => {
        sent += 1;
        assert.equal(signal, controller.signal);
        controller.abort(reason);
        if (fails) throw new Error("socket closed");
        return read(request);
      },
    }), (error) => error === reason);
    assert.equal(sent, 1);
  }

  // During the last request, after which nothing else would notice.
  const late = new AbortController();
  await assert.rejects(historyOf({}, {
    signal: late.signal,
    read: async (request) => {
      if (request.type === "frontendOpenOrders") late.abort(reason);
      return venue({}).read(request);
    },
  }), (error) => error === reason);
});
