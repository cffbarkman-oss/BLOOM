import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  assertCandles, buildCandles, createLiveMarketChartSession, isStaticChartSvg, observedStudySamples, renderCandlesSvg,
  renderLiveMarketChart, sma, type Interval, type LiveChartChange, type LiveChartHistoryPage, type LiveChartHistoryRequest,
  type LiveChartAwaited, type LiveChartLimits, type LiveChartMarket, type LiveChartMessage, type LiveChartOptions, type LiveChartTrade, type LiveChartView,
} from "../src/index.js";

// Synthetic trades in the shape of the live tape of @bark/stream. No test opens a connection or uses real time.
const T0 = 1_800_000_000;
const MARKET: LiveChartMarket = { mint: "MINT", quoteMint: "QUOTE", quoteDecimals: 9 };
const OTHER: LiveChartMarket = { mint: "OTHER", quoteMint: "QUOTE" };

/** A trade `at` seconds after T0. Its slot follows from the time unless the test says otherwise. */
function trade(n: number, at: number, quoteSize: bigint, more: Partial<LiveChartTrade> = {}): LiveChartTrade {
  return {
    id: "sig" + n + ":pumpfun:trade:0", signature: "sig" + n, slot: 1_000 + at * 2, transactionIndex: n, index: 0,
    blockTime: T0 + at, commitment: "finalized", mint: "MINT", price: Number(quoteSize) / 1_000, baseSize: 1_000n, quoteSize,
    quoteMint: "QUOTE", ...more,
  };
}
const listing = (trades: readonly LiveChartTrade[], through: number, more: Partial<LiveChartHistoryPage> = {}): LiveChartHistoryPage => ({
  network: "devnet", commitment: "finalized", trades: [...trades].sort((a, b) => b.blockTime - a.blockTime), since: 0,
  through: T0 + through, ...more,
});
const clock = (at: number): LiveChartMessage => ({ status: "clock", blockTime: T0 + at });
const set = (row: LiveChartTrade): LiveChartChange => ({ type: "set", row });
const gone = (n: number, reason: "evicted" | "rolled-back" | "moved" | "not-finalized" = "rolled-back"): LiveChartChange =>
  ({ type: "remove", id: "sig" + n + ":pumpfun:trade:0", reason });

async function flush(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) await new Promise((done) => { setImmediate(done); });
}

interface Asked { request: LiveChartHistoryRequest; signal: AbortSignal; answer(page: unknown): Promise<void>; fail(cause: unknown): Promise<void> }
interface Opened { market: LiveChartMarket; signal: AbortSignal; send(message: unknown): void; open(since: number | null): Promise<void>; fail(cause: unknown): Promise<void> }

/** A session with hand-driven sources and a virtual clock that begins `start` seconds past T0, by hand. */
function live(start: number, limits: Partial<LiveChartLimits> = {}, more: Partial<LiveChartOptions> = {}) {
  let ms = (T0 + start) * 1_000;
  const waits: { due: number; ms: number; done(): void }[] = [];
  const asked: Asked[] = [];
  const opened: Opened[] = [];
  const failures: string[] = [];
  let changes = 0;
  const session = createLiveMarketChartSession({
    network: "devnet", now: () => ms / 1_000, limits: { maxBars: 5, ...limits },
    onChange: () => { changes += 1; },
    onFailure: ({ source, cause }) => { failures.push(source + ": " + (cause instanceof Error ? cause.message : String(cause))); },
    wait: (duration, signal) => new Promise((resolve) => {
      const done = (): void => { const at = waits.indexOf(entry); if (at >= 0) waits.splice(at, 1); resolve(); };
      const entry = { due: ms + duration, ms: duration, done };
      if (signal.aborted) { resolve(); return; }
      waits.push(entry);
      signal.addEventListener("abort", done, { once: true });
    }),
    source: {
      history: (request, signal) => new Promise((resolve, reject) => {
        asked.push({
          request, signal,
          answer: async (page) => { resolve(page as LiveChartHistoryPage); await flush(); },
          fail: async (cause) => { reject(cause as Error); await flush(); },
        });
      }),
      subscribe: ({ market }, onMessage, signal) => new Promise((resolve, reject) => {
        opened.push({
          market, signal, send: (message) => { onMessage(message as LiveChartMessage); },
          open: async (since) => { resolve({ since }); await flush(); },
          fail: async (cause) => { reject(cause as Error); await flush(); },
        });
      }),
    },
    ...more,
  });
  let revision = 0;
  let awaiting: readonly unknown[] = [];
  return {
    session, asked, opened, failures, waits,
    changes: () => changes,
    view: (): LiveChartView => { const view = session.view(); assert.ok(view); return view; },
    /** The newest request, or the newest connection. */
    ask: (): Asked => asked.at(-1)!,
    link: (): Opened => opened.at(-1)!,
    update(...list: LiveChartChange[]): void {
      revision += 1;
      opened.at(-1)!.send({ status: "updates", updates: [{ revision, changes: list, ...(awaiting.length === 0 ? {} : { awaiting }) }] });
    },
    /** What the stream awaits in each update from here on. */
    awaits(...list: unknown[]): void { awaiting = list; },
    skipRevision(): void { revision += 1; },
    restart(): void { revision = 0; },
    async pass(seconds: number): Promise<void> {
      const target = ms + seconds * 1_000;
      for (;;) {
        const next = waits.filter(({ due }) => due <= target).sort((a, b) => a.due - b.due)[0];
        if (next === undefined) break;
        ms = Math.max(ms, next.due);
        next.done();
        await flush();
      }
      ms = target;
      await flush();
    },
  };
}
type Live = ReturnType<typeof live>;

/** A live session whose five minutes are read: history up to second 240, the stream from there to `now`. */
async function running(trades: readonly LiveChartTrade[], limits: Partial<LiveChartLimits> = {}): Promise<Live> {
  const chart = live(290, limits);
  chart.session.select(MARKET, "1m");
  await chart.link().open(T0 + 241);
  chart.link().send(clock(290));
  await chart.ask().answer(listing(trades, 240));
  return chart;
}

const brief = (view: LiveChartView): string[] =>
  view.slots.map(({ time, coverage, candle }) => (time - T0) + " " + coverage + " " + (candle === null ? "-" : candle.trades + "@" + candle.close));
/** x of each candle body, from the drawn picture. */
const bodies = (svg: string): number[] =>
  [...svg.matchAll(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)" height="[\d.]+" fill="#(?:d8b25a|7a6a45)"\/>/g)]
    .map(([, x, width]) => Math.round(Number(x) + Number(width) / 2));
const shades = (svg: string): string[] =>
  [...svg.matchAll(/<rect x="([\d.]+)" y="28" width="([\d.]+)" height="[\d.]+" fill="#8a8172" opacity="0.25"\/>/g)]
    .map(([, x, width]) => x + "+" + width);
const caption = (svg: string): string => />(devnet [^<]*)</.exec(svg)![1]!;
/** The text in the middle of a chart without a candle. Null when it has one. */
const emptyText = (svg: string): string | null => /font-size="14" text-anchor="middle">([^<]*)</.exec(svg)?.[1] ?? null;

test("history joined with an overlapping stream gives one bar per interval and counts each trade once", async () => {
  const chart = live(290);
  assert.equal(chart.session.view(), null);
  chart.session.select(MARKET, "1m");
  assert.equal(chart.view().history, "loading");
  assert.equal(chart.view().stream, "connecting");
  assert.ok(chart.view().slots.every(({ coverage, candle }) => coverage === "gap" && candle === null), "nothing is known yet");
  assert.match(renderLiveMarketChart(chart.view()), />trades not known</);
  assert.deepEqual(chart.ask().request, { network: "devnet", market: MARKET, from: T0, to: T0 + 290, limit: 500 });

  const past = [trade(1, 10, 5_000n), trade(2, 50, 8_000n), trade(3, 130, 6_000n), trade(4, 200, 7_000n)];
  // The stream repeats two trades of the history, one of them twice, and brings two new ones.
  await chart.link().open(T0 + 190);
  chart.update(set({ ...past[3]!, commitment: "confirmed" }), set(trade(5, 250, 9_000n, { commitment: "confirmed" })));
  await chart.ask().answer(listing(past, 240));
  chart.update(set({ ...past[3]!, commitment: "processed" }), set(past[2]!), set(trade(6, 255, 4_000n, { commitment: "processed" })));
  chart.link().send(clock(290));

  const view = chart.view();
  assert.deepEqual(brief(view), ["0 read 2@8", "60 read -", "120 read 1@6", "180 read 1@7", "240 read 2@4"]);
  assert.equal(view.stream, "live");
  const unique = [...past, trade(5, 250, 9_000n), trade(6, 255, 4_000n)].map(({ blockTime, price, baseSize, quoteSize }) =>
    ({ timestamp: blockTime, price: price!, baseSize, quoteSize: quoteSize!, quoteMint: "QUOTE", quoteDecimals: 9 }));
  const candles = view.slots.flatMap(({ candle }) => (candle === null ? [] : [{ ...candle }]));
  assertCandles(candles);
  assert.deepEqual(candles, buildCandles(unique, "1m"));
  assert.deepEqual(view.slots.map(({ finality }) => finality), ["finalized", "unknown", "finalized", "finalized", "provisional"]);
  assert.deepEqual(view.slots.map(({ bar }) => bar), ["closed", "closed", "closed", "closed", "forming"]);

  const svg = renderLiveMarketChart(view);
  assert.ok(isStaticChartSvg(svg));
  assert.equal(caption(svg), "devnet 1m - live");
  // Five places of 180.8 pixels. The second one stays empty.
  assert.deepEqual(bodies(svg), [118, 480, 661, 842]);
  assert.deepEqual(shades(svg), []);
  assert.deepEqual(chart.failures, []);
});

test("a rolled-back trade leaves an empty shaded place, and its price is not carried forward from there", async () => {
  const chart = await running([trade(1, 100, 5_000n)]);
  chart.update(set(trade(2, 250, 9_000n, { commitment: "confirmed" })));
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 read 1@9"]);
  chart.update(gone(2));
  const view = chart.view();
  assert.deepEqual(brief(view), ["0 read -", "60 read 1@5", "120 read -", "180 read -", "240 gap -"]);
  assert.deepEqual(view.slots[4]!.priceRatios, { open: null, high: null, low: null, close: null });
  const svg = renderLiveMarketChart(view);
  assert.deepEqual(bodies(svg), [299]);
  assert.deepEqual(shades(svg), ["751.20+180.80"]);
  assert.equal(caption(svg), "devnet 1m - live - history loading - 1 of 5 buckets have gaps");

  // Only the history can settle that second. It is asked for exactly that one, after a wait.
  const before = chart.asked.length;
  await chart.pass(1);
  assert.equal(chart.asked.length, before + 1);
  assert.deepEqual([chart.ask().request.from, chart.ask().request.to], [T0 + 250, T0 + 250]);
  chart.link().send(clock(291));
  await chart.ask().answer(listing([], 250));
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 read -"]);
  assert.equal(chart.view().history, "ready");
  assert.deepEqual(bodies(renderLiveMarketChart(chart.view())), [299], "the place stays empty");
});

test("a rollback notice takes out every unfinalized trade above its slot", async () => {
  const chart = await running([trade(1, 100, 5_000n)]);
  const at = (n: number, second: number, commitment: LiveChartTrade["commitment"]) =>
    set(trade(n, second, 9_000n, { commitment, slot: 2_000 + n }));
  chart.update(at(2, 245, "confirmed"), at(3, 250, "confirmed"), at(4, 260, "finalized"), at(5, 270, "processed"));
  chart.link().send({ status: "rollback", slot: 2_002 });
  const last = chart.view().slots[4]!;
  assert.equal(last.candle?.trades, 2, "the trade at the slot stays, and so does the finalized one above it");
  assert.equal(last.coverage, "gap");
  await chart.pass(1);
  assert.deepEqual([chart.ask().request.from, chart.ask().request.to], [T0 + 245, T0 + 290]);
});

test("a stream gap stays visible until the history has read all those seconds", async () => {
  const chart = await running([trade(1, 100, 5_000n)]);
  chart.link().send({ status: "gap", from: T0 + 130, to: T0 + 185 });
  assert.deepEqual(brief(chart.view()), ["0 read -", "60 read 1@5", "120 gap -", "180 gap -", "240 read -"]);
  const svg = renderLiveMarketChart(chart.view());
  assert.deepEqual(shades(svg), ["389.60+361.60"], "neighbouring gaps are one shade");
  // Later clock messages do not cover a gap behind them.
  chart.link().send(clock(290));
  assert.equal(chart.view().slots[2]!.coverage, "gap");
  await chart.pass(1);
  // Only the part that the history really knows is settled.
  await chart.ask().answer(listing([trade(2, 140, 6_000n)], 179));
  assert.deepEqual(brief(chart.view()).slice(2), ["120 read 1@6", "180 gap -", "240 pending -"]);
  await chart.pass(2);
  assert.deepEqual([chart.ask().request.from, chart.ask().request.to], [T0 + 180, T0 + 185]);
  await chart.ask().answer(listing([], 290));
  assert.deepEqual(brief(chart.view()).slice(2), ["120 read 1@6", "180 read -", "240 pending -"]);

  // An open end: the stream's claim starts again behind its next clock message.
  await chart.pass(10);
  chart.link().send({ status: "gap", from: T0 + 285, to: null });
  assert.equal(chart.view().stream, "connecting");
  chart.link().send(clock(300));
  chart.link().send(clock(303));
  assert.equal(chart.view().stream, "live");
  assert.deepEqual(brief(chart.view()).slice(-2), ["240 gap -", "300 gap -"]);
  await chart.pass(1);
  assert.deepEqual([chart.ask().request.from, chart.ask().request.to], [T0 + 285, T0 + 300]);
});

test("answers and messages of an earlier market or interval change nothing", async () => {
  const chart = live(290);
  chart.session.select(MARKET, "1m");
  const [first, stream] = [chart.ask(), chart.link()];
  chart.session.select(MARKET, "5m");
  assert.equal(first.signal.aborted, true);
  assert.equal(stream.signal.aborted, false, "the market keeps its stream");
  assert.equal(chart.opened.length, 1);
  const second = chart.ask();
  assert.notEqual(second, first);
  const before = chart.changes();
  await first.answer(listing([trade(1, 10, 5_000n)], 290));
  assert.equal(chart.changes(), before);
  assert.ok(chart.view().slots.every(({ candle, coverage }) => candle === null && coverage === "gap"));

  // This answer is already on its way when the interval changes, so the abort comes too late to stop it.
  const answered = second.answer(listing([trade(2, 20, 5_000n)], 290));
  chart.session.select(MARKET, "1m");
  await answered;
  assert.ok(chart.view().slots.every(({ candle, coverage }) => candle === null && coverage === "gap"));

  chart.session.select(OTHER, "5m");
  assert.equal(stream.signal.aborted, true);
  assert.deepEqual(chart.link().market, OTHER);
  await stream.open(T0);
  stream.send(clock(290));
  stream.send({ status: "updates", updates: [{ revision: 1, changes: [set(trade(3, 30, 5_000n, { mint: "OTHER" }))] }] });
  assert.equal(chart.view().stream, "connecting");
  assert.ok(chart.view().slots.every(({ candle, coverage }) => candle === null && coverage === "gap"));

  // Going back does not revive anything either: the market starts from nothing.
  chart.session.select(MARKET, "1m");
  assert.ok(chart.view().slots.every(({ candle }) => candle === null));
  await chart.ask().answer(listing([trade(4, 200, 7_000n)], 290));
  assert.deepEqual(brief(chart.view())[3], "180 read 1@7");
  assert.deepEqual(chart.failures, []);
});

test("a new interval regroups the held trades at once, and loads only the seconds before them", async () => {
  const chart = await running([trade(1, 100, 5_000n), trade(2, 200, 7_000n)]);
  chart.session.select(MARKET, "5m");
  assert.equal(chart.opened.length, 1);
  const { candle, coverage } = chart.view().slots[4]!;
  assert.deepEqual([candle?.open, candle?.close, candle?.trades, coverage], [5, 7, 2, "read"]);
  assert.deepEqual([chart.ask().request.from, chart.ask().request.to], [T0 - 1_200, T0 - 1]);
  await chart.ask().answer(listing([trade(3, -400, 3_000n)], 240));
  assert.deepEqual(brief(chart.view()), ["-1200 read -", "-900 read -", "-600 read 1@3", "-300 read -", "0 read 2@7"]);
  // The narrow window lets the old trade go, and the wide one has to read it again.
  chart.session.select(MARKET, "1m");
  assert.equal(chart.view().slots.length, 5);
  chart.session.select(MARKET, "5m");
  assert.deepEqual(brief(chart.view())[2], "-600 gap -");
  assert.equal(chart.view().history, "loading");
});

test("a stronger or newer copy corrects a trade, and a weaker one never does", async () => {
  const chart = await running([]);
  const confirmed = trade(1, 250, 5_000n, { commitment: "confirmed" });
  const close = () => chart.view().slots.map(({ candle }) => candle?.close ?? null);
  chart.update(set(confirmed));
  chart.update(set({ ...confirmed, quoteSize: 9_000n, commitment: "processed" }));
  assert.deepEqual(close(), [null, null, null, null, 5], "a weaker copy changes nothing");
  chart.update(set({ ...confirmed, quoteSize: 6_000n }));
  assert.deepEqual(close(), [null, null, null, null, 6], "the last copy of the same level wins");
  chart.update(set({ ...confirmed, quoteSize: 7_000n, blockTime: T0 + 239, commitment: "confirmed" }));
  assert.deepEqual(close(), [null, null, null, null, null], "the finalized history does not know it in that second");
  chart.update(set({ ...confirmed, quoteSize: 7_000n, blockTime: T0 + 239, commitment: "finalized" }));
  assert.deepEqual(close(), [null, null, null, 7, null], "finality moves it to another bar");
  chart.update(set({ ...confirmed, quoteSize: 8_000n }), gone(1, "evicted"));
  assert.deepEqual(close(), [null, null, null, 7, null]);
  assert.equal(chart.view().slots[3]!.coverage, "read");
  // A finalized trade cannot be rolled back. It stays, and the contradiction is read again.
  chart.update(gone(1));
  assert.deepEqual(brief(chart.view())[3], "180 gap 1@7");
  // A correction can also say that the trade has another pair.
  chart.update(set({ ...confirmed, commitment: "finalized", quoteMint: "USD" }));
  assert.deepEqual(brief(chart.view())[3], "180 gap -");
});

test("a history read that is older than a rollback cannot bring the trade back", async () => {
  for (const notice of ["row", "slot", "unheld row"] as const) {
    const chart = live(290);
    chart.session.select(MARKET, "1m");
    await chart.link().open(T0 + 200);
    chart.link().send(clock(290));
    const row = trade(1, 230, 5_000n, { commitment: "confirmed" });
    if (notice !== "unheld row") chart.update(set(row));
    if (notice === "slot") chart.link().send({ status: "rollback", slot: row.slot - 1 });
    else chart.update(gone(1));
    // This confirmed listing was read before the rollback, but it arrives after it.
    await chart.ask().answer(listing([row, trade(2, 100, 6_000n)], 290, { commitment: "confirmed" }));
    assert.deepEqual(brief(chart.view())[3], "180 gap -", notice);
    // Nobody held a trade below the slot, so nothing bounds how far back the fork may reach.
    assert.deepEqual(brief(chart.view())[1], notice === "slot" ? "60 gap 1@6" : "60 read 1@6", notice);
    // Finality settles it, whatever the stream said.
    await chart.pass(1);
    assert.ok(chart.ask().request.from <= T0 + 230 && chart.ask().request.to >= T0 + 230);
    await chart.ask().answer(listing([{ ...row, commitment: "finalized" }], 290));
    assert.deepEqual(brief(chart.view())[3], "180 read 1@5", notice);
  }
  // An older answer does not undo a newer correction of the same level either.
  const chart = live(290);
  chart.session.select(MARKET, "1m");
  await chart.link().open(T0 + 200);
  const row = trade(1, 230, 5_000n, { commitment: "confirmed" });
  chart.update(set({ ...row, quoteSize: 8_000n }));
  await chart.ask().answer(listing([row], 290, { commitment: "confirmed" }));
  assert.deepEqual(brief(chart.view())[3], "180 read 1@8");
});

test("a listing takes out weaker trades that it lacks, and dead forks stay out", async () => {
  const chart = live(290);
  chart.session.select(MARKET, "1m");
  await chart.link().open(T0 + 100);
  const ghost = trade(1, 150, 5_000n, { commitment: "processed" });
  chart.update(set(ghost), set(trade(2, 260, 6_000n, { commitment: "processed" })));
  chart.link().send(clock(290));
  await chart.ask().answer(listing([], 240));
  assert.deepEqual(brief(chart.view()), ["0 read -", "60 read -", "120 read -", "180 read -", "240 read 1@6"]);
  chart.update(set({ ...ghost, commitment: "confirmed" }));
  assert.equal(chart.view().slots[2]!.candle, null, "the finalized chain was read there without this trade");
  chart.update(set({ ...ghost, commitment: "finalized" }));
  assert.equal(chart.view().slots[2]!.candle?.close, 5);

  // A confirmed listing takes out what it could have seen. It says nothing about a trade that came during the read.
  const other = live(290);
  other.session.select(MARKET, "1m");
  await other.link().open(T0 + 100);
  other.update(set(ghost));
  await other.pass(1);
  await other.ask().fail(new Error("node down"));
  await other.pass(1);
  other.update(set(trade(2, 200, 6_000n, { commitment: "processed" })));
  await other.ask().answer(listing([], 290, { commitment: "confirmed" }));
  assert.deepEqual(brief(other.view()).slice(2, 4), ["120 read -", "180 read 1@6"]);
});

test("a confirmed listing takes out a confirmed trade that it lacks, when the rollback notice was lost", async () => {
  const chart = await running([]);
  const at = (n: number, second: number, commitment: LiveChartTrade["commitment"]) => trade(n, second, BigInt(n) * 1_000n, { commitment });
  chart.update(set(at(1, 245, "finalized")), set(at(2, 250, "confirmed")), set(at(3, 260, "confirmed")));
  chart.link().send({ status: "ended" });
  await flush();
  await chart.pass(1);
  chart.restart();
  // The new stream knows nothing of trade 2: its block died while nobody listened.
  await chart.link().open(T0 + 292);
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 gap 3@3"]);
  assert.deepEqual([chart.ask().request.from, chart.ask().request.to >= T0 + 290], [T0 + 250, true]);
  // Trade 4 comes during the read, so the listing says nothing about it.
  chart.update(set(at(4, 270, "confirmed")));
  await chart.ask().answer(listing([at(3, 260, "confirmed")], 291, { commitment: "confirmed" }));
  chart.link().send(clock(292));
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 read 3@4"]);
  assert.equal(chart.view().slots[4]!.candle?.volumeQuote, 8_000n, "trades 1, 3 and 4, without the dead one");
});

test("a listing with pages of both levels counts at the weaker one", async () => {
  const [old, young, older] = [trade(1, 200, 5_000n), trade(2, 210, 9_000n, { commitment: "confirmed" }), trade(3, 100, 6_000n)];
  const open = async (): Promise<Live> => {
    const chart = live(290, { pageSize: 2 });
    chart.session.select(MARKET, "1m");
    await chart.link().open(T0 + 291);
    return chart;
  };
  const chart = await open();
  await chart.ask().answer(listing([old, young], 290, { commitment: "confirmed", next: "a" }));
  assert.equal(chart.ask().request.cursor, "a");
  await chart.ask().answer(listing([older], 290));
  // The finalized page is older. It cannot tell whether the confirmed trade of the first page is dead.
  assert.deepEqual(brief(chart.view()), ["0 read -", "60 read 1@6", "120 read -", "180 read 2@9", "240 read -"]);
  assert.deepEqual(chart.view().slots.map(({ finality }) => finality), ["unknown", "finalized", "unknown", "provisional", "unknown"]);
  assert.equal(chart.view().history, "ready");
  // So a later trade in those seconds is not refused either.
  chart.update(set(trade(4, 215, 7_000n, { commitment: "confirmed" })));
  assert.deepEqual(brief(chart.view())[3], "180 read 3@7");

  // A doubt that came up between the pages stays. The confirmed page may be older.
  const torn = await open();
  await torn.ask().answer(listing([old, young], 290, { commitment: "confirmed", next: "a" }));
  torn.update(gone(2));
  await torn.ask().answer(listing([older], 290));
  assert.deepEqual(brief(torn.view())[3], "180 gap 1@5");
  assert.equal(torn.view().slots[3]!.finality, "provisional");

  // In the other order, only the newer page is finalized. A dead fork cannot come back there.
  const mixed = await open();
  await mixed.ask().answer(listing([old, trade(5, 250, 8_000n)], 290, { next: "a" }));
  await mixed.ask().answer(listing([trade(6, 110, 4_000n, { commitment: "confirmed" }), older], 290, { commitment: "confirmed" }));
  mixed.update(set(young), set(trade(7, 120, 3_000n, { commitment: "confirmed" })));
  assert.deepEqual(brief(mixed.view()), ["0 read -", "60 read 2@4", "120 read 1@3", "180 read 1@5", "240 read 1@8"]);
});

test("a later page that ends before the page above it began leaves a gap between them", async () => {
  const chart = live(290, { pageSize: 2 });
  chart.session.select(MARKET, "1m");
  await chart.link().open(T0 + 291);
  const [first, held, last] = [220, 236, 238].map((second, n) => trade(n + 1, second, BigInt(n + 1) * 1_000n, { commitment: "confirmed" }));
  await chart.ask().fail(new Error("node down"));
  chart.update(set(held!));
  await chart.pass(1);
  await chart.ask().answer(listing([last!, trade(4, 250, 9_000n)], 290, { commitment: "confirmed", next: "a" }));
  // The finalized source knows nothing after second 230 yet, so it cannot tell about the trade at 236.
  await chart.ask().answer(listing([{ ...first!, commitment: "finalized" }], 230));
  assert.deepEqual(brief(chart.view()), ["0 read -", "60 read -", "120 read -", "180 gap 3@3", "240 gap 1@9"]);
  await chart.pass(2);
  assert.deepEqual([chart.ask().request.from, chart.ask().request.cursor], [T0 + 231, undefined]);
  await chart.ask().answer(listing([held!, last!], 293, { commitment: "confirmed" }));
  assert.deepEqual(brief(chart.view())[3], "180 read 3@3");
});

test("a bucket is final only when it is closed and read, with every trade final and undisputed", async () => {
  const chart = live(290);
  chart.session.select(MARKET, "1m");
  await chart.link().open(T0 + 291);
  await chart.ask().answer(listing([
    trade(1, 10, 5_000n), trade(2, 70, 5_000n, { disputed: true }), trade(3, 130, 5_000n),
    trade(4, 131, 5_000n, { commitment: "confirmed" }), trade(5, 190, 5_000n), trade(6, 250, 5_000n),
  ], 290, { commitment: "confirmed" }));
  const finality = () => chart.view().slots.map((slot) => slot.finality);
  assert.ok(chart.view().slots.every(({ coverage }) => coverage === "read"));
  assert.deepEqual(finality(), ["finalized", "provisional", "provisional", "finalized", "provisional"]);
  chart.link().send({ status: "gap", from: T0 + 200, to: T0 + 200 });
  assert.deepEqual(finality(), ["finalized", "provisional", "provisional", "provisional", "provisional"]);
});

test("only a source's own claim makes a bucket count as read", async () => {
  const chart = live(290);
  chart.session.select(MARKET, "1m");
  await chart.link().open(null);
  chart.update(set(trade(1, 250, 5_000n)));
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 gap 1@5"], "a trade proves nothing about the seconds around it");
  assert.equal(chart.view().slots[4]!.finality, "provisional");
  chart.link().send(clock(280));
  assert.equal(chart.view().stream, "live");
  assert.equal(chart.view().slots[4]!.coverage, "gap", "without a known start, the claim begins behind the first clock");
  await chart.ask().answer(listing([trade(1, 250, 5_000n)], 280));
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 pending 1@5"]);
  assert.match(caption(renderLiveMarketChart(chart.view())), / - live$/);
  chart.link().send(clock(290));
  assert.equal(chart.view().slots[4]!.coverage, "read");
  // An older clock moves nothing back.
  chart.link().send(clock(200));
  assert.equal(chart.view().slots[4]!.coverage, "read");
  assert.equal(chart.view().stream, "live");

  // The bucket closes while the clock lags a little, then the stream falls silent.
  await chart.pass(12);
  assert.deepEqual(chart.view().slots.slice(-2).map(({ bar, coverage, finality }) => [bar, coverage, finality]),
    [["closed", "pending", "provisional"], ["forming", "pending", "unknown"]]);
  await chart.pass(17);
  assert.equal(chart.view().stream, "live");
  await chart.pass(2);
  assert.equal(chart.view().stream !== "live", true);
  assert.deepEqual(chart.view().slots.slice(-2).map(({ coverage }) => coverage), ["gap", "gap"]);
  assert.match(caption(renderLiveMarketChart(chart.view())), /^devnet 1m - not live: stream (stale|closed)/);
});

test("a lost connection is not live, and what it missed is read again", async () => {
  const chart = await running([]);
  const early = trade(1, 260, 5_000n, { commitment: "confirmed" });
  chart.update(set(early));
  chart.link().send({ status: "idle" });
  assert.equal(chart.view().stream, "live");
  chart.link().send({ status: "ended" });
  await flush();
  assert.equal(chart.view().stream, "closed");
  assert.equal(chart.opened[0]!.signal.aborted, true);
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 gap 1@5"], "a rollback of that trade could have been missed");
  await chart.pass(1);
  assert.equal(chart.opened.length, 2);
  assert.equal(chart.view().stream, "connecting");
  chart.opened[0]!.send(clock(291));
  chart.opened[0]!.send({ status: "updates", updates: [{ revision: 2, changes: [set(trade(9, 270, 9_000n))] }] });
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 gap 1@5"], "the first connection has no say any more");
  chart.restart();
  await chart.link().open(T0 + 291);
  assert.equal(chart.view().stream, "connecting", "an open connection is not live before its first clock message");
  chart.link().send(clock(291));
  await chart.pass(1);
  assert.deepEqual([chart.ask().request.from, chart.ask().request.to >= T0 + 290], [T0 + 260, true]);
  await chart.ask().answer(listing([{ ...early, commitment: "finalized" }], 292));
  chart.link().send(clock(292));
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 read 1@5"]);

  // A connection without any message is opened anew, and each failed attempt waits longer.
  await chart.pass(61);
  assert.equal(chart.failures.at(-1), "stream: the stream was silent for too long");
  assert.equal(chart.opened.length, 3);
  for (const wait of [2, 4, 8]) {
    const count: number = chart.opened.length;
    await chart.link().fail(new Error("refused"));
    await chart.pass(wait - 0.1);
    assert.equal(chart.opened.length, count, "not before " + wait + " seconds");
    await chart.pass(0.1);
    assert.equal(chart.opened.length, count + 1);
  }
});

test("a lost, unreadable or foreign message counts as a gap, not as silence", async () => {
  const row = trade(1, 260, 5_000n, { commitment: "confirmed" });
  const broken: [string, unknown][] = [
    ["no object", null], ["unknown status", { status: "live" }], ["sparse clock", { status: "clock" }],
    ["clock far ahead", clock(290 + 61)], ["milliseconds", { status: "clock", blockTime: (T0 + 290) * 1_000 }],
    ["gap ahead", { status: "gap", from: T0, to: T0 + 9_999 }], ["gap reversed", { status: "gap", from: T0 + 5, to: T0 + 4 }],
    ["rollback without slot", { status: "rollback" }],
    ["another network", { status: "snapshot", resync: false, snapshot: { network: "mainnet", revision: 9, rows: [] } }],
    ["too many rows", { status: "snapshot", resync: false, snapshot: { network: "devnet", revision: 9, rows: new Array(10_001) } }],
    ...([
      { mint: undefined }, { baseSize: 0n }, { baseSize: 1000 }, { baseSize: 2n ** 64n }, { quoteSize: -1n }, { quoteSize: undefined },
      { price: undefined }, { price: 0 }, { price: Number.NaN }, { commitment: "rooted" }, { blockTime: T0 + 290.5 }, { slot: -1 },
      { quoteDecimals: 6 }, { quoteDecimals: 256 }, { id: "" }, { id: "x".repeat(257) }, { transactionIndex: null }, { disputed: 1 },
      { blockTime: T0 + 351 }, { signature: 7 }, { index: "0" },
    ] as object[]).map((fault): [string, unknown] => [
      JSON.stringify(fault, (_, value: unknown) => (typeof value === "bigint" ? String(value) : value)),
      { status: "updates", updates: [{ revision: 2, changes: [{ type: "set", row: { ...trade(2, 265, 6_000n), ...fault } }] }] }]),
  ];
  for (const [name, message] of broken) {
    const chart = await running([]);
    chart.update(set(row));
    chart.link().send(message);
    assert.equal(chart.failures.length, 1, name);
    assert.deepEqual(brief(chart.view()).slice(-1), ["240 gap 1@5"], name);
    assert.notEqual(chart.view().stream, "live", name);
    chart.link().send(clock(290));
    assert.equal(chart.view().stream, "live", name + ": the next clock message starts a new claim");
    assert.equal(chart.view().slots[4]!.coverage, "gap", name);
    chart.session.close();
  }
  // A revision that never came is a lost message, although the ones around it are fine.
  const chart = await running([]);
  chart.update(set(row));
  chart.skipRevision();
  chart.update(set(trade(2, 270, 6_000n, { commitment: "confirmed" })));
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 gap 2@6"]);
  assert.deepEqual(chart.failures, []);
});

test("a missing revision takes back what the clock claimed since the last one, even on a new connection too", async () => {
  const chart = await running([]);
  chart.update(set(trade(1, 285, 5_000n)));
  for (const at of [315, 340, 365]) {
    await chart.pass(25);
    chart.link().send(clock(at));
  }
  assert.deepEqual(brief(chart.view()).slice(-3), ["240 read 1@5", "300 read -", "360 read -"]);
  // Nothing unfinalized is held, so only the clock messages show how far back the loss can go.
  chart.skipRevision();
  chart.update();
  assert.deepEqual(brief(chart.view()).slice(-3), ["240 gap 1@5", "300 gap -", "360 gap -"]);
  await chart.pass(1);
  assert.deepEqual([chart.ask().request.from, chart.ask().request.to], [T0 + 291, T0 + 366]);

  // The first message of a connection is number 1. When number 2 comes first, its first second is not read.
  const late = live(290);
  late.session.select(MARKET, "1m");
  await late.link().open(T0 + 241);
  late.skipRevision();
  late.update(set(trade(2, 280, 6_000n)));
  late.link().send(clock(290));
  await late.ask().answer(listing([], 240));
  assert.deepEqual(brief(late.view()).slice(-2), ["180 read -", "240 gap 1@6"]);
});

test("a message lost before the connection opens voids the start that it states then", async () => {
  const [first, second] = [trade(1, 245, 5_000n), trade(2, 250, 6_000n)];
  const early = async (...messages: unknown[]): Promise<Live> => {
    const chart = live(290);
    chart.session.select(MARKET, "1m");
    await chart.ask().answer(listing([], 240));
    for (const message of messages) chart.link().send(message);
    await chart.link().open(T0 + 241);
    chart.link().send(clock(290));
    return chart;
  };
  const snapshot = (rows: unknown[], resync = false) => ({ status: "snapshot", resync, snapshot: { network: "devnet", revision: 1, rows } });
  // Messages that all arrive leave the stated start as it is.
  const whole = await early(snapshot([first, second]));
  assert.deepEqual(brief(whole.view()).slice(-2), ["180 read -", "240 read 2@6"]);
  assert.equal(whole.view().history, "ready");

  const losses: [string, unknown, string[], number][] = [
    ["unreadable row", snapshot([first, second, { ...first, id: "other", mint: undefined }]), ["180 read -", "240 gap -"], 241],
    ["first revision is 2", { status: "updates", updates: [{ revision: 2, changes: [set(second)] }] }, ["180 read -", "240 gap 1@6"], 241],
    ["resync", snapshot([second], true), ["180 read -", "240 gap 1@6"], 241],
    ["gap without an end", { status: "gap", from: T0 + 200, to: null }, ["180 gap -", "240 gap -"], 200],
  ];
  for (const [name, message, slots, from] of losses) {
    // An early clock message before the loss does not save the start either.
    for (const before of [[], [clock(230)]]) {
      const chart = await early(...before, message);
      assert.equal(chart.view().stream, "live", name);
      assert.deepEqual(brief(chart.view()).slice(-2), slots, name);
      assert.notEqual(chart.view().slots[4]!.finality, "finalized", name);
      assert.match(caption(renderLiveMarketChart(chart.view())), /history loading - [12] of 5 buckets have gaps$/, name);
      // The history is asked for all of it, and that repairs the bucket.
      await chart.pass(1);
      assert.deepEqual([chart.ask().request.from, chart.ask().request.to], [T0 + from, T0 + 290], name);
      await chart.ask().answer(listing([first, second], 290));
      assert.deepEqual(brief(chart.view()).slice(-2), ["180 read -", "240 pending 2@6"], name);
    }
  }
});

test("a lost update that no revision revealed is a gap once the connection ends", async () => {
  // Nothing unfinalized is held, so only the clock messages show how far back a loss can go.
  const start = async (): Promise<Live> => {
    const chart = await running([]);
    chart.update(set(trade(1, 290, 5_000n)));
    chart.skipRevision();
    await chart.pass(9);
    chart.link().send(clock(299));
    assert.deepEqual(brief(chart.view()).slice(-1), ["240 read 1@5"], "nobody can know of the loss yet");
    return chart;
  };
  const reopened = async (chart: Live): Promise<void> => {
    chart.link().send({ status: "ended" });
    await flush();
    const count = chart.asked.length;
    await chart.pass(1);
    chart.restart();
    await chart.link().open(T0 + 300);
    chart.link().send(clock(300));
    assert.equal(chart.view().stream, "live");
    assert.deepEqual(brief(chart.view()).slice(-2), ["240 gap 1@5", "300 read -"]);
    assert.equal(chart.view().slots[3]!.finality, "provisional");
    assert.equal(chart.asked.length, count + 1);
    assert.equal(chart.ask().request.from, T0 + 291);
    await chart.ask().answer(listing([trade(2, 295, 6_000n)], 300));
    assert.deepEqual(brief(chart.view()).slice(-2), ["240 read 2@6", "300 read -"]);
    assert.equal(chart.view().slots[3]!.finality, "finalized");
  };
  await reopened(await start());

  // An unreadable message in between clears the stream's position, but not what its clock claimed before.
  const torn = await start();
  torn.link().send(null);
  await reopened(torn);
  const revealed = await start();
  revealed.link().send(null);
  revealed.skipRevision();
  revealed.update();
  revealed.link().send(clock(299));
  assert.deepEqual(brief(revealed.view()).slice(-1), ["240 gap 1@5"]);
});

test("a gap without an end and a rollback reach every claimed second, also after a lost message", async () => {
  const at = (n: number, second: number) => set(trade(n, second, 5_000n, { slot: 2_000 + second }));
  const notices: [unknown, number][] = [
    [{ status: "gap", from: T0 + 200, to: null }, 200], [{ status: "rollback", slot: 2_250 }, 250],
  ];
  for (const [notice, from] of notices) {
    for (const before of [[], [null]]) {
      const chart = await running([]);
      chart.update(at(1, 250));
      for (const message of [...before, notice]) chart.link().send(message);
      chart.link().send(clock(290));
      await chart.pass(1);
      assert.deepEqual([chart.ask().request.from, chart.ask().request.to], [T0 + from, T0 + 290], JSON.stringify([before, notice]));
    }
  }
});

test("a resync drops the unfinalized trades the stream no longer lists", async () => {
  const chart = await running([trade(1, 100, 5_000n)]);
  const [kept, lost] = [trade(2, 250, 6_000n, { commitment: "confirmed" }), trade(3, 255, 7_000n, { commitment: "confirmed" })];
  const snapshot = (revision: number, resync: boolean, rows: unknown[]) =>
    ({ status: "snapshot", resync, snapshot: { network: "devnet", revision, rows } });
  chart.link().send(snapshot(4, false, [lost, kept, { id: "sig9:failed", outcome: "failed", blockTime: null }]));
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 read 2@7"]);
  // The next revision is 5. Older ones are part of the snapshot already.
  chart.link().send({ status: "updates", updates: [{ revision: 4, changes: [gone(2)] }] });
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 read 2@7"]);
  chart.link().send(snapshot(8, true, [kept]));
  assert.deepEqual(brief(chart.view()), ["0 read -", "60 read 1@5", "120 read -", "180 read -", "240 gap 1@6"]);
  chart.link().send(snapshot(7, true, []));
  assert.equal(chart.view().slots[4]!.candle?.trades, 1, "an older snapshot changes nothing");
  assert.deepEqual(chart.failures, []);
});

test("held trades and bars are bounded, and what is let go becomes a gap", async () => {
  const chart = await running([10, 70, 130, 190].map((at, n) => trade(n, at, 5_000n)), { maxTrades: 5 });
  chart.update(set(trade(10, 250, 6_000n)));
  assert.equal(chart.view().slots.filter(({ candle }) => candle !== null).length, 5);
  chart.update(set(trade(11, 251, 7_000n)));
  assert.deepEqual(brief(chart.view()), ["0 gap -", "60 gap -", "120 read 1@5", "180 read 1@5", "240 read 2@7"]);
  // A late copy of an evicted trade does not come back as current, and nobody asks for it again.
  chart.update(set(trade(1, 70, 5_000n)));
  assert.equal(chart.view().slots[1]!.candle, null);
  const count = chart.asked.length;
  await chart.pass(5);
  assert.equal(chart.asked.length, count);
  assert.equal(chart.view().history, "ready");

  // The window moves on with the clock and keeps its size.
  await chart.pass(120);
  assert.equal(chart.view().slots.length, 5);
  assert.equal(chart.view().slots[0]!.time, T0 + 120);
  const aged = await running([trade(1, 10, 5_000n), trade(2, 200, 6_000n)]);
  await aged.pass(120);
  assert.equal(aged.view().slots[0]!.time, T0 + 120);
  aged.session.select(MARKET, "5m");
  assert.deepEqual(brief(aged.view())[3], "0 gap 1@6", "the trade before the window is gone, and its seconds are unread again");
  // One second with more trades than the bound is let go as a whole. It is never shown in part.
  const busy = await running([], { maxTrades: 5 });
  busy.update(...[1, 2, 3, 4, 5, 6].map((n) => set(trade(n, 250, BigInt(n) * 1_000n))));
  assert.deepEqual(brief(busy.view()).slice(-1), ["240 gap -"]);
  // Removals during a read are listed up to the same bound. Past it, the read brings in finalized trades only.
  const noisy = live(290, { maxTrades: 5 });
  noisy.session.select(MARKET, "1m");
  await noisy.link().open(T0 + 291);
  noisy.update(...[11, 12, 13, 14, 15, 16].map((n) => gone(n)));
  await noisy.ask().answer(listing([trade(1, 230, 5_000n, { commitment: "confirmed" }), trade(2, 100, 6_000n)], 290, { commitment: "confirmed" }));
  assert.deepEqual(brief(noisy.view()).slice(1, 4), ["60 read 1@6", "120 read -", "180 gap -"]);
  for (const bad of [0, -1, 1.5, Number.NaN, 10_001]) assert.throws(() => live(0, { maxBars: bad }), /maxBars must be/);
  assert.throws(() => live(0, { retryMaxMs: 2 ** 31 }), /retryMaxMs must be/);
});

test("hundreds of separate gaps stay bounded, and none is forgotten", async () => {
  const chart = live(290);
  chart.session.select(MARKET, "5m");
  await chart.link().open(T0 + 291);
  await chart.ask().answer(listing([], 290));
  assert.ok(chart.view().slots.every(({ coverage }) => coverage === "read"));
  const gap = (at: number): void => { chart.link().send({ status: "gap", from: T0 + at, to: T0 + at }); };
  for (let at = -1_190; at < -1_110; at += 2) gap(at);
  for (let at = -890; at <= 290; at += 4) gap(at);
  // A new connection claims the whole time, but that does not settle a doubt.
  chart.link().send({ status: "ended" });
  await flush();
  await chart.pass(1);
  await chart.link().open(T0 - 1_200);
  chart.link().send(clock(290));
  assert.equal(chart.view().stream, "live");
  assert.deepEqual(chart.view().slots.map(({ coverage }) => coverage), ["gap", "gap", "gap", "gap", "gap"]);

  // Hundreds of separate read seconds push out the oldest part, which counts as unread.
  const patchy = live(290);
  patchy.session.select(MARKET, "5m");
  await patchy.link().open(null);
  await patchy.ask().answer(listing([], -901));
  assert.equal(patchy.view().slots[0]!.coverage, "read");
  for (let at = -890; at <= 280; at += 3) {
    patchy.link().send(clock(at));
    patchy.link().send(clock(at + 1));
    patchy.link().send(null);
  }
  assert.equal(patchy.view().slots[0]!.coverage, "gap");
});

test("a long history is read page by page, and a second that spans two pages is complete", async () => {
  const chart = live(290, { pageSize: 2, maxPages: 3 });
  chart.session.select(MARKET, "1m");
  const page = (trades: LiveChartTrade[], next?: string) => listing(trades, 290, next === undefined ? {} : { next });
  await chart.ask().answer(page([trade(1, 280, 9_000n), trade(2, 200, 8_000n)], "a"));
  assert.deepEqual(brief(chart.view()).slice(-2), ["180 gap 1@8", "240 read 1@9"]);
  assert.equal(chart.ask().request.cursor, "a");
  await chart.ask().answer(page([trade(3, 200, 7_000n), trade(4, 150, 6_000n)], "b"));
  assert.deepEqual(brief(chart.view()).slice(-3), ["120 gap 1@6", "180 read 2@7", "240 read 1@9"]);
  assert.equal(chart.asked.length, 3);
  // The page limit ends the read. The older part stays a gap, and later reads skip it.
  await chart.ask().answer(page([trade(5, 100, 5_000n), trade(6, 90, 4_000n)], "c"));
  assert.deepEqual(brief(chart.view()).slice(0, 3), ["0 gap -", "60 gap 2@5", "120 read 1@6"]);
  for (let tick = 0; tick < 20; tick += 1) {
    chart.view();
    await chart.pass(1);
  }
  assert.ok(chart.asked.length > 3);
  assert.ok(chart.asked.slice(3).every(({ request }) => request.from > T0 + 290), "the closed stream only owes new seconds");

  // The oldest second of a page is not complete before the next page, even when it is the first one of its bucket.
  const split = live(290, { pageSize: 2 });
  split.session.select(MARKET, "1m");
  await split.ask().answer(page([trade(1, 280, 9_000n), trade(2, 240, 8_000n)], "a"));
  assert.deepEqual(brief(split.view()).slice(-1), ["240 gap 2@9"]);
  await split.ask().answer(page([trade(3, 240, 7_000n), trade(4, 150, 6_000n)], "b"));
  assert.deepEqual(brief(split.view()).slice(-1), ["240 read 3@9"]);

  // A source that began later says so, and nothing is claimed before that.
  const young = live(290);
  young.session.select(MARKET, "1m");
  await young.ask().answer(listing([trade(1, 280, 9_000n)], 290, { since: T0 + 130 }));
  assert.deepEqual(brief(young.view()), ["0 gap -", "60 gap -", "120 gap -", "180 read -", "240 read 1@9"]);
  // Pages without a trade of this market end at the page limit too.
  const empty = live(290, { maxPages: 3 });
  empty.session.select(MARKET, "1m");
  for (const next of ["a", "b", "c"]) await empty.ask().answer(listing([], 290, { next }));
  assert.equal(empty.asked.length, 3);
  assert.ok(empty.view().slots.every(({ coverage }) => coverage === "gap"));
});

test("a failed, hanging or contradictory history read is labelled and tried again later", async () => {
  const chart = live(290);
  chart.session.select(MARKET, "1m");
  await chart.link().open(T0 + 291);
  chart.link().send(clock(290));
  await chart.ask().fail(new Error("node down"));
  assert.equal(chart.view().history, "failed");
  assert.match(caption(renderLiveMarketChart(chart.view())), /history failed - 5 of 5 buckets have gaps$/);
  assert.equal(chart.failures.at(-1), "history: node down");
  // The waits double: 1, 2 and 4 seconds.
  for (const wait of [1, 2, 4]) {
    const count = chart.asked.length;
    await chart.pass(wait - 0.1);
    assert.equal(chart.asked.length, count);
    await chart.pass(0.1);
    assert.equal(chart.asked.length, count + 1);
    chart.link().send(clock(290));
    await chart.ask().fail(new Error("node down"));
  }
  await chart.pass(8);
  const hanging = chart.ask();
  await chart.pass(15);
  assert.equal(chart.failures.at(-1), "history: the source did not answer in time");
  assert.equal(hanging.signal.aborted, true);
  await hanging.answer(listing([trade(1, 10, 5_000n)], 290));
  assert.ok(chart.view().slots.every(({ candle }) => candle === null), "an answer after the limit is not used");

  const row = trade(1, 100, 5_000n);
  const faults: [string, unknown][] = [
    ["no object", undefined], ["another network", listing([row], 290, { network: "localnet" })],
    ["processed listing", { ...listing([row], 290), commitment: "processed" }],
    ["weaker trade", listing([{ ...row, commitment: "confirmed" }], 290)],
    ["oldest first", { ...listing([], 290), trades: [row, trade(2, 200, 5_000n)] }],
    ["over the limit", { ...listing([], 290), trades: Array.from({ length: 501 }, () => row) }],
    ["no end", { ...listing([row], 290), through: undefined }], ["no start", { ...listing([row], 290), since: null }],
    ["unreadable trade", listing([{ ...row, baseSize: 0n }], 290)], ["empty cursor", listing([row], 290, { next: "" })],
  ];
  for (const [name, page] of faults) {
    const bad = live(290);
    bad.session.select(MARKET, "1m");
    await bad.ask().answer(page);
    assert.equal(bad.view().history, "failed", name);
    assert.ok(bad.view().slots.every(({ candle, coverage }) => candle === null && coverage === "gap"), name);
    await bad.pass(1);
    await bad.ask().answer(listing([row], 291));
    assert.equal(brief(bad.view())[1], "60 read 1@5", name + ": the retry repairs it");
  }
});

test("prices are the exact ratio of the amounts, whatever the venue itself rounded", async () => {
  const chart = await running([]);
  const [base, quote] = [2n ** 63n + 1n, 2n ** 63n + 3n];
  chart.update(
    set(trade(1, 250, 1n, { baseSize: 3n, price: 0.3 })),
    set(trade(2, 251, base, { baseSize: base, price: 1 })),
    set(trade(3, 252, quote, { baseSize: base, price: 1 })),
  );
  const { candle, priceRatios, volumeBase } = chart.view().slots[4]!;
  assert.deepEqual(priceRatios, {
    open: { numerator: "1", denominator: "3" }, low: { numerator: "1", denominator: "3" },
    // Both of the last two are 1 as a float. The exact amounts still tell which one was higher.
    high: { numerator: String(quote), denominator: String(base) }, close: { numerator: String(quote), denominator: String(base) },
  });
  assert.equal(candle?.open, 1 / 3);
  assert.equal(candle?.volumeBase, 2n * base + 3n);
  assert.equal(candle?.volumeQuote, quote + base + 1n);
  assert.equal(volumeBase, 2n * base + 3n);
});

test("trades without a price are counted and never drawn", async () => {
  const chart = await running([]);
  chart.update(
    set(trade(1, 130, 5n, { price: null, quoteMint: "unknown" })), set(trade(2, 190, 0n, { price: 0.001 })),
    set(trade(3, 250, 5_000n)), set(trade(4, 251, 5_000n, { quoteMint: undefined } as object)),
    set(trade(5, 252, 9_000n, { quoteMint: "USD" })), set(trade(6, 253, 9_000n, { mint: "OTHER" })),
  );
  assert.deepEqual(chart.view().slots.slice(2).map(({ status, priceStatus, unpricedTrades, volumeBase, candle }) =>
    [status, priceStatus, unpricedTrades, volumeBase, candle?.trades ?? null]), [
    ["observed", "unknown-denomination", 1, 1_000n, null],
    ["observed", "invalid-amount", 1, 1_000n, null],
    ["observed", "observed", 1, 2_000n, 1],
  ]);
  assert.deepEqual(chart.failures, []);
  // One pool of the pair.
  const pool = live(290);
  pool.session.select({ ...MARKET, pool: "P1" }, "1m");
  pool.update(set(trade(1, 250, 5_000n, { pool: "P1" })), set(trade(2, 251, 9_000n, { pool: "P2" })));
  assert.deepEqual(brief(pool.view()).slice(-1), ["240 gap 1@5"]);
  pool.update(set(trade(3, 252, 9_000n)));
  assert.equal(pool.failures.at(-1), "stream: a trade must name its pool when the market has one");
});

test("a window with only unpriced trades says that they exist, not that nothing traded", async () => {
  const unpriced: [string, LiveChartTrade][] = [
    ["quote token unknown", trade(1, 130, 5n, { price: null, quoteMint: "unknown" })],
    ["quote token left out", trade(1, 130, 5_000n, { quoteMint: undefined } as object)],
    ["nothing paid", trade(1, 130, 0n, { price: 0.001 })],
  ];
  for (const [name, row] of unpriced) {
    for (const from of ["history", "stream"] as const) {
      const chart = await running(from === "history" ? [row] : []);
      if (from === "stream") chart.update(set(row));
      const view = chart.view();
      assert.deepEqual(brief(view), ["0 read -", "60 read -", "120 read -", "180 read -", "240 read -"], name);
      const svg = renderLiveMarketChart(view);
      assert.equal(emptyText(svg), "trades exist without a price", name + ", " + from);
      assert.doesNotMatch(svg, /no trades/, name);
      assert.equal(caption(svg), "devnet 1m - live", name);
      assert.deepEqual([bodies(svg), shades(svg)], [[], []], "the text is the only change");
      assert.ok(isStaticChartSvg(svg), name);
      assert.deepEqual(chart.failures, [], name);
    }
  }

  // Trades of two buckets count together. A gap elsewhere is still named, because more trades can be in it.
  const chart = await running([unpriced[0]![1], trade(2, 190, 0n, { price: 0.001 })]);
  assert.equal(emptyText(renderLiveMarketChart(chart.view())), "trades exist without a price");
  chart.link().send({ status: "gap", from: T0 + 10, to: T0 + 20 });
  const gap = renderLiveMarketChart(chart.view());
  assert.equal(emptyText(gap), "trades exist without a price - others not known");
  assert.deepEqual(shades(gap), ["28.00+180.80"]);
  assert.ok(isStaticChartSvg(gap));
  // One priced trade draws a bar, and the text goes.
  chart.update(set(trade(3, 250, 5_000n)));
  const drawn = renderLiveMarketChart(chart.view());
  assert.equal(emptyText(drawn), null);
  assert.doesNotMatch(drawn, /without a price/);
  assert.deepEqual(bodies(drawn), [842]);
});

test("a window with no trades says that nothing traded, also after its unpriced trade has left", async () => {
  const text = (chart: Live): string | null => emptyText(renderLiveMarketChart(chart.view()));
  const row = trade(1, 250, 5n, { price: null, commitment: "confirmed" });

  // Another market's trades do not count here, and a failed transaction traded nothing.
  const chart = await running([]);
  assert.equal(text(chart), "no trades yet");
  chart.update(
    set(trade(7, 251, 5n, { price: null, mint: "OTHER" })), set(trade(8, 252, 9_000n, { quoteMint: "USD" })),
    { type: "set", row: { id: "sig9", outcome: "failed", signature: "sig9", slot: 1_500 } },
  );
  assert.equal(text(chart), "no trades yet");

  // A rollback takes the trade out. Its second is unknown until the history has read it again.
  chart.update(set(row));
  assert.equal(text(chart), "trades exist without a price");
  chart.update(gone(1));
  assert.equal(text(chart), "trades not known");
  await chart.pass(1);
  chart.link().send(clock(291));
  await chart.ask().answer(listing([], 290));
  assert.equal(text(chart), "no trades yet");
  chart.update(set(row));
  assert.equal(text(chart), "no trades yet", "a late copy from the dead fork does not come back");

  // A correction gives the trade a price.
  const corrected = await running([]);
  corrected.update(set(row));
  assert.equal(text(corrected), "trades exist without a price");
  corrected.update(set(trade(1, 250, 5_000n, { commitment: "confirmed" })));
  assert.equal(text(corrected), null);

  // Time passes, and the trade is older than the window.
  const old = await running([trade(1, 10, 5n, { price: null })]);
  assert.equal(text(old), "trades exist without a price");
  await old.pass(10);
  old.link().send(clock(300));
  assert.equal(old.view().slots[0]!.time, T0 + 60);
  assert.equal(text(old), "no trades yet");
});

test("an open or close whose place in the block is unknown is marked", async () => {
  const cases: [string, Partial<LiveChartTrade>, bigint, boolean][] = [
    ["both places known", {}, 9_000n, false], ["places against the signature order", { signature: "sig0" }, 9_000n, false],
    ["one place unknown", { transactionIndex: undefined } as object, 9_000n, true],
    ["unknown place, same price", { transactionIndex: undefined } as object, 5_000n, false],
    ["same transaction", { signature: "sig1", index: 1, transactionIndex: 1 }, 9_000n, false],
    ["another slot", { transactionIndex: undefined, slot: 9_999 } as object, 9_000n, false],
  ];
  for (const [name, more, quote, uncertain] of cases) {
    const chart = await running([]);
    chart.update(set(trade(2, 250, quote, more)), set(trade(1, 250, 5_000n)));
    const { orderingUncertain, candle } = chart.view().slots[4]!;
    assert.equal(orderingUncertain, uncertain, name);
    assert.deepEqual([candle?.open, candle?.close], [5, Number(quote) / 1_000], name);
  }
});

test("a study over the slots gets no value from a bucket without a price", async () => {
  const chart = await running([trade(1, 10, 5_000n), trade(2, 100, 6_000n), trade(3, 200, 8_000n)]);
  chart.update(set(trade(4, 250, 9_000n, { commitment: "confirmed" })));
  const { slots } = chart.view();
  const values = (requireFinality: boolean) =>
    observedStudySamples(slots, "1m", "close", { requireFinality }).map(({ value, unknown }) => value ?? unknown);
  assert.deepEqual(values(false), [5, 6, "no-observations", 8, 9]);
  assert.deepEqual(values(true), [5, 6, "no-observations", 8, "not-finalized"]);
  const average = sma(observedStudySamples(slots, "1m", "close", { requireFinality: false }), {
    formula: "sma@1", source: "close", period: 2, significantDigits: 6,
  });
  assert.deepEqual(average.points.map((point) => (point.status === "available" ? point.value : point.reason)),
    ["warm-up", 5.5, "unknown-input", "warm-up", 8.5]);
});

test("mainnet, a bad selection and a clock in milliseconds are refused", () => {
  for (const network of ["mainnet", "mainnet-beta", "", undefined]) {
    assert.throws(() => live(0, {}, { network } as unknown as Partial<LiveChartOptions>), /devnet, localnet or synthetic/);
  }
  const chart = live(290);
  chart.session.select(MARKET, "1m");
  for (const market of [null, {}, { mint: "A" }, { mint: "A", quoteMint: "A" }, { ...MARKET, quoteDecimals: 1.5 }, { ...MARKET, pool: "" }]) {
    assert.throws(() => { chart.session.select(market as LiveChartMarket, "1m"); });
  }
  for (const interval of ["1s", "toString", undefined]) {
    assert.throws(() => { chart.session.select(OTHER, interval as Interval); }, /unsupported candle interval/);
  }
  assert.deepEqual([chart.view().market, chart.opened.length, chart.ask().signal.aborted], [MARKET, 1, false], "a refusal changes nothing");
  assert.throws(() => { live(0, {}, { now: () => T0 * 1_000 }).session.select(MARKET, "1m"); }, /Unix seconds/);
});

test("hostile rows are read once and cannot reach a prototype", async () => {
  const chart = await running([]);
  let reads = 0;
  const shifty = { ...trade(1, 250, 5_000n) };
  Object.defineProperty(shifty, "quoteSize", { enumerable: true, get: () => { reads += 1; return reads === 1 ? 5_000n : 1n; } });
  const own = trade(2, 251, 6_000n, { id: "__proto__" });
  chart.update(set(shifty), set(own), set({ ...own, id: "constructor" }));
  assert.equal(reads, 1);
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 read 3@6"]);
  assert.equal(Object.hasOwn(Object.prototype, "id"), false);
  const endless = new Proxy([], { get: (_, key) => (key === "length" ? 4_294_967_295 : undefined) });
  chart.link().send({ status: "updates", updates: endless });
  assert.equal(chart.failures.at(-1), "stream: updates holds more than 10000 entries");
  // Its iterator is not used, so it cannot run forever.
  const looping = [{ type: "set", row: trade(3, 252, 7_000n) }];
  looping[Symbol.iterator] = () => { throw new Error("the iterator was used"); };
  chart.link().send(clock(290));
  chart.link().send({ status: "updates", updates: [{ revision: 9, changes: looping }] });
  assert.equal(chart.view().slots[4]!.candle?.trades, 4);
});

test("closing ends every request, and a page that throws breaks nothing", async () => {
  const chart = live(290, {}, { onChange: () => { throw new Error("page"); }, onFailure: () => { throw new Error("page"); } });
  chart.session.select(MARKET, "1m");
  await chart.link().open(T0 + 200);
  chart.link().send(null);
  chart.link().send(clock(290));
  await chart.ask().answer(listing([trade(1, 100, 5_000n)], 290));
  assert.equal(brief(chart.view())[1], "60 read 1@5");
  assert.ok(Object.isFrozen(chart.view()) && Object.isFrozen(chart.view().slots) && Object.isFrozen(chart.view().slots[1]!.candle));
  chart.session.close();
  assert.equal(chart.session.view(), null);
  assert.ok(chart.asked.concat(chart.opened as unknown as Asked[]).every(({ signal }) => signal.aborted));
  assert.equal(chart.waits.length, 0, "no timer is left");
  chart.link().send(clock(291));
  assert.equal(chart.session.view(), null);
  assert.throws(() => { chart.session.select(MARKET, "1m"); }, /closed/);
  chart.session.close();
});

test("property: any split, order and repetition of the same trades gives the same bars", async () => {
  const spec = fc.array(fc.record({
    at: fc.integer({ min: 0, max: 299 }), quote: fc.bigInt({ min: 1n, max: 2n ** 64n - 1n }), base: fc.bigInt({ min: 1n, max: 2n ** 64n - 1n }),
    copies: fc.array(fc.constantFrom("processed", "confirmed", "finalized" as const), { maxLength: 3 }), order: fc.nat(),
  }), { maxLength: 25 });
  await fc.assert(fc.asyncProperty(spec, async (list) => {
    const all = list.map(({ at, quote, base }, n) => trade(n, at, quote, { baseSize: base, price: 1 }));
    const chart = live(299);
    chart.session.select(MARKET, "1m");
    await chart.link().open(T0);
    const copies = list.flatMap(({ copies: levels, order }, n) =>
      levels.map((commitment, k) => ({ row: { ...all[n]!, commitment }, key: (order * 31 + k * 17) % 101 })));
    copies.sort((a, b) => a.key - b.key);
    const half = copies.length >> 1;
    for (const { row } of copies.slice(0, half)) chart.update(set(row as LiveChartTrade));
    await chart.ask().answer(listing(all, 299));
    for (const { row } of copies.slice(half)) chart.update(set(row as LiveChartTrade));
    const view = chart.view();
    const trades = view.slots.reduce((sum, { candle }) => sum + (candle?.trades ?? 0), 0);
    assert.equal(trades, all.length);
    for (const slot of view.slots) {
      const inside = all.filter(({ blockTime }) => blockTime >= slot.time && blockTime < slot.time + 60);
      assert.equal(slot.volumeBase, inside.length === 0 ? null : inside.reduce((sum, { baseSize }) => sum + baseSize, 0n));
      assert.equal(slot.coverage, "read");
      const { high, low } = slot.priceRatios;
      for (const { baseSize, quoteSize } of inside) {
        assert.ok(quoteSize! * BigInt(high!.denominator) <= BigInt(high!.numerator) * baseSize);
        assert.ok(quoteSize! * BigInt(low!.denominator) >= BigInt(low!.numerator) * baseSize);
      }
    }
    assert.ok(isStaticChartSvg(renderLiveMarketChart(view)));
    chart.session.close();
  }), { numRuns: 60 });
});

test("property: a bucket is read exactly when every second of it was claimed and none is in doubt", async () => {
  const second = fc.integer({ min: 0, max: 290 });
  const step = fc.oneof(
    fc.record({ kind: fc.constant("clock" as const), a: second, b: second }),
    fc.record({ kind: fc.constant("gap" as const), a: second, b: second }),
    fc.record({ kind: fc.constant("history" as const), a: second, b: second }),
  );
  await fc.assert(fc.asyncProperty(second, fc.array(step, { maxLength: 14 }), async (start, steps) => {
    const chart = live(290, { retryBaseMs: 1, retryMaxMs: 1, staleAfterSeconds: 1_000 });
    chart.session.select(MARKET, "1m");
    await chart.link().open(T0 + start);
    // The slow and obvious model: one flag per second.
    const read = new Array<boolean>(291).fill(false);
    let next = start;
    const mark = (from: number, to: number, value: boolean): void => { for (let at = from; at <= to; at += 1) read[at] = value; };
    for (const { kind, a, b } of steps) {
      const [from, to] = [Math.min(a, b), Math.max(a, b)];
      if (kind === "clock") {
        chart.link().send(clock(a));
        if (a >= next) { mark(next, a, true); next = a + 1; }
      } else if (kind === "gap") {
        chart.link().send({ status: "gap", from: T0 + from, to: T0 + to });
        mark(from, to, false);
        next = Math.max(next, to + 1);
      } else {
        await chart.pass(0.002);
        const open = chart.asked.at(-1)!;
        if (open.signal.aborted) continue;
        const { from: low, to: high } = open.request;
        await open.answer(listing([], to, { since: T0 + from }));
        mark(Math.max(low - T0, from), Math.min(high - T0, to), true);
      }
      const view = chart.view();
      for (const slot of view.slots) {
        const at = slot.time - T0;
        const seconds = read.slice(at, Math.min(at + 60, 291));
        assert.equal(slot.coverage === "read", seconds.every(Boolean), kind + " " + from + "-" + to + " slot " + at);
        if (slot.coverage === "pending") assert.ok(seconds.every((known, k) => known || at + k >= next));
      }
    }
    chart.session.close();
  }), { numRuns: 150 });
});

/** How the history of the simulated chain is read. mixed: the first page is confirmed, and older ones are finalized. */
type Listings = "finalized" | "confirmed" | "mixed";

/** A small chain with forks and losses, and two honest sources that watch it. Everything follows from the seed. */
async function simulate(seed: number, level: "processed" | "confirmed", listings: Listings): Promise<Record<"final" | "forks" | "losses" | "hidden" | "early", number>> {
  let state = seed;
  const random = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  const chance = (p: number): boolean => random() < p;
  const chart = live(0, { maxBars: 6, ...(listings === "finalized" ? {} : { pageSize: 10, maxPages: 60 }) });
  /** The chain as it is now, by id. A trade is final once it is 13 seconds old. */
  const chain = new Map<string, LiveChartTrade>();
  const FINAL = 13;
  /** Few trades, each delivered once. Nothing repairs a loss by chance, and often no held trade shows how far back it goes. */
  const quiet = seed % 3 === 0;
  let [now, count, lost, listening, open, joined] = [0, 0, false, false, false, 0];
  const seen = { final: 0, forks: 0, losses: 0, hidden: 0, early: 0 };
  const pending: { asked: Asked; due: number; page: LiveChartHistoryPage }[] = [];
  let [known, connection] = [0, 0];
  let stated: number | null = null;

  const page = ({ from, to, limit, cursor }: LiveChartHistoryRequest): LiveChartHistoryPage => {
    const final = listings === "finalized" || (listings === "mixed" && cursor !== undefined);
    const through = final ? now - FINAL : now;
    // Newest first. The cursor is the last trade of the page before.
    const place = (row: LiveChartTrade): number => (row.blockTime - T0) * 10_000 + row.transactionIndex!;
    const rows = [...chain.values()]
      .filter((row) => row.blockTime >= from && row.blockTime <= Math.min(to, T0 + through) && place(row) < Number(cursor ?? Infinity))
      .sort((a, b) => place(b) - place(a));
    const trades = rows.slice(0, limit).map((row): LiveChartTrade =>
      ({ ...row, commitment: row.blockTime <= T0 + now - FINAL ? "finalized" : "confirmed" }));
    return listing(trades, through, {
      commitment: final ? "finalized" : "confirmed", ...(rows.length > limit ? { next: String(place(trades.at(-1)!)) } : {}),
    });
  };
  /** Each bucket that the chart calls final must hold exactly the trades on chain, unless a loss is still hidden from it. */
  const check = (): void => {
    const view = chart.view();
    if (lost) return;
    const size = view.slots[1]!.time - view.slots[0]!.time;
    for (const { time, finality, candle, coverage, volumeBase } of view.slots) {
      const inside = [...chain.values()].filter(({ blockTime }) => blockTime >= time && blockTime < time + size);
      const old = time - T0 + size <= now - FINAL;
      const same = (candle?.trades ?? 0) === inside.length
        && (candle?.volumeQuote ?? 0n) === inside.reduce((sum, { quoteSize }) => sum + quoteSize!, 0n);
      if (finality === "finalized") { seen.final += 1; assert.ok(same, "seed " + seed + ": a wrong bucket is final at " + (time - T0)); }
      if (coverage === "read" && old && view.stream === "live") assert.ok(same || volumeBase !== null, "seed " + seed + ": trades hidden at " + (time - T0));
    }
  };
  const step = async (honest: boolean): Promise<void> => {
    now += 1;
    await chart.pass(1);
    const changes: LiveChartChange[] = [];
    if (!honest && chance(0.05)) {
      // The last seconds were on a dead fork. Its trades vanish, or land again in another block.
      const back = now - 1 - Math.floor(random() * 6);
      for (const [id, row] of [...chain]) {
        if (row.blockTime < T0 + back) continue;
        chain.delete(id);
        changes.push({ type: "remove", id, reason: "rolled-back" });
        if (!chance(0.6)) continue;
        const moved = { ...row, blockTime: T0 + now, slot: 1_000 + now * 2, quoteSize: row.quoteSize! + 1n };
        chain.set(id, moved);
        changes.push(set({ ...moved, commitment: level }));
      }
      seen.forks += 1;
    }
    for (let n = quiet ? Number(chance(0.1)) : Math.floor(random() * 3); n > 0; n -= 1) {
      count += 1;
      const row = trade(count, now, BigInt(1 + Math.floor(random() * 9_000)));
      chain.set(row.id, row);
      changes.push(set({ ...row, commitment: level }));
    }
    for (const row of chain.values()) if (!quiet && row.blockTime === T0 + now - FINAL) changes.push(set(row));
    if (connection !== chart.opened.length) { connection = chart.opened.length; listening = open = lost = false; chart.restart(); }
    if (!listening && (honest || chance(0.5)) && !chart.link().signal.aborted) {
      listening = true;
      joined = now + 1;
      stated = chance(0.5) ? T0 + joined : null;
    } else if (listening) {
      if (!honest && chance(0.04)) {
        chart.link().send({ status: "ended" });
        await flush();
        listening = open = lost = false;
        seen.losses += 1;
      } else if (!honest && chance(quiet && changes.length > 0 ? 0.4 : open ? 0.05 : 0.2)) {
        chart.skipRevision();
        seen.losses += 1;
        if (chance(0.5)) {
          chart.link().send(chance(0.5) ? null : { status: "gap", from: T0 + now, to: null });
        } else {
          // Nothing reveals this loss before the next revision, or the end of the connection. The clock may go on.
          lost = true;
          seen.hidden += 1;
          if (chance(0.7)) chart.link().send(clock(now));
        }
      } else {
        if (changes.length > 0 || (lost && (honest || !quiet))) { chart.update(...changes); lost = false; }
        if (open || chance(0.3)) chart.link().send(clock(now));
        if (!open) seen.early += 1;
      }
    }
    // Messages can come before the source says it is open.
    if (listening && !open && !chart.link().signal.aborted && (honest || chance(0.5))) {
      open = true;
      await chart.link().open(stated);
    }
    for (; known < chart.asked.length; known += 1) {
      const asked = chart.asked[known]!;
      pending.push({ asked, due: now + Math.floor(random() * 5), page: page(asked.request) });
    }
    for (const entry of pending.splice(0)) {
      if (entry.due > now) pending.push(entry);
      else if (!honest && chance(0.2)) await entry.asked.fail(new Error("node down"));
      else await entry.asked.answer(entry.page);
    }
    check();
  };

  chart.session.select(MARKET, "1m");
  for (let at = 0; at < 200; at += 1) {
    if (chance(0.03)) chart.session.select(MARKET, chance(0.5) ? "1m" : "5m");
    await step(false);
  }
  // Without further faults the chart finds the truth by itself.
  chart.session.select(MARKET, "1m");
  // Dozens of pages take longer.
  for (let at = 0; at < (listings === "finalized" ? 70 : 140); at += 1) await step(true);
  const view = chart.view();
  assert.equal(view.stream, "live", "seed " + seed);
  for (const { time, finality, candle, coverage } of view.slots) {
    const inside = [...chain.values()].filter(({ blockTime }) => blockTime >= time && blockTime < time + 60);
    assert.equal(candle?.trades ?? 0, inside.length, "seed " + seed + " at " + (time - T0));
    assert.equal(candle?.volumeQuote ?? 0n, inside.reduce((sum, { quoteSize }) => sum + quoteSize!, 0n));
    assert.equal(coverage, "read", "seed " + seed + " at " + (time - T0));
    // Nobody reads a confirmed trade again when the notice of its finality was lost, so its bucket stays provisional.
    assert.ok(finality === "unknown" || finality === "finalized" || time - T0 + 60 > now - FINAL || listings !== "finalized" || quiet,
      "seed " + seed + ": not final at " + (time - T0));
  }
  chart.session.close();
  return seen;
}

test("random forks, losses and late answers never make a wrong bucket final, and the chart recovers", async () => {
  const total = { final: 0, forks: 0, losses: 0, hidden: 0, early: 0 };
  for (let seed = 1; seed <= 24; seed += 1) {
    const seen = await simulate(seed, seed % 2 === 0 ? "processed" : "confirmed", "finalized");
    for (const key of ["final", "forks", "losses", "hidden", "early"] as const) total[key] += seen[key];
  }
  // The faults really happened, and the chart called many buckets final.
  assert.ok(total.final > 1_000 && total.forks > 100 && total.losses > 100 && total.hidden > 50 && total.early > 50, JSON.stringify(total));
});

test("confirmed pages, also with finalized ones below them, never make a wrong bucket final or keep a dead trade", async () => {
  for (const listings of ["confirmed", "mixed"] as const) {
    const total = { final: 0, forks: 0, losses: 0, hidden: 0, early: 0 };
    for (let seed = 1; seed <= 12; seed += 1) {
      const seen = await simulate(seed, seed % 2 === 0 ? "processed" : "confirmed", listings);
      for (const key of ["final", "forks", "losses", "hidden", "early"] as const) total[key] += seen[key];
    }
    assert.ok(total.final > 500 && total.forks > 50 && total.losses > 50 && total.hidden > 25 && total.early > 25, listings + " " + JSON.stringify(total));
  }
});

test("the renderer keeps empty places, and refuses a window that does not fit", () => {
  const [bar] = buildCandles([{ timestamp: T0 + 60, price: 2, baseSize: 1n, quoteSize: 2n }], "1m");
  const window = { from: T0, step: 60, count: 4, unknown: [T0 + 180, T0 + 120, T0], caption: "a: b" };
  const svg = renderCandlesSvg([bar!], { window });
  assert.ok(isStaticChartSvg(svg));
  assert.deepEqual(bodies(svg), [367]);
  assert.deepEqual(shades(svg), ["28.00+226.00", "480.00+452.00"]);
  assert.match(svg, />01-15 08:00 UTC<.*>01-15 08:03 UTC</);
  assert.match(renderCandlesSvg([], { window }), />trades not known</);
  assert.match(renderCandlesSvg([], { window: { from: T0, step: 60, count: 4 } }), />no trades yet</);
  const refused: object[] = [
    { from: T0 + 30 }, { from: T0 + 120 }, { count: 1 }, { count: 0 }, { count: 10_001 }, { step: 0 }, { from: -60 },
    { unknown: [T0 + 30] }, { unknown: [T0 + 240] }, { caption: "<b>" }, { caption: "x".repeat(161) }, { caption: "a\n" },
  ];
  for (const fault of refused) assert.throws(() => renderCandlesSvg([bar!], { window: { ...window, ...fault } }), JSON.stringify(fault));
});

test("the renderer names unpriced trades only in an empty chart, and refuses a count that is none", () => {
  const [bar] = buildCandles([{ timestamp: T0 + 60, price: 2, baseSize: 1n, quoteSize: 2n }], "1m");
  const window = { from: T0, step: 60, count: 4 };
  const text = (more: object): string | null => emptyText(renderCandlesSvg([], { window: { ...window, ...more } }));
  assert.equal(text({}), "no trades yet");
  assert.equal(text({ unpricedTrades: undefined }), "no trades yet");
  assert.equal(text({ unpricedTrades: 0 }), "no trades yet");
  assert.equal(text({ unpricedTrades: 0, unknown: [T0] }), "trades not known");
  assert.equal(text({ unpricedTrades: 1 }), "trades exist without a price");
  assert.equal(text({ unpricedTrades: Number.MAX_SAFE_INTEGER, unknown: [] }), "trades exist without a price");
  assert.equal(text({ unpricedTrades: 1, unknown: [T0] }), "trades exist without a price - others not known");
  assert.equal(
    renderCandlesSvg([bar!], { window: { ...window, unpricedTrades: 3 } }), renderCandlesSvg([bar!], { window }),
    "a chart with a candle keeps its bytes");
  for (const count of [-1, 0.5, NaN, Infinity, 2 ** 53, "1", null, 1n, true, [1]]) {
    for (const candles of [[], [bar!]]) {
      assert.throws(() => renderCandlesSvg(candles, { window: { ...window, unpricedTrades: count as number } }),
        /unpriced trades of a chart window/, String(count));
    }
  }
  let reads = 0;
  const once = { ...window, get unpricedTrades(): number { reads += 1; return reads === 1 ? 2 : -1; } };
  assert.equal(emptyText(renderCandlesSvg([], { window: once })), "trades exist without a price");
  assert.equal(reads, 1);
});

/** As running, but the history is confirmed. So nothing is settled yet, and an unfinalized trade can come in anywhere. */
async function following(trades: readonly LiveChartTrade[] = []): Promise<Live> {
  const chart = live(290);
  chart.session.select(MARKET, "1m");
  await chart.link().open(T0 + 241);
  chart.link().send(clock(290));
  await chart.ask().answer(listing(trades, 240, { commitment: "confirmed" }));
  return chart;
}
const snapshotOf = (revision: number, resync: boolean, rows: readonly unknown[], more: object = {}) =>
  ({ status: "snapshot", resync, snapshot: { network: "devnet", revision, rows, ...more } });
/** Transaction n was read `at` seconds after T0. Now a status finds it in this slot, and nobody has read it there. */
const awaited = (n: number, at: number, slot: number, more: Partial<LiveChartAwaited> = {}): LiveChartAwaited =>
  ({ signature: "sig" + n, slot, oldSlot: 1_000 + at * 2, oldBlockTime: T0 + at, mints: ["MINT"], ...more });
/** The seconds after T0 that the next history read asks for. */
async function wanted(chart: Live): Promise<[number, number]> {
  await chart.pass(1);
  const { from, to } = chart.ask().request;
  return [from - T0, to - T0];
}
/** A confirmed history that knows these trades answers until nothing is wanted any more. The stream keeps up with the time. */
async function settle(chart: Live, trades: readonly LiveChartTrade[]): Promise<void> {
  for (let turn = 0; chart.view().history !== "ready"; turn += 1) {
    assert.ok(turn < 60, JSON.stringify(brief(chart.view())));
    const at = chart.view().asOf - T0;
    const { signal, request: { from, to } } = chart.ask();
    const inside = trades.filter(({ blockTime }) => blockTime >= from && blockTime <= to);
    if (!signal.aborted) await chart.ask().answer(listing(inside, at, { commitment: "confirmed" }));
    await chart.pass(1);
    chart.link().send(clock(at + 1));
  }
}

test("a late copy of a rolled-back trade never enters a bar, and the trade comes in once it is proven", async () => {
  const chart = await running([]);
  const real = trade(1, 245, 5_000n, { commitment: "confirmed" });
  const ghost = trade(2, 250, 9_000n, { commitment: "processed" });
  chart.update(set(real), set(ghost));
  chart.update(gone(2));
  assert.deepEqual(await wanted(chart), [250, 250]);
  await chart.ask().answer(listing([real], 290, { commitment: "confirmed" }));
  chart.link().send(clock(291));
  const last = () => {
    const { coverage, candle, volumeBase, unpricedTrades } = chart.view().slots[4]!;
    return [coverage, candle?.trades, candle?.high, candle?.close, volumeBase, unpricedTrades];
  };
  const honest = ["read", 1, 5, 5, 1_000n, 0];
  assert.deepEqual(last(), honest);
  // The dead fork delivers it again at each level. Its block may still be proven, so the history has to read that second once more.
  for (const more of [{}, { commitment: "confirmed" }, { price: null }] as Partial<LiveChartTrade>[]) {
    chart.update(set({ ...ghost, ...more, abandoned: true }));
    assert.deepEqual(last(), ["gap", ...honest.slice(1)], JSON.stringify(more));
    assert.deepEqual(await wanted(chart), [250, 250], JSON.stringify(more));
    await chart.ask().answer(listing([real], 290, { commitment: "confirmed" }));
    chart.link().send(clock(chart.view().asOf - T0));
    assert.deepEqual(last(), honest, JSON.stringify(more));
  }
  chart.link().send(snapshotOf(6, true, [real, { ...ghost, abandoned: true }]));
  assert.deepEqual(last().slice(1), honest.slice(1), "not from a snapshot either");
  assert.equal(caption(renderLiveMarketChart(chart.view())).includes("5m"), false);
  chart.link().send({ status: "updates", updates: [{ revision: 7, changes: [set({ ...ghost, commitment: "confirmed", abandoned: false })] }] });
  assert.deepEqual(last().slice(1), [2, 9, 9, 2_000n, 0]);
  assert.deepEqual(chart.failures, []);
});

test("an abandoned trade that the chart lacks makes its second unread, unless it can never count there", async () => {
  const pooled: LiveChartMarket = { ...MARKET, pool: "POOL" };
  const cases: [string, LiveChartMarket, object, boolean][] = [
    ["this market", MARKET, {}, true], ["no price", MARKET, { price: null, quoteMint: undefined }, true],
    ["no price in another quote token", MARKET, { price: null, quoteMint: "USD" }, true],
    ["no token named", MARKET, { mint: undefined }, true], ["another token", MARKET, { mint: "OTHER" }, false],
    ["any pool of the pair", MARKET, { pool: "ELSE" }, true], ["this pool", pooled, { pool: "POOL" }, true],
    ["no pool named", pooled, {}, true], ["another pool", pooled, { pool: "ELSE" }, false],
    ["another quote token", MARKET, { quoteMint: "USD" }, false], ["no quote token named", MARKET, { quoteMint: undefined }, true],
    ["the last possible second", MARKET, { blockTime: T0 + 350 }, true], ["a second too far ahead", MARKET, { blockTime: T0 + 351 }, false],
    ["finalized seconds", MARKET, { blockTime: T0 + 240 }, false],
  ];
  for (const [name, market, more, unread] of cases) {
    for (const whole of [false, true]) {
      const chart = live(290);
      chart.session.select(market, "1m");
      await chart.link().open(T0 + 241);
      chart.link().send(clock(290));
      await chart.ask().answer(listing([], 240));
      const row = { ...trade(1, 260, 5_000n, { commitment: "processed" }), ...more, abandoned: true } as LiveChartTrade;
      if (whole) chart.link().send(snapshotOf(1, false, [row]));
      else chart.update(set(row));
      const [at, label] = [row.blockTime - T0, name + (whole ? " in a snapshot" : "")];
      if (at <= 290) {
        assert.deepEqual(brief(chart.view()).slice(-2), ["180 read -", unread ? "240 gap -" : "240 read -"], label);
        if (unread) assert.deepEqual(await wanted(chart), [at, at], label);
      }
      // It stays unread below later clock messages.
      for (const now of [315, 340, 365]) { await chart.pass(25); chart.link().send(clock(now)); }
      const slots = brief(chart.view());
      assert.equal(slots.some((slot) => slot.includes("gap")), unread, label + ": " + slots.join());
      assert.ok(slots.every((slot) => slot.endsWith("-")), label);
      assert.deepEqual(chart.failures.filter((failure) => failure.startsWith("stream")), [], label);
    }
  }
});

test("an abandoned copy takes out an equal or weaker one, and that second is then in doubt", async () => {
  const cases: [LiveChartTrade["commitment"], LiveChartTrade["commitment"], string][] = [
    ["confirmed", "confirmed", "120 gap -"], ["confirmed", "finalized", "120 gap -"],
    ["confirmed", "processed", "120 read 1@5"], ["finalized", "confirmed", "120 read 1@5"],
  ];
  for (const [held, copy, slot] of cases) {
    // The history had listed the trade.
    const row = trade(1, 130, 5_000n, { commitment: held });
    const chart = await following([row]);
    chart.update(set({ ...row, commitment: copy, abandoned: true }));
    assert.deepEqual(brief(chart.view()), ["0 read -", "60 read -", slot, "180 read -", "240 read -"], held + " " + copy);
  }
  // After lost messages, a tape that calls the trade abandoned does not list it. The copy held here was stronger.
  const chart = await following();
  const row = trade(1, 260, 5_000n, { commitment: "confirmed" });
  chart.link().send(snapshotOf(3, false, [row]));
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 read 1@5"]);
  chart.link().send(snapshotOf(9, true, [{ ...row, commitment: "processed", abandoned: true }]));
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 gap -"]);
});

test("a trade that moved puts the seconds in doubt from its own to the last claimed one", async () => {
  const slots = { moved: ["120 gap -", "180 gap -", "240 gap -"], other: ["120 gap -", "180 read -", "240 read -"] };
  for (const reason of ["moved", "rolled-back", "not-finalized"] as const) {
    const chart = await following();
    chart.update(set(trade(1, 130, 5_000n, { commitment: "processed" })));
    chart.update(gone(1, reason));
    assert.deepEqual(brief(chart.view()).slice(2), reason === "moved" ? slots.moved : slots.other, reason);
    assert.deepEqual(await wanted(chart), [130, reason === "moved" ? 290 : 130], reason);
  }
  // A lost message clears the stream's own position. What was claimed before it still counts here.
  const chart = await following([trade(9, 200, 7_000n)]);
  chart.update(set(trade(1, 130, 5_000n, { commitment: "processed" })));
  chart.link().send({ status: "gap", from: T0 + 289, to: null });
  chart.update(gone(1, "moved"));
  assert.deepEqual(brief(chart.view()).slice(2), ["120 gap -", "180 gap 1@7", "240 gap -"]);
  // Nothing was claimed after its second, so only that one is in doubt. Later claims count.
  const early = await following();
  early.update(set(trade(1, 295, 5_000n, { commitment: "processed" })));
  early.update(gone(1, "moved"));
  await early.pass(15);
  early.link().send(clock(305));
  assert.deepEqual(brief(early.view()).slice(-2), ["240 gap -", "300 read -"]);
});

test("the seconds of an awaited trade stay a gap, also under later clock messages, until the history covers them", async () => {
  const chart = await following();
  const old = trade(1, 285, 5_000n, { commitment: "processed" });
  const real = trade(1, 302, 8_000n, { commitment: "confirmed" });
  chart.update(set(old));
  chart.awaits(awaited(1, 285, real.slot));
  chart.update(gone(1, "moved"));
  assert.deepEqual(brief(chart.view()).slice(-2), ["180 read -", "240 gap -"]);
  assert.deepEqual(await wanted(chart), [285, 290]);
  await chart.pass(14);
  // The host says that it delivered everything up to here. It did not deliver this one.
  chart.link().send(clock(305));
  assert.equal(chart.view().stream, "live");
  assert.deepEqual(brief(chart.view()).slice(-2), ["240 gap -", "300 gap -"]);
  assert.match(caption(renderLiveMarketChart(chart.view())), /2 of 5 buckets have gaps$/);
  await chart.pass(10);
  chart.link().send(clock(315));
  assert.deepEqual(brief(chart.view()).slice(-1), ["300 gap -"], "also after one more");

  // The first listing covers the old block only. A later one reaches the new block and shows the trade.
  await settle(chart, [real]);
  assert.deepEqual(brief(chart.view()).slice(-2), ["240 read -", "300 read 1@8"]);
  // The tape still waits for its own copy, but the chart has nothing left to wait for.
  chart.update();
  await chart.pass(1);
  chart.link().send(clock(chart.view().asOf - T0));
  assert.deepEqual([chart.view().history, ...brief(chart.view()).slice(-1)], ["ready", "300 read 1@8"]);
  chart.awaits();
  chart.update(set(real));
  assert.deepEqual(brief(chart.view()).slice(-1), ["300 read 1@8"], "and then it counts once");
  assert.deepEqual(chart.failures.filter((failure) => failure.startsWith("stream")), []);
});

test("only a row from the awaited block ends the wait, and no block is awaited later than it can be", async () => {
  const start = async (): Promise<Live> => {
    const chart = await following();
    chart.awaits(awaited(1, 285, 1_600));
    chart.update();
    return chart;
  };
  const row = trade(1, 292, 8_000n, { commitment: "confirmed", slot: 1_600 });
  const failure = { id: "sig1:failed", outcome: "failed", signature: "sig1", slot: 1_600 } as const;
  const ends: [string, readonly unknown[], string][] = [
    ["its trade", [row], "300 read -"], ["its failure", [failure], "300 read -"],
    ["a trade of another pair", [{ ...row, quoteMint: "USD" }], "300 read -"], ["an abandoned copy", [{ ...row, abandoned: true }], "300 read -"],
    ["nothing at all", [], "300 gap -"], ["a row from another block", [{ ...failure, slot: 1_599 }], "300 gap -"],
    ["a failure without its block", [{ ...failure, slot: undefined }], "300 gap -"],
    ["another transaction", [{ ...failure, signature: "sig2" }], "300 gap -"],
  ];
  for (const [name, given, slot] of ends) {
    for (const whole of [false, true]) {
      const chart = await start();
      chart.awaits();
      if (whole) chart.link().send(snapshotOf(8, true, given));
      else chart.update(...given.map((each) => set(each as LiveChartTrade)));
      if (whole) chart.link().send(clock(291));
      await chart.pass(14);
      chart.link().send(clock(304));
      assert.deepEqual(brief(chart.view()).slice(-1), [slot], name + (whole ? " in a snapshot" : ""));
    }
  }
  // The block existed at second 290. A block time runs at most one minute ahead, so second 350 is the last possible one.
  const chart = await start();
  for (const at of [315, 340, 365]) {
    await chart.pass(25);
    chart.link().send(clock(at));
    chart.update();
  }
  assert.deepEqual(brief(chart.view()).slice(-3), ["240 gap -", "300 gap -", "360 read -"]);
  // The end of the connection does not end the doubt. The next one claims all of it, and still nobody has read the trade.
  const torn = await start();
  torn.link().send({ status: "ended" });
  await flush();
  await torn.pass(1);
  torn.restart();
  torn.awaits();
  await torn.link().open(T0 + 285);
  await torn.pass(14);
  torn.link().send(clock(305));
  assert.deepEqual(brief(torn.view()).slice(-2), ["240 gap -", "300 gap -"]);
});

test("seconds that the history read ahead of the stream stay read while a trade is awaited", async () => {
  const chart = live(290);
  chart.session.select(MARKET, "1m");
  await chart.link().open(T0 + 241);
  await chart.ask().answer(listing([], 290, { commitment: "confirmed" }));
  chart.awaits(awaited(1, 250, 1_600));
  chart.update();
  assert.deepEqual(await wanted(chart), [250, 291]);
  await chart.ask().answer(listing([], 280, { commitment: "confirmed" }));
  // The first clock message comes after both listings. It proves nothing about the last ten seconds.
  chart.link().send(clock(291));
  await chart.pass(2);
  assert.deepEqual([chart.ask().request.from, chart.ask().request.to], [T0 + 281, T0 + 291]);
});

test("an awaited trade is looked for from the first second its block can have", async () => {
  const past = [trade(5, 100, 5_000n, { commitment: "confirmed" }), trade(6, 200, 6_000n, { commitment: "confirmed" })];
  const cases: [string, LiveChartAwaited, number | undefined][] = [
    ["a later block", awaited(1, 250, 1_600), 250], ["the old slot", awaited(1, 250, 1_500), 250],
    // Trade 6 is in slot 1400 and trade 5 in slot 1200. A block is no older than those below it.
    ["an earlier block", awaited(1, 250, 1_450), 200], ["the block of trade 6", awaited(1, 250, 1_400), 200],
    ["a much earlier block", awaited(1, 250, 1_399), 100],
    ["a block before all others", awaited(1, 250, 1_100), 0],
    ["no old time", awaited(1, 250, 1_600, { oldBlockTime: null }), 200],
    ["unknown token", awaited(1, 250, 1_600, { mints: null }), 250], ["two tokens", awaited(1, 250, 1_600, { mints: ["OTHER", "MINT"] }), 250],
    ["another token", awaited(1, 250, 1_600, { mints: ["OTHER"] }), undefined],
  ];
  for (const [name, entry, from] of cases) {
    for (const whole of [false, true]) {
      const chart = await following(past);
      const count = chart.asked.length;
      if (whole) chart.link().send(snapshotOf(3, false, [], { awaiting: [entry] }));
      else { chart.awaits(entry); chart.update(); }
      if (from === undefined) {
        await chart.pass(5);
        assert.deepEqual([chart.asked.length, chart.view().slots[4]!.coverage], [count, "pending"], name);
      } else assert.deepEqual(await wanted(chart), [from, 290], name);
    }
  }
  // Nothing in a settled second can be missing.
  const settled = await running(past.map((row) => ({ ...row, commitment: "finalized" as const })));
  settled.awaits(awaited(1, 250, 1_450));
  settled.update();
  assert.deepEqual(await wanted(settled), [241, 290]);
});

test("an evicted trade whose real block is another one leaves, and its real second is looked for", async () => {
  const past = [trade(6, 200, 6_000n, { commitment: "confirmed" })];
  const evicted = (slot?: number): LiveChartChange =>
    ({ type: "remove", id: "sig1:pumpfun:trade:0", reason: "evicted", ...(slot === undefined ? {} : { slot }) });
  const cases: [number | undefined, string[], [number, number]][] = [
    [undefined, ["180 read 1@6", "240 gap 1@9"], [250, 250]], [1_500, ["180 read 1@6", "240 gap 1@9"], [250, 250]],
    [1_450, ["180 gap 1@6", "240 gap -"], [200, 290]],
  ];
  for (const [slot, slots, range] of cases) {
    const chart = await following(past);
    chart.update(set(trade(1, 250, 9_000n, { commitment: "processed" })));
    chart.update(evicted(slot));
    assert.deepEqual(brief(chart.view()).slice(-2), slots, String(slot));
    assert.deepEqual(await wanted(chart), range, String(slot));
  }
});

test("a snapshot of another tape on the same connection is taken, and what the old one claimed is in doubt", async () => {
  const chart = await following();
  const [kept, lost, final] = [
    trade(1, 260, 6_000n, { commitment: "confirmed" }), trade(2, 265, 7_000n, { commitment: "confirmed" }), trade(3, 270, 8_000n),
  ];
  chart.link().send(snapshotOf(40, false, [kept, lost, final]));
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 read 3@8"]);
  chart.link().send(snapshotOf(2, false, [kept]));
  assert.deepEqual(brief(chart.view()).slice(-1), ["240 gap 2@8"], "the finalized trade stays, and the unknown one leaves");
  assert.equal(chart.view().stream, "connecting", "its claim starts anew");
  // Its revisions count from here on. An older resync of it changes nothing.
  chart.link().send({ status: "updates", updates: [{ revision: 3, changes: [set(trade(4, 280, 9_000n, { commitment: "confirmed" }))] }] });
  chart.link().send(clock(290));
  assert.deepEqual([chart.view().stream, ...brief(chart.view()).slice(-1)], ["live", "240 gap 3@9"]);
  const before = chart.view();
  chart.link().send(snapshotOf(2, true, []));
  assert.deepEqual(chart.view(), before);
  assert.deepEqual(await wanted(chart), [260, 290]);
  assert.deepEqual(chart.failures, []);

  // Only finalized trades are held, so only the clock shows how far the old tape was. Any new revision counts.
  for (const revision of [1, 40, 77]) {
    const quiet = await following();
    quiet.link().send(snapshotOf(40, false, [final]));
    await quiet.pass(15);
    quiet.link().send(clock(305));
    assert.deepEqual(brief(quiet.view()).slice(-2), ["240 read 1@8", "300 read -"]);
    quiet.link().send(snapshotOf(revision, false, []));
    assert.deepEqual(brief(quiet.view()).slice(-2), ["240 gap 1@8", "300 gap -"], String(revision));
    assert.deepEqual(await wanted(quiet), [291, 306], String(revision));
  }
});

test("a stream start in milliseconds is a failure, never live, and the connection is opened anew", async () => {
  for (const [since, fine] of [[(T0 + 241) * 1_000, false], [T0 + 351, false], [T0 + 350, true]] as const) {
    const chart = live(290);
    chart.session.select(MARKET, "1m");
    chart.link().send(clock(290));
    await chart.link().open(since);
    chart.link().send(clock(290));
    assert.equal(chart.view().stream, fine ? "live" : "closed", String(since));
    assert.deepEqual(chart.failures, fine ? [] : ["stream: the stream starts ahead of the clock"]);
    assert.ok(chart.view().slots.every(({ coverage }) => coverage === "gap"), "nothing was claimed");
    if (fine) continue;
    assert.equal(chart.link().signal.aborted, true);
    await chart.pass(1);
    assert.equal(chart.opened.length, 2);
    await chart.link().open(T0 + 241);
    chart.link().send(clock(291));
    assert.equal(chart.view().stream, "live");
  }
});

test("an unreadable verdict of the tape counts as a lost message, and each field is read once", async () => {
  const entry = awaited(1, 250, 1_600);
  const faults: [string, object][] = [
    ["no list", { awaiting: "sig1" }], ["no entry", { awaiting: [null] }], ["no signature", { awaiting: [{ ...entry, signature: 7 }] }],
    ["bad slot", { awaiting: [{ ...entry, slot: -1 }] }], ["no old slot", { awaiting: [{ ...entry, oldSlot: undefined }] }],
    ["no old time", { awaiting: [{ ...entry, oldBlockTime: undefined }] }], ["old time ahead", { awaiting: [{ ...entry, oldBlockTime: T0 + 351 }] }],
    ["no mints", { awaiting: [{ ...entry, mints: undefined }] }],
    ["bad mark", { changes: [set({ ...trade(1, 260, 5_000n), abandoned: 1 } as unknown as LiveChartTrade)] }],
    ["bad landing slot", { changes: [{ ...gone(1, "evicted"), slot: "5" }] }],
  ];
  for (const [name, fault] of faults) {
    for (const message of [
      { status: "updates", updates: [{ revision: 1, changes: [], ...fault }] },
      ...("awaiting" in fault ? [snapshotOf(1, false, [], fault)] : []),
    ]) {
      const chart = await running([]);
      chart.update(set(trade(8, 280, 5_000n, { commitment: "confirmed" })));
      chart.link().send(message);
      assert.equal(chart.failures.length, 1, name);
      assert.deepEqual([chart.view().stream, ...brief(chart.view()).slice(-1)], ["connecting", "240 gap 1@5"], name);
    }
  }
  let reads: Record<string, number> = {};
  const counted = <T extends object>(value: T): T => new Proxy(value, {
    get(target, key, receiver) {
      if (typeof key === "string") reads[key] = (reads[key] ?? 0) + 1;
      return Reflect.get(target, key, receiver) as unknown;
    },
  });
  const chart = await following();
  chart.awaits(counted({ ...awaited(1, 250, 1_600), signature: "__proto__" }));
  chart.update();
  assert.deepEqual({ ...reads }, { signature: 1, slot: 1, oldSlot: 1, oldBlockTime: 1, mints: 1 });
  chart.awaits();
  reads = {};
  chart.update(set(counted({ ...trade(1, 260, 5_000n), abandoned: true })));
  assert.deepEqual(["abandoned", "slot", "signature"].map((key) => reads[key]), [1, 1, 1]);
  assert.equal(chart.view().slots[4]!.candle, null);
  assert.equal(Object.hasOwn(Object.prototype, "slot"), false);
});
