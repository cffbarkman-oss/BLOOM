import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  PnlError, computePosition, createHyperliquidAccountPortfolio, fillsFromEvents, hyperliquidAccountHistory, portfolio,
  walletLeaderboard,
  type Fill, type HyperliquidAccountHistory, type HyperliquidAccountHistoryOptions, type HyperliquidHistoryProblem,
  type HyperliquidPortfolioView, type TradeEventLike,
} from "../src/index.js";
import {
  hyperliquidTestnetHistorySection as sectionOf,
  type HyperliquidTestnetHistoryRow, type HyperliquidTestnetHistorySection,
} from "../src/hl-trade-history-rows.js";

// Invented accounts and trades. The real readers of this package read them from a venue made of lists. No network.
const HOUR = 3_600_000, DAY = 24 * HOUR;
const TODAY = 20_818 * DAY, NOW = TODAY + 12 * HOUR;
const USER = "0x" + "ab".repeat(20), OTHER = "0x" + "cd".repeat(20);

type Json = Record<string, unknown>;

/** Opens a long of 2 ETH. */
const OPEN: Json = {
  coin: "ETH", px: "3000.5", sz: "2.0", side: "B", time: TODAY + 1_000, startPosition: "0.0", dir: "Open Long",
  closedPnl: "0.0", hash: "0x" + "00".repeat(32), oid: 700, crossed: true, fee: "2.70045", tid: 900, feeToken: "USDC",
  twapId: null,
};
/** Closes it with a loss, and earns a rebate. */
const CLOSE: Json = {
  ...OPEN, px: "2995.375", side: "A", time: TODAY + 3_000, startPosition: "2.0", dir: "Close Long",
  closedPnl: "-10.25", oid: 701, crossed: false, fee: "-0.100001", tid: 901,
};
/** Old funding: eight hourly payments in one record, at the day's start. */
const MERGED: Json = {
  time: TODAY, hash: "0x" + "00".repeat(32),
  delta: { type: "funding", coin: "ETH", usdc: "-3.625312", szi: "2.0", fundingRate: "0.0000125", nSamples: 8 },
};
const paymentAt = (time: number, coin = "ETH"): Json => ({
  time, hash: "0x" + "00".repeat(32),
  delta: { type: "funding", coin, usdc: "0.5", szi: "2.0", fundingRate: "-0.0000125", nSamples: null },
});

interface Venue {
  fills: Json[];
  funding: Json[];
  now: number;
  failing: string[];
}
const venueOf = (more: Partial<Venue> = {}): Venue =>
  ({ fills: [OPEN, CLOSE], funding: [MERGED, paymentAt(TODAY + 2_000)], now: NOW, failing: [], ...more });

/** Answers like the venue. A page has at most two records. */
const readFrom = (venue: Venue) => async (request: { readonly type: string; readonly startTime?: number; readonly endTime?: number }) => {
  if (venue.failing.includes(request.type)) throw new Error("status 429");
  const pageOf = (records: readonly Json[]): readonly Json[] => records
    .filter(({ time }) => (time as number) >= request.startTime! && (time as number) <= request.endTime!).slice(0, 2);
  const answers: Json = {
    userFillsByTime: () => pageOf(venue.fills), userFunding: () => pageOf(venue.funding),
    openOrders: () => [], frontendOpenOrders: () => [], userAbstraction: () => "default",
    clearinghouseState: () => ({
      time: venue.now, assetPositions: [], marginSummary: { accountValue: "10.0", totalMarginUsed: "0.0" },
      crossMaintenanceMarginUsed: "0.0", withdrawable: "10.0",
    }),
  };
  return { body: structuredClone((answers[request.type] as () => unknown)()) };
};

const historyOf = (venue: Venue, options: Partial<HyperliquidAccountHistoryOptions> = {}): Promise<HyperliquidAccountHistory> =>
  hyperliquidAccountHistory({ read: readFrom(venue), user: USER, nowMs: () => venue.now, ...options });

function sessionOf(venue: Venue) {
  const session = createHyperliquidAccountPortfolio({ read: readFrom(venue), nowMs: () => venue.now });
  session.open(USER);
  return session;
}

const kindsOf = ({ rows }: HyperliquidTestnetHistorySection) => rows.map((row) => row.kind.replace("hyperliquid-testnet-", ""));
const codesOf = ({ problems }: HyperliquidTestnetHistorySection) => problems.map(({ part, problem }) => part + " " + problem);

/** Refuses with a `PnlError`. Its text has plain words only. */
function refuses(source: unknown, message: RegExp, label?: string): void {
  assert.throws(() => sectionOf(source as HyperliquidAccountHistory), (error: unknown) => {
    assert.ok(error instanceof PnlError, label);
    assert.match(error.message, /^Hyperliquid history refused: [A-Za-z' -]+$/, label);
    assert.match(error.message, message, label);
    return true;
  }, label);
}

test("fills and funding become labelled testnet rows, newest first", async () => {
  const section = sectionOf(await historyOf(venueOf()));
  const fill = { kind: "hyperliquid-testnet-fill", label: "Hyperliquid testnet fill", coin: "ETH", size: "2.0", asset: "USDC", liquidated: false };
  const paid = { kind: "hyperliquid-testnet-funding", label: "Hyperliquid testnet funding", coin: "ETH", position: "2.0", asset: "USDC" };
  assert.deepEqual(section, {
    kind: "hyperliquid-testnet-history", network: "testnet", title: "Hyperliquid testnet history",
    notice: "Test money on the Hyperliquid testnet. These rows are not token trades and are in none of their totals.",
    status: "complete", user: USER, sinceMs: 0, untilMs: NOW, problems: [],
    rows: [
      {
        ...fill, id: `hyperliquid-testnet-fill:${TODAY + 3_000}:901:701:sell:ETH`, timeMs: TODAY + 3_000, tradeId: 901, orderId: 701,
        side: "sell", direction: "close-long", price: "2995.375", positionBefore: "2.0", closedPnl: "-10.25", fee: "-0.100001",
        liquidity: "maker",
      },
      {
        ...paid, id: `hyperliquid-testnet-funding:${TODAY + 2_000}:ETH`, timeMs: TODAY + 2_000, amount: "0.5", payments: 1,
        rate: "-0.0000125",
      },
      {
        ...fill, id: `hyperliquid-testnet-fill:${TODAY + 1_000}:900:700:buy:ETH`, timeMs: TODAY + 1_000, tradeId: 900, orderId: 700,
        side: "buy", direction: "open-long", price: "3000.5", positionBefore: "0.0", closedPnl: "0.0", fee: "2.70045",
        liquidity: "taker",
      },
      {
        ...paid, id: `hyperliquid-testnet-funding:${TODAY}:ETH`, timeMs: TODAY, amount: "-3.625312", payments: 8, rate: "0.0000125",
      },
    ],
  });
});

test("Hyperliquid rows are never added to token trades", async () => {
  const { rows } = sectionOf(await historyOf(venueOf()));
  assert.equal(rows.length, 4);
  // The compiler accepts a row neither as a token fill nor as an event. Without an error here, the build fails.
  // @ts-expect-error A row is no token fill.
  const fill: Fill = rows[0]!;
  // @ts-expect-error A row is no token trade event.
  const event: TradeEventLike = rows[0]!;
  assert.equal(fill, event);

  // Somebody who mixes them anyway, past the compiler, still gets the token trades alone.
  const trades: TradeEventLike[] = (["buy", "sell"] as const).map((side, at) => ({
    id: "t" + at, kind: "trade", blockTime: 1_000 + at, slot: 10 + at, transactionIndex: 0, index: 0, mint: "mint",
    payload: { price: 2, baseSize: 10n, quoteSize: 20n + BigInt(at), trader: USER, side },
  }));
  const alone = fillsFromEvents(trades), mixed = fillsFromEvents([...rows as unknown as TradeEventLike[], ...trades], USER);
  assert.deepEqual(mixed, alone);
  assert.equal(alone.fills.length, 2);
  const mixedFills = [...rows as unknown as Fill[], ...alone.fills];
  assert.deepEqual(portfolio(mixedFills, USER), portfolio(alone.fills, USER));
  assert.equal(portfolio(mixedFills, USER).realizedPnl, 1n);
  for (const mint of ["mint", "ETH"]) {
    assert.deepEqual(computePosition(mixedFills, USER, mint), computePosition(alone.fills, USER, mint), mint);
  }
  assert.throws(() => walletLeaderboard(mixedFills), PnlError);
});

test("a record cannot smuggle the fields of a token trade into its row", async () => {
  const history = await historyOf(venueOf());
  const token = { kind: "trade", label: "Token trade", wallet: USER, mint: "mint", baseSize: 1n, quoteSize: 1n, at: 1, blockTime: 1, payload: {} };
  const dressed = {
    ...history,
    fills: { ...history.fills, records: history.fills.records.map((fill) => ({ ...fill, ...token })) },
    funding: { ...history.funding, records: history.funding.records.map((payment) => ({ ...payment, ...token })) },
  };
  assert.deepEqual(sectionOf(dressed), sectionOf(history));
});

test("a page limit marks the section incomplete", async () => {
  // Three records of each kind need three pages of two: two with news, and one that shows the end.
  const venue = venueOf({
    fills: [OPEN, CLOSE, { ...OPEN, time: TODAY + 4_000, tid: 902 }],
    funding: [MERGED, paymentAt(TODAY + 2_000), paymentAt(TODAY + 3_500)],
  });
  const cut = sectionOf(await historyOf(venue, { maxPages: 1 }));
  assert.equal(cut.status, "incomplete");
  assert.deepEqual(cut.problems, [
    { part: "fills", problem: "page-limit", coins: [], text: "The page limit was reached. Newer fills can be missing." },
    { part: "funding", problem: "page-limit", coins: [], text: "The page limit was reached. Newer funding payments can be missing." },
  ]);
  assert.equal(cut.rows.length, 4);

  // One list alone is enough. Here the funding fits, and only the fills are cut.
  const half = sectionOf(await historyOf({ ...venue, funding: [] }, { maxPages: 1 }));
  assert.equal(half.status, "incomplete");
  assert.ok(codesOf(half).includes("fills page-limit"));

  const whole = sectionOf(await historyOf(venue, { maxPages: 4 }));
  assert.deepEqual([whole.status, whole.problems, whole.rows.length], ["complete", [], 6]);
});

test("every problem of the history reaches the reader, and so does an unknown one", async () => {
  const history = await historyOf(venueOf());
  const known: readonly HyperliquidHistoryProblem[] =
    ["read-failed", "page-limit", "venue-limit", "crowded-moment", "changed", "position-gap"];
  for (const part of ["fills", "funding"] as const) {
    const texts = [...known, "constructor"].map((problem) => {
      const section = sectionOf({ ...history, [part]: { ...history[part], problems: [problem] } });
      assert.equal(section.status, "incomplete", problem);
      assert.deepEqual(codesOf(section), [part + " " + problem]);
      assert.equal(section.rows.length, 4, problem);
      return section.problems[0]!.text;
    });
    assert.equal(new Set(texts).size, texts.length, "each problem has its own text");
    for (const text of texts) assert.match(text, part === "fills" ? /fills/ : /funding payments|fill explains/);
  }
});

test("any mix of problems is shown once each, and only a history without any is complete", async () => {
  const history = await historyOf(venueOf());
  const problems = fc.uniqueArray(
    fc.constantFrom<HyperliquidHistoryProblem>("read-failed", "page-limit", "venue-limit", "crowded-moment", "changed", "position-gap"));
  fc.assert(fc.property(problems, problems, problems, fc.nat(3), (fills, funding, ofCoin, otherMarketFills) => {
    const fees = ofCoin.length === 0 ? { status: "complete", value: "0" } as const
      : { status: "incomplete", knownValue: "0", problems: ofCoin } as const;
    const section = sectionOf({
      ...history, otherMarketFills, fills: { ...history.fills, problems: fills },
      funding: { ...history.funding, problems: funding }, coins: history.coins.map((coin) => ({ ...coin, fees })),
    });
    const expected = [
      ...new Set([...fills, ...ofCoin].map((problem) => "fills " + problem)), ...(otherMarketFills > 0 ? ["fills other-markets"] : []),
      ...funding.map((problem) => "funding " + problem),
    ];
    assert.deepEqual(codesOf(section).sort(), expected.sort());
    assert.equal(section.status, expected.length === 0 ? "complete" : "incomplete");
  }), { seed: 68, numRuns: 300 });
});

test("a position gap names its coin and no other", async () => {
  const jump = { ...OPEN, coin: "BTC", time: TODAY + 5_000, startPosition: "7.0", tid: 903 };
  const section = sectionOf(await historyOf(venueOf({ fills: [OPEN, CLOSE, jump] })));
  assert.equal(section.status, "incomplete");
  assert.deepEqual(section.problems, [{
    part: "fills", problem: "position-gap", coins: ["BTC"],
    text: "A position moved, and no fill explains it. Some fills can be missing.",
  }]);
});

test("fills of other markets are counted and never pass as complete", async () => {
  const spot = { ...OPEN, coin: "@107", time: TODAY + 4_000, tid: 904 }, outcome = { ...spot, coin: "#10", tid: 905 };
  const section = sectionOf(await historyOf(venueOf({ fills: [OPEN, CLOSE, spot, outcome] })));
  assert.equal(section.status, "incomplete");
  assert.deepEqual(section.problems, [{
    part: "fills", problem: "other-markets", coins: [], text: "Fills of spot and outcome markets are not shown here: 2.",
  }]);
  assert.deepEqual(kindsOf(section), ["fill", "funding", "fill", "funding"]);
});

test("a failed reading without any row is incomplete, and an empty account is complete", async () => {
  const failed = sectionOf(await historyOf(venueOf({ failing: ["userFillsByTime", "userFunding"] })));
  assert.deepEqual([failed.status, failed.rows], ["incomplete", []]);
  assert.deepEqual(codesOf(failed), ["fills read-failed", "funding read-failed"]);
  const empty = sectionOf(await historyOf(venueOf({ fills: [], funding: [] })));
  assert.deepEqual([empty.status, empty.rows], ["complete", []]);
});

test("mainnet input is refused", async () => {
  const history = await historyOf(venueOf()), view = await sessionOf(venueOf()).refresh();
  assert.equal(sectionOf(history).network, "testnet");
  assert.equal(sectionOf(view).network, "testnet");
  const { network: _, ...unnamed } = history;
  for (const network of ["mainnet", "Mainnet", "Testnet", "testnet ", "", null, undefined, true, ["testnet"]]) {
    refuses({ ...history, network }, /only the testnet is allowed$/, String(network));
    refuses({ ...view, network }, /only the testnet is allowed$/, String(network));
    // The view says testnet, and the history inside does not.
    refuses({ ...view, portfolio: { ...view.portfolio, history: { ...history, network } } }, /only the testnet is allowed$/);
  }
  refuses(unnamed, /only the testnet is allowed$/);
  refuses(Object.assign(Object.create({ network: "testnet" }) as object, unnamed), /only the testnet is allowed$/);
  for (const status of ["no-account", "unread"]) {
    refuses({ network: "mainnet", user: null, status, refreshing: false, problem: null, portfolio: null }, /only the testnet/);
  }
});

test("each field is read once, so a second answer changes nothing", async () => {
  const history = await historyOf(venueOf()), expected = sectionOf(history);
  let networkReads = 0, coinReads = 0;
  const [first, ...rest] = history.fills.records;
  const shifty = {
    ...history,
    get network() { networkReads += 1; return networkReads === 1 ? "testnet" : "mainnet"; },
    fills: {
      ...history.fills,
      records: [{ ...first, get coin() { coinReads += 1; return coinReads === 1 ? "ETH" : "BTC"; } }, ...rest],
    },
  };
  assert.deepEqual(sectionOf(shifty as unknown as HyperliquidAccountHistory), expected);
  assert.deepEqual([networkReads, coinReads], [1, 1]);
  refuses(new Proxy(history, {}), /not plain data$/);
  refuses({ ...history, get user() { throw new Error("no"); } }, /not plain data$/);
});

test("the section follows the live portfolio, and a stale one is never complete", async () => {
  const venue = venueOf();
  const closed = createHyperliquidAccountPortfolio({ read: readFrom(venue), nowMs: () => venue.now });
  const nothing = { user: null, sinceMs: null, untilMs: null, problems: [], rows: [] };
  const shown = ({ kind: _, network: _network, title: _title, notice: _notice, ...rest }: HyperliquidTestnetHistorySection) => rest;
  assert.deepEqual(shown(sectionOf(closed.view())), { ...nothing, status: "no-account" });

  const session = sessionOf(venue);
  assert.deepEqual(shown(sectionOf(session.view())), { ...nothing, status: "unread", user: USER });
  venue.failing = ["clearinghouseState"];
  const failed = sectionOf(await session.refresh());
  assert.deepEqual([failed.status, failed.rows, codesOf(failed)], ["unread", [], ["refresh read-failed"]]);

  venue.failing = [];
  const fresh = await session.refresh();
  assert.equal(fresh.status, "current");
  const section = sectionOf(fresh);
  assert.deepEqual([section.status, section.problems, section.rows.length], ["complete", [], 4]);

  // Time alone makes it stale. The rows stay.
  venue.now += 61_000;
  const old = sectionOf(session.view());
  assert.deepEqual([session.view().status, old.status, codesOf(old)], ["stale", "incomplete", ["refresh stale"]]);
  assert.deepEqual(old.rows, section.rows);

  // A refresh fails, and then one works again.
  venue.failing = ["userFillsByTime"];
  const late = sectionOf(await session.refresh());
  assert.deepEqual([late.status, codesOf(late)], ["incomplete", ["refresh stale", "refresh read-failed"]]);
  assert.deepEqual(late.rows, section.rows);
  venue.failing = [];
  assert.equal(sectionOf(await session.refresh()).status, "complete");

  // The clock goes back, so nobody knows the age.
  venue.now -= HOUR;
  assert.deepEqual(codesOf(sectionOf(session.view())), ["refresh stale", "refresh clock-skew"]);
});

test("a partial portfolio makes the section incomplete only for a gap in the history", async () => {
  const orders = await sessionOf(venueOf({ failing: ["openOrders"] })).refresh();
  assert.deepEqual([orders.status, sectionOf(orders).status], ["partial", "complete"]);
  const funding = await sessionOf(venueOf({ failing: ["userFunding"] })).refresh(), section = sectionOf(funding);
  assert.deepEqual([funding.status, section.status, codesOf(section)], ["partial", "incomplete", ["funding read-failed"]]);
  assert.deepEqual(kindsOf(section), ["fill", "fill"]);
});

test("each problem of a refresh has its own text, also an unknown one", async () => {
  const view = await sessionOf(venueOf()).refresh();
  const texts = ["read-failed", "answer-older", "answer-refused", "clock-skew", "toString"].map((kind) => {
    const section = sectionOf({ ...view, status: "stale", problem: { kind, parts: [], detail: "x" } } as unknown as HyperliquidPortfolioView);
    assert.deepEqual([section.status, codesOf(section)], ["incomplete", ["refresh stale", "refresh " + kind]]);
    return section.problems[1]!.text;
  });
  assert.equal(new Set(texts).size, texts.length);
  assert.equal(texts.at(-1), "The last refresh was not used.");
  // A problem counts even when the status does not mention it.
  assert.equal(sectionOf({ ...view, problem: { kind: "clock-skew" } }).status, "incomplete");
});

test("a view with the history of another account or a status that does not fit is refused", async () => {
  const view = await sessionOf(venueOf()).refresh();
  refuses({ ...view, user: OTHER }, /of another account$/);
  refuses({ ...view, user: null }, /of another account$/);
  for (const status of ["unread", "no-account", "live", undefined]) refuses({ ...view, status }, /status is unknown$/, status);
  for (const status of ["current", "partial", "stale"]) refuses({ ...view, status, portfolio: null }, /status is unknown$/, status);
  refuses({ ...view, status: "no-account", portfolio: null }, /an account is open$/);
  refuses({ ...view, status: "unread", user: null, portfolio: null }, /account must be text$/);
  refuses({ ...view, portfolio: undefined }, /portfolio must be an object$/);
});

test("funding on a builder's dex has an unknown asset until a fill shows it", async () => {
  const funding = [paymentAt(TODAY + 2_000, "dex:GOLD")];
  const assetOf = async (fills: Json[]) =>
    sectionOf(await historyOf(venueOf({ fills, funding }))).rows.find(({ kind }) => kind === "hyperliquid-testnet-funding")!.asset;
  assert.equal(await assetOf([]), null);
  assert.equal(await assetOf([{ ...OPEN, coin: "dex:GOLD", feeToken: "USDH" }]), "USDH");
});

test("rows of one moment keep a fixed order and separate ids", async () => {
  const time = TODAY + 1_000;
  // The account meets itself: both halves have one trade id.
  const buy = { ...OPEN, time }, sell = { ...CLOSE, time, tid: OPEN.tid };
  const venue = venueOf({ fills: [buy, sell], funding: [paymentAt(time), paymentAt(time, "dex:A:B")] });
  const { rows } = sectionOf(await historyOf(venue));
  assert.deepEqual(rows.map(({ id }) => id), [
    `hyperliquid-testnet-funding:${time}:dex:A:B`, `hyperliquid-testnet-funding:${time}:ETH`,
    `hyperliquid-testnet-fill:${time}:900:701:sell:ETH`, `hyperliquid-testnet-fill:${time}:900:700:buy:ETH`,
  ]);
});

test("a malformed record refuses the whole section without repeating its text", async () => {
  const history = await historyOf(venueOf());
  const bad = "<b>evil 1</b>";
  const changed = (part: "fills" | "funding", more: Json) => ({
    ...history, [part]: { ...history[part], records: [{ ...history[part].records[0], ...more }, ...history[part].records.slice(1)] },
  });
  const wrong: Record<"fills" | "funding", Json> = {
    fills: {
      coin: "", timeMs: Number.NaN, tradeId: -1, orderId: 1.5, side: bad, direction: bad, price: 3000.5, size: "1e3",
      positionBefore: null, closedPnl: bad, fee: undefined, feeAsset: 5, liquidity: bad, liquidated: "true",
    },
    funding: { coin: null, timeMs: "1", amount: bad, payments: 0, rate: Infinity, position: "+1" },
  };
  for (const part of ["fills", "funding"] as const) {
    for (const [field, value] of Object.entries(wrong[part])) refuses(changed(part, { [field]: value }), /./, part + " " + field);
    for (const timeMs of [TODAY - 1, NOW + 1]) {
      refuses({ ...changed(part, { timeMs }), sinceMs: TODAY }, /outside the time range$/, part + " " + timeMs);
    }
    const { records } = history[part];
    refuses({ ...history, [part]: { ...history[part], records: [...records, records[0]] } }, /listed twice$/);
    refuses({ ...history, [part]: { ...history[part], records: undefined } }, /must be a list$/);
    refuses({ ...history, [part]: { ...history[part], problems: undefined } }, /must be a list$/);
    refuses({ ...history, [part]: { ...history[part], problems: [""] } }, /problem must be text$/);
    // Another record of the same moment stands between the two copies.
    const between = { ...records[0], coin: "BTC" };
    refuses({ ...history, [part]: { ...history[part], records: [records[0], between, records[0]] } }, /listed twice$/);
    // A hole is no record, and must not vanish.
    const holed = [...records] as unknown[];
    delete holed[0];
    refuses({ ...history, [part]: { ...history[part], records: holed } }, /must be an object$/);
  }
  const [line] = history.coins;
  refuses({ ...history, coins: [{ ...line, fees: { status: "incomplete", knownValue: "0", problems: [] } }] }, /without a reason$/);
  refuses({ ...history, coins: [{ ...line, funding: { status: "unknown", problems: ["changed"] } }] }, /without a reason$/);
  refuses({ ...history, otherMarketFills: undefined }, /count of other fills must be a whole number$/);
  refuses({ ...history, user: "0x12" }, /public address$/);
  for (const source of [null, undefined, "testnet", 5]) refuses(source, /source must be an object$/, String(source));
});

test("the section shares nothing with its source", async () => {
  const history = await historyOf(venueOf()), before = structuredClone(history);
  const { rows } = sectionOf(history);
  (rows[0] as { -readonly [K in keyof HyperliquidTestnetHistoryRow]: unknown }).coin = "changed";
  (rows as HyperliquidTestnetHistoryRow[]).length = 0;
  assert.deepEqual(history, before);
});
