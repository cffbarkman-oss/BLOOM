import assert from "node:assert/strict";
import { test } from "node:test";
// Through the package entry, the way a consumer gets it.
import {
  PnlError, createHyperliquidAccountPortfolio, hyperliquidAccountHistory,
  type HyperliquidAccountPortfolio, type HyperliquidAccountPortfolioOptions, type HyperliquidPortfolioRequest,
  type HyperliquidPortfolioView, type HyperliquidPositionMark,
} from "../src/index.js";

// Invented accounts and trades, shaped like answers of the venue. No network.
const HOUR = 3_600_000, DAY = 24 * HOUR;
const TODAY = 20_817 * DAY;
const START = TODAY + 12 * HOUR;
const USER = "0x" + "Ab".repeat(20), OTHER = "0x" + "cd".repeat(20);

type Json = Record<string, unknown>;
type RequestType = HyperliquidPortfolioRequest["type"];

const fillOf = (coin: string, time: number, side: "B" | "A", sz: string, startPosition: string, more: Json = {}): Json => ({
  coin, px: "3000.5", sz, side, time, startPosition, dir: "Open Long", closedPnl: "0.0", hash: "0x" + "00".repeat(32),
  oid: time, crossed: true, fee: "0.5", tid: time, feeToken: "USDC", twapId: null, ...more,
});
const paymentOf = (coin: string, time: number, usdc: string): Json => ({
  time, hash: "0x" + "00".repeat(32),
  delta: { type: "funding", coin, usdc, szi: "2.0", fundingRate: "0.0000125", nSamples: null },
});
const positionOf = (coin: string, szi: string, more: Json = {}): Json => ({
  coin, szi, leverage: { type: "cross", value: 20 }, entryPx: "3000.5", positionValue: "6001.0", unrealizedPnl: "12.5",
  returnOnEquity: "0.04", liquidationPx: null, marginUsed: "300.05", maxLeverage: 25,
  cumFunding: { allTime: "0.0", sinceOpen: "0.0", sinceChange: "0.0" }, ...more,
});

/** Everything that the venue knows about one account. A test changes it between two refreshes. */
interface Account {
  mode: unknown;
  spot: unknown;
  fills: Json[];
  funding: Json[];
  orders: Json[];
  /** What `frontendOpenOrders` says about the orders. */
  details: Json[];
  /** Positions of each dex. The main dex is "". */
  dexes: Record<string, Json[]>;
  accountValue: unknown;
}
const accountWith = (more: Partial<Account> = {}): Account => ({
  mode: "default", spot: { balances: [] }, fills: [], funding: [], orders: [], details: [], dexes: { "": [] }, accountValue: "1000.25", ...more,
});

/** A long of 2 ETH, opened by one fill, with one funding payment. */
const trader = (more: Partial<Account> = {}): Account => accountWith({
  fills: [fillOf("ETH", START - 5_000, "B", "2.0", "0.0")], funding: [paymentOf("ETH", START - 1_000, "-0.25")],
  dexes: { "": [positionOf("ETH", "2.0")] }, ...more,
});

const ETH_MARK: HyperliquidPositionMark = { state: "observed", coin: "ETH", price: "3010.0", receivedAtMs: START };

/** The venue, with a clock that a test moves by hand. */
function venue(accounts: Record<string, Account>) {
  const requests: HyperliquidPortfolioRequest[] = [];
  const failing: string[] = [];
  const state = { now: START, pageLength: 2_000, failing, requests, venueAhead: 0 };
  const answer = (request: HyperliquidPortfolioRequest): unknown => {
    const account = accounts[request.user]!;
    switch (request.type) {
      case "clearinghouseState": {
        const positions = account.dexes[request.dex ?? ""];
        if (positions === undefined) return null;
        const summary = { accountValue: account.accountValue, totalNtlPos: "0.0", totalRawUsd: "0.0", totalMarginUsed: "300.05" };
        return {
          marginSummary: summary, crossMarginSummary: summary, crossMaintenanceMarginUsed: "120.02", withdrawable: "700.2",
          assetPositions: positions.map((position) => ({ type: "oneWay", position })), time: state.now + state.venueAhead,
        };
      }
      case "userAbstraction": return account.mode;
      case "spotClearinghouseState": return account.spot;
      case "openOrders": return account.orders;
      case "frontendOpenOrders": return account.details;
      default: {
        const records = request.type === "userFillsByTime" ? account.fills : account.funding;
        return records.filter(({ time }) => (time as number) >= request.startTime && (time as number) <= request.endTime)
          .slice(0, state.pageLength);
      }
    }
  };
  const nameOf = (request: HyperliquidPortfolioRequest): string =>
    request.type + ("dex" in request && request.dex !== undefined ? ":" + request.dex : "");
  const read: HyperliquidAccountPortfolioOptions["read"] = async (request) => {
    requests.push(request);
    if (failing.includes(nameOf(request))) throw new Error("status 429");
    // A copy, like the decoded JSON of a new answer.
    return { body: structuredClone(answer(request)) };
  };
  return Object.assign(state, { read, answer, nameOf });
}

type Venue = ReturnType<typeof venue>;

function sessionOf(from: Venue, options: Partial<HyperliquidAccountPortfolioOptions> = {}) {
  return createHyperliquidAccountPortfolio({ read: from.read, readMarks: async () => [ETH_MARK], nowMs: () => from.now, ...options });
}

/** A venue with one account, and a session in which it is open. */
function opened(account: Account, options: Partial<HyperliquidAccountPortfolioOptions> = {}) {
  const from = venue({ [USER.toLowerCase()]: account }), session = sessionOf(from, options);
  session.open(USER);
  return { from, session };
}

function portfolioOf(view: HyperliquidPortfolioView): HyperliquidAccountPortfolio {
  assert.ok(view.portfolio !== null, "a portfolio");
  return view.portfolio;
}
const sizes = (view: HyperliquidPortfolioView) => portfolioOf(view).accounts.flatMap(({ positions }) =>
  positions.map(({ coin, side, size }) => [coin, side, size]));
const tradeIds = (view: HyperliquidPortfolioView) => portfolioOf(view).history.fills.records.map(({ tradeId }) => tradeId);

const observed = (value: string) => ({ status: "observed", value });
const complete = (value: string) => ({ status: "complete", value });

test("one refresh joins positions, margin, fills, funding and orders as of one venue time", async () => {
  const order = { coin: "ETH", side: "A", limitPx: "3100.0", sz: "0.5", oid: 800, timestamp: START - 500, origSz: "0.5" };
  const { from, session } = opened(trader({ orders: [order] }));
  const view = await session.refresh();
  assert.deepEqual({ ...view, portfolio: null }, {
    network: "testnet", user: USER.toLowerCase(), status: "current", refreshing: false, problem: null, portfolio: null,
  });
  const { history, ...rest } = portfolioOf(view);
  assert.deepEqual(rest, {
    asOfMs: START, collateral: { mode: "separate" }, unlistedPositions: [], unread: [],
    accounts: [{
      dex: null, asset: "USDC", venueTimeMs: START, marginUsed: observed("300.05"), crossMaintenanceMargin: observed("120.02"),
      accountValue: observed("1000.25"), withdrawable: observed("700.2"),
      positions: [{
        coin: "ETH", side: "long", size: "2.0", entry: observed("3000.5"), mark: { ...observed("3010.0"), receivedAtMs: START },
        margin: observed("300.05"), marginMode: "cross", unrealizedPnl: observed("12.5"),
        // The venue sent no liquidation price. That is no gap in the portfolio. It is no sign of safety either.
        liquidationPrice: { status: "unknown", reason: "missing" },
        leverage: { status: "observed", value: 20 }, maxLeverage: { status: "observed", value: 25 },
        fundingSinceOpen: { ...complete("-0.25"), openedAtMs: START - 5_000 },
      }],
    }],
  });
  // The same view as the history module gives on its own.
  assert.deepEqual(history, await hyperliquidAccountHistory({ read: from.read, user: USER, nowMs: () => START }));
  assert.deepEqual(history.coins.map(({ coin, realizedResult }) => [coin, realizedResult]), [["ETH", complete("-0.75")]]);
  assert.deepEqual(history.mainDexOpenOrders.records.map(({ orderId }) => orderId), [800]);
});

test("only public read requests for the open account are sent, each for the testnet", async () => {
  const from = venue({ [USER.toLowerCase()]: trader({ mode: "unifiedAccount", dexes: { "": [positionOf("ETH", "2.0")] } }) });
  const networks: string[] = [];
  const session = sessionOf(from, { read: (request, context) => { networks.push(context.network); return from.read(request, context); } });
  session.open(USER);
  assert.equal(from.requests.length, 0);
  await session.refresh();
  const allowed: RequestType[] = [
    "clearinghouseState", "userFillsByTime", "userFunding", "openOrders", "frontendOpenOrders", "userAbstraction", "spotClearinghouseState",
  ];
  assert.deepEqual([...new Set(from.requests.map(({ type }) => type))].sort(), [...allowed].sort());
  assert.ok(from.requests.every((request) => request.user === USER.toLowerCase() && !("signature" in request) && !("action" in request)));
  assert.deepEqual([...new Set(networks)], ["testnet"]);
});

test("bad options and addresses are refused before any request, and without repeating them", async () => {
  const from = venue({ [USER.toLowerCase()]: trader() });
  const bad: readonly Json[] = [
    { network: "mainnet" }, { network: null }, { read: null }, { readMarks: "no" }, { nowMs: 5 },
    ...["maxAgeMs", "requestTimeoutMs"].flatMap((name) => [0, -1, 1.5, NaN, Infinity, "5", 2 ** 31].map((value) => ({ [name]: value }))),
  ];
  for (const options of bad) {
    assert.throws(() => sessionOf(from, options as Partial<HyperliquidAccountPortfolioOptions>), PnlError, JSON.stringify(options));
  }
  for (const options of [{ sinceMs: 1 }, { sinceMs: -DAY }, { maxPages: 0 }]) {
    assert.throws(() => sessionOf(from, options).open(USER), PnlError, JSON.stringify(options));
  }
  const session = sessionOf(from);
  session.open(USER);
  await session.refresh();
  const before = session.view(), sent = from.requests.length;
  const secret = "0x" + "11".repeat(32);
  for (const address of ["", "0x12", USER + "0", secret, undefined, null, 7]) {
    assert.throws(() => { session.open(address as string); }, (error: unknown) => {
      assert.ok(error instanceof PnlError);
      assert.match(error.message, /the account must be a public address$/);
      return true;
    });
  }
  // A typing mistake does not close the account that is shown.
  assert.deepEqual([session.view(), from.requests.length], [before, sent]);
});

test("before the first answer, nothing looks like an empty account", async () => {
  const from = venue({ [USER.toLowerCase()]: trader() }), session = sessionOf(from);
  const none = { network: "testnet", user: null, status: "no-account", refreshing: false, problem: null, portfolio: null };
  assert.deepEqual([session.view(), await session.refresh(), from.requests.length], [none, none, 0]);

  session.open(USER);
  const unread = { ...none, user: USER.toLowerCase(), status: "unread" };
  assert.deepEqual(session.view(), unread);
  from.failing.push("clearinghouseState");
  assert.deepEqual(await session.refresh(), { ...unread, problem: { kind: "read-failed", parts: ["account"] } });

  from.failing.length = 0;
  assert.equal((await session.refresh()).status, "current");
  session.close();
  assert.deepEqual([session.view(), await session.refresh()], [none, none]);
});

test("a failed or partial refresh keeps the last good portfolio and labels it stale", async () => {
  const parts = {
    clearinghouseState: ["account"], userFillsByTime: ["fills"], userFunding: ["funding"], openOrders: ["open-orders"],
    frontendOpenOrders: ["open-orders"], userAbstraction: ["collateral"],
  };
  for (const [type, names] of Object.entries(parts)) {
    const account = trader(), { from, session } = opened(account);
    const good = portfolioOf(await session.refresh());
    from.now += 10_000;
    from.failing.push(type);
    // The position is closed in the meantime, but the refresh cannot read everything.
    account.dexes[""] = [];
    account.fills.push(fillOf("ETH", from.now - 1, "A", "2.0", "2.0"));
    const view = await session.refresh();
    assert.deepEqual([view.status, view.problem], ["stale", { kind: "read-failed", parts: names }], type);
    assert.equal(view.portfolio, good, type);
    assert.deepEqual(sizes(view), [["ETH", "long", "2.0"]]);

    from.failing.length = 0;
    from.requests.length = 0;
    const after = await session.refresh();
    assert.deepEqual([after.status, after.problem, sizes(after), tradeIds(after).length], ["current", null, [], 2], type);
    // The failure did not cost the records from before. Only the newest are read again.
    assert.ok(from.requests.every((request) => !("startTime" in request) || request.startTime >= START - HOUR), type);
  }
});

test("a stop order keeps its trigger price when the order details cannot be read", async () => {
  const order = { coin: "ETH", side: "A", limitPx: "2700.0", sz: "2.0", oid: 801, timestamp: START - 500, reduceOnly: true };
  const details = [{ ...order, isTrigger: true, triggerPx: "2800.0", orderType: "Stop Market" }];
  const { from, session } = opened(trader({ orders: [order], details }));
  const refreshed = async (...failing: string[]) => {
    from.now += 1_000;
    from.failing.splice(0, Infinity, ...failing);
    return session.refresh();
  };
  const ordersOf = (view: HyperliquidPortfolioView) =>
    portfolioOf(view).history.mainDexOpenOrders.records.map(({ type, triggerPrice }) => [type, triggerPrice]);
  const lost = { kind: "read-failed", parts: ["open-orders"] };

  const good = await refreshed();
  assert.deepEqual([good.status, ordersOf(good)], ["current", [["stop-market", "2800.0"]]]);
  const failed = await refreshed("frontendOpenOrders");
  assert.deepEqual([failed.status, failed.problem, failed.portfolio === good.portfolio], ["stale", lost, true]);

  // At the first refresh there is nothing better to show than an order of an unknown type.
  session.open(USER);
  const first = await refreshed("frontendOpenOrders");
  assert.deepEqual([first.status, first.problem, portfolioOf(first).unread, ordersOf(first)],
    ["partial", null, ["open-orders"], [["unknown", null]]]);
  // Now the list itself fails. The order that is shown does not disappear for that.
  const worse = await refreshed("openOrders", "frontendOpenOrders");
  assert.deepEqual([worse.status, worse.problem, worse.portfolio === first.portfolio], ["stale", lost, true]);
  const whole = await refreshed();
  assert.deepEqual([whole.status, whole.problem, ordersOf(whole)], ["current", null, [["stop-market", "2800.0"]]]);
});

test("failed marks keep the last good portfolio too, and a missing mark is unknown", async () => {
  let works = true;
  const { from, session } = opened(trader(), { readMarks: async () => { if (!works) throw new Error("offline"); return [ETH_MARK]; } });
  const good = portfolioOf(await session.refresh());
  works = false;
  from.now += 1_000;
  const view = await session.refresh();
  assert.deepEqual([view.status, view.problem, view.portfolio === good], ["stale", { kind: "read-failed", parts: ["marks"] }, true]);

  // At the first refresh there is nothing better to show. The gap has a name then.
  session.open(USER);
  const first = await session.refresh();
  assert.deepEqual([first.status, first.problem, portfolioOf(first).unread], ["partial", null, ["marks"]]);
  const unknown = { status: "unknown", reason: "missing" };
  assert.deepEqual(portfolioOf(first).accounts[0]!.positions[0]!.mark, unknown);

  const plain = createHyperliquidAccountPortfolio({ read: from.read, nowMs: () => from.now });
  plain.open(USER);
  const quiet = await plain.refresh();
  assert.deepEqual([quiet.status, portfolioOf(quiet).accounts[0]!.positions[0]!.mark], ["current", unknown]);
});

test("a missing position is not shown as zero", async () => {
  const account = trader(), { from, session } = opened(account);
  await session.refresh();
  // No fill closes the ETH, but the account does not list it any more.
  account.dexes[""] = [];
  from.now += 1_000;
  const view = await session.refresh(), { unlistedPositions, history } = portfolioOf(view);
  assert.equal(view.status, "partial");
  assert.deepEqual(unlistedPositions, [{ coin: "ETH", size: "2" }]);
  assert.deepEqual(history.coins[0]!.closedPnl, { status: "incomplete", knownValue: "0", problems: ["position-gap"] });

  // A fill explains it, and only then is it closed.
  account.fills.push(fillOf("ETH", from.now, "A", "2.0", "2.0", { closedPnl: "7.5" }));
  from.now += 1_000;
  const after = await session.refresh();
  assert.deepEqual([after.status, portfolioOf(after).unlistedPositions], ["current", []]);
  assert.deepEqual(portfolioOf(after).history.coins[0]!.closedPnl, complete("7.5"));
});

/** A long of 2, opened the day before. A history from `TODAY` on has no fill of it. */
function openedBefore(coin: string, sinceMs: number) {
  const dex = coin.includes(":") ? "abc" : "";
  const account = accountWith({
    fills: [fillOf(coin, TODAY - HOUR, "B", "2.0", "0.0")], funding: [paymentOf(coin, START - 1_000, "-0.25")],
    dexes: { "": [], [dex]: [positionOf(coin, "2.0")] },
  });
  const { from, session } = opened(account, { sinceMs });
  /** Reads again a second later, when the venue shows this position. */
  const next = async (szi?: string) => {
    from.now += 1_000;
    account.dexes[dex] = szi === undefined ? [] : [positionOf(coin, szi)];
    const view = await session.refresh(), { history, unlistedPositions } = portfolioOf(view);
    const result = history.coins.find((line) => line.coin === coin)!.realizedResult;
    return [view.status, unlistedPositions, history.fills.problems, result.status];
  };
  return { account, from, session, next };
}
const CASES = [["ETH", 0], ["ETH", TODAY], ["abc:X", TODAY]] as const;
const CLEAN = ["current", [], [], "complete"], GAP = ["partial", [], ["position-gap"], "incomplete"];

test("a position from before the start that goes missing without a fill is never zero", async () => {
  for (const [coin, sinceMs] of CASES) {
    const { account, from, session, next } = openedBefore(coin, sinceMs), label = coin + " since " + sinceMs;
    assert.deepEqual(await next("2.0"), CLEAN, label);
    const missing = ["partial", [{ coin, size: "2" }], ["position-gap"], "incomplete"];
    for (let round = 1; round <= 3; round += 1) assert.deepEqual(await next(), missing, label + " round " + round);
    account.fills.push(fillOf(coin, from.now + 1, "A", "2.0", "2.0"));
    assert.deepEqual(await next(), CLEAN, label);

    // `open` starts over. A later history knows nothing about the position then.
    account.fills.pop();
    session.open(USER);
    assert.deepEqual(await next("2.0"), CLEAN, label);
    assert.deepEqual(await next(), missing, label);
    session.open(USER);
    from.now += 1_000;
    assert.equal((await session.refresh()).status, sinceMs === 0 ? "partial" : "current", label);
  }
});

test("a position from before the start that changes without a fill is marked until one explains it", async () => {
  for (const [coin, sinceMs] of CASES) {
    const { account, from, next } = openedBefore(coin, sinceMs), label = coin + " since " + sinceMs;
    assert.deepEqual(await next("2.0"), CLEAN, label);
    const missedAt = from.now + 500;
    for (let round = 1; round <= 3; round += 1) assert.deepEqual(await next("-7.0"), GAP, label + " round " + round);
    // This fill begins at the new size, so it does not say how the position got there.
    account.fills.push(fillOf(coin, from.now + 1, "B", "1.0", "-7.0"));
    for (let round = 1; round <= 2; round += 1) assert.deepEqual(await next("-6.0"), GAP, label + " later " + round);
    // The venue stored the sale late.
    account.fills.splice(1, 0, fillOf(coin, missedAt, "A", "9.0", "2.0"));
    assert.deepEqual(await next("-6.0"), CLEAN, label);
  }
});

test("with a later start, every other change without a fill is marked too", async () => {
  // It moved away and back, so two fills are missing.
  const back = openedBefore("ETH", TODAY);
  assert.deepEqual([await back.next("2.0"), await back.next("3.0"), await back.next("2.0"), await back.next("2.0")], [CLEAN, GAP, GAP, GAP]);

  // The first fill that is read does not begin where the position was.
  const jump = openedBefore("ETH", TODAY);
  assert.deepEqual(await jump.next("2.0"), CLEAN);
  jump.account.fills.push(fillOf("ETH", jump.from.now + 1, "A", "1.0", "5.0"));
  assert.deepEqual([await jump.next("4.0"), await jump.next("4.0")], [GAP, GAP]);

  // A position that was not there at first comes and goes. Both starts tell the same.
  for (const sinceMs of [0, TODAY]) {
    const account = accountWith(), { from, session } = opened(account, { sinceMs });
    assert.equal((await session.refresh()).status, "current");
    const seen: unknown[] = [];
    for (const positions of [[positionOf("BTC", "0.1")], [], []]) {
      account.dexes[""] = positions;
      from.now += 1_000;
      const view = await session.refresh();
      seen.push([view.status, portfolioOf(view).unlistedPositions]);
    }
    const missing = ["partial", [{ coin: "BTC", size: "0.1" }]];
    assert.deepEqual(seen, [["partial", []], missing, missing], "since " + sinceMs);
  }
});

test("with a later start, a position that the fills explain gets no mark", async () => {
  // The venue stored the fill late, and it is older than the first answer.
  const late = openedBefore("ETH", TODAY);
  assert.deepEqual(await late.next("2.0"), CLEAN);
  late.account.fills = [fillOf("ETH", START - 5_000, "B", "2.0", "0.0")];
  assert.deepEqual(await late.next("2.0"), CLEAN);

  const { account, from, next } = openedBefore("ETH", TODAY);
  assert.deepEqual(await next("2.0"), CLEAN);
  for (const [side, size, before, after] of [["B", "1.0", "2.0", "3.0"], ["A", "3.0", "3.0", undefined], ["A", "4.0", "0.0", "-4.0"]] as const) {
    account.fills.push(fillOf("ETH", from.now + 1, side, size, before));
    assert.deepEqual(await next(after), CLEAN, side + size);
  }
});

test("a position that no fill explains is shown, and marks the results of its coin only", async () => {
  const cases = [
    // More than the fills say, on the other side, and without any fill.
    [positionOf("ETH", "2.5")], [positionOf("ETH", "-2.0")], [positionOf("ETH", "2.0"), positionOf("BTC", "0.1")],
  ];
  for (const positions of cases) {
    const { session } = opened(trader({ dexes: { "": positions } }));
    const view = await session.refresh(), { history, unlistedPositions } = portfolioOf(view);
    const wrong = positions.length === 1 ? "ETH" : "BTC";
    assert.deepEqual([view.status, sizes(view).length, unlistedPositions], ["partial", positions.length, []]);
    assert.deepEqual(history.fills.problems, ["position-gap"]);
    assert.deepEqual(history.coins.filter(({ fees }) => fees.status === "incomplete").map(({ coin }) => coin), [wrong]);
  }
});

test("a fill after the account answer is no gap", async () => {
  // A builder's dex answers a little later than the main one. The ETH is sold in between.
  const account = trader({ dexes: { "": [positionOf("ETH", "2.0")], abc: [positionOf("abc:X", "1.0")] } });
  account.fills.unshift(fillOf("abc:X", START - 9_000, "B", "1.0", "0.0", { feeToken: "USDH" }));
  const from = venue({ [USER.toLowerCase()]: account });
  const session = sessionOf(from, {
    read: (request, context) => {
      if (from.nameOf(request) === "clearinghouseState:abc") {
        from.now += 300;
        account.fills.push(fillOf("ETH", from.now - 100, "A", "2.0", "2.0"));
      }
      return from.read(request, context);
    },
  });
  session.open(USER);
  const view = await session.refresh(), { asOfMs, history, accounts } = portfolioOf(view);
  assert.deepEqual([view.status, history.fills.records.length, accounts.length], ["current", 3, 2]);
  assert.deepEqual([asOfMs, history.untilMs], [START, START + 300]);

  // Now only the main dex answers. Its time is before the end of that history. The fills are not older for that.
  from.now = START + 100;
  from.failing.push("clearinghouseState:abc");
  const next = await session.refresh();
  assert.deepEqual([next.problem, next.portfolio === view.portfolio], [{ kind: "read-failed", parts: ["dex:abc"] }, true]);
});

test("a refresh with older data does not replace the portfolio", async () => {
  const account = trader(), { from, session } = opened(account);
  from.now += 5_000;
  const good = portfolioOf(await session.refresh());
  // A venue node that lags behind.
  from.venueAhead = -1;
  const older = await session.refresh();
  assert.deepEqual([older.status, older.problem, older.portfolio === good],
    ["stale", { kind: "answer-older", parts: ["account"] }, true]);
  assert.equal(from.requests.at(-1)!.type, "clearinghouseState");

  // The account is new, but the fills or the funding lack a record that had been there.
  from.venueAhead = 0;
  for (const [part, records] of [["fills", account.fills], ["funding", account.funding]] as const) {
    from.now += 1_000;
    const [lost] = records.splice(0, 1);
    const view = await session.refresh();
    assert.deepEqual([view.status, view.problem, view.portfolio === good],
      ["stale", { kind: "answer-older", parts: [part] }, true], part);
    records.unshift(lost!);
  }
  const newer = await session.refresh();
  assert.deepEqual([newer.status, newer.problem, portfolioOf(newer).asOfMs], ["current", null, from.now]);
});

test("an older answer from a builder's dex does not replace the portfolio either", async () => {
  const account = trader({ dexes: { "": [positionOf("ETH", "2.0")], abc: [positionOf("abc:X", "1.0")] } });
  account.fills.unshift(fillOf("abc:X", START - 9_000, "B", "1.0", "0.0"));
  const from = venue({ [USER.toLowerCase()]: account });
  let lag = 0;
  const session = sessionOf(from, {
    read: async (request, context) => {
      from.venueAhead = "dex" in request ? -lag : 0;
      return from.read(request, context);
    },
  });
  session.open(USER);
  const good = portfolioOf(await session.refresh());
  [lag, from.now] = [2_000, from.now + 1_000];
  const view = await session.refresh();
  assert.deepEqual([view.problem, view.portfolio === good], [{ kind: "answer-older", parts: ["dex:abc"] }, true]);
});

test("time alone makes a portfolio stale, and a clock that disagrees is never current", async () => {
  const { from, session } = opened(trader(), { maxAgeMs: 30_000 });
  const good = portfolioOf(await session.refresh());
  const statusAt = (now: number) => { from.now = now; const { status, problem } = session.view(); return [status, problem]; };
  assert.deepEqual(statusAt(START + 30_000), ["current", null]);
  assert.deepEqual(statusAt(START + 30_001), ["stale", null]);
  // Two seconds of difference between two clocks are normal.
  assert.deepEqual(statusAt(START - 2_000), ["current", null]);
  for (const now of [START - 2_001, NaN]) assert.deepEqual(statusAt(now), ["stale", { kind: "clock-skew" }]);
  assert.equal(session.view().portfolio, good);
});

test("fills and funding that come again count once, and a refresh only asks for what is new", async () => {
  const account = trader(), { from, session } = opened(account);
  await session.refresh();
  for (let round = 1; round <= 5; round += 1) {
    from.now += 20 * 60_000;
    const held = (2 + round - 1).toFixed(1);
    account.fills.push(fillOf("ETH", from.now - 1_000, "B", "1.0", held, { fee: "0.1" }));
    account.funding.push(paymentOf("ETH", from.now - 500, "-0.01"));
    account.dexes[""] = [positionOf("ETH", (2 + round).toFixed(1))];
    from.requests.length = 0;
    const view = await session.refresh(), { history } = portfolioOf(view);
    assert.equal(view.status, "current");
    assert.deepEqual(tradeIds(view), account.fills.map(({ tid }) => tid));
    assert.equal(history.funding.records.length, round + 1);
    // 0.5 + round x 0.1 in fees, and 0.25 + round x 0.01 in funding.
    assert.deepEqual(history.coins[0]!.realizedResult, complete((-(75 + round * 11) / 100).toFixed(2).replace(/0$/, "")));
    // The same as when everything is read anew.
    assert.deepEqual(history, await hyperliquidAccountHistory({ read: from.read, user: USER, nowMs: () => from.now }));
    const starts = from.requests.flatMap((request) => request.type === "userFillsByTime" ? request.startTime : []);
    assert.equal(starts[0], from.now - 20 * 60_000 - HOUR);
  }
});

test("a fill that the venue stores late is found", async () => {
  const account = trader({ fills: [] }), { from, session } = opened(account);
  const before = await session.refresh();
  assert.deepEqual([before.status, portfolioOf(before).history.fills.problems], ["partial", ["position-gap"]]);
  account.fills.push(fillOf("ETH", START - 5_000, "B", "2.0", "0.0"));
  from.now += 60_000;
  const after = await session.refresh();
  assert.deepEqual([after.status, tradeIds(after)], ["current", [START - 5_000]]);
});

test("once a day everything is read again, so merged funding does not count twice", async () => {
  const account = trader({ funding: [paymentOf("ETH", TODAY - 6 * DAY + HOUR, "-1.0"), paymentOf("ETH", TODAY - 6 * DAY + 2 * HOUR, "-2.0")] });
  account.fills[0]!.time = TODAY - 6 * DAY;
  const { from, session } = opened(account);
  const fundingOf = (view: HyperliquidPortfolioView) => portfolioOf(view).history.coins[0]!.funding;
  assert.deepEqual(fundingOf(await session.refresh()), complete("-3"));
  // The venue merges the two into one record for the day.
  const merged = paymentOf("ETH", TODAY - 6 * DAY, "-3.0");
  account.funding = [{ ...merged, delta: { ...merged.delta as Json, nSamples: 2 } }];
  const counts: number[] = [];
  for (let hour = 1; hour <= 30; hour += 1) {
    from.now += HOUR;
    const view = await session.refresh();
    assert.deepEqual([view.status, fundingOf(view)], ["current", complete("-3")], "hour " + hour);
    counts.push(portfolioOf(view).history.funding.records.length);
  }
  assert.deepEqual([...new Set(counts)], [2, 1]);
});

test("after a long pause the history is read from the start", async () => {
  const account = trader(), { from, session } = opened(account);
  await session.refresh();
  from.now += 10 * DAY;
  // By now the payment is merged, so the record from before is gone.
  account.funding = [paymentOf("ETH", TODAY, "-0.25")];
  assert.equal(session.view().status, "stale");
  const view = await session.refresh();
  assert.deepEqual([view.status, view.problem, portfolioOf(view).history.funding.records.length], ["current", null, 1]);
});

test("two versions of one record are refused, and the last good portfolio stays", async () => {
  const account = trader(), { from, session } = opened(account);
  const good = portfolioOf(await session.refresh());
  account.fills[0]!.closedPnl = "99.0";
  from.now += 1_000;
  const view = await session.refresh();
  assert.deepEqual([view.status, view.problem, view.portfolio === good],
    ["stale", { kind: "answer-refused", detail: "one record came in two versions" }, true]);
});

test("the first portfolio may be partial, and a later refresh completes it but never shortens it", async () => {
  // Eight buys, hours apart, and a sale of everything on the last page.
  const buys = Array.from({ length: 8 }, (_, at) => fillOf("ETH", START - (10 - at) * HOUR, "B", "1.0", at + ".0"));
  const account = trader({ fills: [...buys, fillOf("ETH", START - 2 * HOUR, "A", "8.0", "8.0")], dexes: { "": [] } });
  const from = venue({ [USER.toLowerCase()]: account });
  from.pageLength = 4;
  let pages = 0, most = 2;
  const session = sessionOf(from, {
    read: async (request, context) => {
      if (request.type === "userFillsByTime" && (pages += 1) > most) throw new Error("status 429");
      return from.read(request, context);
    },
  });
  const refreshed = async (limit: number) => { [pages, most] = [0, limit]; from.now += 1_000; return session.refresh(); };
  session.open(USER);
  const first = await refreshed(2);
  assert.deepEqual([first.status, first.problem, portfolioOf(first).unread, tradeIds(first).length], ["partial", null, ["fills"], 7]);
  // Seven ETH look open. A missing fill can explain that, so nothing is said about the position.
  assert.deepEqual([portfolioOf(first).history.fills.problems, portfolioOf(first).unlistedPositions], [["read-failed"], []]);

  const worse = await refreshed(1);
  assert.deepEqual([worse.status, tradeIds(worse).length], ["partial", 7]);
  const whole = await refreshed(100);
  assert.deepEqual([whole.status, tradeIds(whole), portfolioOf(whole).unread], ["current", account.fills.map(({ tid }) => tid), []]);
});

test("a known gap of the venue is partial, but does not stop later refreshes", async () => {
  const fills = Array.from({ length: 6 }, (_, at) => fillOf("ETH", START - 9_000 + at, "B", "1.0", at + ".0"));
  const { from, session } = opened(trader({ fills, dexes: { "": [positionOf("ETH", "6.0")] } }), { maxPages: 2 });
  from.pageLength = 3;
  for (let round = 0; round < 3; round += 1) {
    from.now += 1_000;
    const view = await session.refresh();
    assert.deepEqual([view.status, view.problem, portfolioOf(view).asOfMs], ["partial", null, from.now]);
    assert.deepEqual(portfolioOf(view).history.fills.problems, ["page-limit"]);
  }
});

test("a switch drops the answers of the account before", async () => {
  const from = venue({
    [USER.toLowerCase()]: trader(),
    [OTHER]: accountWith({ fills: [fillOf("BTC", START - 7_000, "A", "0.1", "0.0")], dexes: { "": [positionOf("BTC", "-0.1")] } }),
  });
  // At every possible moment of the first refresh, also with a reader that ignores the signal.
  for (let moment = 1; moment <= 9; moment += 1) {
    let release = (): void => {}, reached = (): void => {};
    const arrived = new Promise<void>((resolve) => { reached = resolve; });
    let count = 0, aborted: AbortSignal | undefined;
    const session = sessionOf(from, {
      read: async (request, context) => {
        const reply = await from.read(request, context);
        if (request.user !== OTHER && (count += 1) === moment) {
          aborted = context.signal;
          await new Promise<void>((resolve) => { release = resolve; reached(); });
        }
        return reply;
      },
    });
    session.open(USER);
    const first = session.refresh();
    if (await Promise.race([arrived.then(() => true), first.then(() => false)]) === false) {
      assert.equal(moment, 9, "the refresh has eight requests");
      break;
    }
    assert.equal(session.view().refreshing, true);
    session.open(OTHER);
    assert.equal(aborted!.aborted, true);
    assert.deepEqual([session.view().status, session.view().refreshing, session.view().portfolio], ["unread", false, null]);
    const second = session.refresh();
    release();
    for (const view of [await second, await first, session.view()]) {
      if (view.portfolio === null) continue;
      assert.deepEqual([view.user, sizes(view), tradeIds(view)], [OTHER, [["BTC", "short", "0.1"]], [START - 7_000]]);
    }
    assert.deepEqual([session.view().status, session.view().problem], ["current", null]);
  }
});

test("opening the same account again starts over, and closing it stops the requests", async () => {
  const { from, session } = opened(trader());
  await session.refresh();
  session.open(USER);
  assert.deepEqual([session.view().status, session.view().portfolio], ["unread", null]);
  from.requests.length = 0;
  await session.refresh();
  assert.equal((from.requests.find(({ type }) => type === "userFillsByTime") as { startTime: number }).startTime, 0);

  let sent = 0;
  const closing = sessionOf(from, { read: (request, context) => { sent += 1; closing.close(); return from.read(request, context); } });
  closing.open(USER);
  assert.deepEqual([(await closing.refresh()).status, sent], ["no-account", 1]);
});

test("calls during a refresh join it", async () => {
  const { from, session } = opened(trader());
  const views = await Promise.all([session.refresh(), session.refresh(), session.refresh()]);
  assert.equal(from.requests.filter(({ type }) => type === "clearinghouseState").length, 1);
  assert.ok(views.every(({ portfolio, status }) => status === "current" && portfolio === views[0]!.portfolio));
  await session.refresh();
  assert.equal(from.requests.filter(({ type }) => type === "clearinghouseState").length, 2);
});

test("a request without an answer fails after a time limit, and the next refresh works again", async () => {
  const from = venue({ [USER.toLowerCase()]: trader() });
  let hangs = true, signal: AbortSignal | undefined;
  const session = sessionOf(from, {
    requestTimeoutMs: 1,
    read: (request, context) => {
      if (!hangs) return from.read(request, context);
      signal = context.signal;
      return new Promise(() => {});
    },
  });
  session.open(USER);
  const view = await session.refresh();
  assert.deepEqual([view.status, view.problem], ["unread", { kind: "read-failed", parts: ["account"] }]);
  assert.equal(signal!.aborted, true);
  hangs = false;
  // These answers need no timer, so the limit of a millisecond cannot end them.
  assert.equal((await session.refresh()).status, "current");
});

test("a unified account shows its spot balances instead of the value of a dex", async () => {
  const spot = {
    balances: [
      { coin: "USDC", token: 0, total: "965.35057", hold: "707.354197", entryNtl: "0.0" },
      { coin: "HYPE", token: 1105, total: "0.0", hold: "0.0", entryNtl: "0.0" },
    ],
    tokenToAvailableAfterMaintenance: [[0, "258.0"]],
  };
  const hidden = { status: "unknown", reason: "shared-balance" };
  for (const [mode, name] of [["unifiedAccount", "unified"], ["portfolioMargin", "portfolio-margin"]] as const) {
    // The venue sends a zero here, although this account has money.
    const { from, session } = opened(trader({ mode, spot, accountValue: "0.0" }));
    const view = await session.refresh(), { accounts: [main], collateral } = portfolioOf(view);
    assert.equal(view.status, "current");
    assert.deepEqual([main!.accountValue, main!.withdrawable, main!.marginUsed], [hidden, hidden, observed("300.05")]);
    assert.deepEqual(collateral, {
      mode: name,
      balances: [{ asset: "USDC", total: "965.35057", held: "707.354197" }, { asset: "HYPE", total: "0.0", held: "0.0" }],
    });
    session.open(USER);
    from.failing.push("spotClearinghouseState");
    const failed = await session.refresh();
    assert.deepEqual([failed.status, portfolioOf(failed).collateral, portfolioOf(failed).unread],
      ["partial", { mode: name, balances: null }, ["balances"]]);
  }
});

test("an account of an unknown mode hides its value", async () => {
  for (const mode of ["dexAbstraction", "newMode", {}, 5]) {
    const { session } = opened(trader({ mode }));
    const view = await session.refresh(), { accounts: [main], collateral, unread } = portfolioOf(view);
    assert.deepEqual([view.status, collateral, unread], ["partial", { mode: "unknown" }, ["collateral"]]);
    assert.deepEqual([main!.accountValue, main!.withdrawable], [{ status: "unknown", reason: "mode-unknown" }, { status: "unknown", reason: "mode-unknown" }]);
  }
  // The mode of a trader with balances of their own has two names.
  for (const mode of ["disabled", "default"]) {
    assert.deepEqual(portfolioOf(await opened(trader({ mode })).session.refresh()).collateral, { mode: "separate" });
  }
});

test("missing margin is unknown and makes the portfolio partial, but a zero of the venue stays zero", async () => {
  const missing = { status: "unknown", reason: "missing" };
  const { session } = opened(trader({ accountValue: null }));
  const view = await session.refresh();
  assert.deepEqual([view.status, portfolioOf(view).accounts[0]!.accountValue], ["partial", missing]);
  for (const [field, shown] of [
    ["marginUsed", "margin"], ["entryPx", "entry"], ["unrealizedPnl", "unrealizedPnl"], ["leverage", "leverage"], ["maxLeverage", "maxLeverage"],
  ] as const) {
    const { session: other } = opened(trader({ dexes: { "": [positionOf("ETH", "2.0", { [field]: null })] } }));
    const part = await other.refresh();
    assert.deepEqual([part.status, portfolioOf(part).accounts[0]!.positions[0]![shown]], ["partial", missing], field);
  }
  const { session: poor } = opened(trader({ accountValue: "0.0" }));
  const zero = await poor.refresh();
  assert.deepEqual([zero.status, portfolioOf(zero).accounts[0]!.accountValue], ["current", observed("0.0")]);
});

/** What each position of a portfolio got from the venue and from the fills. */
const risks = (view: HyperliquidPortfolioView) => portfolioOf(view).accounts.flatMap(({ positions }) =>
  positions.map(({ coin, liquidationPrice, leverage, fundingSinceOpen }) => [coin, liquidationPrice, leverage, fundingSinceOpen]));

test("a stale portfolio keeps its label with a liquidation price and funding in it", async () => {
  const account = trader({ dexes: { "": [positionOf("ETH", "2.0", { liquidationPx: "2100.75" })] } });
  const { from, session } = opened(account);
  const shown = (price: string, leverage: number, funding: string) =>
    [["ETH", observed(price), { status: "observed", value: leverage }, { ...complete(funding), openedAtMs: START - 5_000 }]];
  const good = await session.refresh();
  assert.deepEqual([good.status, risks(good)], ["current", shown("2100.75", 20, "-0.25")]);

  // The venue has newer figures, but this refresh fails. So the old ones stay, and are called old.
  from.now += 10_000;
  account.dexes[""] = [positionOf("ETH", "2.0", { liquidationPx: "2222.5", leverage: { type: "cross", value: 10 } })];
  account.funding.push(paymentOf("ETH", from.now - 1, "-0.5"));
  from.failing.push("userFunding");
  const failed = await session.refresh();
  assert.deepEqual([failed.status, failed.problem, risks(failed)],
    ["stale", { kind: "read-failed", parts: ["funding"] }, shown("2100.75", 20, "-0.25")]);
  from.failing.length = 0;
  const after = await session.refresh();
  assert.deepEqual([after.status, risks(after)], ["current", shown("2222.5", 10, "-0.75")]);
  // Then time alone makes it old.
  from.now += 60_001;
  assert.deepEqual([session.view().status, risks(session.view())], ["stale", shown("2222.5", 10, "-0.75")]);

  // A malformed leverage does not replace anything either.
  account.dexes[""] = [positionOf("ETH", "2.0", { leverage: { type: "cross", value: 0 } })];
  const refused = await session.refresh();
  assert.deepEqual([refused.status, refused.problem, refused.portfolio === after.portfolio],
    ["stale", { kind: "answer-refused", detail: "leverage must be a whole number above zero" }, true]);
});

test("the funding of a position follows the account through an addition, a sale and a new opening", async () => {
  const account = trader(), { from, session } = opened(account);
  const fundingNow = async (szi: string) => {
    account.dexes[""] = [positionOf("ETH", szi)];
    return portfolioOf(await session.refresh()).accounts[0]!.positions[0]!.fundingSinceOpen;
  };
  const trade = (side: "B" | "A", size: string, before: string) => { account.fills.push(fillOf("ETH", from.now += 1_000, side, size, before)); };
  const pay = (amount: string) => { account.funding.push(paymentOf("ETH", from.now += 1_000, amount)); };
  assert.deepEqual(await fundingNow("2.0"), { ...complete("-0.25"), openedAtMs: START - 5_000 });
  trade("B", "1.0", "2.0");
  pay("0.1");
  assert.deepEqual(await fundingNow("3.0"), { ...complete("-0.15"), openedAtMs: START - 5_000 });
  trade("A", "3.0", "3.0");
  trade("A", "1.0", "0.0");
  const reopenedAtMs = from.now;
  assert.deepEqual(await fundingNow("-1.0"), { ...complete("0"), openedAtMs: reopenedAtMs });
  pay("-0.7");
  assert.deepEqual(await fundingNow("-1.0"), { ...complete("-0.7"), openedAtMs: reopenedAtMs });
  // The venue moves the position without a fill.
  assert.deepEqual(await fundingNow("-4.0"), { status: "unknown", reason: "fills-incomplete" });
});

test("each dex is judged at its own time, so a later trade does not hide the opening", async () => {
  // The builder's dex answers a little later. The ETH is sold and bought again in between.
  const account = trader({ dexes: { "": [positionOf("ETH", "2.0")], abc: [positionOf("abc:X", "1.0")] } });
  account.fills.unshift(fillOf("abc:X", START - 9_000, "B", "1.0", "0.0", { feeToken: "USDH" }));
  account.funding.unshift(paymentOf("abc:X", START - 8_000, "0.004"));
  const from = venue({ [USER.toLowerCase()]: account });
  const session = sessionOf(from, {
    read: (request, context) => {
      if (from.nameOf(request) === "clearinghouseState:abc") {
        from.now += 300;
        account.fills.push(fillOf("ETH", from.now - 200, "A", "2.0", "2.0"), fillOf("ETH", from.now - 100, "B", "2.0", "0.0"));
      }
      return from.read(request, context);
    },
  });
  session.open(USER);
  const view = await session.refresh();
  assert.deepEqual([view.status, portfolioOf(view).accounts.map(({ asset }) => asset)], ["current", ["USDC", "USDH"]]);
  assert.deepEqual(risks(view).map(([coin, , , funding]) => [coin, funding]), [
    ["ETH", { ...complete("-0.25"), openedAtMs: START - 5_000 }], ["abc:X", { ...complete("0.004"), openedAtMs: START - 9_000 }],
  ]);
});

test("without the opening, a portfolio can be current while the funding stays unknown", async () => {
  const { next, session } = openedBefore("ETH", TODAY);
  assert.deepEqual(await next("2.0"), CLEAN);
  const fundingNow = () => portfolioOf(session.view()).accounts[0]!.positions[0]!.fundingSinceOpen;
  assert.deepEqual(fundingNow(), { status: "unknown", reason: "opening-not-seen" });
  // It moved without a fill, so the opening can also be among the fills that are missing.
  assert.deepEqual(await next("-7.0"), GAP);
  assert.deepEqual(fundingNow(), { status: "unknown", reason: "fills-incomplete" });
});

test("a merged record is not counted when the account had shown an older position without fills", async () => {
  const { account, from, session, next } = openedBefore("ETH", TODAY);
  const fundingNow = () => portfolioOf(session.view()).accounts[0]!.positions[0]!.fundingSinceOpen;
  assert.deepEqual(await next("2.0"), CLEAN);
  // No fill tells when the ETH was sold. Then it is bought again.
  const openedAtMs = from.now += 2 * HOUR;
  account.fills.push(fillOf("ETH", openedAtMs, "B", "1.0", "0.0"));
  assert.deepEqual(await next("1.0"), GAP);
  assert.deepEqual(fundingNow(), { ...complete("0"), openedAtMs });

  // Ten days later, these five payments are one record. Some can be for the ETH that was sold.
  from.now += 10 * DAY;
  const merged = paymentOf("ETH", TODAY, "-0.5");
  account.funding = [{ ...merged, delta: { ...merged.delta as Json, nSamples: 5 } }];
  assert.deepEqual(await next("1.0"), GAP);
  assert.deepEqual(fundingNow(), { status: "incomplete", knownValue: "0", problems: ["merged-day"], openedAtMs });
});

test("malformed marks count as unread, and an unexpected error leaves a stale portfolio", async () => {
  let marks: unknown = [ETH_MARK];
  const { from, session } = opened(trader(), { readMarks: async () => marks as readonly HyperliquidPositionMark[] });
  const good = portfolioOf(await session.refresh());
  for (const value of [undefined, null, "marks", {}, [null], [ETH_MARK, 5]]) {
    marks = value;
    from.now += 1_000;
    const { status, problem, portfolio } = await session.refresh();
    assert.deepEqual([status, problem, portfolio === good], ["stale", { kind: "read-failed", parts: ["marks"] }, true]);
  }
  // Two marks of one coin leave open which one is right.
  marks = [ETH_MARK, ETH_MARK];
  assert.deepEqual((await session.refresh()).problem, { kind: "answer-refused", detail: "a coin has two marks" });

  // A bug in the caller's code must be loud, but the figures are old all the same.
  marks = [Object.defineProperty({}, "coin", { get: () => { throw new RangeError("a bug"); } })];
  await assert.rejects(session.refresh(), RangeError);
  const { status, problem, refreshing, portfolio } = session.view();
  assert.deepEqual([status, problem, refreshing, portfolio === good],
    ["stale", { kind: "answer-refused", detail: "an unexpected error" }, false, true]);
  marks = [];
  assert.equal((await session.refresh()).status, "current");
});

test("positions on a builder's dex are found through the fills, and later ones too", async () => {
  const account = trader();
  const { from, session } = opened(account);
  assert.deepEqual(portfolioOf(await session.refresh()).accounts.map(({ dex }) => dex), [null]);

  // A trade on a dex that is new to the session.
  from.now += 60_000;
  account.fills.push(fillOf("abc:X", from.now - 10, "A", "3.0", "0.0", { feeToken: "USDH" }));
  Object.assign(account.dexes, { abc: [positionOf("abc:X", "-3.0")] });
  for (const isFirst of [true, false]) {
    from.requests.length = 0;
    const view = await session.refresh();
    assert.equal(view.status, "current");
    assert.deepEqual(portfolioOf(view).accounts.map(({ dex, asset }) => [dex, asset]), [[null, "USDC"], ["abc", "USDH"]]);
    assert.deepEqual(sizes(view), [["ETH", "long", "2.0"], ["abc:X", "short", "3.0"]]);
    const asked = from.requests.filter(({ type }) => type === "clearinghouseState").map(from.nameOf);
    // Once the dex is known, one round is enough.
    const round = ["clearinghouseState", "clearinghouseState:abc"];
    assert.deepEqual(asked, isFirst ? ["clearinghouseState", ...round] : round);
    from.now += 1_000;
  }
});

test("an unreadable builder's dex is named, and does not look like an empty one", async () => {
  const account = trader({ dexes: { "": [positionOf("ETH", "2.0")] } });
  account.fills.unshift(fillOf("gone:X", START - 9_000, "B", "1.0", "0.0"), fillOf("i<3fl:Y", START - 8_000, "B", "1.0", "0.0"));
  account.dexes["i<3fl"] = [positionOf("i<3fl:Y", "1.0")];
  // The venue answers `null` for a dex that is gone.
  const { from, session } = opened(account);
  const view = await session.refresh();
  assert.deepEqual([view.status, portfolioOf(view).unread, portfolioOf(view).unlistedPositions], ["partial", ["dex:gone"], []]);
  assert.deepEqual(portfolioOf(view).accounts.map(({ dex }) => dex), [null, "i<3fl"]);

  // It was unread before, so nothing is lost. The rest stays up to date.
  from.now += 1_000;
  assert.deepEqual([(await session.refresh()).status, portfolioOf(session.view()).asOfMs], ["partial", from.now]);
  // The other dex was shown, so its loss keeps the last good portfolio.
  from.failing.push("clearinghouseState:i<3fl");
  assert.deepEqual((await session.refresh()).problem, { kind: "read-failed", parts: ["dex:i<3fl"] });
});

test("no more than fifty builders' dexes are read, and the others are named", async () => {
  const names = Array.from({ length: 53 }, (_, at) => "d" + String(at).padStart(2, "0"));
  const { from, session } = opened(accountWith({
    fills: names.map((dex, at) => fillOf(dex + ":X", START - 9_000 + at, "B", "1.0", "0.0")),
    dexes: Object.fromEntries([["", []], ...names.map((dex) => [dex, [positionOf(dex + ":X", "1.0")]])]),
  }));
  const view = await session.refresh();
  assert.deepEqual([view.status, portfolioOf(view).accounts.length], ["partial", 51]);
  assert.deepEqual(portfolioOf(view).unread, ["dex:d50", "dex:d51", "dex:d52"]);
  assert.equal(from.requests.filter(({ type }) => type === "clearinghouseState").length, 1 + 51);
});

test("a reader that ignores the dex cannot make the main positions count twice", async () => {
  const account = trader();
  account.fills.unshift(fillOf("abc:X", START - 9_000, "B", "1.0", "0.0"));
  const from = venue({ [USER.toLowerCase()]: account });
  const session = sessionOf(from, {
    read: (request, context) => {
      const { dex: _, ...rest } = request as HyperliquidPortfolioRequest & { dex?: string };
      return from.read(rest as HyperliquidPortfolioRequest, context);
    },
  });
  session.open(USER);
  assert.deepEqual((await session.refresh()).problem, { kind: "answer-refused", detail: "a position is on another dex" });
});

test("a malformed answer is refused as a whole, without repeating it", async () => {
  const evil = "<script>9</script>";
  const cases: readonly [string, unknown][] = [
    ["clearinghouseState", []], ["clearinghouseState", evil], ["clearinghouseState", { time: START, assetPositions: evil }],
    ["clearinghouseState", { time: evil, assetPositions: [] }],
    ["clearinghouseState", { time: START + 1, assetPositions: [], marginSummary: evil }],
    ["clearinghouseState", { time: START + 1, assetPositions: [], marginSummary: { accountValue: evil } }],
    ["clearinghouseState", { time: START + 1, assetPositions: [], withdrawable: 5 }],
    ["clearinghouseState", { time: START + 1, assetPositions: [], crossMaintenanceMarginUsed: "1e3" }],
    ["userFillsByTime", [{ coin: evil }]], ["userFunding", evil], ["openOrders", {}],
    ["spotClearinghouseState", evil], ["spotClearinghouseState", { balances: {} }], ["spotClearinghouseState", { balances: [null] }],
    ["spotClearinghouseState", { balances: [{ coin: "", total: "1.0", hold: "0.0" }] }],
    ["spotClearinghouseState", { balances: [{ coin: evil, total: evil, hold: "0.0" }] }],
    ["spotClearinghouseState", { balances: [{ coin: evil, total: "1.0" }] }],
    ["spotClearinghouseState", { balances: Array.from({ length: 10_001 }, () => null) }],
  ];
  for (const [type, body] of cases) {
    const label = type + " " + JSON.stringify(body).slice(0, 80);
    const from = venue({ [USER.toLowerCase()]: trader({ mode: "unifiedAccount" }) });
    let isBad = false;
    const session = sessionOf(from, {
      read: async (request, context) => isBad && request.type === type ? { body } : from.read(request, context),
    });
    session.open(USER);
    const good = portfolioOf(await session.refresh());
    [isBad, from.now] = [true, from.now + 1_000];
    const { status, problem, portfolio } = await session.refresh();
    assert.deepEqual([status, portfolio === good, problem?.kind], ["stale", true, "answer-refused"], label);
    assert.match((problem as { detail: string }).detail, /^[A-Za-z][A-Za-z0-9 '-]+$/, label);
    assert.doesNotMatch(JSON.stringify(problem), /script/, label);
  }
});

test("a reader that throws or gives no reply counts as a failed request", async () => {
  const replies: readonly (() => unknown)[] = [
    () => { throw new Error("offline"); }, () => undefined, () => null, () => ({}), async () => null, async () => ({ body: null }),
  ];
  for (const reply of replies) {
    const from = venue({ [USER.toLowerCase()]: trader() });
    const session = sessionOf(from, { read: reply as HyperliquidAccountPortfolioOptions["read"] });
    session.open(USER);
    const { status, problem } = await session.refresh();
    assert.deepEqual([status, problem], ["unread", { kind: "read-failed", parts: ["account"] }]);
  }
});

test("in a long random session, a current portfolio always equals a fresh read", async () => {
  const COINS = ["ETH", "BTC", "abc:X"], PARTS: readonly string[] = [
    "clearinghouseState", "clearinghouseState:abc", "userFillsByTime", "userFunding", "openOrders", "frontendOpenOrders", "userAbstraction",
  ];
  let kept = 0, used = 0;
  for (let seed = 1; seed <= 20; seed += 1) {
    let random = seed;
    /** A whole number from 0 up to `count` - 1. */
    const pick = (count: number): number => (random = (random * 48_271) % 2_147_483_647) % count;
    const account = accountWith({ dexes: { "": [], abc: [] } }), held = COINS.map(() => 0);
    /** The funding of each open position in tenths, and when it was opened. */
    const own = COINS.map(() => ({ tenths: 0, openedAtMs: 0 }));
    const { from, session } = opened(account);
    from.pageLength = 3;
    for (let step = 0; step < 60; step += 1) {
      from.now += 1 + pick(40 * 60_000);
      const at = pick(COINS.length), coin = COINS[at]!, size = held[at]!;
      if (pick(3) > 0) {
        const change = (1 + pick(3)) * (pick(2) === 0 ? 1 : -1);
        account.fills.push(fillOf(coin, from.now, change > 0 ? "B" : "A", Math.abs(change) + ".0", size + ".0", { closedPnl: pick(9) - 4 + ".5" }));
        held[at] = size + change;
        if (Math.sign(size + change) !== Math.sign(size)) own[at] = { tenths: 0, openedAtMs: from.now };
      } else if (size !== 0) {
        const tenths = 1 + pick(9);
        account.funding.push(paymentOf(coin, from.now, "-0." + tenths));
        own[at]!.tenths += tenths;
      }
      const listed = COINS.flatMap((name, index) => held[index] === 0 ? [] : [positionOf(name, held[index] + ".0")]);
      Object.assign(account.dexes, {
        "": listed.filter((position) => position.coin !== "abc:X"), abc: listed.filter((position) => position.coin === "abc:X"),
      });
      if (pick(2) === 0) continue;

      const before = session.view().portfolio, trouble = pick(4);
      from.failing.length = 0;
      if (trouble === 0) from.failing.push(PARTS[pick(PARTS.length)]!);
      from.venueAhead = trouble === 1 ? -pick(2 * HOUR) : 0;
      const view = await session.refresh(), label = "seed " + seed + " step " + step;
      if (view.problem !== null) {
        kept += 1;
        assert.equal(view.portfolio, before, label);
        assert.notEqual(view.status, "current", label);
      } else {
        used += 1;
        assert.ok(portfolioOf(view).asOfMs >= (before?.asOfMs ?? 0), label);
      }
      from.failing.length = 0;
      if (trouble > 1) assert.deepEqual([view.status, view.problem], ["current", null], label);
      if (view.status !== "current") continue;
      const { history, accounts } = portfolioOf(view);
      assert.deepEqual(history, await hyperliquidAccountHistory({
        read: from.read, user: USER, maxPages: 100, nowMs: () => history.untilMs,
      }), label);
      if (trouble !== 1) {
        const shown = accounts.flatMap(({ positions }) => positions.map(({ coin: name, side, size: open }) => name + (side === "long" ? "" : "-") + open));
        assert.deepEqual(shown.sort(), COINS.flatMap((name, index) => held[index] === 0 ? [] : [name + held[index] + ".0"]).sort(), label);
        for (const { coin: name, fundingSinceOpen } of accounts.flatMap(({ positions }) => positions)) {
          const { tenths, openedAtMs } = own[COINS.indexOf(name)]!;
          assert.deepEqual(fundingSinceOpen, { ...complete(String(0 - tenths / 10)), openedAtMs }, label + " " + name);
        }
      }
    }
  }
  // Both outcomes came up many times.
  assert.ok(kept > 50 && used > 200, kept + " kept, " + used + " used");
});
