import assert from "node:assert/strict";
import { test } from "node:test";
import * as hyperliquid from "../src/hyperliquid-market-data.js";
import {
  createHyperliquidMarketData, HyperliquidResponseError,
  type HyperliquidBook, type HyperliquidMark, type HyperliquidMarket, type HyperliquidMarkets,
  type HyperliquidReply, type HyperliquidRequest,
} from "../src/hyperliquid-market-data.js";

// Synthetic values in the shape of the public info endpoint. No test opens a connection.
const NOW = 1_800_000_000_000;
const network = "testnet";
const MAX_AGE = 10_000;
const AHEAD = 2_000;

const market = (name: string, more: object = {}) =>
  ({ szDecimals: 2, name, maxLeverage: 10, marginTableId: 10, ...more });
const meta = (...universe: unknown[]) => ({ universe, marginTables: [], collateralToken: 0 });
const context = (markPx: unknown) => ({
  funding: "0.0000125", openInterest: "60.18858", prevDayPx: "7.0", dayNtlVlm: "9.0", premium: null,
  oraclePx: "7.5", markPx, midPx: null, impactPxs: null, dayBaseVlm: "1.0",
});
const level = (px: unknown, sz: unknown = "1.5", n: unknown = 1) => ({ px, sz, n });
const book = (more: object = {}) => ({
  coin: "BTC", time: NOW - 700,
  levels: [[level("48358.0", "0.61932", 1), level("48344.5", "1.24061", 3)], [level("48369.0", "0.61976", 2)]],
  ...more,
});
const levels = (bids: unknown, asks: unknown) => book({ levels: [bids, asks] });

/** Answers every request with `body`, sent through JSON as the venue does, and records the requests. */
function client(body: unknown, { receivedAtMs = NOW - 5, maxAgeMs = MAX_AGE, now = NOW } = {}) {
  const requests: HyperliquidRequest[] = [];
  const api = createHyperliquidMarketData({
    network, read: async (request): Promise<HyperliquidReply> => {
      requests.push(request);
      return { body: JSON.parse(JSON.stringify(body)) as unknown, receivedAtMs };
    },
    maxAgeMs, nowMs: () => now,
  });
  return { api, requests };
}
const refused = (code: HyperliquidResponseError["code"]) => (error: unknown): boolean => {
  assert.ok(error instanceof HyperliquidResponseError, String(error));
  assert.equal(error.code, code, error.message);
  assert.ok(error.message.startsWith("Hyperliquid response refused, " + code + ": "), error.message);
  assert.equal(error.name, "HyperliquidResponseError");
  return true;
};

/** Everything that is not a plain decimal string, though several convert to a number. */
const NOT_DECIMAL = [
  48358, 0, true, [], ["1.0"], {}, "", " ", "1e5", "1E5", "-1.0", "+1.0", " 1.0", "1.0 ", "1.0\n", "1.", ".5", ".",
  "01.0", "00.1", "1,000.0", "1_000", "0x10", "1.0.0", "NaN", "Infinity", "\u0661.0", "\uff11.0", "null",
];

test("a valid snapshot keeps the exact strings of the venue", async () => {
  const listed = client(meta(market("BTC", { szDecimals: 5, maxLeverage: 40 }), market("kPEPE", { szDecimals: 0 }),
    market("MATIC", { isDelisted: true })));
  assert.deepEqual(await listed.api.markets(), {
    state: "observed", network, receivedAtMs: NOW - 5, markets: [
      { coin: "BTC", asset: 0, sizeDecimals: 5, maxLeverage: 40, delisted: false },
      { coin: "kPEPE", asset: 1, sizeDecimals: 0, maxLeverage: 10, delisted: false },
      { coin: "MATIC", asset: 2, sizeDecimals: 2, maxLeverage: 10, delisted: true },
    ],
  });

  const marked = client([meta(market("BTC"), market("kPEPE")), [context("48358.0"), context("0.003754")]]);
  assert.deepEqual(await marked.api.marks(), [
    { state: "observed", network, coin: "BTC", price: "48358.0", receivedAtMs: NOW - 5 },
    { state: "observed", network, coin: "kPEPE", price: "0.003754", receivedAtMs: NOW - 5 },
  ]);
  assert.deepEqual(await marked.api.mark("kPEPE"),
    { state: "observed", network, coin: "kPEPE", price: "0.003754", receivedAtMs: NOW - 5 });

  assert.deepEqual(await client(book()).api.book("BTC"), {
    state: "observed", network, coin: "BTC", venueTimeMs: NOW - 700,
    bids: [{ price: "48358.0", size: "0.61932", orders: 1 }, { price: "48344.5", size: "1.24061", orders: 3 }],
    asks: [{ price: "48369.0", size: "0.61976", orders: 2 }],
  });
});

test("a client for any network but the testnet is refused before it reads anything", () => {
  let reads = 0;
  const read = async (): Promise<HyperliquidReply> => { reads += 1; return { body: null, receivedAtMs: NOW }; };
  const refusal = { name: "TypeError", message: "only the testnet is allowed" };
  for (const other of ["mainnet", "Mainnet", "Testnet", "TESTNET", "testnet ", "devnet", "", undefined, null, 0, true, ["testnet"],
    new String("testnet"), { toString: () => "testnet" }]) {
    assert.throws(() => createHyperliquidMarketData({ network: other as never, read }), refusal, String(other));
  }
  assert.throws(() => createHyperliquidMarketData({ read } as never), refusal);

  // An option that changes its answer cannot rename the readings afterwards.
  let asked = 0;
  const api = createHyperliquidMarketData({
    get network() { asked += 1; return (asked === 1 ? "testnet" : "mainnet") as "testnet"; }, read,
  });
  assert.deepEqual([api.network, asked, reads], ["testnet", 1, 0]);
});

test("every reading names its network, with or without data", async () => {
  const listed = meta(market("BTC"), market("ETH"), market("MATIC", { isDelisted: true }));
  const seen = new Set<string>();
  const named = (kind: string, ...readings: (HyperliquidMarkets | HyperliquidMark | HyperliquidBook)[]): void => {
    for (const reading of readings) {
      const name = kind + " " + (reading.state === "observed" ? "observed" : reading.reason);
      assert.equal(reading.network, "testnet", name);
      seen.add(name);
    }
  };
  for (const at of [NOW, NOW - MAX_AGE - 1, NOW + AHEAD + 1]) {
    named("list", await client(listed, { receivedAtMs: at }).api.markets());
    const { api } = client([listed, [context("1.0"), context(null), context("0.4")]], { receivedAtMs: at });
    named("mark", ...await api.marks(), await api.mark("BTC"), await api.mark("DOGE"));
    named("book", await client(book({ time: at })).api.book("BTC"));
  }
  named("book", await client(null).api.book("DOGE"));
  assert.deepEqual([...seen].sort(), [
    "book clock-skew", "book missing", "book observed", "book stale", "list clock-skew", "list observed", "list stale",
    "mark clock-skew", "mark delisted", "mark missing", "mark not-listed", "mark observed", "mark stale",
  ]);
});

test("an asset index is the position in the unfiltered list of the venue", async () => {
  // Delisted markets come first and in between. The names are not sorted, and one entry claims another number.
  const { api } = client(meta(market("MATIC", { isDelisted: true }), market("SOL"), market("BTC", { asset: 77, index: 77 }),
    market("OLD", { isDelisted: true }), market("ETH"), market("APT")));
  const list = await api.markets();
  assert.ok(list.state === "observed");
  const assets = (markets: readonly HyperliquidMarket[]) => markets.map(({ coin, asset }) => [coin, asset]);
  assert.deepEqual(assets(list.markets), [["MATIC", 0], ["SOL", 1], ["BTC", 2], ["OLD", 3], ["ETH", 4], ["APT", 5]]);
  const trading = list.markets.filter(({ delisted }) => !delisted);
  assert.deepEqual(assets(trading), [["SOL", 1], ["BTC", 2], ["ETH", 4], ["APT", 5]]);
  assert.deepEqual(assets(trading.sort((a, b) => a.coin < b.coin ? -1 : 1)), [["APT", 5], ["BTC", 2], ["ETH", 4], ["SOL", 1]]);
});

test("three public reads exist and no order, cancel or account request", async () => {
  // The compiler rejects this object when the request type gains or loses a member.
  const types: Record<HyperliquidRequest["type"], true> = { meta: true, metaAndAssetCtxs: true, l2Book: true };
  const lists = client(meta(market("BTC")));
  const marks = client([meta(market("BTC")), [context("1.0")]]);
  const books = client(book());
  assert.deepEqual(Object.keys(lists.api).sort(), ["book", "mark", "markets", "marks", "network"]);
  await lists.api.markets();
  await marks.api.marks();
  await marks.api.mark("BTC");
  await books.api.book("BTC");
  const sent = [...lists.requests, ...marks.requests, ...books.requests];
  assert.deepEqual(sent, [
    { type: "meta" }, { type: "metaAndAssetCtxs" }, { type: "metaAndAssetCtxs" }, { type: "l2Book", coin: "BTC" },
  ]);
  assert.deepEqual([...new Set(sent.map(({ type }) => type))].sort(), Object.keys(types).sort());
  assert.deepEqual(Object.keys(hyperliquid).sort(), ["HyperliquidResponseError", "createHyperliquidMarketData"]);
});

test("a book for another coin is refused", async () => {
  for (const coin of ["ETH", "btc", "BTC ", "BTC/USDC", "xyz:BTC", "", null, 0, ["BTC"], undefined]) {
    await assert.rejects(client(book({ coin })).api.book("BTC"), refused("coin-mismatch"), String(coin));
  }
  await assert.rejects(client({}).api.book("BTC"), refused("coin-mismatch"));
  // Also when the wrong book is stale, empty or broken: identity comes first.
  await assert.rejects(client(book({ coin: "ETH", time: 1, levels: null })).api.book("BTC"), refused("coin-mismatch"));
});

test("a missing mark is unknown and carries no price", async () => {
  for (const markPx of [null, undefined, "0", "0.0", "0.000000"]) {
    const { api } = client([meta(market("BTC"), market("ETH")), [context(markPx), context("0.000001")]]);
    const marks = await api.marks();
    assert.deepEqual(marks, [
      { state: "unknown", network, coin: "BTC", reason: "missing", receivedAtMs: NOW - 5 },
      { state: "observed", network, coin: "ETH", price: "0.000001", receivedAtMs: NOW - 5 },
    ], String(markPx));
    assert.equal("price" in marks[0]!, false);
    assert.deepEqual(await api.mark("BTC"), marks[0]);
  }
});

test("the frozen mark of a delisted market is unknown", async () => {
  const { api } = client([meta(market("MATIC", { isDelisted: true }), market("ETH", { isDelisted: false })),
    [context("0.37035"), context("25.0")]]);
  assert.deepEqual(await api.marks(), [
    { state: "unknown", network, coin: "MATIC", reason: "delisted", receivedAtMs: NOW - 5 },
    { state: "observed", network, coin: "ETH", price: "25.0", receivedAtMs: NOW - 5 },
  ]);
});

test("a coin that the venue does not list is unknown", async () => {
  const body = [meta(market("BTC")), [context("1.0")]];
  for (const coin of ["DOGE", "btc", "constructor"]) {
    assert.deepEqual(await client(body).api.mark(coin),
      { state: "unknown", network, coin, reason: "not-listed", receivedAtMs: NOW - 5 });
  }
  // An old list cannot show that a coin is still unlisted.
  const receivedAtMs = NOW - MAX_AGE - 1;
  assert.deepEqual(await client(body, { receivedAtMs }).api.mark("DOGE"),
    { state: "unknown", network, coin: "DOGE", reason: "stale", receivedAtMs });
  // The venue answers an unlisted coin with a bare null.
  assert.deepEqual(await client(null).api.book("DOGE"), { state: "unknown", network, coin: "DOGE", reason: "missing" });
});

test("a stale or impossible time makes the data unknown", async () => {
  const cases = [
    [NOW, undefined], [NOW - MAX_AGE, undefined], [NOW - MAX_AGE - 1, "stale"], [1, "stale"],
    [NOW + AHEAD, undefined], [NOW + AHEAD + 1, "clock-skew"], [Number.MAX_SAFE_INTEGER, "clock-skew"],
  ] as const;
  for (const [at, reason] of cases) {
    const read = await client(book({ time: at })).api.book("BTC");
    const marks = await client([meta(market("BTC")), [context("1.0")]], { receivedAtMs: at }).api.marks();
    const markets = await client(meta(market("BTC")), { receivedAtMs: at }).api.markets();
    if (reason === undefined) {
      assert.deepEqual([read.state, marks[0]?.state, markets.state], ["observed", "observed", "observed"], String(at));
    } else {
      assert.deepEqual(read, { state: "unknown", network, coin: "BTC", reason, venueTimeMs: at });
      assert.deepEqual(marks, [{ state: "unknown", network, coin: "BTC", reason, receivedAtMs: at }]);
      assert.deepEqual(markets, { state: "unknown", network, reason, receivedAtMs: at });
    }
  }
});

test("a book is aged by the venue time and not by its arrival", async () => {
  const stale = await client(book({ time: NOW - MAX_AGE - 1 }), { receivedAtMs: NOW }).api.book("BTC");
  assert.equal(stale.state, "unknown");
});

test("a broken clock never makes old data look fresh", async () => {
  for (const now of [Number.NaN, Number.NEGATIVE_INFINITY, 0]) {
    const read = await client(book(), { now }).api.book("BTC");
    assert.deepEqual(read, { state: "unknown", network, coin: "BTC", reason: "clock-skew", venueTimeMs: NOW - 700 });
  }
  assert.equal((await client(book(), { now: Number.POSITIVE_INFINITY }).api.book("BTC")).state, "unknown");
});

test("the default age limit is ten seconds on the system clock", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const at = (time: number) => createHyperliquidMarketData({
    network, read: async () => ({ body: book({ time }), receivedAtMs: time }),
  }).book("BTC");
  assert.equal((await at(NOW - 10_000)).state, "observed");
  assert.equal((await at(NOW - 10_001)).state, "unknown");
});

test("a price or size that is not a decimal string refuses the response", async () => {
  for (const bad of NOT_DECIMAL) {
    const name = JSON.stringify(bad);
    // A null or absent mark is missing data; every other wrong type is a broken response.
    await assert.rejects(client([meta(market("ETH"), market("BTC")), [context("1.0"), context(bad)]]).api.mark("ETH"),
      refused("invalid-decimal"), name);
    for (const body of [
      levels([level(bad)], []), levels([], [level(bad)]), levels([level("2.0", bad)], []),
      levels([level("2.0"), level(bad)], [level("3.0")]),
    ]) await assert.rejects(client(body).api.book("BTC"), refused("invalid-decimal"), name);
  }
  for (const absent of [null, undefined]) {
    await assert.rejects(client(levels([level(absent)], [])).api.book("BTC"), refused("invalid-decimal"));
    await assert.rejects(client(levels([{ px: "2.0", sz: absent, n: 1 }], [])).api.book("BTC"), refused("invalid-decimal"));
  }
  // A stale time does not excuse a broken price.
  await assert.rejects(client(book({ time: 1, levels: [[level(1)], []] })).api.book("BTC"), refused("invalid-decimal"));
  await assert.rejects(client([meta(market("BTC")), [context(1)]], { receivedAtMs: 1 }).api.marks(), refused("invalid-decimal"));
});

test("a zero price or size in a book refuses the response", async () => {
  for (const zero of ["0", "0.0", "0.000"]) {
    await assert.rejects(client(levels([level(zero)], [])).api.book("BTC"), refused("invalid-response"));
    await assert.rejects(client(levels([], [level("2.0", zero)])).api.book("BTC"), refused("invalid-response"));
  }
});

test("an empty side is an observed fact and gets no price", async () => {
  const read = await client(levels([], [level("2.0")])).api.book("BTC");
  assert.deepEqual(read, {
    state: "observed", network, coin: "BTC", venueTimeMs: NOW - 700, bids: [], asks: [{ price: "2.0", size: "1.5", orders: 1 }],
  });
  assert.deepEqual(await client(levels([], [])).api.book("BTC"),
    { state: "observed", network, coin: "BTC", venueTimeMs: NOW - 700, bids: [], asks: [] });
});

test("book order is exact where floats are not", async () => {
  // Some neighbours are equal and some differ by less than a float can hold.
  const prices = [
    "0.1", "0.10", "0.100000000000000000001", "0.9", "1", "1.0", "1.01", "1.1", "2", "9.99", "10", "10.0",
    "9007199254740992", "9007199254740993", "9007199254740993.0", "123456789012345678901234567890.1",
    "123456789012345678901234567890.2",
  ];
  assert.equal(Number("9007199254740992"), Number("9007199254740993"));
  // Independent oracle: the same decimals as integers scaled by 10^30.
  const scaled = (price: string): bigint => {
    const [whole = "", part = ""] = price.split(".");
    return BigInt(whole) * 10n ** 30n + BigInt(part.padEnd(30, "0"));
  };
  const accepted = async (bids: unknown[], asks: unknown[]): Promise<boolean> => {
    try { return (await client(levels(bids, asks)).api.book("BTC")).state === "observed"; } catch (error) {
      return !refused("invalid-response")(error);
    }
  };
  for (const left of prices) for (const right of prices) {
    const a = scaled(left), b = scaled(right), name = left + " then " + right;
    assert.equal(await accepted([level(left), level(right)], []), a > b, "bids " + name);
    assert.equal(await accepted([], [level(left), level(right)]), a < b, "asks " + name);
    assert.equal(await accepted([level(left)], [level(right)]), a < b, "bid and ask " + name);
  }
  // A swap deep in a side is found too.
  const side = (...px: string[]) => px.map((price) => level(price));
  assert.equal(await accepted(side("9", "8", "7", "6"), side("10", "11", "12", "13")), true);
  assert.equal(await accepted(side("9", "8", "6", "7"), []), false);
  assert.equal(await accepted([], side("10", "11", "13", "12")), false);
});

test("a book in another shape is refused", async () => {
  const good = level("2.0");
  const bodies = [
    "BTC", 7, [], [book()], book({ time: undefined }), book({ time: null }), book({ time: String(NOW) }),
    book({ time: 0 }), book({ time: -1 }), book({ time: NOW + 0.5 }), book({ levels: undefined }), book({ levels: null }),
    book({ levels: {} }), book({ levels: [] }), book({ levels: [[good]] }), book({ levels: [[good], [], []] }),
    levels(null, []), levels([], { 0: good }), levels([null], []), levels(["2.0"], []), levels([["2.0", "1.5", 1]], []),
    levels([level("2.0", "1.5", 0)], []), levels([level("2.0", "1.5", -1)], []), levels([level("2.0", "1.5", 1.5)], []),
    levels([level("2.0", "1.5", "1")], []), levels([level("2.0", "1.5", null)], []),
  ];
  for (const body of bodies) {
    await assert.rejects(client(body).api.book("BTC"), refused("invalid-response"), JSON.stringify(body));
  }
});

test("a market list in another shape is refused by both reads", async () => {
  const lists = [
    null, "x", [], {}, meta(), { universe: {} }, meta(null), meta("BTC"), meta(["BTC"]), meta(market("")),
    meta(market("BTC", { name: 7 })), meta(market("BTC", { name: undefined })),
    ...[undefined, null, "2", -1, 0.5].map((szDecimals) => meta(market("BTC", { szDecimals }))),
    ...[undefined, null, "10", 0, -1, 1.5].map((maxLeverage) => meta(market("BTC", { maxLeverage }))),
    ...[null, 0, 1, "true"].map((isDelisted) => meta(market("BTC", { isDelisted }))),
    meta(market("BTC"), market("ETH"), market("BTC")),
  ];
  for (const body of lists) {
    await assert.rejects(client(body).api.markets(), refused("invalid-response"), JSON.stringify(body));
    const contexts = [context("1.0"), context("2.0"), context("3.0")];
    await assert.rejects(client([body, contexts.slice(0, 1)]).api.marks(), refused("invalid-response"), JSON.stringify(body));
    await assert.rejects(client([body, contexts]).api.marks(), refused("invalid-response"), JSON.stringify(body));
  }
});

test("marks that do not match the market list are refused", async () => {
  const two = meta(market("BTC"), market("ETH")), one = context("1.0");
  for (const body of [
    null, {}, [], [two], [two, [one, one], []], [two, null], [two, {}], [two, []], [two, [one]], [two, [one, one, one]],
    [two, [one, null]], [two, [one, "2.0"]], [two, [one, ["2.0"]]],
  ]) await assert.rejects(client(body).api.marks(), refused("invalid-response"), JSON.stringify(body));
});

test("a reply without a usable arrival time is refused", async () => {
  for (const receivedAtMs of [Number.NaN, 0, -1, NOW + 0.5, Number.POSITIVE_INFINITY, "1" as unknown as number]) {
    await assert.rejects(client(meta(market("BTC")), { receivedAtMs }).api.markets(), refused("invalid-response"));
    await assert.rejects(client([meta(market("BTC")), [context("1.0")]], { receivedAtMs }).api.marks(), refused("invalid-response"));
  }
});

test("a refusal never repeats text from the venue", async () => {
  const text = "<script>venue</script>";
  for (const body of [book({ coin: text }), levels([level(text)], []), book({ time: text }), text]) {
    await assert.rejects(client(body).api.book("BTC"), (error: unknown) => {
      assert.ok(error instanceof HyperliquidResponseError);
      assert.equal(error.message.includes("script"), false);
      return true;
    });
  }
});

test("a coin that is not one of these perpetuals is refused before any read", async () => {
  const { api, requests } = client(book());
  for (const coin of ["", "@107", "PURR/USDC", "#10", "xyz:XYZ100", "BTC ", " BTC", "BTC\n", "B TC", "\u0412TC",
    undefined, null, 7, ["BTC"]]) {
    await assert.rejects(api.book(coin as string), TypeError, String(coin));
    await assert.rejects(api.mark(coin as string), TypeError, String(coin));
  }
  assert.deepEqual(requests, []);
});

test("a failed read and the abort signal pass through unchanged", async () => {
  const failure = new Error("synthetic transport failure");
  const { signal } = new AbortController();
  const signals: (AbortSignal | undefined)[] = [];
  const api = createHyperliquidMarketData({
    network, read: async (_request, given) => { signals.push(given); throw failure; }, nowMs: () => NOW,
  });
  const same = (error: unknown): boolean => error === failure;
  await assert.rejects(api.markets(signal), same);
  await assert.rejects(api.marks(signal), same);
  await assert.rejects(api.mark("BTC", signal), same);
  await assert.rejects(api.book("BTC", signal), same);
  await assert.rejects(api.markets(), same);
  assert.deepEqual(signals.map((given) => given === signal), [true, true, true, true, false]);
});

test("options that would disable the age check are refused", () => {
  const read = async (): Promise<HyperliquidReply> => ({ body: null, receivedAtMs: NOW });
  for (const maxAgeMs of [0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, "10" as unknown as number, null as unknown as number]) {
    assert.throws(() => createHyperliquidMarketData({ network, read, maxAgeMs }), TypeError, String(maxAgeMs));
  }
  assert.throws(() => createHyperliquidMarketData({ network, read: undefined as never }), TypeError);
  assert.throws(() => createHyperliquidMarketData({ network, read, nowMs: NOW as never }), TypeError);
});
