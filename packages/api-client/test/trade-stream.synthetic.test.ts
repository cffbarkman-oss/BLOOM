import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { startTradeStream, type TradeFeedStatus, type TradePage } from "../src/trade-stream.js";

// Synthetic trades, a fake clock and an in-process response body: no network and no real wait.
interface Trade { readonly id: string; readonly note?: string }

/** Runs every promise and stream step that is already possible. */
const settle = async (): Promise<void> => {
  for (let n = 0; n < 4; n += 1) await new Promise((done) => { setImmediate(done); });
};

/** Replaces the global timers, so an open timer is visible and time moves only by `advance`. */
function fakeClock(t: TestContext) {
  const timers = new Map<number, { at: number; run: () => void }>();
  let now = 0, last = 0;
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

class Link {
  #controller!: ReadableStreamDefaultController<Uint8Array>;
  readonly body = new ReadableStream<Uint8Array>({ start: (controller) => { this.#controller = controller; } });
  constructor(readonly lastEventId: string | undefined, readonly signal: AbortSignal) {
    // A fetch body fails with the signal's reason.
    signal.addEventListener("abort", () => { try { this.#controller.error(signal.reason); } catch { /* ended */ } });
  }
  queue(chunk: string | Uint8Array): void {
    this.#controller.enqueue(typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk);
  }
  async send(text: string): Promise<void> { this.queue(text); await settle(); }
  async end(): Promise<void> { this.#controller.close(); await settle(); }
  async drop(): Promise<void> { this.#controller.error(new Error("synthetic drop")); await settle(); }
}
interface Read {
  readonly cursor: string | undefined;
  readonly signal: AbortSignal;
  reply(page: TradePage<Trade>): Promise<void>;
  fail(): Promise<void>;
}

const hello = "event: hello\ndata: {}\n\n";
/** The hello of a server that continues from this id. */
const resumed = (id: string | number) => `event: hello\nid: ${id}\ndata: {}\n\n`;
const beat = (id: string | number) => `id: ${id}\n\n`;
const gap = "event: gap\ndata: {}\n\n";
const trade = (n: number, note?: string) =>
  `event: trade\nid: ${n}\ndata: ${JSON.stringify({ id: `t${n}`, ...(note === undefined ? {} : { note }) })}\n\n`;
/** Trades `from` down to `to`, newest first. */
const range = (from: number, to: number): Trade[] =>
  Array.from({ length: Math.max(0, from - to + 1) }, (_, n) => ({ id: `t${from - n}` }));
const names = (trades: readonly Trade[]) => trades.map(({ id }) => id);

interface Setup {
  random?: () => number;
  /** Answers a connection instead of the open stream. */
  answer?: (attempt: number) => Response | undefined;
  /** Answers page reads at once; otherwise a test replies by hand. */
  page?: (cursor: string | undefined) => TradePage<Trade>;
  onStatus?: (status: TradeFeedStatus) => void;
}
async function start(t: TestContext, setup: Setup = {}) {
  const clock = fakeClock(t);
  const links: Link[] = [], reads: Read[] = [], statuses: TradeFeedStatus[] = [], applied: string[][] = [];
  const log: string[] = [];
  const store = new Map<string, Trade>();
  const feed = startTradeStream<Trade>({
    connect(lastEventId, signal) {
      log.push("connect");
      const link = new Link(lastEventId, signal);
      links.push(link);
      return Promise.resolve(setup.answer?.(links.length)
        ?? new Response(link.body, { headers: { "content-type": "text/event-stream; charset=utf-8" } }));
    },
    page(cursor, signal) {
      log.push("page");
      return new Promise((resolve, reject) => {
        const read: Read = {
          cursor, signal,
          async reply(page) { resolve(page); await settle(); },
          async fail() { reject(new Error("synthetic read failure")); await settle(); },
        };
        reads.push(read);
        if (setup.page !== undefined) resolve(setup.page(cursor));
      });
    },
    read(data) {
      const value = JSON.parse(data) as Trade;
      if (typeof value.id !== "string") throw new TypeError("not a trade");
      return value;
    },
    holds: (id) => store.has(id),
    apply(trades) {
      log.push(`apply ${names(trades).join(",")}`);
      applied.push(names(trades));
      for (const one of trades) store.set(one.id, one);
    },
    status(status) { log.push(status.kind); statuses.push(status); setup.onStatus?.(status); },
    random: setup.random ?? (() => 0),
    nowMs: clock.now,
  });
  t.after(() => { feed.stop(); });
  await settle();
  return { clock, links, reads, statuses, applied, log, store, feed,
    link: () => links.at(-1)!, last: () => statuses.at(-1), kinds: () => statuses.map(({ kind }) => kind) };
}
/** A live feed that loaded trades up to `newest`. */
async function live(t: TestContext, newest: number, setup: Setup = {}) {
  const feed = await start(t, setup);
  await feed.link().send(hello + beat(newest));
  await feed.clock.advance(0);
  if (setup.page === undefined) {
    await feed.reads[0]!.reply({ items: range(newest, Math.max(1, newest - 99)), nextCursor: "older" });
  }
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
  assert.equal(feed.reads.length, 1);
  return feed;
}
/** Serves a newest-first history in pages; `newest` moves as trades happen. */
function history(newest: number, size: number) {
  const at = { newest };
  const page = (cursor: string | undefined): TradePage<Trade> => {
    const from = cursor === undefined ? at.newest : Number(cursor), to = Math.max(1, from - size + 1);
    return { items: range(from, to), ...(to > 1 ? { nextCursor: String(to - 1) } : {}) };
  };
  return { at, page };
}

test("the stream opens before the first page read, which then runs without delay", async (t) => {
  const feed = await start(t, { random: () => 0.5 });
  await feed.clock.advance(10_000);
  assert.deepEqual(feed.log, ["connecting", "connect"]);
  assert.equal(feed.links[0]!.lastEventId, undefined);
  await feed.link().send(hello);
  await feed.clock.advance(0);
  assert.equal(feed.reads.length, 1);
  assert.equal(feed.reads[0]!.cursor, undefined);
  await feed.reads[0]!.reply({ items: range(3, 1) });
  assert.deepEqual([...new Set(feed.log)], ["connecting", "connect", "catching-up", "page", "apply t3,t2,t1", "live"]);
});

test("no polling: ten minutes of heartbeats and 1,000 trades cause one page read", async (t) => {
  const feed = await live(t, 100, { random: () => 0.5 });
  let newest = 100;
  for (let second = 0; second < 600; second += 5) {
    await feed.clock.advance(5_000);
    await feed.link().send(beat(newest));
    for (let n = 0; n < 9 && newest < 1_100; n += 1) { newest += 1; feed.link().queue(trade(newest)); }
    await settle();
  }
  assert.equal(newest, 1_100);
  assert.equal(feed.reads.length, 1);
  assert.equal(feed.links.length, 1);
  assert.equal(feed.store.size, 1_100);
  assert.equal(feed.kinds().at(-1), "live");
  assert.equal(feed.kinds().filter((kind) => kind === "connecting" || kind === "waiting").length, 1);
});

test("each chunk is applied before the next one is read", async (t) => {
  const feed = await live(t, 100);
  const text = trade(103);
  feed.link().queue(trade(101) + trade(102));
  feed.link().queue(text.slice(0, 20));
  feed.link().queue(text.slice(20) + trade(104));
  await settle();
  assert.deepEqual(feed.applied.slice(1), [["t101", "t102"], ["t103", "t104"]]);
});

test("a multi-byte character split across chunks survives", async (t) => {
  const feed = await live(t, 100);
  const bytes = new TextEncoder().encode(trade(101, "\u{1f415} €"));
  for (let n = 0; n < bytes.length; n += 1) feed.link().queue(bytes.subarray(n, n + 1));
  await settle();
  assert.deepEqual(feed.store.get("t101"), { id: "t101", note: "\u{1f415} €" });
});

test("a catch-up pages past trades that arrived after the gap", async (t) => {
  const { at, page } = history(100, 200);
  const feed = await live(t, 100, { page, random: () => 0.5 });
  at.newest = 600;
  await feed.link().send(gap);
  for (let n = 601; n <= 605; n += 1) await feed.link().send(trade(n));
  at.newest = 605;
  await feed.clock.advance(4_999);
  assert.equal(feed.reads.length, 1);
  assert.deepEqual(feed.last(), { kind: "catching-up" });
  await feed.clock.advance(1);
  assert.deepEqual(feed.reads.slice(1).map(({ cursor }) => cursor), [undefined, "405", "205"]);
  assert.deepEqual(names(range(605, 1)).filter((id) => !feed.store.has(id)), []);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("a catch-up stops at the first page with a row from before the gap", async (t) => {
  const { at, page } = history(100, 50);
  const feed = await live(t, 100, { page });
  at.newest = 120;
  await feed.link().send(gap);
  await feed.clock.advance(0);
  assert.equal(feed.reads.length, 2);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("no join within three pages reports incomplete, and it stays", async (t) => {
  const { at, page } = history(100, 100);
  const feed = await live(t, 100, { page });
  at.newest = 1_000;
  await feed.link().send(gap);
  await feed.clock.advance(0);
  assert.equal(feed.reads.length, 1 + 3);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: true });
  at.newest = 1_010;
  await feed.link().send(gap);
  await feed.clock.advance(0);
  assert.equal(feed.reads.length, 1 + 3 + 1);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: true });
  await feed.link().drop();
  await feed.clock.advance(5_000);
  await feed.link().send(resumed(100));
  assert.deepEqual(feed.last(), { kind: "live", incomplete: true });
});

test("the end of the history closes a gap without a join", async (t) => {
  const { at, page } = history(0, 100);
  const feed = await live(t, 0, { page });
  at.newest = 150;
  await feed.link().send(gap);
  await feed.clock.advance(0);
  assert.equal(feed.reads.length, 3);
  assert.equal(feed.store.size, 150);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("live trades during the catch-up delay are applied at once", async (t) => {
  const feed = await live(t, 100, { random: () => 0.5 });
  await feed.link().send(gap);
  await feed.link().send(trade(111));
  assert.deepEqual(feed.applied.at(-1), ["t111"]);
  assert.equal(feed.reads.length, 1);
  assert.deepEqual(feed.last(), { kind: "catching-up" });
});

test("a trade that arrives during a page read is applied after the page", async (t) => {
  const feed = await start(t);
  await feed.link().send(hello);
  await feed.clock.advance(0);
  await feed.link().send(trade(5, "newer"));
  assert.deepEqual(feed.applied, []);
  await feed.reads[0]!.reply({ items: range(5, 1) });
  assert.deepEqual(feed.applied, [["t5", "t4", "t3", "t2", "t1"], ["t5"]]);
  assert.equal(feed.store.get("t5")?.note, "newer");
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("a failed, stale or rate limited read stays owed and keeps live trades", async (t) => {
  const feed = await live(t, 100);
  await feed.link().send(gap);
  await feed.clock.advance(0);
  await feed.link().send(trade(105));
  await feed.reads[1]!.fail();
  assert.deepEqual(feed.applied.at(-1), ["t105"]);
  assert.deepEqual(feed.last(), { kind: "catching-up" });
  await feed.clock.advance(0);
  await feed.reads[2]!.reply({ items: range(200, 180), stale: true });
  assert.equal(feed.store.has("t200"), false);
  await feed.clock.advance(0);
  await feed.reads[3]!.reply({ retryAfterSeconds: 7 });
  await feed.link().send(beat(105));
  await feed.clock.advance(6_999);
  assert.equal(feed.reads.length, 4);
  assert.deepEqual(feed.last(), { kind: "catching-up" });
  await feed.clock.advance(1);
  await feed.reads[4]!.reply({ items: range(105, 100), nextCursor: "older" });
  assert.equal(feed.reads.length, 5);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("a rate limit on a later page applies nothing and starts the catch-up again", async (t) => {
  const feed = await live(t, 100);
  await feed.link().send(gap);
  await feed.clock.advance(0);
  await feed.reads[1]!.reply({ items: range(200, 151), nextCursor: "150" });
  await feed.reads[2]!.reply({ retryAfterSeconds: 1 });
  assert.equal(feed.store.has("t200"), false);
  await feed.clock.advance(1_000);
  assert.equal(feed.reads[3]!.cursor, undefined);
  await feed.reads[3]!.reply({ items: range(200, 101), nextCursor: "100" });
  await feed.reads[4]!.reply({ items: range(100, 51), nextCursor: "50" });
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("a catch-up that was waiting when the stream dropped runs after the reconnect", async (t) => {
  const feed = await live(t, 100, { random: () => 0.5 });
  await feed.link().send(gap);
  await feed.link().drop();
  await feed.clock.advance(5_000);
  assert.equal(feed.reads.length, 1);
  assert.equal(feed.links.length, 2);
  assert.equal(feed.link().lastEventId, "100");
  await feed.link().send(resumed(100));
  assert.deepEqual(feed.last(), { kind: "catching-up" });
  await feed.clock.advance(5_000);
  assert.equal(feed.reads.length, 2);
  await feed.reads[1]!.reply({ items: range(110, 100), nextCursor: "older" });
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("a page read that outlives its connection counts, and the resumed stream waits", async (t) => {
  const feed = await start(t);
  await feed.link().send(hello + beat(100));
  await feed.clock.advance(0);
  await feed.link().drop();
  await feed.clock.advance(5_000);
  await feed.link().send(resumed(100) + trade(101));
  assert.deepEqual(feed.last(), { kind: "catching-up" });
  await feed.reads[0]!.reply({ items: range(100, 1) });
  assert.equal(feed.reads.length, 1);
  assert.equal(feed.store.size, 101);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("ten gaps during one read cause one more read", async (t) => {
  const feed = await live(t, 100);
  await feed.link().send(gap);
  await feed.clock.advance(0);
  for (let n = 0; n < 10; n += 1) await feed.link().send(n % 2 === 0 ? gap : "event: resync\ndata: {}\n\n");
  assert.equal(feed.reads.length, 2);
  await feed.reads[1]!.reply({ items: range(110, 90), nextCursor: "older" });
  assert.deepEqual(feed.last(), { kind: "catching-up" });
  await feed.clock.advance(0);
  assert.equal(feed.reads.length, 3);
  await feed.reads[2]!.reply({ items: range(112, 92), nextCursor: "older" });
  await feed.clock.advance(1_000);
  assert.equal(feed.reads.length, 3);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("resuming with a valid id reads no page and applies the replay before live", async (t) => {
  const feed = await live(t, 100);
  await feed.link().send(trade(101));
  await feed.link().drop();
  assert.deepEqual(feed.last(), { kind: "waiting", retryInMs: 0 });
  await feed.clock.advance(0);
  assert.equal(feed.link().lastEventId, "101");
  const from = feed.log.length;
  await feed.link().send(resumed(101) + trade(102));
  await feed.clock.advance(10_000);
  assert.deepEqual(feed.log.slice(from), ["apply t102", "live"]);
  assert.equal(feed.reads.length, 1);
});

test("a heartbeat moves the resume id and an empty id clears it again", async (t) => {
  const feed = await live(t, 100);
  await feed.link().send(beat(140));
  await feed.link().drop();
  await feed.clock.advance(0);
  assert.equal(feed.link().lastEventId, "140");
  await feed.link().send(resumed(140) + "id:\n\n");
  await feed.link().drop();
  await feed.clock.advance(0);
  assert.equal(feed.link().lastEventId, undefined);
  await feed.link().send(hello);
  await feed.clock.advance(0);
  assert.equal(feed.reads.length, 2, "a fresh start owes a page");
});

/** Hellos that do not say that the stream continues from trade 100, while the newest trade is 130. */
const elsewhere: Record<string, string> = {
  "no id": hello,
  "no id, then the newest id": hello + beat(130),
  "no id, then a new trade": hello + trade(130),
  "the newest id": resumed(130),
  "an older id": resumed(99),
  "an id that only starts the same": resumed(1_000),
  "an id that is only numerically equal": resumed("0100"),
  "an empty id": resumed(""),
};

test("a resumed stream that starts elsewhere brings the missed trades with one catch-up", async (t) => {
  for (const [name, greeting] of Object.entries(elsewhere)) {
    await t.test(name, async (inner) => {
      const { at, page } = history(100, 50);
      const feed = await live(inner, 100, { page });
      await feed.link().drop();
      at.newest = 130;                                // t101 to t130 happen while disconnected
      await feed.clock.advance(0);
      assert.equal(feed.link().lastEventId, "100", "the client did send it");
      const from = feed.log.length;
      await feed.link().send(greeting);
      assert.deepEqual(feed.last(), { kind: "catching-up" });
      assert.equal(feed.log.slice(from).includes("live"), false, "never live before the catch-up");
      await feed.clock.advance(0);
      assert.deepEqual(names(range(130, 51)).filter((id) => !feed.store.has(id)), []);
      assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
      await feed.clock.advance(10_000);
      assert.equal(feed.reads.length, 2, "the first load and one catch-up");
    });
  }
});

test("an unconfirmed resume waits the jittered delay, and one behind three pages says incomplete", async (t) => {
  const { at, page } = history(100, 100);
  const feed = await live(t, 100, { page, random: () => 0.5 });
  await feed.link().drop();
  at.newest = 1_000;
  await feed.clock.advance(5_000);
  await feed.link().send(hello + beat(1_000));
  await feed.clock.advance(4_999);
  assert.equal(feed.reads.length, 1, "a server restart must not make every client read at once");
  await feed.clock.advance(1);
  assert.equal(feed.reads.length, 1 + 3);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: true });
});

test("a confirmed resume causes no catch-up, reconnect after reconnect", async (t) => {
  const feed = await live(t, 100);
  for (let n = 101; n <= 120; n += 1) {
    await feed.link().drop();
    await feed.clock.advance(0);
    assert.equal(feed.link().lastEventId, String(n - 1));
    const from = feed.log.length;
    await feed.link().send(resumed(n - 1) + trade(n));
    await feed.clock.advance(10_000);
    assert.deepEqual(feed.log.slice(from), [`apply t${n}`, "live"]);
  }
  assert.equal(feed.reads.length, 1);
});

test("an opaque id confirms a resume only if it comes back exactly as sent", async (t) => {
  for (const [back, reads] of [["hub:7/caf\u00e9", 1], ["HUB:7/caf\u00e9", 2], ["hub:7/cafe\u0301", 2]] as const) {
    await t.test(JSON.stringify(back), async (inner) => {
      const { page } = history(100, 50);
      const feed = await live(inner, 100, { page });
      await feed.link().send(beat("hub:7/caf\u00e9"));
      await feed.link().drop();
      await feed.clock.advance(0);
      assert.equal(feed.link().lastEventId, "hub:7/caf\u00e9");
      await feed.link().send(resumed(back));
      await feed.clock.advance(10_000);
      assert.equal(feed.reads.length, reads);
      assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
    });
  }
});

test("an unconfirmed resume adds no second catch-up to one that is owed or announced", async (t) => {
  const owed: Record<string, (feed: Awaited<ReturnType<typeof start>>) => Promise<void>> = {
    "a gap was still waiting when the stream dropped": async (feed) => {
      await feed.link().send(gap);
      await feed.link().drop();
      await feed.clock.advance(5_000);
      await feed.link().send(hello);
    },
    "a resync follows the hello": async (feed) => {
      await feed.link().drop();
      await feed.clock.advance(5_000);
      await feed.link().send(hello + "event: resync\nid: 110\ndata: {}\n\n");
    },
  };
  for (const [name, reach] of Object.entries(owed)) {
    await t.test(name, async (inner) => {
      const { at, page } = history(100, 50);
      const feed = await live(inner, 100, { page, random: () => 0.5 });
      at.newest = 110;
      await reach(feed);
      assert.deepEqual(feed.last(), { kind: "catching-up" });
      await feed.clock.advance(5_000);
      await feed.link().send(beat(110));
      await feed.clock.advance(10_000);
      assert.equal(feed.reads.length, 2);
      assert.equal(feed.store.has("t101"), true);
      assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
    });
  }
});

test("an unconfirmed resume during a page read owes one more read", async (t) => {
  const feed = await start(t);
  await feed.link().send(hello + beat(100));
  await feed.clock.advance(0);
  await feed.link().drop();
  await feed.clock.advance(0);
  assert.equal(feed.link().lastEventId, "100");
  await feed.link().send(hello + beat(130));
  // This page was requested before the reconnect. It cannot prove t101 to t130.
  await feed.reads[0]!.reply({ items: range(100, 51), nextCursor: "50" });
  assert.deepEqual(feed.last(), { kind: "catching-up" });
  await feed.clock.advance(0);
  await feed.reads[1]!.reply({ items: range(130, 81), nextCursor: "80" });
  await feed.clock.advance(10_000);
  assert.equal(feed.reads.length, 2);
  assert.deepEqual(names(range(130, 51)).filter((id) => !feed.store.has(id)), []);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("a catch-up owed by an unconfirmed resume survives the next drop", async (t) => {
  const { at, page } = history(100, 50);
  const feed = await live(t, 100, { page, random: () => 0.5 });
  await feed.link().drop();
  at.newest = 130;
  await feed.clock.advance(5_000);
  await feed.link().send(hello + beat(130));
  await feed.link().drop();                           // before the catch-up read anything
  await feed.clock.advance(5_000);
  assert.equal(feed.link().lastEventId, "130");
  assert.equal(feed.reads.length, 1);
  await feed.link().send(resumed(130));               // proves nothing about t101 to t130
  assert.deepEqual(feed.last(), { kind: "catching-up" });
  await feed.clock.advance(5_000);
  assert.equal(feed.reads.length, 2);
  assert.deepEqual(names(range(130, 51)).filter((id) => !feed.store.has(id)), []);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("an unconfirmed resume below the first page does not hide the hole there", async (t) => {
  const { at, page } = history(1_001, 100);
  const feed = await start(t, { page });
  await feed.link().send(hello + trade(1_001));
  at.newest = 1_500;                                  // the page runs ahead of the slow stream
  await feed.clock.advance(0);
  await feed.link().drop();
  await feed.clock.advance(0);
  assert.equal(feed.link().lastEventId, "1001");
  await feed.link().send(resumed(1_500));
  await feed.clock.advance(0);
  assert.equal(feed.reads.length, 1 + 3);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: true });
});

test("an empty id clears the position until the next id, wherever it arrives", async (t) => {
  const clears: Record<string, readonly [text: string, reads: number]> = {
    "in a heartbeat after a confirmed hello": [resumed(100) + "id:\n\n", 1],
    "in a trade after a confirmed hello": [resumed(100) + 'event: trade\nid:\ndata: {"id":"t101"}\n\n', 1],
    "in the hello itself": [resumed(""), 2],
  };
  for (const [name, [text, reads]] of Object.entries(clears)) {
    await t.test(name, async (inner) => {
      const { at, page } = history(100, 50);
      const feed = await live(inner, 100, { page });
      at.newest = 101;
      await feed.link().drop();
      await feed.clock.advance(0);
      await feed.link().send(text);
      await feed.clock.advance(10_000);
      assert.equal(feed.reads.length, reads);
      await feed.link().drop();
      await feed.clock.advance(0);
      assert.equal(feed.link().lastEventId, undefined, "no id is sent, not an empty one");
      // The next connection starts fresh: one page is owed, and the first id sets the position.
      await feed.link().send(hello + beat(101));
      await feed.clock.advance(10_000);
      assert.equal(feed.reads.length, reads + 1);
      assert.equal(feed.store.has("t101"), true);
      await feed.link().drop();
      await feed.clock.advance(0);
      assert.equal(feed.link().lastEventId, "101");
      await feed.link().send(resumed(101));
      await feed.clock.advance(10_000);
      assert.equal(feed.reads.length, reads + 1);
      assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
    });
  }
});

test("an unreadable trade causes one catch-up and is never replayed", async (t) => {
  for (const data of ["{", "{}", "null"]) {
    await t.test(data, async (inner) => {
      const feed = await live(inner, 100);
      await feed.link().send(trade(101) + `event: trade\nid: 102\ndata: ${data}\n\n` + trade(103));
      assert.deepEqual(feed.applied.slice(1), [["t101"], ["t103"]]);
      await feed.clock.advance(0);
      assert.equal(feed.reads.length, 2);
      // Only t101 and older prove anything, because t103 came after the unreadable one.
      await feed.reads[1]!.reply({ items: range(103, 103), nextCursor: "102" });
      await feed.reads[2]!.reply({ items: range(102, 101), nextCursor: "100" });
      assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
      await feed.link().drop();
      await feed.clock.advance(0);
      assert.equal(feed.link().lastEventId, "103");
      assert.equal(feed.reads.length, 3);
    });
  }
});

test("an oversized frame reconnects without an id and causes one catch-up", async (t) => {
  for (const end of ["", "\n\n"]) {
    await t.test(end === "" ? "unfinished" : "finished", async (inner) => {
      const feed = await live(inner, 100);
      await feed.link().send(trade(101) + "event: trade\nid: 102\ndata: " + "x".repeat(70_000) + end);
      assert.equal(feed.links[0]!.signal.aborted, true);
      assert.equal(feed.store.has("t101"), true);
      assert.equal(feed.last()?.kind, "waiting");
      await feed.clock.advance(0);
      assert.equal(feed.links.length, 2);
      assert.equal(feed.link().lastEventId, undefined);
      await feed.link().send(hello + beat(102));
      await feed.clock.advance(0);
      assert.equal(feed.reads.length, 2);
      await feed.reads[1]!.reply({ items: range(102, 100), nextCursor: "99" });
      assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
    });
  }
});

test("a gap right behind the hello never shows as live", async (t) => {
  const feed = await live(t, 100, { random: () => 0.5 });
  await feed.link().drop();
  await feed.clock.advance(5_000);
  const from = feed.log.length;
  await feed.link().send(resumed(100) + "event: resync\ndata: {}\n\n");
  assert.deepEqual([...new Set(feed.log.slice(from))], ["catching-up"]);
});

test("a gap before the first page loads is not hidden by that page", async (t) => {
  const { at, page } = history(200, 50);
  let failing = true;
  const feed = await start(t, { page: (cursor) => failing ? { retryAfterSeconds: 1 } : page(cursor) });
  await feed.link().send(hello);
  await feed.clock.advance(0);
  for (let n = 201; n <= 205; n += 1) await feed.link().send(trade(n));
  at.newest = 1_000;
  await feed.link().send(gap);
  failing = false;
  await feed.clock.advance(1_000);
  assert.deepEqual(feed.reads.slice(1).map(({ cursor }) => cursor), [undefined, "950", "900"]);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: true });
});

test("a gap before the first page joins the live trades that came before it", async (t) => {
  const { at, page } = history(200, 50);
  let failing = true;
  const feed = await start(t, { page: (cursor) => failing ? { retryAfterSeconds: 1 } : page(cursor) });
  await feed.link().send(hello);
  await feed.clock.advance(0);
  await feed.link().send(trade(201));
  at.newest = 260;
  await feed.link().send(gap);
  await feed.link().send(trade(261));
  at.newest = 261;
  failing = false;
  await feed.clock.advance(1_000);
  assert.equal(feed.reads.length, 3);
  assert.deepEqual(names(range(261, 201)).filter((id) => !feed.store.has(id)), []);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("a page from after a break in the first load does not hide the hole below it", async (t) => {
  const breaks: Record<string, (feed: Awaited<ReturnType<typeof start>>) => Promise<void>> = {
    gap: (feed) => feed.link().send(gap),
    "drop and resync": async (feed) => {
      await feed.link().drop();
      await feed.clock.advance(0);
      await feed.link().send(resumed(feed.link().lastEventId!) + "event: resync\ndata: {}\n\n");
    },
  };
  for (const [name, interrupt] of Object.entries(breaks)) {
    for (const early of [true, false]) {
      for (const [below, incomplete] of [[150, false], [40, true]] as const) {
        const title = `${name}, live trade ${early ? "before" : "during"} the read, incomplete ${incomplete}`;
        await t.test(title, async (inner) => {
          const feed = await start(inner);
          await feed.link().send(hello);
          if (early) await feed.link().send(trade(below));
          await feed.clock.advance(0);
          if (!early) await feed.link().send(trade(below));
          await interrupt(feed);
          await feed.reads[0]!.reply({ items: range(300, 251), nextCursor: "250" });
          assert.deepEqual(feed.last(), { kind: "catching-up" });
          assert.deepEqual([...feed.store.keys()], [`t${below}`]);
          await feed.clock.advance(0);
          await feed.reads[1]!.reply({ items: range(300, 251), nextCursor: "250" });
          await feed.reads[2]!.reply({ items: range(250, 201), nextCursor: "200" });
          await feed.reads[3]!.reply({ items: range(200, 150), nextCursor: "149" });
          assert.equal(feed.reads.length, 4);
          assert.deepEqual(feed.last(), { kind: "live", incomplete });
        });
      }
    }
  }
});

test("a first page that finishes while disconnected is read again if live trades came before it", async (t) => {
  const feed = await start(t);
  await feed.link().send(hello + trade(42));
  await feed.clock.advance(0);
  await feed.link().drop();
  await feed.reads[0]!.reply({ items: range(300, 251), nextCursor: "250" });
  assert.deepEqual([...feed.store.keys()], ["t42"]);
  await feed.clock.advance(0);
  assert.equal(feed.link().lastEventId, "42");
  await feed.link().send(resumed(42) + trade(43));
  await feed.clock.advance(0);
  assert.equal(feed.reads.length, 2);
  await feed.reads[1]!.reply({ items: range(43, 1) });
  assert.equal(feed.store.size, 43);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("a gap before a slow stream reaches the first page does not hide the hole below it", async (t) => {
  const { at, page } = history(1_001, 100);
  const feed = await start(t, { page });
  await feed.link().send(hello + trade(1_001));
  at.newest = 1_200;
  await feed.clock.advance(0);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
  assert.equal(feed.store.has("t1100"), false, "the stream still has to bring it");
  at.newest = 1_201;
  await feed.link().send(trade(1_002) + `event: gap\nid: 1200\ndata: {}\n\n` + trade(1_201));
  await feed.clock.advance(0);
  assert.deepEqual(feed.reads.slice(1).map(({ cursor }) => cursor), [undefined, "1101"]);
  assert.deepEqual(names(range(1_201, 1_001)).filter((id) => !feed.store.has(id)), []);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("a resync before a slow stream reaches the first page does not hide the hole either", async (t) => {
  const { at, page } = history(1_001, 100);
  const feed = await start(t, { page });
  await feed.link().send(hello + trade(1_001));
  at.newest = 1_500;
  await feed.clock.advance(0);
  await feed.link().drop();
  await feed.clock.advance(0);
  assert.equal(feed.link().lastEventId, "1001");
  await feed.link().send(resumed(1_001) + `event: resync\nid: 1500\ndata: {}\n\n`);
  await feed.clock.advance(0);
  assert.equal(feed.reads.length, 1 + 3);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: true });
});

test("two gaps below the first page do not hide the hole between them", async (t) => {
  const { at, page } = history(1_200, 100);
  const feed = await start(t, { page });
  await feed.link().send(hello);
  await feed.clock.advance(0);
  // Nothing was streamed yet, so the first gap may join the first page itself.
  await feed.link().send(`event: gap\nid: 1050\ndata: {}\n\n`);
  await feed.clock.advance(0);
  assert.equal(feed.reads.length, 2);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
  at.newest = 1_201;
  await feed.link().send(trade(1_051) + `event: gap\nid: 1200\ndata: {}\n\n` + trade(1_201));
  await feed.clock.advance(0);
  assert.deepEqual(names(range(1_201, 1_051)).filter((id) => !feed.store.has(id)), []);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("a gap joins the first page when no live trade can be below it", async (t) => {
  const during = await start(t);
  await during.link().send(hello);
  await during.clock.advance(0);
  await during.link().send(gap);
  await during.reads[0]!.reply({ items: range(500, 401), nextCursor: "400" });
  await during.clock.advance(0);
  await during.reads[1]!.reply({ items: range(510, 411), nextCursor: "410" });
  assert.equal(during.reads.length, 2);
  assert.deepEqual(during.last(), { kind: "live", incomplete: false });
});

test("a gap joins the first page after the stream reached it", async (t) => {
  const { at, page } = history(100, 50);
  const feed = await start(t, { page });
  await feed.link().send(hello + trade(49));
  await feed.clock.advance(0);
  await feed.link().send(trade(50) + trade(51));
  at.newest = 110;
  await feed.link().send(gap);
  await feed.clock.advance(0);
  assert.equal(feed.reads.length, 2);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("more live trades than the hold limit are dropped once and read again", async (t) => {
  const feed = await live(t, 100);
  await feed.link().send(gap);
  await feed.clock.advance(0);
  for (let n = 111; n <= 2_110; n += 1) feed.link().queue(trade(n));
  await settle();
  await feed.link().send(trade(2_111));
  await feed.link().send(trade(2_112));
  await feed.reads[1]!.reply({ items: range(110, 90), nextCursor: "older" });
  assert.deepEqual(feed.applied.at(-1), ["t2112"], "only what came after the overflow");
  assert.deepEqual(feed.last(), { kind: "catching-up" });
  await feed.clock.advance(0);
  await feed.reads[2]!.reply({ items: range(2_112, 1_000), nextCursor: "999" });
  await feed.reads[3]!.reply({ items: range(999, 100), nextCursor: "99" });
  assert.equal(feed.reads.length, 4);
  assert.equal(feed.store.size, 2_112);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("exactly the hold limit is kept without another read", async (t) => {
  const feed = await start(t);
  await feed.link().send(hello);
  await feed.clock.advance(0);
  for (let n = 101; n <= 2_100; n += 1) feed.link().queue(trade(n));
  await settle();
  await feed.reads[0]!.reply({ items: range(100, 1) });
  assert.equal(feed.store.size, 2_100);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("a planned bye keeps the failure count, and an early drop raises it", async (t) => {
  const waits = async (inner: TestContext, before: string, healthyMs = 0): Promise<number[]> => {
    const feed = await live(inner, 100, { random: () => 0.999_999 });
    const got: number[] = [];
    for (let n = 0; n < 4; n += 1) {
      for (let ms = 0; ms < healthyMs; ms += 10_000) {
        await feed.clock.advance(10_000);
        await feed.link().send(beat(100));
      }
      await feed.link().send(before);
      await feed.link().end();
      const status = feed.last();
      assert.equal(status?.kind, "waiting");
      got.push(status?.kind === "waiting" ? status.retryInMs : -1);
      await feed.clock.advance(got[n]!);
      await feed.link().send(resumed(100));
    }
    return got;
  };
  await t.test("bye", async (inner) => {
    assert.deepEqual(await waits(inner, "retry: 0\nevent: bye\ndata: {}\n\n"), [5_000, 5_000, 5_000, 5_000]);
  });
  await t.test("drop", async (inner) => { assert.deepEqual(await waits(inner, ""), [2_000, 4_000, 8_000, 16_000]); });
  await t.test("drop after a healthy stream", async (inner) => {
    assert.deepEqual(await waits(inner, "retry: 3000\n\n", 30_000), [4_000, 4_000, 4_000, 4_000]);
  });
});

test("fifteen seconds of silence reconnects, and any byte restarts that time", async (t) => {
  const feed = await live(t, 100);
  await feed.clock.advance(14_999);
  await feed.link().send(": still here\n");
  await feed.clock.advance(14_999);
  assert.equal(feed.links.length, 1);
  await feed.clock.advance(1);
  assert.equal(feed.links[0]!.signal.aborted, true);
  assert.equal(feed.links.length, 2);
  assert.equal(feed.link().lastEventId, "100");
});

test("a body that ignores the abort signal is dropped and stopped", async (t) => {
  const bodies: ReadableStreamDefaultController<Uint8Array>[] = [];
  const deaf = () => new Response(
    new ReadableStream<Uint8Array>({ start: (controller) => { bodies.push(controller); } }),
    { headers: { "content-type": "text/event-stream" } });
  const feed = await start(t, { answer: deaf });
  await feed.clock.advance(15_000);
  assert.equal(feed.links.length, 2);
  assert.throws(() => { bodies[0]!.enqueue(new Uint8Array(1)); }, TypeError, "the first body was cancelled");
  bodies[1]!.enqueue(new TextEncoder().encode(hello));
  await settle();
  assert.equal(feed.last()?.kind, "catching-up");
  feed.feed.stop();
  await settle();
  assert.throws(() => { bodies[1]!.enqueue(new Uint8Array(1)); }, TypeError, "the second body was cancelled");
  assert.equal(feed.last()?.kind, "stopped");
});

test("a connection that never says anything is dropped after fifteen seconds", async (t) => {
  const feed = await start(t);
  await feed.clock.advance(14_999);
  assert.equal(feed.links.length, 1);
  await feed.clock.advance(1);
  assert.equal(feed.links.length, 2);
  assert.equal(feed.reads.length, 0);
});

test("a 429 or 503 waits at least Retry-After, and a bad value is ignored", async (t) => {
  const cases: [number, string | undefined, number][] = [
    [429, "20", 20_000], [503, "3", 3_000], [500, undefined, 0], [429, "soon", 0], [429, "-5", 0],
  ];
  for (const [status, after, retryInMs] of cases) {
    await t.test(`${status} ${String(after)}`, async (inner) => {
      const feed = await start(inner, { answer: (n) => n > 1 ? undefined
        : new Response("no", { status, headers: after === undefined ? {} : { "retry-after": after } }) });
      assert.deepEqual(feed.last(), { kind: "waiting", retryInMs });
      if (retryInMs > 0) {
        await feed.clock.advance(retryInMs - 1);
        assert.equal(feed.links.length, 1);
      }
      await feed.clock.advance(1);
      assert.equal(feed.links.length, 2);
    });
  }
});

test("401, 403, 404 and 501 are final and nothing polls instead", async (t) => {
  for (const status of [401, 403, 404, 501]) {
    await t.test(String(status), async (inner) => {
      const feed = await start(inner, { answer: () => new Response("no", { status }) });
      await feed.clock.advance(3_600_000);
      assert.deepEqual(feed.statuses, [{ kind: "connecting" }, { kind: "refused", status }]);
      assert.equal(feed.links.length, 1);
      assert.equal(feed.reads.length, 0);
      assert.equal(feed.clock.timers.size, 0);
    });
  }
});

test("a success without an event stream is retried and never read", async (t) => {
  const html = () => new Response(hello + trade(1), { headers: { "content-type": "text/html" } });
  const empty = () => new Response(null, { status: 204 });
  const feed = await start(t, { answer: (n) => n === 1 ? html() : n === 2 ? empty() : undefined });
  assert.equal(feed.last()?.kind, "waiting");
  await feed.clock.advance(0);
  assert.equal(feed.links.length, 3);
  assert.deepEqual(feed.applied, []);
  assert.equal(feed.reads.length, 0);
});

test("stop leaves no timer and no later apply or status in any state", async (t) => {
  const states: Record<string, (inner: TestContext) => ReturnType<typeof start>> = {
    connecting: (inner) => start(inner),
    "waiting to reconnect": async (inner) => {
      const feed = await live(inner, 100, { random: () => 0.5 });
      await feed.link().drop();
      assert.equal(feed.last()?.kind, "waiting");
      return feed;
    },
    "waiting to catch up": async (inner) => {
      const feed = await live(inner, 100, { random: () => 0.5 });
      await feed.link().send(gap);
      return feed;
    },
    "reading a page": async (inner) => {
      const feed = await start(inner);
      await feed.link().send(hello + trade(9));
      await feed.clock.advance(0);
      await feed.link().send(trade(10));
      assert.equal(feed.reads.length, 1);
      return feed;
    },
    live: (inner) => live(inner, 100),
    refused: (inner) => start(inner, { answer: () => new Response("no", { status: 403 }) }),
  };
  for (const [name, reach] of Object.entries(states)) {
    await t.test(name, async (inner) => {
      const feed = await reach(inner);
      feed.feed.stop();
      assert.equal(feed.clock.timers.size, 0, "cleared by stop itself");
      const from = feed.log.length;
      assert.equal(feed.log.at(-1), "stopped");
      feed.feed.stop();
      try { feed.link().queue(trade(11)); } catch { /* the body already failed */ }
      for (const read of feed.reads) {
        assert.equal(read.signal.aborted, true);
        await read.reply({ items: range(50, 1) });
      }
      await feed.clock.advance(3_600_000);
      assert.deepEqual(feed.log.slice(from), []);
      assert.equal(feed.clock.timers.size, 0);
      assert.ok(feed.links.every(({ signal }) => signal.aborted));
    });
  }
});

test("stop inside a status call ends the feed", async (t) => {
  for (const kind of ["connecting", "catching-up", "live", "waiting"] as const) {
    await t.test(kind, async (inner) => {
      let stop = (): void => undefined;               // the first status comes before the handle exists
      const feed = await start(inner, { onStatus: (status) => { if (status.kind === kind) stop(); } });
      stop = feed.feed.stop;
      await feed.link().send(hello);
      await feed.clock.advance(0);
      await feed.reads[0]?.reply({ items: range(3, 1) });
      if (kind === "waiting" || kind === "connecting") await feed.link().drop();
      await feed.clock.advance(0);
      assert.deepEqual(feed.kinds().slice(-2), [kind, "stopped"]);
      await feed.clock.advance(3_600_000);
      assert.equal(feed.kinds().at(-1), "stopped");
      assert.equal(feed.links.length, 1);
      assert.equal(feed.clock.timers.size, 0);
    });
  }
});

/** Seeded generator: a failure names the seed that repeats it. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

test("live without incomplete never hides a hole, over 120 seeded histories", async (t) => {
  let complete = 0, incomplete = 0, stripped = 0;
  for (let seed = 1; seed <= 120; seed += 1) {
    const slow = seed % 2 === 0;                      // the server queues frames, so pages run ahead
    await t.test(`seed ${seed}${slow ? ", slow stream" : ""}`, async (inner) => {
      const random = seeded(seed), pick = (n: number): number => Math.floor(random() * n);
      // A proxy loses the sent id sometimes. Its own draws leave the other choices of a seed alone.
      const proxy = seeded(seed + 1_000);
      const { at, page } = history(40, slow ? 25 : 10);
      const feed = await start(inner, { random });
      let answered = 0, connected = 0;
      /** The newest trade the server has told the client about. */
      let told = 0;
      let queued: { readonly text: string; readonly upTo: number }[] = [];
      const check = (): void => {
        const status = feed.last();
        if (status?.kind !== "live") return;
        if (status.incomplete) { incomplete += 1; return; }
        const held = [...feed.store.keys()].map((id) => Number(id.slice(1)));
        const oldest = Math.min(...held);
        const missing = names(range(told, oldest)).filter((id) => !feed.store.has(id));
        assert.deepEqual(missing, [], `trades missing below ${told}`);
        complete += 1;
      };
      const push = (text: string): void => { queued.push({ text, upTo: at.newest }); };
      const deliver = async (count: number): Promise<void> => {
        for (const { text, upTo } of queued.splice(0, count)) {
          // Frames queued for a connection that ended are lost with it.
          if (feed.link().signal.aborted || feed.links.length !== connected) return;
          told = upTo;
          await feed.link().send(text);
          check();
        }
      };
      const greet = async (): Promise<void> => {
        if (feed.links.length === connected) return;
        connected = feed.links.length;
        const sent = feed.link().lastEventId, from = proxy() < 0.3 ? undefined : sent;
        let text: string;
        if (from === undefined) {
          // The server starts at its newest trade. Its hello may or may not say so.
          text = proxy() < 0.5 ? hello + beat(at.newest) : resumed(at.newest);
          if (sent !== undefined && Number(sent) < at.newest) stripped += 1;
        } else if (at.newest - Number(from) > 8) {
          text = resumed(from) + `event: resync\nid: ${at.newest}\ndata: {}\n\n`;
        } else {
          text = resumed(from);
          for (let n = Number(from) + 1; n <= at.newest; n += 1) text += trade(n);
        }
        queued = [];
        push(text);
        await deliver(1);
      };
      const answer = async (good: boolean): Promise<void> => {
        const read = feed.reads[answered];
        if (read === undefined) return;
        answered += 1;
        const kind = good ? 0 : pick(6);
        if (kind === 3) await read.fail();
        else if (kind === 4) await read.reply({ retryAfterSeconds: 1 + pick(3) });
        else if (kind === 5) await read.reply({ items: [], stale: true });
        else await read.reply(page(read.cursor));
      };
      // Few steps while slow: an early honest `incomplete` would mask a later hole.
      for (let step = 0; step < (slow ? 20 : 60); step += 1) {
        await greet();
        const open = feed.link().signal.aborted ? undefined : feed.link();
        const act = open === undefined ? 6 + pick(4) : pick(10);
        if (act <= 3) {
          for (let n = slow ? 1 + pick(16) : 1; n > 0; n -= 1) {
            at.newest += 1;
            push(act === 3 ? `event: trade\nid: ${at.newest}\ndata: {\n\n` : trade(at.newest));
          }
        } else if (act === 4) {
          at.newest += 1 + pick(slow ? 15 : 30);
          push(`event: gap\nid: ${at.newest}\ndata: {}\n\n`);
        } else if (open !== undefined && act === 5) { at.newest += pick(12); await open.drop(); }
        else if (act <= 7) await answer(false);
        else await feed.clock.advance(pick(12_000));
        await deliver(slow ? pick(3) : queued.length);
        check();
      }
      for (let n = 0; n < 60 && (feed.last()?.kind !== "live" || queued.length > 0); n += 1) {
        await greet();
        await deliver(queued.length);
        await answer(true);
        await feed.clock.advance(1_000);
      }
      assert.equal(feed.last()?.kind, "live", "a calm feed always ends live");
      check();
    });
  }
  assert.ok(complete > 80 && incomplete > 80, `both outcomes were reached: ${complete} and ${incomplete}`);
  assert.ok(stripped > 80, `a lost id hid trades ${stripped} times`);
});
