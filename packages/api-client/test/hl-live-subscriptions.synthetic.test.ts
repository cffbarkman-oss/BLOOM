import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  createHyperliquidLiveData, createHyperliquidMarketData,
  type HyperliquidLiveData, type HyperliquidLiveOptions, type HyperliquidLiveProblem, type HyperliquidLiveStatus,
  type HyperliquidMarkets, type HyperliquidReply, type HyperliquidRequest, type HyperliquidSocket,
} from "../src/index.js";
import { reconnectDelayMs } from "../src/reconnect-delay.js";

// Synthetic messages in the shape of the public WebSocket, a fake clock and an in-process socket.
// No test opens a connection or waits for real.
const START = 1_800_000_000_000;
const network = "testnet";
const CHECK = 10_000;
const LIMIT = 1_048_576;
const STREAMS = ["activeAssetCtx", "l2Book", "trades"] as const;

// Compiles only while the global WebSocket fits unchanged.
true satisfies WebSocket extends HyperliquidSocket ? true : false;

/** Runs every promise step that is already possible. */
const settle = async (): Promise<void> => {
  for (let n = 0; n < 3; n += 1) await new Promise((done) => { setImmediate(done); });
};

/** Replaces the global timers, so an open timer is visible and time moves only by `advance`. */
function fakeClock(t: TestContext) {
  const timers = new Map<number, { at: number; run: () => void }>();
  let now = START, last = 0;
  t.mock.method(globalThis, "setTimeout", ((run: () => void, ms = 0) => {
    last += 1;
    timers.set(last, { at: now + ms, run });
    return last;
  }) as unknown as typeof setTimeout);
  t.mock.method(globalThis, "clearTimeout", ((id: number) => { timers.delete(id); }) as unknown as typeof clearTimeout);
  return {
    timers,
    now: () => now,
    async advance(ms: number): Promise<void> {
      const until = now + ms;
      await settle();
      for (;;) {
        const next = [...timers].filter(([, { at }]) => at <= until).sort(([a, x], [b, y]) => x.at - y.at || a - b)[0];
        if (next === undefined) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].run();
        await settle();
      }
      now = until;
    },
  };
}

class Socket implements HyperliquidSocket {
  readonly sent: string[] = [];
  closed = 0;
  broken = false;
  readonly #listeners: { type: string; listener: (event: { data?: unknown }) => void }[] = [];
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void {
    this.#listeners.push({ type, listener });
  }
  send(text: string): void {
    if (this.broken) throw new Error("synthetic socket error");
    this.sent.push(text);
  }
  close(): void { this.closed += 1; }
  emit(type: "open" | "message" | "close" | "error", data?: unknown): void {
    for (const one of this.#listeners) if (one.type === type) one.listener({ data });
  }
  /** Delivers messages in one turn, as Node does for frames that arrive together. */
  async push(...messages: unknown[]): Promise<void> {
    for (const message of messages) this.emit("message", typeof message === "string" ? message : JSON.stringify(message));
    await settle();
  }
  /** The requests so far, as `subscribe trades BTC`, and forgets them. */
  take(): string[] {
    return this.sent.splice(0).map((text) => {
      const { method, subscription } = JSON.parse(text) as { method: string; subscription?: { type: string; coin: string } };
      return subscription === undefined ? method : `${method} ${subscription.type} ${subscription.coin}`;
    });
  }
}

const level = (px: unknown, sz: unknown = "1.5", n: unknown = 1) => ({ px, sz, n });
const context = (markPx: unknown) => ({
  funding: "0.0000125", openInterest: "60.18858", prevDayPx: "7.0", dayNtlVlm: "9.0", premium: null,
  oraclePx: "7.5", markPx, midPx: null, impactPxs: null, dayBaseVlm: "1.0",
});
const mark = (coin: unknown, markPx: unknown) => ({ channel: "activeAssetCtx", data: { coin, ctx: context(markPx) } });
const book = (coin: unknown, time: unknown, bids: unknown = [level("48358.0", "0.61932")], asks: unknown = [level("48369.0", "0.61976", 2)]) =>
  ({ channel: "l2Book", data: { coin, time, levels: [bids, asks] } });
const WALLETS = ["0x" + "ab".repeat(20), "0x" + "cd".repeat(20)];
const trade = (coin: unknown, tid: unknown, time: unknown = START - 1_000, more: object = {}) =>
  ({ coin, side: "B", px: "48360.0", sz: "0.00032", time, hash: "0x" + "ef".repeat(32), tid, users: WALLETS, ...more });
const trades = (...data: unknown[]) => ({ channel: "trades", data });
const answer = (type: string, coin: string, method = "subscribe") =>
  ({ channel: "subscriptionResponse", data: { method, subscription: { type, coin } } });
const pong = { channel: "pong" };
/** Each answer is followed by its snapshot, as at the venue. */
const snapshots = (coin: string, time: number, ...tids: number[]) => [
  answer("activeAssetCtx", coin), mark(coin, "48358.0"),
  answer("l2Book", coin), book(coin, time),
  answer("trades", coin), trades(...tids.map((tid) => trade(coin, tid))),
];
const asked = (method: string, ...coins: string[]) => coins.flatMap((coin) => STREAMS.map((type) => `${method} ${type} ${coin}`));

const listed = (name: string, more: object = {}) => ({ szDecimals: 2, name, maxLeverage: 10, marginTableId: 10, ...more });
const universe = (...markets: unknown[]) => ({ universe: markets, marginTables: [], collateralToken: 0 });
const FEW = universe(listed("BTC"), listed("ETH"), listed("SOL"), listed("OLD", { isDelisted: true }));

interface Setup extends Partial<HyperliquidLiveOptions> {
  /** The body of the market list. May throw or wait. */
  list?: (count: number) => unknown;
  onChange?: (live: HyperliquidLiveData, coin?: string) => void;
}
function start(t: TestContext, { list = () => FEW, onChange, ...more }: Setup = {}) {
  const clock = fakeClock(t), sockets: Socket[] = [], calls: (string | undefined)[] = [], problems: HyperliquidLiveProblem[] = [];
  const lists: { request: HyperliquidRequest; signal: AbortSignal | undefined }[] = [];
  const polling = createHyperliquidMarketData({
    network, nowMs: clock.now,
    read: async (request, signal): Promise<HyperliquidReply> => {
      lists.push({ request, signal });
      return { body: await list(lists.length), receivedAtMs: clock.now() };
    },
  });
  const live = createHyperliquidLiveData({
    network, polling, coins: ["BTC"], nowMs: clock.now, random: () => 0.5,
    connect: () => { const socket = new Socket(); sockets.push(socket); return socket; },
    changed: (coin) => {
      calls.push(coin);
      const status = live.status();
      if (status.kind === "waiting") problems.push(status.problem);
      onChange?.(live, coin);
    },
    ...more,
  });
  // Whatever a test does, nothing but these seven messages may ever leave the client.
  t.after(() => {
    for (const text of sockets.flatMap(({ sent }) => sent)) {
      assert.match(text, /^\{"method":(?:"ping"|"(?:un)?subscribe","subscription":\{"type":"(?:activeAssetCtx|l2Book|trades)","coin":"[A-Za-z0-9]+"\})\}$/);
    }
  });
  const socket = (): Socket => sockets.at(-1)!;
  return {
    live, clock, sockets, calls, problems, lists, socket,
    reasons: (coin: string) => [live.mark(coin), live.book(coin), live.trades(coin)]
      .map((read) => read.state === "observed" ? "observed" : read.reason),
    /** Opens the next connection and lets the market list arrive. */
    async open(): Promise<Socket> {
      const status = live.status();
      if (sockets.length === 0 || status.kind === "waiting") await clock.advance(status.kind === "waiting" ? status.retryInMs : 0);
      socket().emit("open");
      await settle();
      return socket();
    },
  };
}
/** Follows the coins and delivers the snapshots of all of them. */
async function served(t: TestContext, coins: readonly string[] = ["BTC"], setup: Setup = {}) {
  const run = start(t, { coins, ...setup });
  const socket = await run.open();
  for (const coin of coins) await socket.push(...snapshots(coin, run.clock.now(), 1));
  return { ...run, first: socket };
}
/** Fails when an unknown read carries anything but these fields. */
const numberless = (read: object): void => {
  assert.deepEqual(Object.keys(read).filter((key) => !["state", "network", "coin", "reason", "receivedAtMs", "venueTimeMs"].includes(key)), []);
};
const OBSERVED = ["observed", "observed", "observed"], WAITING = ["no-snapshot", "no-snapshot", "no-snapshot"];
const STALE = ["stale", "stale", "stale"];
const BEHIND: HyperliquidLiveStatus = { kind: "not-current", reason: "stale" };

test("a followed market is served through the package entry with the exact strings of the venue", async (t) => {
  const { live, clock, lists, open, calls } = start(t, { coins: ["BTC", "ETH"] });
  assert.deepEqual(live.status(), { kind: "connecting" });
  const socket = await open();
  assert.deepEqual(lists.map(({ request }) => request), [{ type: "meta" }]);
  assert.deepEqual(live.status(), { kind: "live" });
  assert.deepEqual(socket.take(), asked("subscribe", "BTC", "ETH"));

  await socket.push(
    answer("activeAssetCtx", "BTC"), mark("BTC", "48358.10"),
    answer("l2Book", "BTC"), book("BTC", START - 700, [level("48358.0", "0.61932"), level("48344.5", "1.24061", 3)]),
    answer("trades", "BTC"), trades(trade("BTC", 7, START - 9_000), trade("BTC", 8, START - 8_000, { side: "A", px: "0.003754", sz: "12.0" })),
  );
  assert.deepEqual(live.mark("BTC"), { state: "observed", network, coin: "BTC", price: "48358.10", receivedAtMs: clock.now() });
  assert.deepEqual(live.book("BTC"), {
    state: "observed", network, coin: "BTC", venueTimeMs: START - 700,
    bids: [{ price: "48358.0", size: "0.61932", orders: 1 }, { price: "48344.5", size: "1.24061", orders: 3 }],
    asks: [{ price: "48369.0", size: "0.61976", orders: 2 }],
  });
  // Without the two wallets that the venue names for each trade.
  assert.deepEqual(live.trades("BTC"), {
    state: "observed", network, coin: "BTC", receivedAtMs: clock.now(), trades: [
      { id: `${START - 8_000}-8`, price: "0.003754", size: "12.0", side: "sell", timeMs: START - 8_000 },
      { id: `${START - 9_000}-7`, price: "48360.0", size: "0.00032", side: "buy", timeMs: START - 9_000 },
    ],
  });
  // Each reading was announced for its own market. The first venue time concerns every market, and the other one still waits.
  assert.deepEqual(calls.slice(-3), ["BTC", undefined, "BTC"]);
  for (const read of [live.mark("ETH"), live.book("ETH"), live.trades("ETH")]) {
    assert.deepEqual(read, { state: "unknown", network, coin: "ETH", reason: "no-snapshot" });
  }
  await clock.advance(400);
  await socket.push(mark("BTC", "48359.0"), book("BTC", clock.now() - 1, [], []), trades(trade("BTC", 9, clock.now() - 1)));
  assert.deepEqual(live.mark("BTC"), { state: "observed", network, coin: "BTC", price: "48359.0", receivedAtMs: START + 400 });
  assert.deepEqual(live.book("BTC"), { state: "observed", network, coin: "BTC", venueTimeMs: START + 399, bids: [], asks: [] });
  const read = live.trades("BTC");
  assert.deepEqual(read.state === "observed" && read.trades.map(({ id }) => id), [`${START + 399}-9`, `${START - 8_000}-8`, `${START - 9_000}-7`]);
});

test("a lost connection takes every number with it until new snapshots have arrived", async (t) => {
  const ends: Record<string, (socket: Socket, live: HyperliquidLiveData) => void> = {
    close: (socket) => { socket.emit("close"); },
    // Some sockets report nothing else.
    error: (socket) => { socket.emit("error"); },
    "failed send": (socket, live) => { socket.broken = true; live.follow(["BTC", "ETH", "SOL"]); },
  };
  for (const [name, end] of Object.entries(ends)) await t.test(name, async (t) => {
    const { live, reasons, first, sockets, open, clock, problems, calls } = await served(t, ["BTC", "ETH"]);
    assert.deepEqual([reasons("BTC"), reasons("ETH")], [OBSERVED, OBSERVED]);
    calls.length = 0;
    end(first, live);
    assert.deepEqual([calls, problems], [[undefined], ["closed"]]);
    assert.deepEqual(live.status(), { kind: "waiting", problem: "closed", retryInMs: 1_000 });
    assert.equal(first.closed, 1);
    const gone = (): void => {
      for (const coin of ["BTC", "ETH"]) {
        assert.deepEqual(reasons(coin), WAITING);
        for (const read of [live.mark(coin), live.book(coin), live.trades(coin)]) numberless(read);
      }
    };
    gone();
    // The dead socket has no say any more, not even with a perfect message.
    await first.push(...snapshots("BTC", clock.now(), 2));
    first.emit("open"); first.emit("close");
    gone();
    await clock.advance(999);
    assert.equal(sockets.length, 1);
    await clock.advance(1);
    assert.equal(sockets.length, 2);
    assert.deepEqual(live.status(), { kind: "connecting" });
    gone();

    const second = await open();
    assert.deepEqual(second.take(), asked("subscribe", "BTC", "ETH", ...(name === "failed send" ? ["SOL"] : [])));
    gone();
    // Each stream returns with its own snapshot, without the old trades.
    await second.push(answer("trades", "BTC"), trades(trade("BTC", 5), trade("BTC", 6)));
    assert.deepEqual(reasons("BTC"), ["no-snapshot", "no-snapshot", "observed"]);
    const read = live.trades("BTC");
    assert.deepEqual(read.state === "observed" && read.trades.map(({ id }) => id), [`${START - 1_000}-6`, `${START - 1_000}-5`]);
    await second.push(mark("BTC", "1.0"));
    assert.deepEqual(reasons("BTC"), ["observed", "no-snapshot", "observed"]);
    await second.push(book("BTC", clock.now()));
    assert.deepEqual([reasons("BTC"), reasons("ETH")], [OBSERVED, WAITING]);
  });
});

test("a connection that breaks while a coin is removed never counts as live", async (t) => {
  const cases: [string, Setup, HyperliquidLiveStatus][] = [
    ["with retries", {}, { kind: "waiting", problem: "closed", retryInMs: 1_000 }],
    ["without retries", { maxRetries: 0 }, { kind: "failed", problem: "closed" }],
    ["closed by the callback", { onChange: (live) => { if (live.status().kind === "waiting") live.close(); } }, { kind: "closed" }],
  ];
  for (const [name, setup, expected] of cases) await t.test(name, async (t) => {
    const { live, first, clock, sockets, open, calls, reasons } = await served(t, ["BTC", "ETH"], setup);
    first.broken = true;
    live.follow(["BTC"]);                             // the first request to unsubscribe ETH fails
    assert.deepEqual([live.status(), first.closed, reasons("BTC")], [expected, 1, WAITING]);
    if (expected.kind === "waiting") {
      assert.deepEqual((await open()).take(), asked("subscribe", "BTC"));
      assert.deepEqual(live.status(), { kind: "live" });
      return;
    }
    // It stays that way, and a closed client ignores other coins.
    calls.length = 0;
    live.follow(["SOL"]);
    await clock.advance(3_600_000);
    assert.deepEqual([live.status(), sockets.length, clock.timers.size], [expected, 1, 0]);
    assert.deepEqual([calls, reasons("SOL")[0]], expected.kind === "closed" ? [[], "not-followed"] : [[undefined], "no-snapshot"]);
  });
});

test("a socket that looks open but is dead gets replaced", async (t) => {
  const { live, first, clock, sockets, problems, reasons } = await served(t);
  first.take();
  // A pong is enough to keep the connection, but it does not make the data current.
  for (let n = 0; n < 5; n += 1) {
    await clock.advance(CHECK);
    assert.deepEqual(first.take().filter((text) => text === "ping"), ["ping"]);
    await first.push(pong);
  }
  assert.deepEqual([live.status(), reasons("BTC"), sockets.length], [BEHIND, STALE, 1]);
  await clock.advance(CHECK);
  assert.deepEqual([live.status(), problems], [BEHIND, []]);
  // The last ping stays without an answer.
  await clock.advance(CHECK - 1);
  assert.deepEqual(problems, []);
  await clock.advance(1);
  assert.deepEqual([problems, first.closed, reasons("BTC")], [["silent"], 1, WAITING]);
});

test("an attempt that fails or hangs is given up and leaves nothing open", async (t) => {
  const never = () => new Promise(() => undefined);
  const cases: [string, HyperliquidLiveProblem, number, Setup][] = [
    ["connect throws", "closed", 0, { connect: () => { throw new Error("synthetic wss://user:pass@host"); } }],
    ["connect returns nothing", "closed", 0, { connect: () => undefined as unknown as HyperliquidSocket }],
    ["the socket never opens", "silent", CHECK, {}],
    ["the list fails", "no-market-list", 0, { list: () => { throw new Error("synthetic"); } }],
    ["the list is malformed", "no-market-list", 0, { list: () => ({ universe: [] }) }],
    ["the list is too old", "no-market-list", 0, { polling: { network, markets: async () => ({ state: "unknown", network, reason: "stale", receivedAtMs: 1 }) } }],
    ["the list is of another network", "no-market-list", 0, { polling: { network, markets: LIST_FAILURES["is of another network"]! } }],
    ["the reader throws at once", "no-market-list", 0, { polling: { network, markets: () => { throw new Error("synthetic"); } } }],
    ["the list never comes", "no-market-list", CHECK, { list: never }],
  ];
  for (const [name, problem, after, setup] of cases) await t.test(name, async (t) => {
    const { live, clock, socket, sockets, lists, problems, calls } = start(t, setup);
    await clock.advance(0);
    if (problem === "no-market-list") sockets[0]?.emit("open");
    if (after > 0) {
      await clock.advance(after - 1);
      assert.deepEqual(problems, []);
      await clock.advance(1);
    }
    assert.deepEqual(problems, [problem]);
    assert.deepEqual(live.status(), { kind: "waiting", problem, retryInMs: 1_000 });
    assert.equal(calls.at(-1), undefined);
    if (sockets.length > 0) assert.deepEqual([socket().closed, socket().sent], [1, []]);
    // A failed connection does not cost a request for the list.
    if (problem === "closed") assert.equal(lists.length, 0);
    for (const { signal } of lists) assert.equal(signal?.aborted, true);
    assert.equal(clock.timers.size, 1);
  });
});

test("reconnects are spaced out and end after the allowed number", async (t) => {
  for (const [setup, most] of [[{}, 20], [{ maxRetries: 3 }, 3], [{ maxRetries: 0 }, 0]] as const) {
    await t.test(`${most} retries`, async (t) => {
      const { live, clock, sockets, socket } = start(t, setup);
      await clock.advance(0);
      for (let failures = 1; failures <= most; failures += 1) {
        socket().emit("close");
        const retryInMs = reconnectDelayMs({ failures }, () => 0.5);
        assert.deepEqual(live.status(), { kind: "waiting", problem: "closed", retryInMs });
        assert.equal(sockets.length, failures);
        await clock.advance(retryInMs - 1);
        assert.equal(sockets.length, failures);
        await clock.advance(1);
        assert.equal(sockets.length, failures + 1);
      }
      socket().emit("close");
      assert.deepEqual(live.status(), { kind: "failed", problem: "closed" });
      assert.equal(clock.timers.size, 0);
      await clock.advance(3_600_000);
      assert.equal(sockets.length, most + 1);
      assert.deepEqual(live.mark("BTC"), { state: "unknown", network, coin: "BTC", reason: "no-snapshot" });
    });
  }
});

test("only a connection that lasted starts the count over", async (t) => {
  const { live, clock, open, socket } = start(t, { maxRetries: 2 });
  /** Holds the next connection for this long, then loses it. */
  const lose = async (ms: number): Promise<number | string> => {
    await open();
    for (let left = ms; left > 0; left -= CHECK) {
      await socket().push(pong);
      await clock.advance(Math.min(left, CHECK));
    }
    socket().emit("close");
    const status = live.status();
    return status.kind === "waiting" ? status.retryInMs : status.kind;
  };
  const wait = (failures: number): number => reconnectDelayMs({ failures }, () => 0.5);
  assert.equal(await lose(29_999), wait(1));
  assert.equal(await lose(29_999), wait(2));
  assert.equal(await lose(30_000), wait(0));
  assert.equal(await lose(0), wait(1));
  assert.equal(await lose(0), wait(2));
  assert.equal(await lose(0), "failed");
});

test("a message that fits no market ends the connection", async (t) => {
  const messages: [string, unknown][] = [
    ["empty text", ""], ["no JSON", "not json"], ["cut JSON", '{"channel":"pong"'], ["null", "null"], ["a number", "7"], ["a list", "[]"],
    ["bytes", new Uint8Array([123, 125])], ["no data at all", undefined],
    ["trades that are no list", { channel: "trades", data: { coin: "BTC" } }], ["trades without data", { channel: "trades" }],
    ["a null trade", trades(null)], ["a trade without a coin", trades(trade(undefined, 1))], ["a trade with a listed coin", trades(trade(["BTC"], 1))],
    ["trades of two coins", trades(trade("BTC", 1), trade("ETH", 2))], ["trades with one stray", trades(trade("BTC", 1), 7)],
    ["a mark without data", { channel: "activeAssetCtx" }], ["a mark without a coin", mark(undefined, "1.0")], ["a mark for a number", mark(7, "1.0")],
    ["a book in a list", { channel: "l2Book", data: [book("BTC", START).data] }], ["a book without a coin", book(null, START)],
  ];
  for (const [name, message] of messages) await t.test(name, async (t) => {
    const { first, problems, reasons } = await served(t, ["BTC", "ETH"]);
    first.emit("message", typeof message === "object" && !(message instanceof Uint8Array) ? JSON.stringify(message) : message);
    await settle();
    assert.deepEqual([problems, first.closed, reasons("BTC"), reasons("ETH")], [["refused"], 1, WAITING, WAITING]);
  });
});

test("messages without market data change nothing", async (t) => {
  const { live, first, calls, reasons } = await served(t);
  calls.length = 0;
  first.take();
  const before = [live.mark("BTC"), live.book("BTC"), live.trades("BTC")];
  await first.push(pong, {}, { channel: "error", data: "Already subscribed" }, { channel: "error", data: null }, { channel: 7 },
    { channel: "constructor", data: { coin: "BTC" } }, { channel: "user", data: { fills: [trade("BTC", 3)] } }, { channel: "subscriptionResponse" },
    { channel: "subscriptionResponse", data: { method: "subscribe" } }, answer("trades", "BTC", "unsubscribe"),
    answer("trades", "ETH"), answer("l2Book", "BTC"));
  assert.deepEqual([live.mark("BTC"), live.book("BTC"), live.trades("BTC")], before);
  assert.deepEqual([live.status(), calls, first.sent, reasons("BTC")], [{ kind: "live" }, [], [], OBSERVED]);
});

/** Everything that is not a plain decimal string, though several convert to a number. */
const NOT_DECIMAL = [
  48358, 0, true, [], ["1.0"], {}, "", " ", "1e5", "-1.0", "+1.0", " 1.0", "1.0 ", "1.0\n", "1.", ".5", "01.0", "1,000.0",
  "0x10", "1.0.0", "NaN", "Infinity", "\u0661.0", "\uff11.0",
];

test("live and polling client agree on every mark and book", async (t) => {
  const { live, first, clock } = await served(t);
  let body: unknown;
  const polling = createHyperliquidMarketData({ network, read: async () => ({ body, receivedAtMs: clock.now() }), nowMs: clock.now });
  const now = clock.now();
  const good = level("2.0"), prices = [undefined, null, "0", "0.0", "0.000001", "123456789012345678901.000000000000000001", ...NOT_DECIMAL];
  const books = [
    ...prices.flatMap((px) => [book("BTC", now, [level(px)], []), book("BTC", now, [], [level(px)]), book("BTC", now, [level("2.0", px)], [])]),
    ...[undefined, null, "1", 0, -1, now + 0.5, now, now - 10_000, now - 10_001, now + 2_000, now + 2_001].map((time) => book("BTC", time)),
    ...[undefined, null, {}, [null], ["2.0"], [good, good], [level("1.0"), good], [level("2.0", "1.0", 0)], [level("2.0", "1.0", "1")]]
      .map((side) => book("BTC", now, side, [level("3.0")])),
    // Locked, crossed, and apart by less than a float can hold.
    book("BTC", now, [good], [good]), book("BTC", now, [level("2.1")], [good]),
    book("BTC", now, [level("9007199254740992")], [level("9007199254740993")]), book("BTC", now, [level("9007199254740993")], [level("9007199254740992")]),
    { channel: "l2Book", data: { coin: "BTC", time: now } }, { channel: "l2Book", data: { coin: "BTC", time: now, levels: [[good]] } },
  ];
  let refusals = 0;
  const same = async (message: { data: object }, wire: unknown, read: "mark" | "book"): Promise<void> => {
    // Through JSON, as both transports do it.
    body = JSON.parse(JSON.stringify(wire)) as unknown;
    const expected = await polling[read]("BTC").catch(() => { refusals += 1; return { state: "unknown", network, coin: "BTC", reason: "refused" }; });
    await first.push(message);
    assert.deepEqual(live[read]("BTC"), expected, JSON.stringify(message));
  };
  for (const message of books) await same(message, message.data, "book");
  const counted = refusals;
  assert.ok(counted > 60 && counted < books.length - 5, String(counted));
  for (const px of prices) await same(mark("BTC", px), [universe(listed("BTC")), [context(px)]], "mark");
  assert.equal(refusals - counted, NOT_DECIMAL.length);
  await same({ channel: "activeAssetCtx", data: { coin: "BTC" } } as { data: object }, [universe(listed("BTC")), [undefined]], "mark");
  assert.deepEqual(live.status(), { kind: "live" });
});

test("a malformed push hides only the data it would have replaced", async (t) => {
  const { live, first, clock, reasons, calls } = await served(t, ["BTC", "ETH"]);
  calls.length = 0;
  await first.push(book("BTC", clock.now(), [level("oops")]));
  assert.deepEqual([reasons("BTC"), reasons("ETH")], [["observed", "refused", "observed"], OBSERVED]);
  numberless(live.book("BTC"));
  await first.push(mark("BTC", 48358));
  assert.deepEqual([reasons("BTC"), reasons("ETH")], [["refused", "refused", "observed"], OBSERVED]);
  numberless(live.mark("BTC"));
  assert.deepEqual(calls, ["BTC", "BTC"]);
  // Each push is complete, so the next good one repairs it.
  await first.push(mark("BTC", "3.0"), book("BTC", clock.now()));
  assert.deepEqual(reasons("BTC"), OBSERVED);
});

test("one malformed trade hides the trades of its market until a new snapshot", async (t) => {
  const bad: object[] = [
    ...[undefined, null, "0", "0.0", ...NOT_DECIMAL].flatMap((value) => [{ px: value }, { sz: value }]),
    ...[undefined, null, "", "b", "BA", "buy", 1].map((side) => ({ side })),
    ...[undefined, null, "1", 0, -1, 1.5, 2 ** 53].map((time) => ({ time })), ...[undefined, null, "1", -1, 1.5, 2 ** 53].map((tid) => ({ tid })),
  ];
  const { live, first, clock, reasons } = await served(t, ["BTC", "ETH"]);
  for (const more of bad) {
    const name = JSON.stringify(more);
    await first.push(trades(trade("BTC", 2), trade("BTC", 3, START, more), trade("BTC", 4)));
    assert.deepEqual([reasons("BTC"), reasons("ETH")], [["observed", "observed", "refused"], OBSERVED], name);
    numberless(live.trades("BTC"));
    // A good batch cannot close the hole of the lost one.
    await first.push(trades(trade("BTC", 5)));
    assert.equal(reasons("BTC")[2], "refused", name);
    await first.push(answer("trades", "BTC"));
    assert.equal(reasons("BTC")[2], "no-snapshot", name);
    await first.push(trades(trade("BTC", 4), trade("BTC", 5)));
    const read = live.trades("BTC");
    assert.deepEqual(read.state === "observed" && read.trades.map(({ id }) => id), [`${START - 1_000}-5`, `${START - 1_000}-4`], name);
  }

  // The client asks for that snapshot itself, once per check and for nothing else.
  await first.push(trades(trade("BTC", 6, START, { px: 1 })));
  first.take();
  const seen: string[][] = [];
  for (let n = 0; n < 4; n += 1) {
    await clock.advance(CHECK);
    seen.push(first.take());
    await first.push(mark("BTC", "1.0"), book("BTC", clock.now()), mark("ETH", "1.0"), book("ETH", clock.now()));
  }
  const again = ["ping", "unsubscribe trades BTC", "subscribe trades BTC"];
  assert.deepEqual(seen, [["ping"], again, again, again]);
  await first.push(answer("trades", "BTC"), trades(trade("BTC", 7)));
  await clock.advance(CHECK);
  assert.deepEqual([first.take(), reasons("BTC"), reasons("ETH")], [["ping"], OBSERVED, OBSERVED]);
});

test("data for a coin that is not followed is ignored", async (t) => {
  const { live, first, calls, clock, reasons } = await served(t);
  calls.length = 0;
  const before = live.mark("BTC");
  for (const coin of ["ETH", "btc", "BTC ", "BTC/USDC", "@1", "xyz:BTC", "", "constructor", "__proto__"]) {
    await first.push(mark(coin, "9.0"), book(coin, clock.now(), [level("9.0")], []), trades(trade(coin, 9)));
    if (coin !== "") assert.deepEqual(reasons(coin), ["not-followed", "not-followed", "not-followed"], coin);
  }
  assert.deepEqual([calls, live.mark("BTC"), reasons("BTC"), live.status()], [[], before, OBSERVED, { kind: "live" }]);
});

test("an oversized message is refused before it is read", async (t) => {
  const { live, first, problems } = await served(t);
  const padded = (price: string, length: number): string => {
    const text = JSON.stringify(mark("BTC", price));
    return text + " ".repeat(length - text.length);
  };
  await first.push(padded("5.0", LIMIT));
  const read = live.mark("BTC");
  assert.deepEqual([read.state === "observed" && read.price, problems], ["5.0", []]);
  const parsed = t.mock.method(JSON, "parse");
  await first.push(padded("6.0", LIMIT + 1));
  assert.deepEqual([problems, parsed.mock.callCount()], [["refused"], 0]);
});

test("the number of followed coins is bounded", async (t) => {
  const names = (count: number) => Array.from({ length: count }, (_, n) => `C${n}`);
  const list = () => universe(...names(60).map((name) => listed(name)));
  const { live, open, calls } = start(t, { coins: [...names(50), ...names(50)], list });
  const socket = await open();
  assert.deepEqual(socket.take(), asked("subscribe", ...names(50)));
  calls.length = 0;
  for (const coins of [names(51), [""], [7], [undefined], ["C1", null], "C1", null, undefined, { 0: "C1", length: 1 }]) {
    assert.throws(() => { live.follow(coins as string[]); }, TypeError, String(coins));
    assert.throws(() => start(t, { coins: coins as string[] }), TypeError, String(coins));
  }
  assert.deepEqual([socket.sent, calls, live.mark("C49").state === "unknown" && live.mark("C49")], [[], [], { state: "unknown", network, coin: "C49", reason: "no-snapshot" }]);
});

test("following other coins keeps the data of those that stay", async (t) => {
  const { live, first, clock, reasons, calls } = await served(t, ["BTC", "ETH"]);
  first.take(); calls.length = 0;
  const kept = live.book("ETH");
  live.follow(["ETH", "SOL", "SOL"]);
  assert.deepEqual(first.take(), [...asked("unsubscribe", "BTC"), ...asked("subscribe", "SOL")]);
  assert.deepEqual([calls, live.book("ETH"), reasons("BTC"), reasons("SOL")], [[undefined], kept, ["not-followed", "not-followed", "not-followed"], WAITING]);
  // Pushes for BTC that were already on their way.
  await first.push(mark("BTC", "1.0"), book("BTC", clock.now()), trades(trade("BTC", 2)));
  assert.deepEqual([calls, reasons("BTC")[0]], [[undefined], "not-followed"]);
  live.follow(["ETH", "SOL"]);
  assert.deepEqual([calls, first.sent], [[undefined], []]);

  // Back at once. A batch that was still on its way is replaced by the snapshot.
  live.follow(["ETH", "SOL", "BTC"]);
  assert.deepEqual(first.take(), asked("subscribe", "BTC"));
  assert.deepEqual(reasons("BTC"), WAITING);
  await first.push(trades(trade("BTC", 3, START)), answer("trades", "BTC", "unsubscribe"), answer("trades", "BTC"),
    trades(trade("BTC", 1, START - 5), trade("BTC", 2, START - 4), trade("BTC", 3, START)));
  const read = live.trades("BTC");
  assert.deepEqual(read.state === "observed" && read.trades.map(({ id }) => id), [`${START}-3`, `${START - 4}-2`, `${START - 5}-1`]);
  live.follow([]);
  assert.deepEqual(first.take(), asked("unsubscribe", "ETH", "SOL", "BTC"));
  await clock.advance(CHECK);
  assert.deepEqual([first.take(), live.status()], [["ping"], { kind: "live" }]);
});

test("coins can change while there is no connection", async (t) => {
  const { live, clock, open, socket, reasons } = start(t);
  live.follow(["ETH"]);                               // before the first connection
  await clock.advance(0);
  live.follow(["ETH", "SOL"]);                        // before the socket opens
  await settle();
  assert.deepEqual(socket().sent, []);
  assert.deepEqual((await open()).take(), asked("subscribe", "ETH", "SOL"));
  socket().emit("close");
  live.follow(["BTC"]);                               // while waiting for the next one
  assert.deepEqual([reasons("BTC"), live.status().kind], [WAITING, "waiting"]);
  assert.deepEqual((await open()).take(), asked("subscribe", "BTC"));
});

test("subscriptions need both the open socket and the market list", async (t) => {
  let deliver!: (body: unknown) => void;
  const { live, clock, socket } = start(t, { list: () => new Promise((done) => { deliver = done; }) });
  await clock.advance(0);
  socket().emit("open");
  await settle();
  assert.deepEqual([socket().sent, live.status()], [[], { kind: "connecting" }]);
  deliver(FEW);
  await settle();
  assert.deepEqual([socket().take(), live.status()], [asked("subscribe", "BTC"), { kind: "live" }]);
});

test("a coin that is not listed or delisted is never subscribed and never priced", async (t) => {
  const { live, open, clock, reasons, calls } = start(t, { coins: ["OLD", "NONE", "@107", "PURR/USDC", "xyz:BTC", "BTC"] });
  const socket = await open();
  calls.length = 0;
  // The venue would drop the whole connection for the book of an unlisted coin.
  assert.deepEqual(socket.take(), asked("subscribe", "BTC"));
  for (const coin of ["OLD", "NONE", "@107", "PURR/USDC", "xyz:BTC"]) {
    // The venue does send the frozen mark of a delisted market.
    await socket.push(mark(coin, "0.37035"), book(coin, clock.now()), trades(trade(coin, 1)));
    const reason = coin === "OLD" ? "delisted" : "not-listed";
    assert.deepEqual(reasons(coin), [reason, reason, reason], coin);
    for (const read of [live.mark(coin), live.book(coin), live.trades(coin)]) numberless(read);
  }
  assert.deepEqual([live.status(), calls], [{ kind: "live" }, []]);
});

test("the market list is read again, so a delisting shows without a reconnect", async (t) => {
  let body: unknown = FEW;
  const { live, first, clock, lists, sockets, calls, reasons, problems } = await served(t, ["BTC", "NONE"], {
    list: () => { if (body === undefined) throw new Error("synthetic"); return body; },
  });
  /** Keeps the market alive over 30 checks. */
  const fiveMinutes = async (): Promise<void> => {
    for (let n = 0; n < 30; n += 1) {
      await first.push(pong, mark("BTC", "1.0"), book("BTC", clock.now()));
      if (n === 29) { calls.length = 0; first.take(); }
      await clock.advance(CHECK);
    }
  };
  body = universe(listed("BTC", { isDelisted: true }), listed("NONE"));
  await fiveMinutes();
  assert.equal(lists.length, 2);
  assert.deepEqual(first.take(), ["ping", ...asked("unsubscribe", "BTC"), ...asked("subscribe", "NONE")]);
  assert.deepEqual([reasons("BTC"), reasons("NONE"), calls], [["delisted", "delisted", "delisted"], WAITING, [undefined]]);
  await first.push(mark("BTC", "1.0"), mark("NONE", "2.0"));
  assert.deepEqual([reasons("BTC")[0], reasons("NONE")[0]], ["delisted", "observed"]);

  // Trading again: what was kept from before the pause does not come back.
  body = FEW;
  await fiveMinutes();
  assert.ok(first.take().join().endsWith([...asked("subscribe", "BTC"), ...asked("unsubscribe", "NONE")].join()));
  assert.deepEqual([reasons("BTC"), reasons("NONE")[0]], [WAITING, "not-listed"]);

  // Without a list nothing proves that a mark is not frozen, but one failure is not enough to say so.
  body = undefined;
  await fiveMinutes();
  assert.deepEqual([lists.length, problems, sockets.length, live.status().kind], [4, [], 1, "live"]);
  await first.push(pong);
  await clock.advance(CHECK);
  assert.deepEqual([lists.length, problems, sockets.length, live.status().kind], [5, ["no-market-list"], 1, "waiting"]);
});

/** Ways in which a read of the market list fails. */
const LIST_FAILURES: Record<string, () => Promise<HyperliquidMarkets>> = {
  "is refused": async () => { throw new Error("synthetic"); },
  "is too old": async () => ({ state: "unknown", network, reason: "stale", receivedAtMs: 1 }),
  "never comes": () => new Promise(() => undefined),
  // It would delist the market if anyone used it.
  "is of another network": async () => ({ ...listOf(true), network: "mainnet" as never }),
};
const listOf = (delisted: boolean): HyperliquidMarkets =>
  ({ state: "observed", network, receivedAtMs: START, markets: [{ coin: "BTC", asset: 0, sizeDecimals: 2, maxLeverage: 10, delisted }] });
const trading = async (): Promise<HyperliquidMarkets> => listOf(false);
/** A served market whose list is answered by `answers`, one after the other. `checks` keeps it alive over that many checks. */
async function refreshed(t: TestContext, ...answers: (() => Promise<HyperliquidMarkets>)[]) {
  const signals: AbortSignal[] = [];
  const run = await served(t, ["BTC"], {
    polling: { network, markets: (signal) => { signals.push(signal!); return (answers[signals.length - 1] ?? trading)(); } },
  });
  const checks = async (count: number): Promise<void> => {
    for (let n = 0; n < count; n += 1) {
      await run.first.push(mark("BTC", "1.0"), book("BTC", run.clock.now()));
      await run.clock.advance(CHECK);
    }
  };
  return { ...run, signals, checks };
}

test("one failed read of the market list keeps the connection and is repeated at the next check", async (t) => {
  for (const [name, fail] of Object.entries(LIST_FAILURES)) await t.test(`the list ${name}`, async (t) => {
    // The second refresh fails too, but not in a row with the first one.
    const { live, first, clock, sockets, problems, reasons, signals, checks, calls } = await refreshed(t, trading, fail, trading, fail, trading);
    await checks(29);
    assert.equal(signals.length, 1);
    await checks(1);
    first.take(); calls.length = 0;
    assert.deepEqual([signals.length, live.status(), reasons("BTC"), calls], [2, { kind: "live" }, OBSERVED, []]);
    await first.push(mark("BTC", "7.0"), book("BTC", clock.now()));
    await clock.advance(CHECK - 1);
    assert.deepEqual([signals.length, reasons("BTC")], [2, OBSERVED]);
    await clock.advance(1);
    // The retry has the list. No market was asked for again, and the readings stay.
    const read = live.mark("BTC");
    assert.deepEqual([signals.length, first.take(), read.state === "observed" && read.price], [3, ["ping"], "7.0"]);
    // Only the read that hung was cut off.
    assert.deepEqual(signals.map(({ aborted }) => aborted), [false, name === "never comes", false]);
    // After a success, the next refresh waits for its usual turn.
    await checks(28);
    assert.equal(signals.length, 3);
    await checks(1);
    assert.equal(signals.length, 4);
    await checks(1);
    assert.equal(signals.length, 5);
    await checks(5);
    assert.deepEqual([signals.length, problems, sockets.length, first.closed, live.status(), reasons("BTC")], [5, [], 1, 0, { kind: "live" }, OBSERVED]);
  });
});

test("two failed reads of the market list in a row end the connection", async (t) => {
  for (const [name, fail] of Object.entries(LIST_FAILURES)) for (const [again, failAgain] of Object.entries(LIST_FAILURES)) {
    await t.test(`the list ${name}, then it ${again}`, async (t) => {
      const { live, first, clock, problems, reasons, signals, checks, open } = await refreshed(t, trading, fail, failAgain, trading, fail);
      await checks(30);
      assert.deepEqual([signals.length, problems, reasons("BTC")], [2, [], OBSERVED]);
      await checks(1);
      if (again === "never comes") {
        assert.deepEqual([signals.length, problems, reasons("BTC")], [3, [], OBSERVED]);
        await checks(1);
      }
      assert.deepEqual([signals.length, problems, first.closed], [3, ["no-market-list"], 1]);
      assert.deepEqual([live.status().kind, reasons("BTC")], ["waiting", WAITING]);
      assert.equal(signals[2]!.aborted, true);
      // The next connection reads its own first list and may miss a refresh again.
      const second = await open();
      for (let n = 0; n < 30; n += 1) { await second.push(book("BTC", clock.now())); await clock.advance(CHECK); }
      assert.deepEqual([signals.length, problems, second.closed], [5, ["no-market-list"], 0]);
    });
  }
});

test("a connection that breaks at a check reads no further list", async (t) => {
  const { first, signals, checks, problems } = await refreshed(t, trading, LIST_FAILURES["is refused"]!);
  await checks(30);
  first.broken = true;                                // the next check would repeat the read
  await checks(1);
  assert.deepEqual([signals.length, problems, first.closed], [2, ["closed"], 1]);
});

test("a delisting shows with the repeated read, and an answer that was given up changes nothing", async (t) => {
  for (const [name, fail] of Object.entries(LIST_FAILURES)) await t.test(`the list ${name}`, async (t) => {
    const { first, reasons, checks, sockets } = await refreshed(t, trading, fail, async () => listOf(true));
    await checks(30);
    first.take();
    assert.deepEqual(reasons("BTC"), OBSERVED);
    await checks(1);
    assert.deepEqual([reasons("BTC"), sockets.length], [["delisted", "delisted", "delisted"], 1]);
    assert.deepEqual(first.take(), ["ping", ...asked("unsubscribe", "BTC")]);
  });
  for (const [name, settled] of [["a list", async () => listOf(true)], ["a failure", async () => { throw new Error("synthetic"); }]] as const) {
    await t.test(`${name} arrives too late`, async (t) => {
      let late!: () => void, retried!: () => void;
      const { live, reasons, checks, signals, problems } = await refreshed(t, trading,
        () => new Promise((done) => { late = () => { done(settled()); }; }), () => new Promise((done) => { retried = () => { done(listOf(false)); }; }));
      await checks(31);
      assert.deepEqual([signals.length, signals[1]!.aborted, signals[2]!.aborted], [3, true, false]);
      late();
      await settle();
      assert.deepEqual([reasons("BTC"), problems, live.status()], [OBSERVED, [], { kind: "live" }]);
      retried();
      await settle();
      await checks(5);
      assert.deepEqual([reasons("BTC"), problems, signals.length], [OBSERVED, [], 3]);
    });
  }
});

test("trades are kept newest first, once each and at most 100", async (t) => {
  const { live, first } = await served(t);
  const ids = (): (string | false)[] => {
    const read = live.trades("BTC");
    return read.state === "observed" ? read.trades.map(({ id }) => id.replace(String(START), "T")) : [false];
  };
  // The answer starts a new list. Within one block time, the later arrival counts as newer.
  await first.push(answer("trades", "BTC"), trades(trade("BTC", 1, START), trade("BTC", 2, START), trade("BTC", 3, START)));
  assert.deepEqual(ids(), ["T-3", "T-2", "T-1"]);
  // A repeat has the same block time and number. The number alone proves nothing.
  await first.push(trades(trade("BTC", 3, START), trade("BTC", 4, START), trade("BTC", 1, START + 1)));
  assert.deepEqual(ids(), [`${START + 1}-1`, "T-4", "T-3", "T-2", "T-1"]);
  // A batch that arrives late or turned around still ends up in its place.
  await first.push(trades(trade("BTC", 6, START + 2), trade("BTC", 5, START - 1)));
  assert.deepEqual(ids(), [`${START + 2}-6`, `${START + 1}-1`, "T-4", "T-3", "T-2", "T-1", `${START - 1}-5`]);

  await first.push(answer("trades", "BTC"), trades(...Array.from({ length: 30 }, (_, n) => trade("BTC", n, START + n))));
  await first.push(trades(...Array.from({ length: 70 }, (_, n) => trade("BTC", n + 30, START + n + 30))));
  assert.deepEqual([ids().length, ids()[0], ids()[99]], [100, `${START + 99}-99`, "T-0"]);
  await first.push(trades(trade("BTC", 100, START + 100)));
  assert.deepEqual(ids(), Array.from({ length: 100 }, (_, n) => `${START + 100 - n}-${100 - n}`));
  await first.push(trades(...Array.from({ length: 500 }, (_, n) => trade("BTC", n, START + 1_000 + n))));
  assert.deepEqual(ids(), Array.from({ length: 100 }, (_, n) => `${START + 1_499 - n}-${499 - n}`));
});

test("an empty snapshot belongs to the market that was answered last", async (t) => {
  const { live, open, clock, reasons } = start(t, { coins: ["BTC", "ETH", "SOL"] });
  const socket = await open();
  await socket.push(trades());                        // belongs to nobody yet
  assert.deepEqual([reasons("BTC"), reasons("ETH")], [WAITING, WAITING]);
  await socket.push(answer("trades", "BTC"), trades(trade("BTC", 1)), answer("trades", "ETH"), trades(), answer("trades", "SOL"));
  assert.deepEqual(live.trades("ETH"), { state: "observed", network, coin: "ETH", trades: [], receivedAtMs: clock.now() });
  assert.deepEqual([reasons("BTC")[2], reasons("SOL")[2]], ["observed", "no-snapshot"]);
  await socket.push(trades(), trades(trade("ETH", 2)), trades(trade("SOL", 3)), trades());
  for (const coin of ["BTC", "ETH", "SOL"]) {
    const read = live.trades(coin);
    assert.equal(read.state === "observed" && read.trades.length, 1, coin);
  }
});

test("a market that falls silent is asked for again, and the others stay", async (t) => {
  const { live, first, clock, sockets, calls, reasons } = await served(t, ["BTC", "ETH"]);
  /** Ten seconds in which these messages arrive. Returns what the check has sent. */
  const pass = async (...messages: unknown[]): Promise<string[]> => {
    await first.push(pong, ...messages);
    first.take(); calls.length = 0;
    await clock.advance(CHECK);
    return first.take();
  };
  const btc = () => [mark("BTC", "1.0"), book("BTC", clock.now())];
  // No trades for a while is normal.
  for (let n = 0; n < 4; n += 1) assert.deepEqual(await pass(...btc(), mark("ETH", "2.0"), book("ETH", clock.now())), ["ping"]);
  assert.deepEqual(calls, []);
  assert.deepEqual(await pass(...btc(), mark("ETH", "2.0")), ["ping", "unsubscribe l2Book ETH", "subscribe l2Book ETH"]);
  assert.deepEqual(calls, [undefined]);
  assert.deepEqual(reasons("ETH"), ["observed", "stale", "observed"]);
  assert.deepEqual(await pass(...btc()), ["ping", ...["activeAssetCtx", "l2Book"].flatMap((type) => [`unsubscribe ${type}`, `subscribe ${type}`])
    .sort((a, b) => Number(b.startsWith("u")) - Number(a.startsWith("u"))).map((text) => `${text} ETH`)]);
  // An unusable push is no sign of life.
  assert.deepEqual((await pass(...btc(), mark("ETH", 2), book("ETH", clock.now()))).slice(1), ["unsubscribe activeAssetCtx ETH", "subscribe activeAssetCtx ETH"]);
  assert.deepEqual(await pass(...btc(), mark("ETH", "2.0"), book("ETH", clock.now())), ["ping"]);
  assert.deepEqual([sockets.length, live.status()], [1, { kind: "live" }]);

  // A new market has one whole period before it counts as silent, too.
  live.follow(["BTC", "SOL"]);
  first.take();
  assert.deepEqual(await pass(...btc()), ["ping"]);
  assert.deepEqual(await pass(...btc()), ["ping", ...asked("unsubscribe", "SOL"), ...asked("subscribe", "SOL")]);
});

test("the busiest check stays below the message limit of the venue", async (t) => {
  const names = Array.from({ length: 50 }, (_, n) => `C${n}`);
  const { open, clock } = start(t, { coins: names, list: () => universe(...names.map((name) => listed(name))) });
  const socket = await open();
  await clock.advance(CHECK);
  let sent = 0;
  for (let n = 0; n < 6; n += 1) {
    socket.take();
    await socket.push(pong);
    await clock.advance(CHECK);
    sent += socket.sent.length;
  }
  assert.equal(sent, 6 * (1 + 50 * 3 * 2));
  assert.ok(sent < 2_000);
});

test("data turns unknown at the same moment as with polling", async (t) => {
  for (const [name, maxAgeMs, limit] of [["default", undefined, 10_000], ["own limit", 1_500, 1_500]] as const) await t.test(name, async (t) => {
    let now = START;
    const nowMs = (): number => now;
    const { live } = await served(t, ["BTC"], { maxAgeMs, nowMs });
    const polling = createHyperliquidMarketData({
      network, maxAgeMs, nowMs, read: async ({ type }) => ({
        body: type === "l2Book" ? book("BTC", START).data : [universe(listed("BTC")), [context("48358.0")]], receivedAtMs: START,
      }),
    });
    for (const [time, expected] of [
      [START, "observed"], [START + limit, "observed"], [START + limit + 1, "stale"], [START - 2_000, "observed"], [START - 2_001, "clock-skew"],
      [Number.NaN, "clock-skew"], [Number.POSITIVE_INFINITY, "stale"], [START, "observed"],
    ] as const) {
      now = time;
      const reads = [live.mark("BTC"), live.book("BTC"), live.trades("BTC")];
      assert.deepEqual(reads.slice(0, 2), [await polling.mark("BTC"), await polling.book("BTC")], String(time));
      for (const read of reads) {
        assert.equal(read.state === "observed" ? "observed" : read.reason, expected, String(time));
        if (read.state !== "observed") numberless(read);
      }
    }
  });
});

test("marks and trades age from the newest venue time", async (t) => {
  const { live, first, clock, reasons } = await served(t, ["BTC", "ETH"]);
  await clock.advance(6_000);
  // Neither a pong nor a mark says how current the connection itself is.
  await first.push(pong, mark("BTC", "2.0"));
  await clock.advance(4_000);
  assert.deepEqual([live.status(), reasons("BTC")], [{ kind: "live" }, OBSERVED]);
  const list = live.trades("BTC");
  assert.equal(list.state === "observed" && list.receivedAtMs, START + 6_000);
  await clock.advance(1);
  assert.deepEqual([live.status(), reasons("BTC"), reasons("ETH")], [BEHIND, STALE, STALE]);
  for (const read of [live.mark("BTC"), live.trades("BTC")]) {
    assert.deepEqual(read, { state: "unknown", network, coin: "BTC", reason: "stale", receivedAtMs: START + 6_000 });
  }
  // A trade of one market proves it for the others. A mark that is itself too old stays unknown.
  await first.push(trades(trade("ETH", 5, clock.now())));
  assert.deepEqual([live.status(), reasons("BTC"), reasons("ETH")], [{ kind: "live" }, ["observed", "stale", "observed"], ["stale", "stale", "observed"]]);
  // A book that is older than what was seen before moves nothing back.
  await first.push(book("ETH", clock.now() - 9_000));
  await clock.advance(1_001);
  assert.deepEqual([live.status(), reasons("BTC")[2], reasons("ETH")], [{ kind: "live" }, "observed", ["stale", "stale", "observed"]]);
});

test("nothing is current while every message is late, until the connection has caught up", async (t) => {
  const { live, clock, open, calls, reasons } = start(t, { coins: ["BTC", "ETH"] });
  const socket = await open();
  const late = (coin: string, tid: number) => [mark(coin, "1.0"), book(coin, clock.now() - 30_000), trades(trade(coin, tid, clock.now() - 30_000))];
  await socket.push(answer("trades", "BTC"), answer("trades", "ETH"));
  // They keep coming, so the connection itself is not in doubt.
  for (let n = 0; n < 25; n += 1) {
    await socket.push(...late("BTC", n), ...late("ETH", n));
    assert.deepEqual([live.status(), reasons("BTC"), reasons("ETH")], [BEHIND, STALE, STALE], String(n));
    for (const read of [live.mark("BTC"), live.book("BTC"), live.trades("BTC")]) numberless(read);
    await clock.advance(1_000);
  }
  calls.length = 0;
  await socket.push(mark("BTC", "2.0"));
  assert.deepEqual([calls, reasons("BTC")], [["BTC"], STALE]);
  await socket.push(book("BTC", clock.now() - 10_001));
  assert.deepEqual([calls, live.status(), reasons("BTC")], [["BTC", "BTC"], BEHIND, STALE]);
  await socket.push(book("BTC", clock.now() - 10_000));
  // This concerned both markets, so it was announced for both. The book of the other one is still the late one.
  assert.deepEqual([calls, live.status()], [["BTC", "BTC", undefined], { kind: "live" }]);
  assert.deepEqual([reasons("BTC"), reasons("ETH")], [OBSERVED, ["observed", "stale", "observed"]]);
  await socket.push(book("ETH", clock.now()), mark("ETH", "3.0"), trades(trade("ETH", 99, clock.now())));
  assert.deepEqual([calls.slice(3), reasons("ETH")], [["ETH", "ETH", "ETH"], OBSERVED]);
  const read = live.mark("ETH");
  assert.equal(read.state === "observed" && read.price, "3.0");
  // It falls behind again while messages still arrive.
  const held = clock.now();
  for (let n = 1; n <= 10; n += 1) {
    await clock.advance(1_000);
    await socket.push(mark("BTC", "4.0"), book("BTC", held), pong);
    assert.deepEqual([live.status(), reasons("BTC")], [{ kind: "live" }, OBSERVED], String(n));
  }
  await clock.advance(1);
  await socket.push(mark("BTC", "5.0"), book("BTC", held), pong);
  assert.deepEqual([live.status(), reasons("BTC")], [BEHIND, STALE]);
});

test("a mark waits for the first venue time, and a quiet market stays current through its books", async (t) => {
  const { live, clock, open, calls, reasons } = start(t);
  const socket = await open();
  calls.length = 0;
  await socket.push(answer("activeAssetCtx", "BTC"), mark("BTC", "1.0"), answer("trades", "BTC"), trades(), pong);
  assert.deepEqual([calls, reasons("BTC")], [["BTC", "BTC"], WAITING]);
  for (const read of [live.mark("BTC"), live.trades("BTC")]) assert.deepEqual(read, { state: "unknown", network, coin: "BTC", reason: "no-snapshot" });
  await socket.push(mark("BTC", 1));
  assert.equal(reasons("BTC")[0], "refused");
  await socket.push(mark("BTC", "1.0"));
  assert.equal(reasons("BTC")[0], "no-snapshot");
  calls.length = 0;
  await socket.push(book("BTC", clock.now()));
  assert.deepEqual([calls, reasons("BTC")], [[undefined], OBSERVED]);
  assert.deepEqual(live.trades("BTC"), { state: "observed", network, coin: "BTC", trades: [], receivedAtMs: clock.now() });
  for (let n = 0; n < 24; n += 1) {
    await clock.advance(5_000);
    assert.deepEqual([live.status(), reasons("BTC")], [{ kind: "live" }, OBSERVED], String(n));
    await socket.push(mark("BTC", "1.0"), book("BTC", clock.now()));
  }
  // Without books the marks alone keep nothing current.
  for (let n = 0; n < 11; n += 1) { await clock.advance(1_000); await socket.push(mark("BTC", "1.0")); }
  assert.deepEqual([live.status(), reasons("BTC")], [BEHIND, STALE]);
});

test("a connection without any venue time is not current for long, and one without a market has nothing to miss", async (t) => {
  const { live, clock, open, reasons } = start(t);
  const socket = await open();
  await socket.push(mark("BTC", "1.0"));
  await clock.advance(CHECK);
  await socket.push(pong, mark("BTC", "1.0"));
  assert.deepEqual(live.status(), { kind: "live" });
  await clock.advance(1);
  assert.deepEqual([live.status(), reasons("BTC")], [BEHIND, WAITING]);
  live.follow(["OLD", "NONE"]);
  assert.deepEqual(live.status(), { kind: "live" });
  live.follow([]);
  await socket.push(pong);
  await clock.advance(CHECK);
  assert.deepEqual(live.status(), { kind: "live" });
  live.follow(["ETH"]);
  assert.deepEqual([live.status(), reasons("ETH")], [BEHIND, WAITING]);
  await socket.push(...snapshots("ETH", clock.now(), 1));
  assert.deepEqual([live.status(), reasons("ETH")], [{ kind: "live" }, OBSERVED]);
});

test("a venue time in the future proves nothing and blocks nothing", async (t) => {
  const { live, clock, open, reasons } = start(t, { coins: ["BTC", "ETH"] });
  const socket = await open(), hour = 3_600_000;
  await socket.push(mark("BTC", "1.0"), book("ETH", clock.now() + hour));
  assert.deepEqual([live.status(), reasons("BTC")[0]], [{ kind: "not-current", reason: "clock-skew" }, "clock-skew"]);
  assert.deepEqual(live.mark("BTC"), { state: "unknown", network, coin: "BTC", reason: "clock-skew", receivedAtMs: START });
  // Any possible time replaces it, even one that shows a lag.
  await socket.push(book("BTC", START - 30_000));
  assert.deepEqual([live.status(), reasons("BTC").slice(0, 2)], [BEHIND, ["stale", "stale"]]);
  await socket.push(book("BTC", START));
  assert.deepEqual(reasons("BTC").slice(0, 2), ["observed", "observed"]);
  // It hides no time before it either, and the age still counts from there.
  await socket.push(book("ETH", START + hour), trades(trade("ETH", 1, START + hour)));
  assert.deepEqual([live.status(), reasons("BTC").slice(0, 2)], [{ kind: "live" }, ["observed", "observed"]]);
  await clock.advance(CHECK + 1);
  await socket.push(mark("BTC", "1.0"));
  assert.deepEqual([live.status(), reasons("BTC").slice(0, 2)], [BEHIND, ["stale", "stale"]]);
});

test("a malformed push is no proof that the connection is current", async (t) => {
  const { live, first, clock, reasons } = await served(t, ["BTC", "ETH"]);
  await clock.advance(CHECK + 1);
  const now = clock.now();
  await first.push(mark("BTC", "2.0"), book("ETH", now, [level("oops")]), trades(trade("ETH", 8, now), trade("ETH", 9, now, { px: 1 })), book("SOL", now));
  assert.deepEqual([live.status(), reasons("BTC"), reasons("ETH")], [BEHIND, STALE, ["stale", "refused", "refused"]]);
  await first.push(book("ETH", now));
  assert.deepEqual([live.status(), reasons("BTC"), reasons("ETH")], [{ kind: "live" }, ["observed", "stale", "observed"], ["stale", "observed", "refused"]]);
});

test("a missing mark does not outlast its age", async (t) => {
  const { live, first, clock } = await served(t);
  await first.push(mark("BTC", null));
  assert.deepEqual(live.mark("BTC"), { state: "unknown", network, coin: "BTC", reason: "missing", receivedAtMs: START });
  await clock.advance(CHECK + 1);
  await first.push(book("BTC", clock.now()));
  assert.deepEqual(live.mark("BTC"), { state: "unknown", network, coin: "BTC", reason: "stale", receivedAtMs: START });
});

test("a new connection starts without a venue time", async (t) => {
  const { live, first, open, clock, reasons } = await served(t);
  first.emit("close");
  const second = await open();
  assert.ok(clock.now() - START < CHECK);
  await second.push(mark("BTC", "1.0"), answer("trades", "BTC"), trades());
  assert.deepEqual([live.status(), reasons("BTC")], [{ kind: "live" }, WAITING]);
  await second.push(book("BTC", clock.now() - 30_000));
  assert.deepEqual([live.status(), reasons("BTC")], [BEHIND, STALE]);
  await second.push(book("BTC", clock.now()));
  assert.deepEqual([live.status(), reasons("BTC")], [{ kind: "live" }, OBSERVED]);
});

test("messages that arrive together are handled in their order", async (t) => {
  const { live, first, clock, calls } = await served(t, ["BTC", "ETH"]);
  const now = clock.now();
  await first.push(
    trades(trade("BTC", 90, START)), answer("trades", "BTC"), trades(trade("BTC", 10, START - 9), trade("BTC", 90, START)), trades(trade("BTC", 91, START)),
    book("BTC", now - 3, [level("1.0")], []), book("BTC", now - 2, [level(1)], []), book("BTC", now - 1, [level("3.0")], []),
    mark("BTC", 1), mark("BTC", "2.0"), mark("BTC", null), mark("BTC", "4.0"),
  );
  const read = live.trades("BTC");
  assert.deepEqual(read.state === "observed" && read.trades.map(({ id }) => id), [`${START}-91`, `${START}-90`, `${START - 9}-10`]);
  assert.deepEqual(live.book("BTC"), { state: "observed", network, coin: "BTC", venueTimeMs: now - 1, bids: [{ price: "3.0", size: "1.5", orders: 1 }], asks: [] });
  assert.deepEqual(live.mark("BTC"), { state: "observed", network, coin: "BTC", price: "4.0", receivedAtMs: now });
  // Trades take less checking than a book, but they do not overtake it.
  calls.length = 0;
  await first.push(book("BTC", now), trades(trade("ETH", 5)), mark("BTC", "4.5"), trades(trade("ETH", 6)));
  assert.deepEqual(calls, ["BTC", "ETH", "BTC", "ETH"]);
  // What still waits when the connection ends is not applied.
  calls.length = 0;
  for (const message of [mark("BTC", "5.0"), trades(trade("ETH", 7))]) first.emit("message", JSON.stringify(message));
  first.emit("close");
  await settle();
  assert.deepEqual(calls, [undefined]);
  assert.deepEqual(live.mark("BTC"), { state: "unknown", network, coin: "BTC", reason: "no-snapshot" });
});

test("a push that is being checked cannot outlive its market or its connection", async (t) => {
  const { live, first, clock, calls, reasons } = await served(t, ["BTC", "ETH"]);
  /** Runs `act` while the client is in the middle of checking a book. */
  const during = async (act: () => void): Promise<void> => {
    first.emit("message", JSON.stringify(book("BTC", clock.now())));
    await Promise.resolve();                          // the check has begun
    act();
    calls.length = 0;
    await settle();
  };
  await during(() => { live.follow(["ETH"]); });
  assert.deepEqual([calls, reasons("BTC")[1]], [[], "not-followed"]);
  live.follow(["ETH", "BTC"]);
  // Its time still counts for the market that stays, which had waited for one.
  await clock.advance(CHECK + 1);
  await first.push(mark("ETH", "1.0"));
  assert.equal(reasons("ETH")[0], "stale");
  await during(() => { live.follow(["ETH"]); });
  assert.deepEqual([calls, reasons("ETH")[0], reasons("BTC")[1]], [[undefined], "observed", "not-followed"]);
  live.follow(["ETH", "BTC"]);
  await during(() => { first.emit("close"); });
  assert.deepEqual([calls, reasons("BTC")], [[], WAITING]);
});

test("close ends everything, whatever the client was doing", async (t) => {
  const cases: [string, (run: ReturnType<typeof start>) => Promise<unknown>][] = [
    ["before the first connection", async () => undefined],
    ["while connecting", async ({ clock }) => clock.advance(0)],
    ["while live", async ({ open }) => { await (await open()).push(...snapshots("BTC", START, 1)); }],
    ["while waiting", async ({ open }) => { (await open()).emit("close"); }],
  ];
  for (const [name, reach] of cases) await t.test(name, async (t) => {
    const run = start(t), { live, clock, sockets, lists, calls, reasons } = run;
    await reach(run);
    calls.length = 0;
    live.close();
    assert.deepEqual([live.status(), calls, clock.timers.size, reasons("BTC")], [{ kind: "closed" }, [undefined], 0, WAITING]);
    for (const socket of sockets) assert.equal(socket.closed, 1);
    for (const { signal } of lists) assert.equal(signal?.aborted, true);
    const opened = sockets.length;
    // Nothing brings it back: no late event, no second call and no time.
    live.close();
    live.follow(["ETH"]);
    for (const socket of sockets) {
      socket.emit("open"); socket.emit("close"); socket.emit("error");
      await socket.push(...snapshots("BTC", START, 2));
    }
    await clock.advance(3_600_000);
    assert.deepEqual([live.status(), calls, sockets.length, reasons("ETH")[0]], [{ kind: "closed" }, [undefined], opened, "not-followed"]);
  });
  await t.test("after giving up", async (t) => {
    const { live, open, calls } = start(t, { maxRetries: 0 });
    (await open()).emit("close");
    assert.equal(live.status().kind, "failed");
    calls.length = 0;
    live.close();
    assert.deepEqual([live.status(), calls], [{ kind: "closed" }, [undefined]]);
  });
});

test("the callback may close the client or change its coins", async (t) => {
  for (const kind of ["connecting", "live", "waiting"] as const) await t.test(`close when ${kind}`, async (t) => {
    const { live, clock, sockets } = start(t, { onChange: (live) => { if (live.status().kind === kind) live.close(); } });
    await clock.advance(0);
    sockets[0]!.emit("open");
    await settle();
    sockets[0]!.emit("close");
    await clock.advance(3_600_000);
    assert.deepEqual([live.status(), sockets.length, sockets[0]!.closed, clock.timers.size], [{ kind: "closed" }, 1, 1, 0]);
  });
  await t.test("close while the connection is made", async (t) => {
    const made = new Socket();
    const { live, clock } = start(t, { connect: () => { live.close(); return made; } });
    await clock.advance(3_600_000);
    assert.deepEqual([live.status(), made.closed, clock.timers.size], [{ kind: "closed" }, 1, 0]);
  });
  await t.test("follow in a check", async (t) => {
    let armed = false;
    const { live, first, clock } = await served(t, ["BTC", "ETH"], {
      onChange: (live) => { if (armed) { armed = false; live.follow(["SOL"]); } },
    });
    await clock.advance(CHECK);
    await first.push(pong);
    first.take();
    armed = true;
    await clock.advance(CHECK);
    // The dropped markets are not subscribed again afterwards.
    assert.deepEqual(first.take().slice(-9), [...asked("unsubscribe", "BTC", "ETH"), ...asked("subscribe", "SOL")]);
    assert.deepEqual(live.trades("SOL"), { state: "unknown", network, coin: "SOL", reason: "no-snapshot" });
  });
});

test("an error in the callback surfaces but the feed goes on", async (t) => {
  const failure = new Error("synthetic caller mistake"), thrown: unknown[] = [];
  let broken = false;
  const { live, first, clock } = await served(t, ["BTC"], { onChange: () => { if (broken) throw failure; } });
  broken = true;
  t.mock.method(globalThis, "queueMicrotask", (run: () => void) => { try { run(); } catch (error) { thrown.push(error); } });
  await first.push(mark("BTC", "2.0"), book("BTC", clock.now()), trades(trade("BTC", 2)), mark("BTC", "3.0"));
  assert.deepEqual(thrown, [failure, failure, failure, failure]);
  broken = false;
  const read = live.mark("BTC"), list = live.trades("BTC");
  assert.deepEqual([read.state === "observed" && read.price, list.state === "observed" && list.trades.length], ["3.0", 2]);
});

test("a live client is refused on another network and beside a polling client of another one", (t) => {
  const { timers } = fakeClock(t);
  let connections = 0;
  const polling = createHyperliquidMarketData({ network, read: async () => ({ body: FEW, receivedAtMs: START }) });
  const good: HyperliquidLiveOptions = { network, connect: () => { connections += 1; return new Socket(); }, polling, coins: ["BTC"] };
  const refused = (more: object, message: string): void => {
    assert.throws(() => createHyperliquidLiveData({ ...good, ...more }), { name: "TypeError", message }, JSON.stringify(more));
  };
  for (const other of ["mainnet", "Testnet", "testnet ", "", undefined, null, true, ["testnet"]]) {
    refused({ polling: { ...polling, network: other } }, "expected a polling client of the same network");
    refused({ network: other }, "only the testnet is allowed");
    // Two clients that agree on it change nothing.
    refused({ network: other, polling: { ...polling, network: other } }, "only the testnet is allowed");
  }
  refused({ polling: { markets: polling.markets } }, "expected a polling client of the same network");
  assert.deepEqual([timers.size, connections], [0, 0]);
  const live = createHyperliquidLiveData(good);
  assert.equal(timers.size, 1);
  live.close();
});

test("every live reading names its network, with or without data", async (t) => {
  let now = START;
  const { live, open } = start(t, { coins: ["BTC", "OLD", "NONE"], nowMs: () => now });
  const seen = new Set<string>();
  /** Reads everything, and returns what BTC says. */
  const look = (): string[] => ["SOL", "OLD", "NONE", "BTC"].map((coin) =>
    Object.entries({ mark: live.mark(coin), book: live.book(coin), trades: live.trades(coin) }).map(([kind, read]) => {
      const shown = read.state === "observed" ? "observed" : read.reason;
      assert.equal(read.network, "testnet", `${kind} ${coin} ${shown}`);
      seen.add(`${kind} ${shown}`);
      return shown;
    })).at(-1)!;
  assert.deepEqual(look(), WAITING);                  // before the first connection
  const socket = await open();
  assert.deepEqual(look(), WAITING);
  await socket.push(...snapshots("BTC", START, 1));
  assert.deepEqual(look(), OBSERVED);
  now = START - 60_000;
  assert.deepEqual(look(), ["clock-skew", "clock-skew", "clock-skew"]);
  now = START + 60_000;
  assert.deepEqual(look(), STALE);
  now = START;
  await socket.push(mark("BTC", null));
  assert.deepEqual(look(), ["missing", "observed", "observed"]);
  await socket.push(mark("BTC", 1), book("BTC", START, [level("oops")]), trades(trade("BTC", 2, START, { px: 1 })));
  assert.deepEqual(look(), ["refused", "refused", "refused"]);
  socket.emit("close");
  assert.deepEqual(look(), WAITING);
  live.close();
  assert.deepEqual(look(), WAITING);
  const reasons = ["clock-skew", "delisted", "no-snapshot", "not-followed", "not-listed", "observed", "refused", "stale"];
  assert.deepEqual([...seen].sort(), ["mark missing", ...["mark", "book", "trades"].flatMap((kind) => reasons.map((reason) => `${kind} ${reason}`))].sort());
});

test("unusable options are refused at once", (t) => {
  const { timers } = fakeClock(t);
  const polling = createHyperliquidMarketData({ network, read: async () => ({ body: FEW, receivedAtMs: START }) });
  const good: HyperliquidLiveOptions = { network, connect: () => new Socket(), polling, coins: [] };
  const bad: Record<string, unknown>[] = [
    { connect: undefined }, { connect: new Socket() }, { polling: undefined }, { polling: {} }, { changed: null }, { changed: "x" }, { random: 1 }, { nowMs: START },
    ...[0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, "10", null].map((maxAgeMs) => ({ maxAgeMs })),
    ...[-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, "3", null].map((maxRetries) => ({ maxRetries })),
  ];
  for (const more of bad) {
    assert.throws(() => createHyperliquidLiveData({ ...good, ...more } as HyperliquidLiveOptions), TypeError, JSON.stringify(more));
  }
  assert.equal(timers.size, 0);
  createHyperliquidLiveData(good).close();
  assert.equal(timers.size, 0);
});
