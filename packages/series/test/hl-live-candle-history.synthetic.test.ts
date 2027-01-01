/**
 * The candle session of a Hyperliquid perpetual, used through the public entry point of the package.
 *
 * All values are made up, in the shape of the venue's public endpoints. The tests have their own clock,
 * which only moves when a test moves it. No test opens a connection or waits.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createHyperliquidCandleHistory, HYPERLIQUID_CANDLE_INTERVALS, HYPERLIQUID_CANDLE_MAX_BARS, readHyperliquidFundingTrends,
  type HyperliquidCandleConnection, type HyperliquidCandleOptions, type HyperliquidCandleRequest,
  type HyperliquidCandleSlot, type HyperliquidCandleSubscription, type HyperliquidCandleView, type HyperliquidFundingRequest,
} from "../src/index.js";

const SECOND = 1_000, MINUTE = 60_000;
/** The start of a minute, and of a day. */
const T0 = Date.UTC(2026, 11, 30);
const NOW = T0 + 10 * MINUTE + 30 * SECOND;
/** The start of the interval that holds NOW. */
const TEN = T0 + 10 * MINUTE;

/** Lets every settled promise run its handlers. */
const flush = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

/** A clock with timers. */
function fakeClock(start = NOW) {
  let now = start, timers: { at: number; run: () => void }[] = [];
  return {
    nowMs: () => now,
    set: (atMs: number) => { now = atMs; },
    waiting: () => timers.length,
    schedule: (run: () => void, delayMs: number) => {
      assert.ok(Number.isSafeInteger(delayMs) && delayMs >= 0, "delay " + delayMs);
      const timer = { at: now + delayMs, run };
      timers.push(timer);
      return () => { timers = timers.filter((one) => one !== timer); };
    },
    /** Runs what falls due, in order. */
    async pass(ms: number) {
      const end = now + ms;
      await flush();
      for (;;) {
        const next = timers.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
        if (next === undefined) break;
        timers = timers.filter((one) => one !== next);
        now = Math.max(now, next.at);
        next.run();
        await flush();
      }
      now = end;
    },
  };
}

/** A candle as the venue sends it. */
const candle = (openMs: number, [o, h, l, c]: readonly [string, string, string, string], v: string, n: number, more: object = {}) =>
  ({ t: openMs, T: openMs + MINUTE - 1, s: "SOL", i: "1m", o, c, h, l, v, n, ...more });
const quiet = (openMs: number, price = "60.0") => candle(openMs, [price, price, price, price], "0.0", 0);
let tids = 0;
const trade = (time: number, px: string, sz: string, more: object = {}) => ({
  coin: "SOL", side: "B", px, sz, time, tid: tids += 1, hash: "0x00", users: ["0x01", "0x02"], ...more,
});
const push = (data: unknown) => ({ channel: "candle", data });
const prints = (...data: unknown[]) => ({ channel: "trades", data });
const answer = (type: "candle" | "trades", method = "subscribe", more: object = {}) => ({
  channel: "subscriptionResponse",
  data: { method, subscription: { type, coin: "SOL", ...(type === "candle" ? { interval: "1m" } : {}), ...more } },
});
const pong = { channel: "pong" };

type Reply = { body: unknown; receivedAtMs?: number } | Error | "never" | ((request: HyperliquidCandleRequest) => { body: unknown });
interface Setup extends Partial<HyperliquidCandleOptions> { start?: number; replies?: Reply[]; standing?: Reply }

/** A session with prepared answers. After the last one, `standing` answers. */
function setup({ start = NOW, replies = [], standing = { body: [] }, ...options }: Setup = {}) {
  const clock = fakeClock(start);
  const requests: HyperliquidCandleRequest[] = [], signals: AbortSignal[] = [], sentAt: number[] = [];
  const sent: HyperliquidCandleSubscription[] = [];
  let changes = 0;
  const session = createHyperliquidCandleHistory({
    coin: "SOL", interval: "1m", bars: 5, nowMs: clock.nowMs, schedule: clock.schedule, changed: () => { changes += 1; },
    read: async (request, signal) => {
      requests.push(request);
      signals.push(signal);
      sentAt.push(clock.nowMs());
      const next = replies.shift() ?? standing, reply = typeof next === "function" ? next(request) : next;
      if (reply === "never") return new Promise((_, reject) => { signal.addEventListener("abort", () => { reject(new Error("aborted")); }); });
      if (reply instanceof Error) throw reply;
      return { receivedAtMs: clock.nowMs(), ...JSON.parse(JSON.stringify(reply)) as { body: unknown } };
    },
    ...options,
  });
  /** A new connection. The venue has confirmed both subscriptions unless `confirmed` is false. */
  const connect = (confirmed = true): HyperliquidCandleConnection => {
    const connection = session.connect((message) => { sent.push(message); });
    if (confirmed) for (const type of ["candle", "trades"] as const) connection.receive(answer(type));
    return connection;
  };
  return { clock, session, connect, requests, signals, sentAt, sent, changes: () => changes, view: () => session.view() };
}

/** The first minute that the default setup shows is 00:06. */
const SIX = TEN - 4 * MINUTE;
const history = [
  candle(SIX, ["60.0", "61.0", "59.0", "60.5"], "10.0", 4), candle(SIX + MINUTE, ["60.5", "60.5", "60.0", "60.0"], "1.25", 2),
  quiet(SIX + 2 * MINUTE), candle(SIX + 3 * MINUTE, ["60.0", "60.2", "60.0", "60.2"], "0.75", 2),
  candle(TEN, ["60.2", "60.3", "60.2", "60.3"], "2.0", 3),
];
/** Answers a request with those of the candles that lie in its range. */
const holding = (...candles: readonly { t: number }[]): Reply => ({ req }) => ({ body: candles.filter(({ t }) => t >= req.startTime && t <= req.endTime) });
/** One word per slot: its values, or why there are none, and whether trades can be missing. */
const brief = ({ slots }: HyperliquidCandleView): string[] => slots.map((slot) => {
  const values = slot.status === "observed" ? [slot.open, slot.high, slot.low, slot.close, slot.volume, slot.trades, slot.source].join(" ") : slot.status;
  return values + (slot.covered ? "" : " ?") + (slot.bar === "forming" ? " ~" : "");
});
const last = (view: HyperliquidCandleView): string => brief(view).at(-1)!;
/** A live session with the history above. */
async function live(options: Setup = {}) {
  const all = setup({ standing: holding(...history), ...options });
  await all.clock.pass(0);
  const connection = all.connect();
  await all.clock.pass(2_500);
  assert.equal(all.view().status, "live");
  return { ...all, connection };
}

/** Lets time pass without a trade. The answers to pings show that the connection is alive. */
async function idle({ clock, connection }: { clock: ReturnType<typeof fakeClock>; connection: HyperliquidCandleConnection }, ms: number) {
  for (let left = ms; left > 0; left -= 10 * SECOND) {
    await clock.pass(Math.min(left, 10 * SECOND));
    connection.receive(pong);
  }
}

test("history and live candles make one candle per interval, and a missing interval stays a gap", async () => {
  // The history lacks 00:08. It ends inside the current minute, and the live candles repeat that minute.
  const { clock, connection, view, requests } = await live({ standing: holding(...history.filter(({ t }) => t !== SIX + 2 * MINUTE)) });
  connection.receive(push(history[4]));
  connection.receive(push(candle(TEN, ["60.2", "60.4", "60.2", "60.4"], "2.5", 4)));
  connection.receive(push(candle(TEN, ["60.2", "60.4", "60.1", "60.1"], "2.75", 5)));
  // An older copy arrives late.
  connection.receive(push(candle(TEN, ["60.2", "60.4", "60.2", "60.4"], "2.5", 4)));
  const expected = [
    "60.0 61.0 59.0 60.5 10.0 4 venue", "60.5 60.5 60.0 60.0 1.25 2 venue", "missing",
    "60.0 60.2 60.0 60.2 0.75 2 venue", "60.2 60.4 60.1 60.1 2.75 5 venue ~",
  ];
  assert.deepEqual(brief(view()), expected);
  assert.deepEqual(view().slots.map(({ openMs }) => openMs), [0, 1, 2, 3, 4].map((at) => SIX + at * MINUTE));
  assert.deepEqual(view().slots[2], { openMs: SIX + 2 * MINUTE, bar: "closed", covered: true, status: "missing" });
  // The next minute opens. The one before keeps its volume, and the gap stays.
  await idle({ clock, connection }, MINUTE);
  connection.receive(push(candle(TEN + MINUTE, ["60.0", "60.0", "60.0", "60.0"], "0.1", 1)));
  assert.deepEqual(brief(view()), [...expected.slice(1, 4), "60.2 60.4 60.1 60.1 2.75 5 venue", "60.0 60.0 60.0 60.0 0.1 1 venue ~"]);
  assert.equal(requests.length, 2);
});

test("the session asks for candles, subscribes to two public channels, and sends nothing else", async () => {
  const { requests, sent, connection, clock, session } = await live();
  connection.receive(push(candle(TEN, ["60.2", "60.4", "60.2", "60.4"], "2.5", 4)));
  await clock.pass(5 * MINUTE);
  session.close();
  assert.deepEqual(requests, [
    { type: "candleSnapshot", req: { coin: "SOL", interval: "1m", startTime: SIX, endTime: TEN + MINUTE - 1 } },
    { type: "candleSnapshot", req: { coin: "SOL", interval: "1m", startTime: TEN, endTime: TEN + MINUTE - 1 } },
  ]);
  assert.deepEqual(sent, [
    { method: "subscribe", subscription: { type: "candle", coin: "SOL", interval: "1m" } },
    { method: "subscribe", subscription: { type: "trades", coin: "SOL" } },
  ]);
  // The compiler rejects these objects unless they hold every type that can be sent, and nothing else.
  assert.equal(Object.keys({ candleSnapshot: 0 } satisfies Record<HyperliquidCandleRequest["type"], 0>).length, 1);
  assert.equal(Object.keys({ candle: 0, trades: 0 } satisfies Record<HyperliquidCandleSubscription["subscription"]["type"], 0>).length, 2);
});

test("nothing is claimed before the history was read", async () => {
  const { clock, view, connect, changes } = setup({ replies: [{ body: history }] });
  assert.deepEqual([view().status, view().covered, view().problem], ["disconnected", null, null]);
  assert.deepEqual(brief(view()), ["missing ?", "missing ?", "missing ?", "missing ?", "missing ? ~"]);
  // The history needs no connection. The current minute goes on without us, so it stays uncovered.
  await clock.pass(0);
  assert.equal(changes(), 1);
  assert.equal(view().status, "disconnected");
  assert.deepEqual(view().covered, { fromMs: SIX, toMs: NOW - 2_000 });
  assert.deepEqual(brief(view()), [
    "60.0 61.0 59.0 60.5 10.0 4 venue", "60.5 60.5 60.0 60.0 1.25 2 venue", "no-trades",
    "60.0 60.2 60.0 60.2 0.75 2 venue", "60.2 60.3 60.2 60.3 2.0 3 venue ? ~",
  ]);
  // A connection is only live when the venue has confirmed both channels and the history was read once more.
  const connection = connect(false);
  assert.equal(view().status, "disconnected");
  connection.receive(answer("candle"));
  assert.equal(view().status, "disconnected");
  connection.receive(answer("trades"));
  assert.equal(view().status, "catching-up");
  await clock.pass(2_499);
  assert.equal(view().status, "catching-up");
  assert.equal(last(view()), "60.2 60.3 60.2 60.3 2.0 3 venue ? ~");
});

test("trades show at once, and the candle that includes them does not repeat them", async () => {
  const { clock, connection, view } = await live();
  // The first message usually holds the last 30 trades. Here it reaches back to before this minute.
  connection.receive(prints(
    trade(TEN - 1, "60.2", "0.5"), trade(TEN + 1, "60.2", "0.5"), trade(TEN + 1, "60.25", "0.5"), trade(TEN + 9_000, "60.3", "1.0"),
  ));
  assert.equal(last(view()), "60.2 60.3 60.2 60.3 2.0 3 venue ~", "three trades are not newer than three");
  const fourth = trade(TEN + 32_000, "60.15", "0.123");
  connection.receive(prints(fourth));
  assert.equal(last(view()), "60.2 60.3 60.15 60.15 2.123 4 trades ~");
  connection.receive(prints(fourth));
  assert.equal(last(view()), "60.2 60.3 60.15 60.15 2.123 4 trades ~", "the same trade again");
  connection.receive(push(candle(TEN, ["60.2", "60.3", "60.15", "60.15"], "2.123", 4)));
  assert.equal(last(view()), "60.2 60.3 60.15 60.15 2.123 4 venue ~");
  // A whole minute from trades alone, with the digits that floats would lose.
  await idle({ clock, connection }, MINUTE);
  const next = TEN + MINUTE;
  connection.receive(prints(trade(next, "60.1", "0.1"), trade(next, "60.1", "0.2")));
  connection.receive(prints(trade(next + 5, "9.99", "1000000000000000.00001"), trade(next + 6, "100.5", "3")));
  assert.equal(last(view()), "60.1 100.5 9.99 100.5 1000000000000003.30001 4 trades ~");
});

test("trades that may be incomplete are left to the candle of the venue", async () => {
  const { clock, connection, view } = await live();
  const held = "60.2 60.3 60.2 60.3 2.0 3 venue ~";
  // The first message starts inside the minute, so earlier trades of it are unknown.
  connection.receive(prints(...Array.from({ length: 30 }, (_, at) => trade(TEN + 100 + at, "70.0", "1.0"))));
  assert.equal(last(view()), held);
  await idle({ clock, connection }, MINUTE);
  // The next minute is complete, up to a trade that is out of order.
  const next = TEN + MINUTE;
  connection.receive(prints(trade(next + 10, "60.0", "1.0"), trade(next + 20, "61.0", "1.0")));
  assert.equal(last(view()), "60.0 61.0 60.0 61.0 2.0 2 trades ~");
  connection.receive(prints(trade(next + 15, "99.0", "1.0"), trade(next + 30, "62.0", "1.0")));
  assert.equal(last(view()), "60.0 61.0 60.0 61.0 2.0 2 trades ~");
  connection.receive(push(candle(next, ["60.0", "99.0", "60.0", "62.0"], "4.0", 4)));
  assert.equal(last(view()), "60.0 99.0 60.0 62.0 4.0 4 venue ~");
  // The minute after that is complete again. The disorder before it has no effect.
  await idle({ clock, connection }, MINUTE);
  connection.receive(prints(trade(next + MINUTE, "62.5", "1.0")));
  assert.equal(last(view()), "62.5 62.5 62.5 62.5 1.0 1 trades ~");
});

test("a first trade at the very start of a minute proves nothing about it", async () => {
  const { connection, view } = await live({ standing: holding(...history.slice(0, 4)) });
  // Another trade at the same moment could have come before it, outside the message.
  connection.receive(prints(trade(TEN, "60.2", "0.5"), trade(TEN + 1, "60.2", "0.5")));
  assert.equal(last(view()), "missing ~");
});

test("trades do not count before the venue confirms their channel", async () => {
  const { clock, session, view } = setup({ replies: [holding(...history)] });
  await clock.pass(0);
  const connection = session.connect(() => undefined);
  connection.receive(answer("candle"));
  connection.receive(prints(trade(TEN - 1, "60.2", "0.5")));
  for (const at of [1, 2, 3, 4]) connection.receive(prints(trade(TEN + at, "60.2", "0.5")));
  assert.equal(last(view()), "60.2 60.3 60.2 60.3 2.0 3 venue ? ~");
});

test("one reader serves the candles and the funding", async () => {
  // The compiler checks that the same function fits both, and each asks it in its own words.
  const types: string[] = [];
  const read = async ({ type }: HyperliquidCandleRequest | HyperliquidFundingRequest) => {
    types.push(type);
    const market = [{ universe: [{ name: "SOL" }] }, [{ funding: "0.0000125", openInterest: "1.0", oraclePx: "60.0" }]];
    return { body: type === "metaAndAssetCtxs" ? market : [], receivedAtMs: NOW };
  };
  const { clock, view } = setup({ read });
  await clock.pass(0);
  const { current } = await readHyperliquidFundingTrends({ read, coin: "SOL", hours: 1, nowMs: () => NOW });
  assert.deepEqual([view().problem, current.status], [null, "observed"]);
  assert.deepEqual(types, ["candleSnapshot", "metaAndAssetCtxs", "fundingHistory"]);
});

test("a lost connection leaves a labelled gap, and the next one fills it without counting twice", async () => {
  const { clock, connection, connect, view, requests } = await live();
  connection.receive(push(candle(TEN, ["60.2", "60.4", "60.2", "60.4"], "2.5", 4)));
  connection.lost();
  assert.equal(view().status, "disconnected");
  assert.deepEqual(view().covered, { fromMs: SIX, toMs: NOW + 500 });
  await clock.pass(2 * MINUTE);
  // Two minutes later, 00:10 is old and 00:11 never arrived. Both are labelled.
  assert.deepEqual(brief(view()), [
    "no-trades", "60.0 60.2 60.0 60.2 0.75 2 venue", "60.2 60.4 60.2 60.4 2.5 4 venue ?", "missing ?", "missing ? ~",
  ]);
  assert.equal(requests.length, 2, "a disconnected session does not poll");

  const now = clock.nowMs();
  const again = connect();
  // The live channels are back before the history. Their data shows, but the gap stays labelled.
  again.receive(push(candle(TEN + 2 * MINUTE, ["61.0", "61.0", "61.0", "61.0"], "1.0", 1)));
  assert.equal(view().status, "catching-up");
  assert.deepEqual(brief(view()).slice(2), ["60.2 60.4 60.2 60.4 2.5 4 venue ?", "missing ?", "61.0 61.0 61.0 61.0 1.0 1 venue ? ~"]);
  await clock.pass(2_499);
  assert.equal(requests.length, 2);
  await clock.pass(1);
  assert.deepEqual(requests.slice(2), [
    { type: "candleSnapshot", req: { coin: "SOL", interval: "1m", startTime: TEN, endTime: TEN + 3 * MINUTE - 1 } },
  ]);
  assert.equal(clock.nowMs(), now + 2_500);
});

test("the backfill replaces what it overlaps and joins the live data", async () => {
  const filled = [
    candle(TEN, ["60.2", "60.9", "60.2", "60.8"], "7.5", 9), candle(TEN + MINUTE, ["60.8", "61.0", "60.8", "61.0"], "3.0", 2),
    candle(TEN + 2 * MINUTE, ["61.0", "61.0", "61.0", "61.0"], "1.0", 1),
  ];
  const { clock, connection, connect, view } = await live({ replies: [holding(...history), holding(...history), { body: filled }] });
  connection.receive(push(candle(TEN, ["60.2", "60.4", "60.2", "60.4"], "2.5", 4)));
  connection.lost();
  await clock.pass(2 * MINUTE);
  const again = connect();
  again.receive(push(candle(TEN + 2 * MINUTE, ["61.0", "61.0", "61.0", "61.0"], "1.0", 1)));
  // A second trade has reached the live channel, but not yet the history.
  again.receive(push(candle(TEN + 2 * MINUTE, ["61.0", "61.5", "61.0", "61.5"], "1.5", 2)));
  await clock.pass(2_500);
  assert.equal(view().status, "catching-up", "the history lacks the second trade");
  assert.deepEqual([view().problem?.kind, view().problem?.detail], ["answer-behind", "newest candle"]);
  assert.equal(last(view()), "61.0 61.5 61.0 61.5 1.5 2 venue ? ~");
});

test("after a long absence only the visible intervals are read", async () => {
  const later = NOW + 1_000 * MINUTE;
  const { clock, connection, connect, view, requests } = await live();
  connection.lost();
  await clock.pass(later - clock.nowMs());
  assert.deepEqual(brief(view()), ["missing ?", "missing ?", "missing ?", "missing ?", "missing ? ~"]);
  connect();
  await clock.pass(2_500);
  const first = SIX + 1_000 * MINUTE;
  assert.deepEqual(requests.at(-1)?.req, { coin: "SOL", interval: "1m", startTime: first, endTime: first + 5 * MINUTE - 1 });
  assert.equal(view().status, "live");
  assert.deepEqual(view().covered, { fromMs: first, toMs: later + 500 });
  // The venue answered that it has no candle. That much is known now. It does not prove a quiet market.
  assert.deepEqual(brief(view()), ["missing", "missing", "missing", "missing", "missing ~"]);
});

test("a hole behind a later trade is asked for once", async () => {
  const newest = TEN + 3 * MINUTE, traded = candle(newest, ["60.3", "60.3", "60.3", "60.3"], "1.0", 1);
  const { clock, connection, view, requests } = await live({
    replies: [holding(...history), holding(...history), { body: [quiet(TEN + MINUTE, "60.3"), traded] }],
  });
  await idle({ clock, connection }, 3 * MINUTE);
  assert.deepEqual(brief(view()).slice(2), ["missing", "missing", "missing ~"], "a quiet market sends nothing");
  assert.equal(requests.length, 2);
  // Now somebody trades, and the venue can say what 00:11 and 00:12 were.
  connection.receive(push(traded));
  assert.deepEqual(brief(view()).slice(2), ["missing", "missing", "60.3 60.3 60.3 60.3 1.0 1 venue ~"]);
  await clock.pass(2_500);
  assert.deepEqual(requests[2]?.req, { coin: "SOL", interval: "1m", startTime: TEN + MINUTE, endTime: newest + MINUTE - 1 });
  // It knows about 00:11 only. The other hole stays a gap, without another request.
  assert.deepEqual(brief(view()).slice(2), ["no-trades", "missing", "60.3 60.3 60.3 60.3 1.0 1 venue ~"]);
  connection.receive(push(candle(newest, ["60.3", "60.4", "60.3", "60.4"], "2.0", 2)));
  await clock.pass(10 * SECOND);
  assert.equal(requests.length, 3);
  assert.equal(view().status, "live");
});

test("a hole that only the backfill shows is asked for too", async () => {
  // Nobody trades for three minutes, and the connection breaks. The next trade falls into the outage.
  const newest = TEN + 3 * MINUTE, traded = candle(newest, ["60.3", "60.3", "60.3", "60.3"], "1.0", 1);
  const after = [...history, quiet(TEN + MINUTE, "60.3"), quiet(TEN + 2 * MINUTE, "60.3"), traded];
  const { clock, connection, connect, view, requests } = await live({
    replies: [holding(...history), holding(...history)], standing: holding(...after),
  });
  await idle({ clock, connection }, newest + 5 * SECOND - clock.nowMs());
  connection.lost();
  await clock.pass(10 * SECOND);
  connect();
  await clock.pass(2_500);
  assert.deepEqual(brief(view()).slice(2), ["missing", "missing", "60.3 60.3 60.3 60.3 1.0 1 venue ~"]);
  await clock.pass(2_500);
  assert.deepEqual(brief(view()).slice(2), ["no-trades", "no-trades", "60.3 60.3 60.3 60.3 1.0 1 venue ~"]);
  assert.deepEqual(requests.slice(2).map(({ req }) => req.startTime), [newest, TEN + MINUTE]);
  await clock.pass(MINUTE);
  assert.equal(requests.length, 4);
});

test("a history that contradicts the live data is refused", async () => {
  // The same number of trades, but another volume.
  const other = candle(TEN, ["60.2", "60.3", "60.2", "60.3"], "2.1", 3);
  const { clock, connect, view } = setup({ replies: [holding(...history), { body: [other] }], standing: holding(...history) });
  await clock.pass(0);
  connect();
  await clock.pass(2_500);
  assert.deepEqual(view().problem, { kind: "answer-refused", detail: "candle contradicts an earlier one" });
  assert.deepEqual([view().status, last(view())], ["catching-up", "60.2 60.3 60.2 60.3 2.0 3 venue ? ~"]);
  await clock.pass(5 * SECOND);
  assert.deepEqual([view().status, view().problem], ["live", null]);
});

const CONTRADICTION = "candle contradicts an earlier one";
/** What the venue says later about the time of `history`. The last three candles contradict the earlier ones. */
const corrected = [
  ...history.slice(0, 2), candle(SIX + 2 * MINUTE, ["60.0", "60.0", "60.0", "60.0"], "0.5", 1),
  candle(SIX + 3 * MINUTE, ["60.0", "60.2", "60.0", "60.1"], "0.75", 2), candle(TEN, ["60.1", "60.3", "60.1", "60.3"], "2.0", 3),
];

test("a contradiction fails until a new connection, which starts over from the history", async () => {
  const all = await live({ bars: 10, replies: [holding(...history), holding(...history)], standing: holding(...corrected) });
  const { clock, connection, connect, view, requests } = all;
  connection.receive(push(corrected[4]));
  assert.deepEqual([view().status, view().problem], ["catching-up", { kind: "push-refused", detail: CONTRADICTION }]);
  await idle(all, 6 * MINUTE);
  const refused = { kind: "answer-refused", detail: CONTRADICTION };
  assert.deepEqual([view().status, view().problem], ["failed", refused]);
  assert.deepEqual(brief(view()).slice(2, 4), ["60.0 60.2 60.0 60.2 0.75 2 venue", "60.2 60.3 60.2 60.3 2.0 3 venue ?"]);

  // Nothing of it is left once the next connection starts, so nothing can be taken for current.
  const count = requests.length, again = connect(false);
  assert.deepEqual([view().status, view().covered, view().problem], ["disconnected", null, refused]);
  assert.ok(view().slots.every(({ status, covered }) => status === "missing" && !covered));
  // The venue may take half a second to confirm. One read is still enough.
  await clock.pass(500);
  for (const type of ["candle", "trades"] as const) again.receive(answer(type));
  await clock.pass(1_999);
  assert.deepEqual([view().status, view().covered, requests.length], ["catching-up", null, count]);
  await clock.pass(1);
  const first = view().slots[0]!.openMs;
  assert.deepEqual(requests.slice(count).map(({ req }) => [req.startTime, req.endTime]), [[first, first + 10 * MINUTE - 1]], "all bars, once");
  assert.deepEqual([view().status, view().problem, view().covered?.fromMs], ["live", null, first]);
  assert.deepEqual(brief(view()).slice(0, 4), [
    "60.5 60.5 60.0 60.0 1.25 2 venue", "60.0 60.0 60.0 60.0 0.5 1 venue", "60.0 60.2 60.0 60.1 0.75 2 venue", "60.1 60.3 60.1 60.3 2.0 3 venue",
  ]);
  assert.ok(view().slots.every(({ covered }) => covered));
});

test("without a new connection, a contradiction is refused for good", async () => {
  // Both orders: the closed minute 00:09 and the current one. A read that starts at 00:10 would miss the older one.
  for (const order of [[3, 4], [4, 3]]) {
    const all = await live({ bars: 100, replies: [holding(...history), holding(...history)], standing: holding(...history.slice(0, 3), corrected[3]!, history[4]!) });
    const { clock, connection, view, requests, changes } = all, before = brief(view()).slice(-5, -1);
    for (const at of order) connection.receive(push(corrected[at]));
    await clock.pass(2_500);
    assert.deepEqual(requests.slice(2).map(({ req }) => req.startTime), [SIX + 3 * MINUTE]);
    assert.deepEqual([view().status, view().problem?.detail, brief(view()).slice(-5, -1)], ["catching-up", CONTRADICTION, before]);
    await idle(all, 10 * MINUTE);
    assert.equal(view().status, "failed");
    const count = requests.length, calls = changes();
    await idle(all, 50 * MINUTE);
    assert.deepEqual([view().status, view().problem?.detail, requests.length, changes()], ["failed", CONTRADICTION, count, calls]);
    const kept = view().slots.filter(({ openMs }) => openMs >= SIX && openMs < TEN);
    assert.deepEqual(brief({ ...view(), slots: kept }), before, "the first word stays");
  }
});

test("a contradiction that the history settles still makes the next connection start over, once", async () => {
  const all = await live(), { clock, connection, connect, view, requests } = all, known = brief(view());
  connection.receive(push(corrected[4]));
  await clock.pass(2_500);
  assert.deepEqual([view().status, view().problem, brief(view())], ["live", null, known], "the history agrees with the held candle");
  connection.lost();
  assert.equal(brief(view())[0], known[0], "a lost connection alone deletes nothing");
  const again = connect();
  assert.deepEqual([view().covered, view().slots.filter(({ status }) => status !== "missing")], [null, []]);
  await clock.pass(2_500);
  assert.deepEqual([view().status, brief(view())], ["live", known]);
  again.lost();
  connect();
  assert.deepEqual(brief(view()).slice(0, 4), known.slice(0, 4), "no contradiction since, so nothing is forgotten");
  await clock.pass(2_500);
  assert.deepEqual([view().status, requests.slice(3).map(({ req }) => req.startTime)], ["live", [SIX, TEN]]);
});

test("one read is enough when the new connection follows the contradiction at once", async () => {
  const { clock, connection, connect, view, requests } = await live();
  connection.receive(push(corrected[4]));
  // The read for the contradiction is due in 1.5 seconds. That is too early to include what this connection misses.
  await clock.pass(SECOND);
  connect();
  await clock.pass(2_499);
  assert.deepEqual([view().status, requests.length], ["catching-up", 2]);
  await clock.pass(1);
  assert.deepEqual([view().status, requests.slice(2).map(({ req }) => req.startTime)], ["live", [SIX]]);
});

test("a read from before the new start cannot pass for the whole history", async () => {
  // This reader ignores the signal, so its old answer still arrives.
  const slow: ((body: unknown) => void)[] = [], starts: number[] = [], signals: AbortSignal[] = [];
  const { clock, connect, view } = setup({ read: ({ req }, signal) => new Promise((resolve) => {
    starts.push(req.startTime);
    signals.push(signal);
    slow.push((body) => { resolve({ body, receivedAtMs: clock.nowMs() }); });
  }) });
  await clock.pass(0);
  slow[0]!(history);
  const connection = connect();
  await clock.pass(2_500);
  slow[1]!([history[4]]);
  await clock.pass(0);
  connection.receive(push(corrected[4]));
  await clock.pass(2_500);
  assert.deepEqual([starts.length, signals[2]?.aborted], [3, false]);
  const again = connect();
  assert.equal(signals[2]?.aborted, true);
  slow[2]!([corrected[4]]);
  await clock.pass(2_499);
  assert.deepEqual([view().covered, starts.length], [null, 3]);
  assert.ok(view().slots.every(({ status }) => status === "missing"));
  await clock.pass(1);
  assert.deepEqual(starts, [SIX, TEN, TEN, SIX]);
  // Not even the time limit of the old read is left.
  await idle({ clock, connection: again }, 29 * SECOND);
  slow[3]!(corrected);
  await clock.pass(0);
  assert.deepEqual([view().status, view().problem, view().covered?.fromMs], ["live", null, SIX]);
});

test("after a contradiction, the history is read even if the new connection fails", async () => {
  const all = await live({ bars: 10, replies: [holding(...history), holding(...history)], standing: holding(...corrected) });
  const { clock, session, connection, view, requests } = all;
  connection.receive(push(corrected[4]));
  await idle(all, 6 * MINUTE);
  assert.equal(view().status, "failed");
  const count = requests.length;
  session.connect(() => { throw new Error("closing"); });
  assert.deepEqual([view().status, view().covered], ["disconnected", null]);
  await clock.pass(2_500);
  assert.deepEqual([view().status, requests.length, brief(view())[3]], ["disconnected", count + 1, "60.1 60.3 60.1 60.3 2.0 3 venue"]);
  assert.equal(view().slots.at(-1)?.covered, false);
});

test("a caller who closes the session when a read is aborted sees nothing sent after that", async () => {
  const { clock, session, connection, view, signals } = await live({ replies: [holding(...history), holding(...history)], standing: "never" });
  connection.receive(push(corrected[4]));
  await clock.pass(2_500);
  signals[2]!.addEventListener("abort", () => { session.close(); });
  session.connect(() => { assert.fail("sent after the end"); });
  assert.deepEqual([view().status, clock.waiting()], ["closed", 0]);
});

test("a new start also forgets how far the candles had reached", async () => {
  const { clock, connection, connect, view, requests } = await live();
  const known = brief(view());
  // This clock and the venue both run ten minutes ahead for a moment.
  clock.set(NOW + 10 * MINUTE);
  for (const volume of ["1.0", "2.0"]) connection.receive(push(candle(TEN + 10 * MINUTE, flat, volume, 1)));
  assert.equal(view().problem?.detail, CONTRADICTION);
  clock.set(NOW);
  const all = { clock, connection: connect() }, count = requests.length;
  await clock.pass(2_500);
  assert.deepEqual([view().status, brief(view())], ["live", known]);
  // A hole behind a later trade is found again too.
  await idle(all, 2 * MINUTE);
  all.connection.receive(push(candle(TEN + 2 * MINUTE, flat, "1.0", 1)));
  await clock.pass(2_500);
  assert.deepEqual(requests.slice(count).map(({ req }) => req.startTime), [SIX, TEN + MINUTE]);
});

test("the trades of one moment are only told apart up to a limit", async () => {
  const { connection, view } = await live();
  const moment = () => prints(...Array.from({ length: 1_500 }, () => trade(TEN + 1, "60.2", "1.0")));
  connection.receive(prints(trade(TEN - 1, "60.2", "0.5")));
  connection.receive(moment());
  connection.receive(moment());
  assert.equal(last(view()), "60.2 60.2 60.2 60.2 2000.0 2000 trades ~");
  connection.receive(push(candle(TEN, ["60.2", "60.2", "60.2", "60.2"], "3000.0", 3_000)));
  assert.equal(last(view()), "60.2 60.2 60.2 60.2 3000.0 3000 venue ~");
});

test("the venue has the last word on a candle that was added up here", async () => {
  const next = TEN + MINUTE;
  // The venue counts one trade less than the live channel sent.
  const word = [candle(next, ["60.0", "60.0", "60.0", "60.0"], "1.0", 1), candle(next + MINUTE, ["60.5", "60.5", "60.5", "60.5"], "1.0", 1)];
  const { clock, connection, view, requests } = await live({ replies: [holding(...history), holding(...history), { body: word }] });
  connection.receive(prints(trade(TEN - 1, "60.2", "0.5")));
  await idle({ clock, connection }, MINUTE);
  connection.receive(prints(trade(next + 1, "60.0", "1.0"), trade(next + 2, "60.0", "1.0")));
  assert.equal(last(view()), "60.0 60.0 60.0 60.0 2.0 2 trades ~");
  await idle({ clock, connection }, MINUTE);
  assert.equal(requests.length, 2, "the candle of the venue may still come");
  connection.receive(prints(trade(next + MINUTE, "60.5", "1.0")));
  await clock.pass(2_500);
  assert.equal(requests[2]?.req.startTime, next);
  assert.deepEqual(brief(view()).slice(3), ["60.0 60.0 60.0 60.0 1.0 1 venue", "60.5 60.5 60.5 60.5 1.0 1 venue ~"]);
});

test("silence turns into stale, and a message ends it once the history is read", async () => {
  const { clock, connection, view, changes } = await live();
  // The last message comes ten seconds before the minute ends. Fifteen seconds after it are still fine.
  await idle({ clock, connection }, TEN + 50 * SECOND - clock.nowMs());
  await clock.pass(15 * SECOND);
  assert.equal(view().status, "live");
  assert.deepEqual(brief(view()).slice(3), ["60.2 60.3 60.2 60.3 2.0 3 venue ~", "missing ~"], "nothing proves yet that 00:10 is over");
  await clock.pass(1);
  assert.equal(view().status, "stale");
  assert.deepEqual(brief(view()).slice(3), ["60.2 60.3 60.2 60.3 2.0 3 venue ?", "missing ? ~"]);
  const before = changes();
  connection.receive(pong);
  assert.equal(view().status, "catching-up", "trades from the silence can be missing");
  assert.equal(changes(), before + 1);
  assert.deepEqual(brief(view()).slice(3), ["60.2 60.3 60.2 60.3 2.0 3 venue ?", "missing ? ~"]);
  await clock.pass(2_500);
  assert.equal(view().status, "live");
  assert.equal(changes(), before + 2);
  assert.deepEqual(brief(view()).slice(3), ["60.2 60.3 60.2 60.3 2.0 3 venue", "missing ~"]);
  connection.receive(pong);
  connection.receive(push(candle(TEN, ["1.0", "1.0", "1.0", "1.0"], "1.0", 1, { s: "BTC" })));
  assert.equal(changes(), before + 2, "no change, no call");
  // Setting the clock back must not turn silence into a sign of life.
  clock.set(clock.nowMs() - 2_001);
  assert.equal(view().status, "stale");
  const strict = await live({ maxSilenceMs: 5_000 });
  await strict.clock.pass(2_501);
  assert.equal(strict.view().status, "stale");
});

test("by default, 15 seconds of silence are live, and one millisecond more is stale and not covered", async () => {
  // The venue confirmed the subscriptions at NOW. Nothing has arrived since.
  const { clock, view } = await live();
  await clock.pass(NOW + 15_000 - clock.nowMs());
  assert.deepEqual([view().status, view().slots.at(-1)?.covered], ["live", true]);
  await clock.pass(1);
  assert.deepEqual([view().status, view().slots.at(-1)?.covered], ["stale", false]);
  assert.equal(last(view()), "60.2 60.3 60.2 60.3 2.0 3 venue ? ~", "the values stay, with the label");
});

test("a quiet market stays live as long as a pong comes every ten seconds", async () => {
  const { clock, connection, view, requests, changes } = await live();
  const before = changes();
  for (let at = 0; at < 60; at += 1) {
    await clock.pass(10 * SECOND);
    assert.deepEqual([view().status, view().slots.at(-1)?.covered], ["live", true], "before pong " + at);
    connection.receive(pong);
  }
  assert.deepEqual([requests.length, changes()], [2, before], "a pong is no reason to read the history");
  // This pong takes five seconds.
  await clock.pass(15 * SECOND);
  connection.receive(pong);
  assert.equal(view().status, "live");
  await clock.pass(15 * SECOND + 1);
  assert.deepEqual([view().status, view().slots.at(-1)?.covered], ["stale", false], "the pongs have stopped");
});

test("a message after a long silence says nothing about the trades before it", async () => {
  // Three trades of 00:10 arrive, and then nothing for four minutes. In truth, it had 50.
  const truth = [candle(TEN, ["60.2", "61.0", "60.0", "60.9"], "40.0", 50), ...[1, 2, 3, 4].map((at) => quiet(TEN + at * MINUTE, "60.9"))];
  for (const breaks of [true, false]) {
    const { clock, connection, connect, view, requests } = await live({
      replies: [holding(...history), holding(...history)], standing: holding(...truth),
    });
    await clock.pass(4 * MINUTE);
    assert.equal(view().status, "stale");
    // This one was sent before the silence, and waited somewhere.
    connection.receive(push(candle(TEN, ["60.2", "60.4", "60.2", "60.4"], "2.5", 5)));
    assert.deepEqual([view().status, brief(view())[0]], ["catching-up", "60.2 60.4 60.2 60.4 2.5 5 venue ?"]);
    assert.deepEqual(view().covered, { fromMs: SIX, toMs: NOW + 500 }, "not further than before the silence");
    if (breaks) {
      connection.lost();
      connect();
    }
    await clock.pass(2_500);
    assert.deepEqual(requests.slice(2).map(({ req }) => req.startTime), [TEN]);
    assert.deepEqual([view().status, view().problem], ["live", null]);
    assert.deepEqual(brief(view()), ["60.2 61.0 60.0 60.9 40.0 50 venue", "no-trades", "no-trades", "no-trades", "no-trades ~"]);
  }
});

test("a long silence is not covered by a read that began before it", async () => {
  // The device sleeps while the answer is under way, so not even the time limit of the read runs.
  const slow: ((body: unknown) => void)[] = [];
  const { clock, connect, view } = setup({ read: () => new Promise((resolve) => { slow.push((body) => { resolve({ body, receivedAtMs: clock.nowMs() }); }); }) });
  await clock.pass(0);
  slow[0]!(history);
  const connection = connect();
  await clock.pass(2_500);
  clock.set(NOW + 4 * MINUTE);
  connection.receive(push(candle(TEN, ["60.2", "60.4", "60.2", "60.4"], "2.5", 5)));
  slow[1]!([history[4]]);
  await clock.pass(0);
  assert.deepEqual([view().status, brief(view())[0]], ["catching-up", "60.2 60.4 60.2 60.4 2.5 5 venue ?"]);
  assert.deepEqual(view().covered, { fromMs: SIX, toMs: NOW + 500 }, "as far as the read goes");
  await clock.pass(2_500);
  slow[2]!([candle(TEN, ["60.2", "61.0", "60.0", "60.9"], "40.0", 50)]);
  await clock.pass(0);
  assert.deepEqual([view().status, brief(view())[0]], ["live", "60.2 61.0 60.0 60.9 40.0 50 venue"]);
});

test("an interval closes two seconds late, because its last trades can still be on their way", async () => {
  const { clock, connection, view } = await live();
  await idle({ clock, connection }, TEN + MINUTE + 1_999 - clock.nowMs());
  assert.equal(brief(view())[3], "60.2 60.3 60.2 60.3 2.0 3 venue ~");
  connection.receive(push(candle(TEN, ["60.2", "60.4", "60.2", "60.4"], "2.5", 4)));
  await clock.pass(1);
  connection.receive(pong);
  assert.equal(brief(view())[3], "60.2 60.4 60.2 60.4 2.5 4 venue");
});

test("a failed read is tried again, ever more slowly, until the session gives up", async () => {
  const { clock, connect, view, requests, sentAt } = setup({ standing: new Error("offline") });
  connect();
  await clock.pass(10 * MINUTE);
  // The delay doubles from 5 seconds up to a minute.
  assert.deepEqual(sentAt.slice(1).map((at, index) => (at - sentAt[index]!) / SECOND), [5, 10, 20, 40, 60, 60, 60, 60]);
  assert.equal(requests.length, 9);
  assert.equal(clock.waiting(), 0);
  assert.deepEqual([view().status, view().covered], ["failed", null]);
  assert.deepEqual(view().problem, { kind: "read-failed", detail: "the reader rejected" });
  assert.ok(brief(view()).every((slot) => slot.startsWith("missing ?")));
});

test("a new connection starts again after a failure", async () => {
  const { clock, connection, connect, view, requests } = await live({ replies: [holding(...history), holding(...history)], standing: new Error("offline") });
  connection.lost();
  connect();
  await clock.pass(10 * MINUTE);
  assert.equal(view().status, "failed");
  const count = requests.length;
  connect();
  assert.equal(view().status, "catching-up");
  await clock.pass(2_500);
  assert.equal(requests.length, count + 1);
  // What was known before stays, and so does the label on the rest.
  assert.equal(view().status, "catching-up");
  assert.deepEqual(view().covered, { fromMs: SIX, toMs: NOW + 500 });
});

test("a hanging read is given up, and its answer is ignored", async () => {
  const { clock, view, signals, requests } = setup({ replies: ["never"], standing: holding(...history) });
  await clock.pass(30 * SECOND - 1);
  assert.deepEqual([signals[0]?.aborted, view().problem], [false, null]);
  await clock.pass(1);
  assert.equal(signals[0]?.aborted, true);
  assert.deepEqual(view().problem, { kind: "read-timeout", detail: "the reader did not answer" });
  await clock.pass(5 * SECOND);
  assert.deepEqual([requests.length, view().problem, view().covered?.fromMs], [2, null, SIX + MINUTE]);

  // This reader ignores the signal and answers after its replacement.
  const late: ((body: unknown) => void)[] = [];
  const clock2 = fakeClock();
  const session = createHyperliquidCandleHistory({
    coin: "SOL", interval: "1m", bars: 5, nowMs: clock2.nowMs, schedule: clock2.schedule,
    read: () => new Promise((resolve) => { late.push((body) => { resolve({ body, receivedAtMs: clock2.nowMs() }); }); }),
  });
  await clock2.pass(35 * SECOND);
  assert.equal(late.length, 2);
  late[0]!(history);
  await clock2.pass(0);
  assert.equal(session.view().covered, null);
  assert.equal(session.view().slots.filter(({ status }) => status !== "missing").length, 0);
});

const flat = ["60.0", "60.0", "60.0", "60.0"] as const;
/** Candles for 00:10 that are good except for one field. */
const BAD_CANDLES: Record<string, unknown> = {
  "null": null, "a list": [], "a text": "candle",
  ...Object.fromEntries(([
    ["s", 7], ["i", null], ["t", TEN + 1], ["T", TEN + MINUTE - 2], ["t", String(TEN)], ["t", -MINUTE], ["t", Number.NaN], ["T", TEN + MINUTE], ["T", undefined],
    ["n", -1], ["n", 1.5], ["n", "3"], ["n", 0], ["v", "0.0"], ["v", "-1.0"], ["v", 2], ["v", "1e3"], ["v", ""], ["v", "1".repeat(41)],
    ["o", "0.0"], ["o", "+60.0"], ["o", " 60.0"], ["o", "060.0"], ["o", "60."], ["o", "NaN"], ["o", null], ["o", "61.0"], ["c", "59.9"],
    ["h", "59.0"], ["l", "60.1"], ["l", "\u0666\u0660.0"],
  ] as const).map(([field, value]) => [field + " " + String(value), candle(TEN, flat, "2.0", 3, { [field]: value })])),
};

test("a malformed answer is refused as a whole", async () => {
  const good = history.slice(0, 4);
  // The span of the last one is right, but no minute starts there.
  const elsewhere = [{ s: "BTC" }, { i: "5m", T: TEN + 5 * MINUTE - 1 }, { t: TEN + 1, T: TEN + MINUTE }].map((more) => candle(TEN, flat, "2.0", 3, more));
  const bodies: [string, unknown][] = [
    ["null", null], ["an object", {}], ["a list in a list", [good]],
    ...Object.entries(BAD_CANDLES).map(([name, bad]): [string, unknown] => [name, [...good, bad]]),
    ...elsewhere.map((bad): [string, unknown] => ["another market", [...good, bad]]),
    ["too old", [candle(SIX - MINUTE, flat, "1.0", 1), ...good.slice(0, 3)]], ["repeated", [good[0], good[1], good[1]]],
    ["out of order", [good[1], good[0]]], ["too many", [...history, history[4]]],
  ];
  for (const [name, body] of bodies) {
    const { clock, view, changes } = setup({ replies: [{ body }] });
    await clock.pass(0);
    assert.equal(view().problem?.kind, "answer-refused", name);
    assert.equal(view().covered, null, name);
    assert.ok(view().slots.every(({ status, covered }) => status === "missing" && !covered), name);
    assert.equal(changes(), 1, name);
    // The next answer is good, and nothing of the bad one is left.
    await clock.pass(5 * SECOND);
    assert.equal(view().problem, null, name);
  }
  const flood = setup({ replies: [{ body: Array<null>(5_001).fill(null) }] });
  await flood.clock.pass(0);
  assert.deepEqual(flood.view().problem, { kind: "answer-refused", detail: "candle history count" }, "nothing of it was looked at");
  for (const reply of [null, 7, [], {}, { body: history }, { body: history, receivedAtMs: "1" }]) {
    const { clock, view } = setup({ read: async () => reply as never });
    await clock.pass(0);
    assert.equal(view().problem?.kind, "answer-refused", JSON.stringify(reply));
    assert.equal(view().covered, null);
  }
});

test("the detail of a problem never repeats what the venue sent", async () => {
  const { clock, view } = setup({ replies: [{ body: [candle(TEN, flat, "<script>", 3)] }] });
  await clock.pass(0);
  assert.deepEqual(view().problem, { kind: "answer-refused", detail: "candle volume" });
});

test("a malformed push casts doubt on the live data until the history is read", async () => {
  const pushes: [string, unknown][] = [
    ["no object", null], ["a text", "{}"], ["trades without a list", { channel: "trades", data: {} }],
    ["an unreadable trade", prints(null)], ["a trade without a market", prints(trade(TEN, "60.0", "1.0", { coin: undefined }))],
    ...Object.entries({ px: ["0.0", 60, "-1.0"], sz: ["0", null], time: [0, "1", TEN + 0.5], tid: [-1, "7", 2 ** 60] })
      .flatMap(([field, values]) => values.map((value): [string, unknown] =>
        ["trade " + field + " " + String(value), prints(trade(TEN + 1, "60.0", "1.0"), trade(TEN + 1, "60.0", "1.0", { [field]: value }))])),
    ["too many trades", prints(...Array.from({ length: 2_001 }, () => trade(TEN + 1, "60.0", "1.0")))],
    ...Object.entries(BAD_CANDLES).filter(([name]) => name !== "a list").map(([name, bad]): [string, unknown] => ["candle " + name, push(bad)]),
    ["a minute that starts nowhere", push(candle(TEN + 1, flat, "2.0", 3))],
    ["no subscription", { channel: "subscriptionResponse", data: null }],
    // The candle held for 00:10 has 3 trades, 2.0 in volume, opened at 60.2 and ranged from 60.2 to 60.3.
    ...([
      [["60.2", "60.3", "60.2", "60.3"], "2.1", 3], [["60.2", "60.3", "60.2", "60.2"], "2.0", 3], [["60.2", "60.4", "60.2", "60.3"], "2.0", 3],
      [["60.2", "60.3", "60.1", "60.3"], "2.0", 3], [["60.3", "60.3", "60.2", "60.3"], "2.5", 4], [["60.2", "60.25", "60.2", "60.2"], "2.5", 4],
      [["60.2", "60.3", "60.2", "60.3"], "2.0", 4], [["60.2", "60.3", "60.2", "60.3"], "1.9", 4], [["60.2", "60.4", "60.2", "60.3"], "1.0", 2],
    ] as const).map(([prices, volume, trades]): [string, unknown] => ["contradiction " + prices.join(" ") + " " + volume + " " + trades, push(candle(TEN, prices, volume, trades))]),
  ];
  for (const [name, message] of pushes) {
    const { clock, connection, view, requests, changes } = await live();
    await clock.pass(10 * SECOND);
    connection.receive(pong);
    const before = changes();
    await clock.pass(SECOND);
    connection.receive(message);
    assert.equal(view().status, "catching-up", name);
    assert.equal(view().problem?.kind, "push-refused", name);
    assert.equal(last(view()), "60.2 60.3 60.2 60.3 2.0 3 venue ? ~", name);
    assert.deepEqual(view().covered, { fromMs: SIX, toMs: NOW + 10_500 }, name + ": as far as the pong proved");
    assert.equal(changes(), before + 1, name);
    await clock.pass(2_500);
    assert.deepEqual([requests.length, view().status, view().problem], [3, "live", null], name);
  }
});

test("messages for others change nothing", async () => {
  const { connection, view, changes, requests, clock } = await live();
  const before = view(), count = changes();
  for (const message of [
    pong, {}, { channel: "error", data: "Already subscribed" }, { channel: "l2Book", data: { coin: "SOL" } }, { channel: ["trades"], data: 1 },
    push(candle(TEN, flat, "9.0", 9, { s: "BTC" })), push(candle(TEN, flat, "9.0", 9, { i: "5m" })), push([]), prints(),
    prints(trade(TEN + 1, "1.0", "1.0", { coin: "BTC" })), answer("trades", "subscribe", { coin: "BTC" }),
    answer("candle", "subscribe", { interval: "5m" }), answer("candle", "subscribe", { type: "l2Book" }),
  ]) connection.receive(message);
  assert.deepEqual(brief(view()), brief(before));
  assert.deepEqual([view().status, view().problem, changes()], ["live", null, count]);
  // The venue documents a list of candles, and sends one candle.
  connection.receive(push([candle(TEN, ["60.2", "60.4", "60.2", "60.4"], "2.5", 4), candle(TEN, flat, "9.0", 9, { s: "BTC" })]));
  assert.equal(last(view()), "60.2 60.4 60.2 60.4 2.5 4 venue ~");
  await clock.pass(MINUTE);
  assert.equal(requests.length, 2);
});

test("a subscription that ends or starts again needs the history", async () => {
  const { clock, connection, view, requests } = await live();
  connection.receive(answer("trades", "unsubscribe"));
  assert.equal(view().status, "disconnected");
  await clock.pass(MINUTE);
  assert.equal(requests.length, 2);
  connection.receive(answer("trades"));
  assert.equal(view().status, "catching-up");
  await clock.pass(2_500);
  assert.equal(view().status, "live");
  assert.equal(requests[2]?.req.startTime, TEN);
});

test("an answer that is older than the live data does not count as current", async () => {
  const current = candle(TEN, ["60.2", "60.4", "60.2", "60.4"], "2.5", 4);
  for (const [reply, detail] of [
    [{ body: [] }, "newest candle"], [{ body: [history[4]] }, "newest candle"],
    // A cache answered, with the right data for a moment ago.
    [{ body: [current], receivedAtMs: NOW + 2_499 }, "arrival time"],
  ] as const) {
    const { clock, connect, view, sentAt } = setup({ replies: [{ body: history }, reply, { body: [current] }] });
    await clock.pass(0);
    connect().receive(push(current));
    await clock.pass(2_500);
    assert.deepEqual(view().problem, { kind: "answer-behind", detail });
    assert.equal(view().status, "catching-up");
    assert.deepEqual(view().covered, { fromMs: SIX, toMs: NOW - 2_000 });
    assert.equal(last(view()), "60.2 60.4 60.2 60.4 2.5 4 venue ? ~", "the newer candle stays");
    await clock.pass(5 * SECOND);
    assert.deepEqual([view().status, view().problem, sentAt.length], ["live", null, 3]);
  }
});

test("a push during a read is not covered by that read", async () => {
  const { clock, connection, connect, view, requests } = await live({ replies: [holding(...history), holding(...history)], standing: "never" });
  connection.lost();
  const slow: ((body: unknown) => void)[] = [];
  const held = setup({ read: () => new Promise((resolve) => { slow.push((body) => { resolve({ body, receivedAtMs: held.clock.nowMs() }); }); }) });
  await held.clock.pass(0);
  const link = held.connect();
  link.receive({ channel: "trades", data: 7 });
  slow[0]!(history);
  await held.clock.pass(0);
  assert.equal(held.view().status, "catching-up", "the read began before the subscription");
  await held.clock.pass(2_500);
  assert.equal(slow.length, 2);
  link.receive({ channel: "trades", data: 7 });
  slow[1]!([history[4]]);
  await held.clock.pass(0);
  assert.equal(held.view().status, "catching-up", "the doubt is younger than the request");
  await held.clock.pass(2_500);
  slow[2]!([history[4]]);
  await held.clock.pass(0);
  assert.equal(held.view().status, "live");
  // A new connection is not live before its own read is answered, like here.
  connect();
  await clock.pass(2_500);
  assert.equal(requests.length, 3);
  assert.equal(view().status, "catching-up");
});

test("a replaced connection has no say any more", async () => {
  const { clock, connection, connect, view, changes } = await live();
  await clock.pass(5 * SECOND);
  connection.receive(pong);
  const again = connect();
  const before = changes();
  // What the old connection had proved stays known.
  assert.deepEqual(view().covered, { fromMs: SIX, toMs: NOW + 5_500 });
  connection.receive(push(candle(TEN, ["60.2", "99.0", "60.2", "99.0"], "9.0", 9)));
  connection.lost();
  assert.equal(view().status, "catching-up");
  assert.equal(last(view()), "60.2 60.3 60.2 60.3 2.0 3 venue ? ~");
  assert.equal(changes(), before);
  again.lost();
  again.lost();
  assert.deepEqual([view().status, changes()], ["disconnected", before + 1]);
  again.receive(answer("candle"));
  again.receive(answer("trades"));
  assert.equal(view().status, "disconnected");
});

test("a connection that cannot send is lost at once", async () => {
  const { session, view, clock } = setup({ replies: [{ body: history }] });
  await clock.pass(0);
  let calls = 0;
  const connection = session.connect(() => { calls += 1; throw new Error("closing"); });
  connection.receive(answer("candle"));
  connection.receive(answer("trades"));
  assert.deepEqual([calls, view().status], [1, "disconnected"]);
});

test("at most ten reads a minute, however often the connection breaks", async () => {
  const { clock, connect, sentAt } = setup();
  for (let at = 0; at < 100; at += 1) {
    const connection = connect();
    await clock.pass(2_500);
    // Every push is unusable, and each one asks for another read.
    connection.receive(push(7));
    await clock.pass(500);
    connection.lost();
  }
  assert.ok(sentAt.length > 40, "it does go on reading, " + sentAt.length);
  sentAt.forEach((at, index) => {
    assert.ok(sentAt.filter((other) => other >= at && other < at + MINUTE).length <= 10, "read " + index);
  });
});

test("the number of kept candles stays bounded", async () => {
  const { clock, connection, view, requests } = await live({ replies: [holding(...history), holding(...history)], standing: new Error("offline") });
  connection.receive(pong);
  for (let minute = 1; minute <= 300; minute += 1) {
    await idle({ clock, connection }, MINUTE);
    connection.receive(push(candle(TEN + minute * MINUTE, flat, minute + ".0", 1)));
  }
  assert.deepEqual(view().slots.map((slot) => slot.status === "observed" ? slot.volume : slot.status), ["296.0", "297.0", "298.0", "299.0", "300.0"]);
  assert.equal(requests.length, 2);
  // An old candle is not kept. Otherwise, these two would contradict each other and the one from its time.
  connection.receive(push(candle(TEN + 10 * MINUTE, flat, "11.0", 1)));
  connection.receive(push(candle(TEN + 10 * MINUTE, flat, "12.0", 1)));
  assert.equal(view().problem, null);
  // Setting the clock back to that time does not bring it back either.
  clock.set(TEN + 10 * MINUTE + SECOND);
  assert.equal(view().slots.at(-1)?.openMs, TEN + 300 * MINUTE);
  assert.equal(view().slots.length, 5);
  assert.equal(view().status, "stale");
});

test("a jump of the clock deletes nothing", async () => {
  const { clock, connection, view, requests } = await live();
  const before = brief(view());
  clock.set(NOW + 1_000 * MINUTE);
  connection.receive(pong);
  assert.ok(view().slots.every(({ status }) => status === "missing"));
  clock.set(NOW + 3 * SECOND);
  connection.receive(pong);
  // The jump looks like a long silence. Every candle is still there, and only the last one needs the history.
  assert.deepEqual(brief(view()), [...before.slice(0, 4), "60.2 60.3 60.2 60.3 2.0 3 venue ? ~"]);
  await clock.pass(2_500);
  assert.deepEqual(brief(view()), before);
  assert.deepEqual(requests.slice(2).map(({ req }) => req.startTime), [TEN]);
});

test("what was read while the clock ran ahead is not trusted after its correction", async () => {
  for (const minutes of [2, 1_000]) {
    const { clock, connection, view, requests } = await live();
    const before = brief(view());
    clock.set(NOW + minutes * MINUTE);
    connection.receive(pong);
    await clock.pass(2_500);
    assert.equal(view().covered?.toMs, NOW + minutes * MINUTE + 500);
    clock.set(NOW + 10 * SECOND);
    connection.receive(pong);
    assert.deepEqual([view().status, view().covered], ["catching-up", null]);
    assert.ok(brief(view()).every((slot) => slot.includes("?")), "the minute that still runs is not final");
    await clock.pass(2_500);
    assert.deepEqual([view().status, brief(view())], ["live", before]);
    assert.deepEqual(view().covered, { fromMs: SIX, toMs: NOW + 10_500 });
    assert.deepEqual(requests.at(-1)?.req, { coin: "SOL", interval: "1m", startTime: SIX, endTime: TEN + MINUTE - 1 });
  }
});

test("a time in the future is refused and named", async () => {
  // The venue may be two seconds ahead. Then its new minute shows before it starts here.
  const { clock, connection, view } = await live();
  const next = TEN + MINUTE;
  await idle({ clock, connection }, next - 2_000 - clock.nowMs());
  connection.receive(push(candle(next, flat, "1.0", 1)));
  assert.deepEqual([view().status, view().slots.at(-1)?.openMs, view().slots.length], ["live", next, 5]);
  assert.equal(brief(view())[3], "60.2 60.3 60.2 60.3 2.0 3 venue ~");
  for (const message of [push(candle(next, flat, "1.0", 1)), prints(trade(next, "60.0", "1.0"))]) {
    const early = await live();
    await idle(early, next - 2_001 - early.clock.nowMs());
    early.connection.receive(message);
    assert.equal(early.view().problem?.kind, "clock-skew");
    assert.equal(early.view().status, "catching-up");
    assert.equal(early.view().slots.at(-1)?.openMs, TEN);
  }
  const { clock: slow, view: skewed } = setup({ start: TEN - 3 * SECOND, replies: [{ body: history.slice(1) }] });
  await slow.pass(0);
  assert.equal(skewed().problem?.kind, "clock-skew");
});

test("a closed session does and calls nothing", async () => {
  const { clock, session, connection, view, changes, requests, signals } = await live({ replies: [holding(...history), holding(...history)], standing: "never" });
  connection.receive(push(7));
  await clock.pass(2_500);
  assert.equal(requests.length, 3);
  session.close();
  assert.deepEqual([signals[2]?.aborted, clock.waiting(), view().status], [true, 0, "closed"]);
  const calm = await live();
  await calm.clock.pass(5 * SECOND);
  calm.connection.receive(pong);
  calm.session.close();
  assert.deepEqual(calm.view().covered, { fromMs: SIX, toMs: NOW + 5_500 }, "what was known stays known");
  const before = changes();
  session.close();
  connection.receive(push(candle(TEN, ["60.2", "60.4", "60.2", "60.4"], "2.5", 4)));
  connection.lost();
  const late = session.connect(() => { assert.fail("sent after the end"); });
  late.receive(answer("candle"));
  late.receive(answer("trades"));
  await clock.pass(10 * MINUTE);
  assert.deepEqual([view().status, changes(), requests.length, clock.waiting()], ["closed", before, 3, 0]);
  assert.ok(view().slots.at(-1)?.covered === false);
});

test("the caller may close the session from inside its callback", async () => {
  const clock = fakeClock();
  let calls = 0;
  const session = createHyperliquidCandleHistory({
    coin: "SOL", interval: "1m", nowMs: clock.nowMs, schedule: clock.schedule, read: async () => { throw new Error("offline"); },
    changed: () => { calls += 1; session.close(); },
  });
  await clock.pass(10 * MINUTE);
  assert.deepEqual([calls, clock.waiting(), session.view().status], [2, 0, "closed"]);
});

test("each field of a message is read once, by position", async () => {
  const { connection, view } = await live();
  const seen: Record<string, number> = {};
  const counted = (value: object): object => new Proxy(value, {
    get(target, key, receiver) {
      if (typeof key === "string") seen[key] = (seen[key] ?? 0) + 1;
      return Reflect.get(target, key, receiver) as unknown;
    },
  });
  connection.receive(counted(push(counted(candle(TEN, ["60.2", "60.4", "60.2", "60.4"], "2.5", 4)))));
  assert.deepEqual(seen, { channel: 1, data: 1, t: 1, T: 1, s: 1, i: 1, o: 1, h: 1, l: 1, c: 1, v: 1, n: 1 });
  assert.equal(last(view()), "60.2 60.4 60.2 60.4 2.5 4 venue ~");
  // A list whose own iterator and map would hide its content.
  const trades = Object.assign([trade(TEN - 1, "60.4", "1.0"), 7], { map: () => [], [Symbol.iterator]: () => [][Symbol.iterator]() });
  connection.receive({ channel: "trades", data: trades });
  assert.equal(view().problem?.kind, "push-refused");
  connection.receive({ get channel(): string { throw new Error("no"); } });
  assert.equal(view().problem?.detail, "message");
});

test("options that make no sense are refused", () => {
  const good = { coin: "SOL", interval: "1m", read: async () => ({ body: [], receivedAtMs: 1 }), nowMs: () => NOW, schedule: () => () => undefined } as const;
  assert.equal(createHyperliquidCandleHistory(good).view().slots.length, 500);
  assert.equal(createHyperliquidCandleHistory({ ...good, bars: HYPERLIQUID_CANDLE_MAX_BARS }).view().slots.length, 5_000);
  for (const bad of [
    { read: undefined }, { changed: 1 }, { schedule: null }, { nowMs: 5 }, { nowMs: () => Number.NaN }, { nowMs: () => 1.5 }, { nowMs: () => 0 },
    { coin: "" }, { coin: "@1" }, { coin: "PURR/USDC" }, { coin: "xyz:XYZ100" }, { coin: "#10" }, { coin: ["SOL"] },
    { interval: "2m" }, { interval: "toString" }, { interval: ["1m"] }, { bars: 0 }, { bars: 5_001 }, { bars: 1.5 }, { bars: "5" },
    { maxSilenceMs: 0 }, { maxSilenceMs: Infinity }, { interval: "1M", bars: 5_000 },
  ]) assert.throws(() => createHyperliquidCandleHistory({ ...good, ...bad } as never), TypeError, JSON.stringify(bad));
  assert.throws(() => createHyperliquidCandleHistory(good).connect(undefined as never), TypeError);
});

test("every interval of the venue works", async () => {
  assert.deepEqual(Object.keys(HYPERLIQUID_CANDLE_INTERVALS), [
    "1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "8h", "12h", "1d", "3d", "1w", "1M",
  ]);
  assert.ok(Object.isFrozen(HYPERLIQUID_CANDLE_INTERVALS));
  for (const [interval, size] of Object.entries(HYPERLIQUID_CANDLE_INTERVALS)) {
    // Real candles of the public testnet began at these times.
    if (interval === "1w") assert.equal(new Date(NOW - NOW % size).getUTCDay(), 4);
    const open = NOW - NOW % size;
    const body = [candle(open, flat, "1.0", 1, { i: interval, T: open + size - 1 })];
    const { clock, view, requests } = setup({ interval: interval as "1m", replies: [{ body }] });
    await clock.pass(0);
    assert.deepEqual([view().problem, last(view())], [null, "60.0 60.0 60.0 60.0 1.0 1 venue ? ~"], interval);
    assert.deepEqual(requests[0]?.req, { coin: "SOL", interval, startTime: open - 4 * size, endTime: open + size - 1 });
  }
});

test("by default the session uses the timers and the clock of the platform", async () => {
  const requests: HyperliquidCandleRequest[] = [];
  await new Promise<void>((resolve) => {
    const session = createHyperliquidCandleHistory({
      coin: "SOL", interval: "1h", bars: 2,
      read: async (request) => { requests.push(request); return { body: [], receivedAtMs: Date.now() + 1_000 }; },
      changed: () => { assert.ok(session.view().covered !== null); resolve(); session.close(); },
    });
  });
  assert.equal(requests.length, 1);
  assert.ok(Math.abs(requests[0]!.req.endTime - Date.now()) <= 2 * 60 * MINUTE);
});

/** A made-up market with a history that lags, and with connections that break. */
function fakeVenue(seed: number, clock: ReturnType<typeof fakeClock>) {
  let state = BigInt(seed) + 77n;
  /** From 0 to below `below`. */
  const dice = (below: number): number => {
    state = (state * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) % 2n ** 64n;
    return Number(state / 2n ** 33n) % below;
  };
  interface Print { time: number; price: bigint; size: bigint; tid: number }
  const all: Print[] = [];
  const text = (units: bigint, places: number): string => {
    const digits = String(units).padStart(places + 1, "0");
    return digits.slice(0, -places) + "." + digits.slice(-places).replace(/0+$/, "").padEnd(1, "0");
  };
  const within = (openMs: number, untilMs: number): Print[] => all.filter(({ time }) => time >= openMs && time < openMs + MINUTE && time <= untilMs);
  /** What the venue would send for these trades. */
  const candleOf = (openMs: number, some: readonly Print[]) => {
    const prices = some.map(({ price }) => price), sorted = [...prices].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    return candle(openMs, [text(prices[0]!, 3), text(sorted.at(-1)!, 3), text(sorted[0]!, 3), text(prices.at(-1)!, 3)],
      text(some.reduce((sum, { size }) => sum + size, 0n), 5), some.length);
  };
  const printOf = ({ time, price, size, tid }: Print) => ({ ...trade(time, text(price, 3), text(size, 5)), tid });
  interface Wire { deliver: (message: unknown) => void; up: boolean; busyUntil: number }
  let wire: Wire | undefined;
  /** In order, as on a real connection. What is under way when it breaks never arrives. */
  const send = (to: Wire, message: unknown, delayMs: number): void => {
    to.busyUntil = Math.max(to.busyUntil, clock.nowMs() + delayMs);
    clock.schedule(() => { if (to.up) to.deliver(message); }, to.busyUntil - clock.nowMs());
  };
  let price = 60_000n;
  return {
    dice, all, within, candleOf,
    trade() {
      const count = 1 + (dice(12) === 0 ? 40 : dice(3)), time = clock.nowMs();
      const fresh = Array.from({ length: count }, (): Print => {
        price += BigInt(dice(41) - 20);
        return { time, price, size: BigInt(1 + dice(500_000)), tid: all.length + dice(1_000) * 1_000_000 };
      });
      all.push(...fresh);
      if (wire === undefined) return;
      send(wire, prints(...fresh.map(printOf)), 300 + dice(200));
      send(wire, push(candleOf(time - time % MINUTE, within(time - time % MINUTE, time))), dice(200));
      // The real venue was never seen to repeat itself, but it does not promise that either.
      if (dice(5) === 0) send(wire, prints(...fresh.map(printOf)), 0);
      if (dice(9) === 0) send(wire, dice(2) === 0 ? push(7) : { channel: "trades", data: null }, 0);
      // The same candle with another volume. It comes right after the true one, so it contradicts that.
      if (dice(9) === 0) {
        const same = candleOf(time - time % MINUTE, within(time - time % MINUTE, time));
        send(wire, push(same), 0);
        send(wire, push({ ...same, v: "9" + same.v }), 0);
      }
    },
    /** The history as it was up to 1.9 seconds ago. Between two trades, it has empty candles. */
    history({ req: { startTime, endTime } }: HyperliquidCandleRequest): unknown[] {
      const until = clock.nowMs() - dice(1_900), known = all.filter(({ time }) => time <= until);
      if (known.length === 0) return [];
      const from = Math.max(startTime, known[0]!.time - known[0]!.time % MINUTE), to = Math.min(endTime, known.at(-1)!.time), answered: unknown[] = [];
      for (let openMs = from; openMs <= to; openMs += MINUTE) {
        const some = within(openMs, until);
        answered.push(some.length === 0 ? quiet(openMs) : candleOf(openMs, some));
      }
      return answered;
    },
    open(deliver: (message: unknown) => void): (message: unknown) => void {
      const at: Wire = wire = { deliver, up: true, busyUntil: 0 };
      return (message) => {
        const { subscription } = message as HyperliquidCandleSubscription;
        send(at, { channel: "subscriptionResponse", data: message }, 200 + dice(300));
        if (subscription.type === "trades") send(at, prints(...all.slice(-30).map(printOf)), 0);
      };
    },
    ping() { if (wire !== undefined) send(wire, pong, 200); },
    cut() { if (wire !== undefined) wire.up = false; wire = undefined; },
  };
}

const unitsOf = (value: string): bigint => {
  const [digits = "", part = ""] = value.split(".");
  return BigInt(digits + part.padEnd(5, "0"));
};
const valuesOf = (slot: Extract<HyperliquidCandleSlot, { status: "observed" }>) =>
  [slot.open, slot.high, slot.low, slot.close, slot.volume].map(unitsOf);

test("through outages, lag and repeats, every number is exact and every claim is true", async () => {
  const tally = { live: 0, "catching-up": 0, stale: 0, disconnected: 0, failed: 0, closed: 0 }, readings = { venue: 0, trades: 0, "no-trades": 0, missing: 0 };
  let contradicted = 0;
  for (let seed = 1; seed <= 30; seed += 1) {
    const clock = fakeClock(), venue = fakeVenue(seed, clock), sentAt: number[] = [];
    const session = createHyperliquidCandleHistory({
      coin: "SOL", interval: "1m", bars: 12, nowMs: clock.nowMs, schedule: clock.schedule,
      read: async (request) => {
        sentAt.push(clock.nowMs());
        if (calm === 0 && venue.dice(4) === 0) throw new Error("offline");
        return { body: venue.history(request), receivedAtMs: clock.nowMs() };
      },
    });
    let connection: HyperliquidCandleConnection | undefined, calm = 0;
    const check = (where: string): HyperliquidCandleView => {
      const view = session.view();
      tally[view.status] += 1;
      if (view.problem?.detail === CONTRADICTION) contradicted += 1;
      for (const slot of view.slots) {
        const { openMs, status, bar, covered } = slot, name = where + ", " + new Date(openMs).toISOString();
        const truth = venue.within(openMs, Infinity), count = status === "observed" ? slot.trades : 0;
        readings[status === "observed" ? slot.source : status] += 1;
        if (status === "observed") {
          // Exactly the first trades of the interval, whatever arrived twice or in another order.
          assert.ok(count >= 1 && count <= truth.length, name);
          assert.deepEqual(valuesOf(slot), (({ o, h, l, c, v }) => [o, h, l, c, v].map(unitsOf))(venue.candleOf(openMs, truth.slice(0, count))), name);
        }
        if (status === "no-trades") assert.equal(truth.length, 0, name);
        if (bar === "closed" && covered) assert.equal(count, truth.length, name + " is final");
        if (view.covered !== null && openMs >= view.covered.fromMs) {
          const { toMs } = view.covered;
          assert.ok(count >= truth.filter(({ time }) => time < toMs).length, name + " lacks a covered trade");
        }
      }
      return view;
    };
    const connect = (): void => {
      const send = venue.open((message) => { connection?.receive(message); });
      connection = session.connect(send);
    };
    for (let step = 0; step < 150; step += 1) {
      // Twelve quiet minutes at the end, so that everything can recover.
      if (step === 110) { calm = 1; venue.cut(); connection?.lost(); connect(); }
      const event = venue.dice(calm === 1 ? 8 : 16);
      // In every third market, minutes pass between two trades.
      if (event < 6) { if (seed % 3 > 0 || event === 0) venue.trade(); }
      else if (event < 8) venue.ping();
      // A connection can die unnoticed, be reported lost, or be replaced before that.
      else if (event === 8) venue.cut();
      else if (event === 9) { venue.cut(); connection?.lost(); }
      else if (event < 13) { venue.cut(); connect(); }
      // One look soon after the event, and one before the next.
      for (const ms of [venue.dice(3_000), venue.dice(calm === 1 ? 27_000 : 42_000)]) {
        await clock.pass(ms);
        check("seed " + seed + ", step " + step);
      }
    }
    // The request limit can delay the last answers by a minute.
    venue.trade();
    for (let at = 0; at < 9; at += 1) {
      venue.ping();
      await clock.pass(10 * SECOND);
    }
    venue.ping();
    await clock.pass(SECOND);
    const view = check("seed " + seed + ", end");
    assert.equal(view.status, "live", "seed " + seed);
    // Every minute between two trades is known to be quiet. Only those after the last trade have no candle yet.
    const traded = view.slots.map(({ status }) => status === "observed").lastIndexOf(true);
    assert.ok(traded > 0 && view.slots.every(({ covered, status }, at) => covered && (status !== "missing" || at > traded)), "seed " + seed);
    for (const at of sentAt) assert.ok(sentAt.filter((other) => other >= at && other < at + MINUTE).length <= 10, "seed " + seed);
    session.close();
  }
  // The simulation reached every kind of view that it is meant to judge.
  assert.ok(tally.live > 500 && tally["catching-up"] > 100 && tally.stale > 20 && tally.disconnected > 100, JSON.stringify(tally));
  assert.ok(Object.values(readings).every((count) => count > 100), JSON.stringify(readings));
  assert.ok(contradicted > 100, "contradictions: " + contradicted);
});
