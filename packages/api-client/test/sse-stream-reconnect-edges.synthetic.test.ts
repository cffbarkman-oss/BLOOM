import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { catchUpDelayMs, failuresAfter, reconnectDelayMs } from "../src/reconnect-delay.js";
import { createSseFramer, type SseFrame } from "../src/sse-frames.js";
import { startTradeStream, type TradeFeedStatus, type TradePage } from "../src/trade-stream.js";

// Edges that the three neighbouring suites leave open: framer limits across chunks, backoff at its
// extremes, and the stream's stop, replay and status rules. Everything is synthetic: no network, no real wait.

/** Pushes parts until one is refused, as the stream does, and collects finished frames. */
function frames(parts: readonly string[], max = 1_000) {
  const got: SseFrame[] = [];
  const framer = createSseFramer((frame) => got.push(frame), max);
  const refusedAt = parts.findIndex((part) => !framer.push(part));
  return { got, refusedAt, retryMs: framer.retryMs() };
}

for (const [name, end] of [["LF", "\n"], ["CRLF", "\r\n"], ["CR", "\r"]] as const) {
  test(`the frame limit is exact at every split point with ${name} line ends`, () => {
    // Comments and field names count. Line ends do not. U+1F415 counts as two.
    const lines = [": note", "event: trade", "id: 7", "data: a", "data: \u{1f415}"];
    const size = lines.join("").length;
    assert.equal(size, 6 + 12 + 5 + 7 + 8);
    const text = lines.join(end) + end + end;
    const whole = [{ event: "trade", data: "a\n\u{1f415}", id: "7" }];
    for (let at = 0; at <= text.length; at += 1) {
      const parts = [text.slice(0, at), text.slice(at)];
      assert.deepEqual(frames(parts, size), { got: whole, refusedAt: -1, retryMs: undefined }, `fits, split at ${at}`);
      const over = frames(parts, size - 1);
      assert.deepEqual(over.got, [], `one over, split at ${at}`);
      assert.notEqual(over.refusedAt, -1, `one over, split at ${at}`);
    }
    // One character at a time, only the last character of the frame is refused.
    const over = frames([...text].flatMap((one) => one.split("")), size - 1);
    assert.equal(over.refusedAt, text.length - 2 * end.length - 1);
    // The count starts again after each blank line, with or without a delivered frame.
    assert.deepEqual(frames([...(text + ": idle" + end + end + text)], size).got, [...whole, ...whole]);
  });
}

test("comments without a blank line add up to the limit", () => {
  const idle = ": idle\n";                              // 6 characters
  assert.equal(frames([idle, idle, idle], 18).refusedAt, -1);
  assert.equal(frames([idle, idle, idle, ":"], 18).refusedAt, 3);
  assert.equal(frames([idle, idle, idle, "\n", idle, idle, idle], 18).refusedAt, -1);
});

test("a zero limit still allows blank lines and nothing else", () => {
  assert.deepEqual(frames(["\n\r\n\r", "\n"], 0), { got: [], refusedAt: -1, retryMs: undefined });
  assert.equal(frames(["\n:"], 0).refusedAt, 0);
});

test("an oversized frame keeps an earlier retry value and ignores its own refused line", () => {
  assert.equal(frames(["retry: 40\nretry: 500000\n"], 20).retryMs, 40);
});

test("only CR and LF end a line, and field names must match exactly", () => {
  const inside = "a\u2028b\u2029c\u0085d\ve\ff";
  assert.equal(frames([`data: ${inside}\n\n`]).got[0]?.data, inside);
  assert.equal(frames(["data:\tx\n\n"]).got[0]?.data, "\tx", "only a space is removed");
  assert.deepEqual(frames([" data: x\ndata : x\ndata\t: x\n\n"]).got, []);
});

test("the last event name and id of a frame win", () => {
  assert.deepEqual(frames(["event: gap\nid: 1\nevent: trade\nid: 2\ndata: x\n\n"]).got,
    [{ event: "trade", data: "x", id: "2" }]);
  assert.equal(frames(["event: gap\nevent:\ndata: x\n\n"]).got[0]?.event, "message", "an empty name is the default");
});

test("a comment inside a frame does not split its data", () => {
  assert.deepEqual(frames(["data: a\r", "\n: no", "te\r\ndata: b\r\n\r", "\n"]).got,
    [{ event: "message", data: "a\nb", id: undefined }]);
});

const draws = [0, 0.5, 0.999_999] as const;
const hostile = [0, -0, -1, Number.MIN_SAFE_INTEGER, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

test("the random boundary values give exact waits at the ends of the backoff", () => {
  const at = (failures: number, retryAfterSeconds?: number) =>
    draws.map((drawn) => reconnectDelayMs({ failures, retryAfterSeconds }, () => drawn));
  assert.deepEqual(at(0), [0, 2_500, 5_000]);
  assert.deepEqual(at(1), [0, 1_000, 2_000]);
  for (const failures of [5, 6, 1_024, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(at(failures), [0, 15_000, 30_000], String(failures));
    assert.deepEqual(at(failures, 120), [120_000, 135_000, 150_000], String(failures));
  }
  // A positive Retry-After below 1 ms still widens a small window.
  assert.deepEqual(at(1, 0.000_4), [1, 5_001, 10_001]);
  for (const count of hostile) {
    assert.deepEqual(at(count), at(0), `failures ${count}`);
    assert.deepEqual(at(3, count), at(3), `Retry-After ${count}`);
    assert.deepEqual(draws.map((drawn) => catchUpDelayMs(false, count, () => drawn)), [0, 5_000, 10_000]);
    assert.deepEqual(draws.map((drawn) => catchUpDelayMs(true, count, () => drawn)), [0, 0, 0]);
  }
});

test("five thousand lost connections in a row never wait longer than the cap", () => {
  for (const drawn of draws) {
    let failures = 0, before = 0;
    for (let lost = 1; lost <= 5_000; lost += 1) {
      failures = failuresAfter(failures, { streamedMs: 0, planned: false });
      assert.equal(failures, lost);
      const waitMs = reconnectDelayMs({ failures }, () => drawn);
      assert.ok(Number.isSafeInteger(waitMs) && waitMs >= before && waitMs <= 30_000, `${lost}: ${waitMs}`);
      before = waitMs;
    }
    assert.equal(before, [0, 15_000, 30_000][draws.indexOf(drawn)]);
  }
});

test("an odd stream time never resets the count unless it is long enough", () => {
  for (const streamedMs of [-1, -30_000, Number.NEGATIVE_INFINITY, Number.NaN, 29_999.999]) {
    assert.equal(failuresAfter(7, { streamedMs, planned: false }), 8, String(streamedMs));
    assert.equal(failuresAfter(7, { streamedMs, planned: true }), 7, String(streamedMs));
  }
  assert.equal(failuresAfter(7, { streamedMs: Number.POSITIVE_INFINITY, planned: false }), 0);
});

interface Trade { readonly id: string; readonly note?: string }
const hello = "event: hello\ndata: {}\n\n";
const gap = "event: gap\ndata: {}\n\n";
const bye = "event: bye\ndata: {}\n\n";
const trade = (n: number, note?: string) =>
  `event: trade\nid: ${n}\ndata: ${JSON.stringify({ id: `t${n}`, ...(note === undefined ? {} : { note }) })}\n\n`;
/** Trades `from` down to `to`, newest first. */
const range = (from: number, to: number): Trade[] => Array.from({ length: from - to + 1 }, (_, n) => ({ id: `t${from - n}` }));
const eventStream = { headers: { "content-type": "text/event-stream" } };

/** Runs every promise and stream step that is already possible. */
const settle = async (): Promise<void> => {
  for (let n = 0; n < 4; n += 1) await new Promise((done) => { setImmediate(done); });
};

class Body {
  #controller!: ReadableStreamDefaultController<Uint8Array>;
  cancelled = false;
  readonly stream = new ReadableStream<Uint8Array>({
    start: (controller) => { this.#controller = controller; },
    cancel: () => { this.cancelled = true; },
  });
  async send(content: string | Uint8Array): Promise<void> {
    this.#controller.enqueue(typeof content === "string" ? new TextEncoder().encode(content) : content);
    await settle();
  }
  async end(): Promise<void> { this.#controller.close(); await settle(); }
}
interface Setup {
  random?: number;
  /** Runs before each stub answers; "connect" comes with its attempt number. */
  on?: (call: "connect" | "page" | "read" | "holds" | "apply" | "wait", attempt: number) => void;
  /** Replaces the open stream of one attempt. */
  connect?: (attempt: number) => Promise<Response> | undefined;
}

/** A feed on stubs only. Waits end when the test passes them; `now` moves by hand. */
function start(t: TestContext, setup: Setup = {}) {
  // The only real timer drops a silent connection. It must not outlive the feed.
  const timers = new Set<number>();
  let last = 0;
  t.mock.method(globalThis, "setTimeout", (() => { last += 1; timers.add(last); return last; }) as unknown as typeof setTimeout);
  t.mock.method(globalThis, "clearTimeout", ((id: number) => { timers.delete(id); }) as unknown as typeof clearTimeout);
  const clock = { now: 0 };
  const statuses: TradeFeedStatus[] = [], applied: string[][] = [], waits: number[] = [];
  const sentIds: (string | undefined)[] = [], signals: AbortSignal[] = [], cursors: (string | undefined)[] = [];
  const bodies: Body[] = [], pages: TradePage<Trade>[] = [];
  const store = new Map<string, Trade>();
  let pending: (() => void)[] = [];
  const on = setup.on ?? (() => undefined);
  const feed = startTradeStream<Trade>({
    connect(lastEventId, signal) {
      sentIds.push(lastEventId);
      signals.push(signal);
      on("connect", sentIds.length);
      const answer = setup.connect?.(sentIds.length);
      if (answer !== undefined) return answer;
      const body = new Body();
      bodies.push(body);
      return Promise.resolve(new Response(body.stream, eventStream));
    },
    page(cursor, signal) {
      cursors.push(cursor);
      on("page", sentIds.length);
      const page = pages.shift();
      if (signal.aborted || page === undefined) return Promise.reject(new Error("synthetic: no page"));
      return Promise.resolve(page);
    },
    read(data) { on("read", sentIds.length); return JSON.parse(data) as Trade; },
    holds(id) { on("holds", sentIds.length); return store.has(id); },
    apply(trades) {
      applied.push(trades.map(({ id }) => id));
      for (const one of trades) store.set(one.id, one);
      on("apply", sentIds.length);
    },
    status(status) { statuses.push(status); },
    wait(ms, signal) {
      waits.push(ms);
      on("wait", sentIds.length);
      return new Promise((done) => {
        if (signal.aborted) { done(); return; }
        signal.addEventListener("abort", () => { done(); }, { once: true });
        pending.push(done);
      });
    },
    random: () => setup.random ?? 0,
    nowMs: () => clock.now,
  });
  t.after(() => { feed.stop(); });
  return { feed, clock, timers, statuses, applied, waits, sentIds, signals, cursors, bodies, pages, store,
    body: () => bodies.at(-1)!, last: () => statuses.at(-1),
    /** Ends every open wait. */
    async pass(): Promise<void> { const now = pending; pending = []; for (const done of now) done(); await settle(); } };
}
/** A live feed that holds t1 up to t100. */
async function live(t: TestContext, setup: Setup = {}) {
  const feed = start(t, setup);
  await settle();
  feed.pages.push({ items: range(100, 1), nextCursor: "0" });
  await feed.body().send(hello + "id: 100\n\n");
  await feed.pass();
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
  return feed;
}

test("an immediate stop is final, whatever the connection does later", async (t) => {
  const late: Record<string, (body: Body) => Promise<Response>> = {
    "an open stream with trades": async (body) => {
      await body.send(hello + trade(1));
      return new Response(body.stream, eventStream);
    },
    "a final refusal": (body) => Promise.resolve(new Response(body.stream, { status: 403 })),
    "a rate limit": (body) => Promise.resolve(new Response(body.stream, { status: 429, headers: { "retry-after": "20" } })),
    "an error": () => Promise.reject(new Error("synthetic abort")),
  };
  for (const [name, answer] of Object.entries(late)) {
    await t.test(name, async (inner) => {
      let respond = (_: Promise<Response>): void => undefined;
      const feed = start(inner, { connect: () => new Promise((resolve) => { respond = resolve; }) });
      feed.feed.stop();                               // before any promise step
      const final = [{ kind: "connecting" }, { kind: "stopped" }];
      assert.deepEqual(feed.statuses, final);
      assert.equal(feed.signals[0]?.aborted, true);
      assert.equal(feed.timers.size, 0);
      const body = new Body();
      respond(answer(body));
      await settle();
      await feed.pass();
      feed.feed.stop();
      assert.deepEqual(feed.statuses, final);
      assert.deepEqual([feed.applied, feed.cursors], [[], []]);
      assert.equal(feed.sentIds.length, 1);
      assert.equal(feed.timers.size, 0);
      if (name !== "an error") assert.equal(body.cancelled, true, "the late body is released");
    });
  }
});

test("stop inside any callback ends the feed there", async (t) => {
  for (const at of ["connect", "page", "read", "holds", "apply", "wait"] as const) {
    await t.test(at, async (inner) => {
      let stop: (() => void) | undefined;
      const feed = await live(inner, { on: (call) => { if (call === at) stop?.(); } });
      stop = feed.feed.stop;
      const before = feed.applied.length;
      if (at === "connect") {
        await feed.body().end();
        await feed.pass();
        assert.equal(feed.sentIds.length, 2);
      } else {
        // The unreadable trade splits the chunk, so t103 is applied by a separate call.
        feed.pages.push({ items: range(103, 90), nextCursor: "89" }, { items: range(89, 1) });
        await feed.body().send(trade(101) + "event: trade\nid: 102\ndata: {\n\n" + trade(103));
        await feed.pass();
      }
      const reached: Record<typeof at, string[][]> = {
        connect: [], read: [], apply: [["t101"]], wait: [["t101"]],
        page: [["t101"], ["t103"]], holds: [["t101"], ["t103"]],
      };
      assert.deepEqual(feed.applied.slice(before), reached[at]);
      assert.deepEqual(feed.last(), { kind: "stopped" });
      assert.equal(feed.statuses.filter(({ kind }) => kind === "stopped").length, 1);
      const count = feed.statuses.length;
      await feed.pass();
      assert.equal(feed.statuses.length, count);
      assert.equal(feed.timers.size, 0);
      assert.ok(feed.signals.every(({ aborted }) => aborted));
    });
  }
});

test("a replay after a reconnect is upserted by id without a page read", async (t) => {
  const feed = await live(t);
  await feed.body().send(trade(101, "old") + trade(102));
  await feed.body().end();
  await feed.pass();
  assert.deepEqual(feed.sentIds, [undefined, "102"]);
  // The feed passes replays on in stream order. The store keeps one row per id: the last.
  await feed.body().send("event: hello\nid: 102\ndata: {}\n\n" + trade(101, "newer") + trade(102) + trade(103) + trade(101, "newest"));
  assert.deepEqual(feed.applied.slice(1), [["t101", "t102"], ["t101", "t102", "t103", "t101"]]);
  assert.equal(feed.store.size, 103);
  assert.deepEqual(feed.store.get("t101"), { id: "t101", note: "newest" });
  assert.equal(feed.cursors.length, 1);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("a trade cut off by a drop is asked for again", async (t) => {
  const feed = await live(t);
  await feed.body().send(trade(101) + trade(102).slice(0, -1));
  await feed.body().end();
  await feed.pass();
  assert.equal(feed.store.has("t102"), false);
  assert.equal(feed.sentIds.at(-1), "101");
  await feed.body().send(hello + trade(102));
  assert.deepEqual(feed.applied.at(-1), ["t102"]);
});

test("a trade replayed after a gap does not prove that the gap is closed", async (t) => {
  const feed = await live(t);
  await feed.body().send(gap + trade(100));
  feed.pages.push({ items: range(110, 100), nextCursor: "99" }, { items: range(99, 90), nextCursor: "89" });
  await feed.pass();
  assert.deepEqual(feed.cursors.slice(1), [undefined, "99"], "t100 was replayed, so t99 is the first proof");
  assert.equal(feed.store.size, 110);
  assert.deepEqual(feed.last(), { kind: "live", incomplete: false });
});

test("no row proves a join after 2,000 trades in one catch-up delay, not even an old one", async (t) => {
  for (const [count, incomplete] of [[2_000, false], [2_001, true]] as const) {
    await t.test(`${count} trades`, async (inner) => {
      const feed = await live(inner);
      await feed.body().send(gap);
      // All of them are applied before the page is read.
      const texts = Array.from({ length: count }, (_, n) => trade(200 + n));
      for (let n = 0; n < count; n += 1_000) await feed.body().send(texts.slice(n, n + 1_000).join(""));
      assert.equal(feed.store.size, 100 + count);
      assert.equal(feed.cursors.length, 1);
      for (const next of ["a", "b", "c"]) feed.pages.push({ items: range(100, 100), nextCursor: next });
      await feed.pass();
      // The ids are remembered only up to the limit, so an unknown row could be from after the gap.
      assert.deepEqual(feed.last(), { kind: "live", incomplete });
      assert.equal(feed.cursors.length, incomplete ? 1 + 3 : 1 + 1);
    });
  }
});

test("a trade frame may hold 65,536 characters and not one more", async (t) => {
  for (const extra of [0, 1]) {
    await t.test(`limit plus ${extra}`, async (inner) => {
      const feed = await live(inner);
      const bare = trade(101, "").length - 4;          // four line feeds do not count
      await feed.body().send(trade(101, "x".repeat(65_536 - bare + extra)));
      assert.equal(feed.store.has("t101"), extra === 0);
      assert.equal(feed.signals[0]!.aborted, extra === 1);
      assert.equal(feed.last()?.kind, extra === 0 ? "live" : "waiting");
    });
  }
});

test("a byte order mark or invalid UTF-8 does not break the stream itself", async (t) => {
  const feed = start(t);
  await settle();
  await feed.body().send("\ufeff" + hello);
  assert.equal(feed.last()?.kind, "catching-up", "the mark is not part of the first field name");
  const [head, tail] = trade(1, "|").split("|").map((part) => new TextEncoder().encode(part));
  await feed.body().send(new Uint8Array([...head!, 0xf0, 0x9f, ...tail!]));
  assert.deepEqual(feed.store.get("t1"), { id: "t1", note: "\ufffd" });
});

test("one whole life of a feed reports every status with its exact wait", async (t) => {
  const refused = (status: number, headers = {}) => Promise.resolve(new Response("no", { status, headers }));
  const feed = await live(t, {
    random: 0.5,
    connect: (n) => n === 3 ? refused(503, { "retry-after": "20" }) : n === 5 ? refused(404) : undefined,
  });
  await feed.body().end();                            // first failure, no retry: value yet
  await feed.pass();
  await feed.body().send("retry: 3000\n\n" + hello + gap);
  feed.pages.push({ items: range(110, 100), nextCursor: "99" });
  await feed.pass();
  await feed.body().send(bye);                        // planned: still one failure
  await feed.body().end();
  await feed.pass();                                  // 503: second failure, Retry-After is the floor
  await feed.pass();
  await feed.body().send("event: hello\nid: 100\ndata: {}\n\n");
  feed.clock.now += 30_000;                           // just long enough to be healthy
  await feed.body().end();
  await feed.pass();
  // The same status can be reported twice in a row, so repeats count once.
  const seen = feed.statuses.filter((status, n) => n === 0 || JSON.stringify(status) !== JSON.stringify(feed.statuses[n - 1]));
  assert.deepEqual(seen, [
    { kind: "connecting" }, { kind: "catching-up" }, { kind: "live", incomplete: false },
    { kind: "waiting", retryInMs: 1_000 },
    { kind: "connecting" }, { kind: "catching-up" }, { kind: "live", incomplete: false },
    { kind: "waiting", retryInMs: 4_000 },
    { kind: "connecting" }, { kind: "waiting", retryInMs: 25_000 },
    { kind: "connecting" }, { kind: "live", incomplete: false },
    { kind: "waiting", retryInMs: 3_500 },
    { kind: "connecting" }, { kind: "refused", status: 404 },
  ]);
  // The feed waits what it reported; 0 and 5,000 are the two catch-up delays.
  assert.deepEqual(feed.waits, [0, 1_000, 5_000, 4_000, 25_000, 3_500]);
  assert.equal(feed.timers.size, 0);
  feed.feed.stop();
  assert.deepEqual(feed.last(), { kind: "stopped" }, "stop after a refusal is still reported");
});

test("an offline browser backs off to the cap and connects without an id", async (t) => {
  const feed = start(t, { random: 0.5, connect: (n) => n <= 8 ? Promise.reject(new TypeError("synthetic offline")) : undefined });
  await settle();
  for (let n = 1; n <= 8; n += 1) await feed.pass();
  assert.deepEqual(feed.waits, [1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000, 15_000]);
  assert.deepEqual(feed.sentIds, Array.from({ length: 9 }, () => undefined));
  await feed.body().send(hello);
  assert.deepEqual(feed.last(), { kind: "catching-up" });
  assert.equal(feed.timers.size, 1, "only the open connection has a timer");
});

test("a connection without a hello is a failure however long it stayed open", async (t) => {
  const feed = start(t, { random: 0.5 });
  await settle();
  const waits: number[] = [];
  for (let n = 0; n < 3; n += 1) {
    await feed.body().send(": proxy\n\n");
    feed.clock.now += 3_600_000;
    await feed.body().end();
    waits.push(feed.waits.at(-1)!);
    await feed.pass();
  }
  assert.deepEqual(waits, [1_000, 2_000, 4_000]);
  assert.equal(feed.statuses.some(({ kind }) => kind === "live" || kind === "catching-up"), false);
});
