import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createLiveMarketChartSession, renderLiveMarketChart, type LiveChartHistoryPage, type LiveChartHistoryRequest,
  type LiveChartMessage, type LiveChartTrade, type LiveChartView,
} from "@bark/chart";
import {
  createLiveTape, eventId, type LiveTape, type LiveTapePolicy, type LiveTapeStep, type LiveTapeSubscription, type StreamCommitment,
} from "../src/index.js";

// The real tape feeds the real chart, the way a host joins them. The trades are synthetic, and no test uses real time.
const T0 = 1_800_000_000;
/** Two slots a second. */
const slotAt = (at: number): number => 1_000 + at * 2;

/** What a transaction does in one block, `at` seconds after T0. The price is quote / 1000. */
interface Copy { readonly at: number; readonly slot: number; readonly base?: bigint; readonly quote?: bigint }

const confirmed = (signature: string, slot: number, level: StreamCommitment = "confirmed") =>
  ({ kind: "status" as const, signature, level, slot, observedSlot: slot });

function deliver(
  tape: LiveTape, signature: string, { at, slot, base = 1_000n, quote = 5_000n }: Copy, commitment: StreamCommitment = "processed", mint = "MINT",
): LiveTapeStep {
  return tape.observe({
    commitment,
    event: {
      id: eventId(signature, 0, "pumpfun", "trade"), kind: "trade", source: "pumpfun", slot, index: 0, blockTime: T0 + at, signature,
      mint, payload: { price: 1, baseSize: base, quoteSize: quote, quoteMint: "QUOTE", side: "buy", trader: "wallet" },
    },
  });
}

/** The same trade as a history lists it. */
function listed(signature: string, { at, slot, base = 1_000n, quote = 5_000n }: Copy, commitment: "confirmed" | "finalized" = "confirmed"): LiveChartTrade {
  return {
    id: eventId(signature, 0, "pumpfun", "trade"), signature, slot, index: 0, blockTime: T0 + at, commitment,
    mint: "MINT", price: 1, baseSize: base, quoteSize: quote, quoteMint: "QUOTE",
  };
}

const page = (trades: readonly LiveChartTrade[], through: number, commitment: "confirmed" | "finalized" = "confirmed"): LiveChartHistoryPage => ({
  network: "devnet", commitment, trades: [...trades].sort((a, b) => b.blockTime - a.blockTime), since: 0, through: T0 + through,
});

function tapeWith(policy: Partial<LiveTapePolicy> = {}): LiveTape {
  return createLiveTape({
    network: "devnet", maxTrades: 100, maxUnfinalizedSlots: 150, maxSubscribers: 4, maxQueuedUpdates: 50, now: () => 0, wallNow: () => 0, ...policy,
  });
}

function subscribeTo(tape: LiveTape): LiveTapeSubscription {
  const joined = tape.subscribe();
  if (joined.status !== "subscribed") throw new Error("refused");
  return joined.subscription;
}

async function flush(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) await new Promise((done) => { setImmediate(done); });
}

interface Asked { readonly request: LiveChartHistoryRequest; readonly signal: AbortSignal; answer(page: LiveChartHistoryPage): Promise<void> }

/** A chart, and a host that passes on every read of a tape as it is. The clock stands `start` seconds after T0. */
function hosted(start: number) {
  let ms = (T0 + start) * 1_000;
  const waits: { due: number; done(): void }[] = [];
  const asked: Asked[] = [];
  const failures: string[] = [];
  const links: { send(message: LiveChartMessage): void; open(since: number | null): Promise<void> }[] = [];
  const session = createLiveMarketChartSession({
    network: "devnet", now: () => ms / 1_000, limits: { maxBars: 5, retryMaxMs: 4_000 },
    onFailure: ({ source, cause }) => { failures.push(source + ": " + (cause instanceof Error ? cause.message : String(cause))); },
    wait: (duration, signal) => new Promise((resolve) => {
      const done = (): void => { const at = waits.indexOf(entry); if (at >= 0) waits.splice(at, 1); resolve(); };
      const entry = { due: ms + duration, done };
      if (signal.aborted) { resolve(); return; }
      waits.push(entry);
      signal.addEventListener("abort", done, { once: true });
    }),
    source: {
      history: (request, signal) => new Promise((resolve) => {
        asked.push({ request, signal, answer: async (given) => { resolve(given); await flush(); } });
      }),
      subscribe: (_, onMessage) => new Promise((resolve) => {
        links.push({ send: onMessage, open: async (since) => { resolve({ since }); await flush(); } });
      }),
    },
  });
  session.select({ mint: "MINT", quoteMint: "QUOTE" }, "1m");
  const chart = {
    session, asked, failures, links,
    ask: (): Asked => asked.at(-1)!,
    send(message: LiveChartMessage): void { links.at(-1)!.send(message); },
    clock(at: number): void { chart.send({ status: "clock", blockTime: T0 + at }); },
    /** Every read that waits. Then the host says that all trades up to this second were delivered. */
    pump(reader: LiveTapeSubscription, at?: number): void {
      for (let read = reader.take(); read.status !== "idle"; read = reader.take()) chart.send(read);
      if (at !== undefined) chart.clock(at);
    },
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
    view: (): LiveChartView => { const view = session.view(); assert.ok(view); return view; },
    /** "start coverage trades@high", the newest `count` buckets. */
    bars: (count = 2): string[] => chart.view().slots.slice(-count)
      .map(({ time, coverage, candle }) => (time - T0) + " " + coverage + " " + (candle === null ? "-" : candle.trades + "@" + candle.high)),
  };
  return chart;
}

/** A tape and a chart that are live at second 290, with everything read and nothing traded. */
async function running(policy: Partial<LiveTapePolicy> = {}) {
  const tape = tapeWith(policy);
  const reader = subscribeTo(tape);
  const chart = hosted(290);
  await chart.links[0]!.open(T0 + 241);
  await chart.ask().answer(page([], 240));
  chart.pump(reader, 290);
  assert.deepEqual([chart.view().stream, ...chart.bars()], ["live", "180 read -", "240 read -"]);
  return { tape, reader, chart };
}

const REAL: Copy = { at: 245, slot: slotAt(245) };
const GHOST: Copy = { at: 250, slot: slotAt(250), quote: 9_000n };

test("a late copy of a rolled-back trade never enters a bar: the high stays real and the count stays one", async () => {
  const { tape, reader, chart } = await running();
  deliver(tape, "sig-real", REAL, "confirmed");
  deliver(tape, "sig-ghost", GHOST);
  chart.pump(reader, 290);
  assert.deepEqual(chart.bars(1), ["240 read 2@9"]);
  tape.rollback({ slot: GHOST.slot - 1 });
  chart.pump(reader, 290);
  assert.deepEqual(chart.bars(1), ["240 gap 1@5"]);
  await chart.pass(1);
  await chart.ask().answer(page([listed("sig-real", REAL)], 291));
  // The dead fork's node delivers it once more, and so does a page that joins now.
  assert.equal(deliver(tape, "sig-ghost", GHOST).status, "applied");
  chart.pump(reader, 291);
  assert.deepEqual([chart.view().stream, ...chart.bars(1)], ["live", "240 gap 1@5"], "its block may still be proven");
  await chart.pass(1);
  assert.deepEqual([chart.ask().request.from, chart.ask().request.to], [T0 + 250, T0 + 250]);
  await chart.ask().answer(page([listed("sig-real", REAL)], 291));
  chart.clock(292);
  assert.deepEqual([chart.view().stream, ...chart.bars(1)], ["live", "240 read 1@5"]);
  assert.equal(chart.view().slots.at(-1)!.volumeBase, 1_000n);
  assert.match(renderLiveMarketChart(chart.view()), />devnet 1m - live</);
  const late = hosted(291);
  await late.links[0]!.open(T0 + 241);
  late.pump(subscribeTo(tape), 291);
  await late.ask().answer(page([], 240));
  assert.deepEqual(late.bars(1), ["240 gap 1@5"]);
  await late.pass(1);
  await late.ask().answer(page([listed("sig-real", REAL)], 291));
  late.clock(292);
  assert.deepEqual(late.bars(1), ["240 read 1@5"]);

  // A stronger commitment proves it, so it comes in for both. A repeat of the proof changes nothing.
  for (let turn = 0; turn < 2; turn += 1) {
    tape.notice(confirmed("sig-ghost", GHOST.slot));
    chart.pump(reader, 291);
    assert.deepEqual(chart.bars(1), ["240 read 2@9"]);
  }
  assert.deepEqual(chart.failures.concat(late.failures), []);
});

test("an unproven trade of the new fork keeps its second a gap, also when its proof never arrives", async () => {
  /** The host passes on only what the tape says. A rollback from second 305 reaches second 303, where another trade lands. */
  const forked = async (mint: string) => {
    const { tape, reader, chart } = await running();
    await chart.pass(15);
    tape.notice({ kind: "clock", observedSlot: slotAt(305) });
    deliver(tape, "sig-dead", { at: 305, slot: slotAt(305), quote: 9_000n }, "processed", mint);
    chart.pump(reader, 305);
    tape.rollback({ slot: landed.slot - 1 });
    assert.equal(deliver(tape, "sig-new", landed, "processed", mint).status, "applied");
    chart.pump(reader, 305);
    const before = chart.bars(1);
    // The status that confirms it is lost. So the tape lets it go at its bound, and nobody knows what it really did.
    tape.notice({ kind: "clock", observedSlot: slotAt(305) + 151 });
    assert.deepEqual(tape.snapshot().rows, []);
    chart.pump(reader);
    await chart.pass(1);
    chart.clock(306);
    return { chart, before };
  };
  const landed: Copy = { at: 303, slot: slotAt(303) };
  const { chart, before } = await forked("MINT");
  assert.deepEqual([before, chart.bars(1)], [["300 gap -"], ["300 gap -"]]);
  assert.deepEqual([chart.ask().request.from, chart.ask().request.to], [T0 + 303, T0 + 305]);
  await chart.ask().answer(page([listed("sig-new", landed)], 306));
  assert.deepEqual([chart.view().stream, chart.view().history, ...chart.bars(1)], ["live", "ready", "300 read 1@5"]);
  assert.deepEqual(chart.failures, []);
  // Trades of another token are nothing that this chart can lack.
  const other = await forked("OTHER");
  assert.deepEqual([other.before, other.chart.bars(1)], [["300 read -"], ["300 read -"]]);
  assert.equal(other.chart.asked.length, 1);
});

test("an awaited trade makes its possible seconds a gap until the history covers them", async () => {
  const moved: Copy = { at: 302, slot: slotAt(302), quote: 8_000n };
  const { tape, reader, chart } = await running();
  await chart.pass(8);
  deliver(tape, "sig-a", { at: 297, slot: slotAt(297) });
  chart.pump(reader, 298);
  await chart.pass(7);
  chart.clock(305);
  assert.deepEqual(chart.bars(), ["240 read 1@5", "300 read -"]);
  tape.notice(confirmed("sig-a", moved.slot));
  chart.pump(reader, 305);
  assert.deepEqual([tape.awaiting(), ...chart.bars()], [["sig-a"], "240 gap -", "300 gap -"]);
  // A later clock message does not make it read. That also holds on a page that joins now.
  await chart.pass(1);
  chart.pump(reader, 306);
  assert.deepEqual(chart.bars(), ["240 gap -", "300 gap -"]);
  const late = hosted(306);
  await late.links[0]!.open(T0 + 290);
  late.pump(subscribeTo(tape), 306);
  await late.ask().answer(page([], 289));
  assert.deepEqual(late.bars(), ["240 gap -", "300 gap -"]);

  // The tape reads the block. That shows the trade, but not that nothing else moved, so the history has to confirm it.
  assert.equal(deliver(tape, "sig-a", moved).status, "applied");
  chart.pump(reader, 306);
  assert.deepEqual(chart.bars(), ["240 gap -", "300 gap 1@8"]);
  for (let turn = 0; chart.view().history !== "ready"; turn += 1) {
    assert.ok(turn < 20, JSON.stringify(chart.bars()));
    if (!chart.ask().signal.aborted) await chart.ask().answer(page([listed("sig-a", moved)].filter(({ blockTime }) => blockTime <= chart.ask().request.to), 306 + turn));
    await chart.pass(1);
    chart.pump(reader, 307 + turn);
  }
  assert.deepEqual(chart.bars(), ["240 read -", "300 read 1@8"]);
  assert.deepEqual(chart.failures.concat(late.failures), []);
});

test("a new tape on the same connection is taken, and the claim of the old one is in doubt", async () => {
  const { tape, reader, chart } = await running();
  deliver(tape, "sig-final", REAL, "finalized");
  for (let n = 0; n < 5; n += 1) deliver(tape, "sig-" + n, { at: 260 + n, slot: slotAt(260 + n) });
  chart.pump(reader, 290);
  await chart.pass(14);
  chart.clock(304);
  assert.deepEqual(chart.bars(), ["240 read 6@5", "300 read -"]);
  // The host restarts its tape. The new one has fewer revisions, and it knows only one of the trades.
  tape.close();
  const next = tapeWith();
  const other = subscribeTo(next);
  deliver(next, "sig-3", { at: 263, slot: slotAt(263) }, "confirmed");
  chart.pump(other);
  assert.deepEqual([chart.view().stream, ...chart.bars()], ["connecting", "240 gap 2@5", "300 gap -"]);
  deliver(next, "sig-new", { at: 304, slot: slotAt(304), quote: 7_000n });
  chart.pump(other, 304);
  assert.deepEqual([chart.view().stream, ...chart.bars()], ["live", "240 gap 2@5", "300 gap 1@7"], "its updates count");
  assert.deepEqual(chart.failures, []);
});

test("an older resync snapshot of the tape still changes nothing", async () => {
  const { tape, chart } = await running({ maxQueuedUpdates: 1 });
  const slow = subscribeTo(tape);
  const first = slow.take();
  for (let n = 0; n < 3; n += 1) deliver(tape, "sig-" + n, { at: 260 + n, slot: slotAt(260 + n) }, "confirmed");
  const older = slow.take();
  assert.ok(first.status === "snapshot" && older.status === "snapshot" && older.resync);
  for (let n = 3; n < 6; n += 1) deliver(tape, "sig-" + n, { at: 260 + n, slot: slotAt(260 + n) }, "confirmed");
  const newer = slow.take();
  assert.ok(newer.status === "snapshot" && newer.resync);
  chart.send(newer);
  chart.clock(290);
  const before = chart.view();
  assert.equal(before.slots.at(-1)!.candle?.trades, 6);
  chart.send(older);
  assert.deepEqual(chart.view(), before);
});

test("a stream that starts in milliseconds is a failure, never live", async () => {
  const tape = tapeWith();
  const reader = subscribeTo(tape);
  const chart = hosted(290);
  await chart.links[0]!.open((T0 + 241) * 1_000);
  chart.pump(reader, 290);
  assert.equal(chart.view().stream, "closed");
  assert.deepEqual(chart.failures, ["stream: the stream starts ahead of the clock"]);
  await chart.pass(1);
  await chart.links[1]!.open(T0 + 241);
  chart.pump(subscribeTo(tape), 291);
  assert.equal(chart.view().stream, "live");
});

/** A deterministic generator (mulberry32), so every run sees the same chain. */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Tally = Record<"read" | "moved" | "unread" | "unproven" | "rollbacks" | "ghosts" | "proven" | "landed" | "tapes" | "resyncs" | "reconnects", number>;

/**
 * A chain whose recent transactions move to other blocks or die, a host with a tape, and a history that knows the chain.
 * Each copy of a trade has its own bit as size, so the volume of a bar tells which copies it counts.
 */
async function simulate(seed: number, tally: Tally): Promise<void> {
  const random = generator(seed);
  const chance = (p: number): boolean => random() < p;
  const below = (n: number): number => Math.floor(random() * n);
  // Small tapes let trades go that are still open, and short queues lose updates.
  const policy = { maxTrades: seed % 3 === 0 ? 3 : 50, maxUnfinalizedSlots: 40, maxQueuedUpdates: 6 };
  // The chain begins here. So even the first history answer covers no second that a trade can still move to.
  let now = 20;
  const chart = hosted(now);
  let tape = tapeWith(policy);
  let reader = subscribeTo(tape);
  let copies = 0;
  /** The copy that is on the chain, as far as the tape knows. Null: it is on a dead fork. */
  const chain = new Map<string, Copy | null>();
  /** Copies that the tape has taken back, and that the chart has heard of. */
  const dead = new Set<bigint>();
  /** Those that no page has read yet. A page that joins a new tape never will. */
  let unheard: bigint[] = [];
  const read = (at?: number): void => {
    chart.pump(reader, at);
    for (const bit of unheard) dead.add(bit);
    unheard = [];
  };
  const plan: { due: number; run(): void }[] = [];
  const later = (seconds: number, run: () => void): void => { plan.push({ due: now + seconds, run }); };
  const pending: { due: number; asked: Asked; page: LiveChartHistoryPage }[] = [];
  let known = 0;
  const copyAt = (at: number, slot = slotAt(at) + below(2)): Copy => {
    copies += 1;
    const bit = 2n ** BigInt(copies);
    return { at, slot, base: bit, quote: bit };
  };
  /** A host says so when the tape cannot take a trade: these seconds may lack one. */
  const missed = (from: number): void => { read(); chart.send({ status: "gap", from: T0 + from, to: T0 + now }); };
  const give = (signature: string, copy: Copy, level?: StreamCommitment): void => {
    const step = deliver(tape, signature, copy, level);
    assert.notEqual(step.status, "refused");
    if (step.status === "ignored" && step.reason !== "superseded") missed(copy.at);
  };
  const land = (signature: string, copy = copyAt(now)): void => {
    chain.set(signature, copy);
    give(signature, copy);
    if (chance(0.3)) later(1 + below(2), () => { if (chain.get(signature) === copy) move(signature, copy); });
    else if (chance(0.2)) { tally.unproven += 1; return; }   // No status of it ever arrives.
    else later(2, () => { if (chain.get(signature) === copy) tape.notice(confirmed(signature, copy.slot)); });
    later(13, () => {
      const last = chain.get(signature);
      // It may have died and landed again since, and then it is too young.
      if (last != null && now - last.at > 9 && chance(0.9)) tape.notice(confirmed(signature, last.slot, "finalized"));
    });
  };
  /** The transaction is really in another block, close to the one that the tape has read. */
  const move = (signature: string, old: Copy): void => {
    const at = Math.min(now, old.at - 2 + below(5));
    const copy = copyAt(at, slotAt(at) + below(2));
    if (copy.slot === old.slot) return;
    chain.set(signature, copy);
    tally.moved += 1;
    const step = tape.notice(confirmed(signature, copy.slot));
    if (step.status === "applied") unheard.push(old.base!);
    // This tape does not hold the trade, so it cannot tell the chart.
    if (step.status === "ignored") missed(Math.min(old.at, copy.at));
    else if (chance(0.7)) later(below(9), () => { if (chain.get(signature) === copy) give(signature, copy, "confirmed"); });
    else tally.unread += 1;
  };
  const rollback = (): void => {
    const slot = slotAt(now - 1 - below(2));
    const seen = tape;
    const held = new Set(tape.rollback({ slot }).removed);
    read();
    if (chance(0.5)) chart.send({ status: "rollback", slot });
    tally.rollbacks += 1;
    for (const [signature, copy] of chain) {
      if (copy === null || copy.slot <= slot || copy.at < now - 2) continue;
      chain.set(signature, null);
      if (held.has(eventId(signature, 0, "pumpfun", "trade"))) dead.add(copy.base!);
      else missed(copy.at);
      const fate = random();
      // A new tape knows nothing of this rollback, so its host does not follow the dead fork.
      if (fate < 0.7) later(1 + below(3), () => { if (chain.get(signature) === null && tape === seen) { tally.ghosts += 1; give(signature, copy); } });
      if (fate < 0.3) {
        later(5 + below(4), () => {
          if (chain.get(signature) !== null) return;
          tally.proven += 1;
          chain.set(signature, copy);
          dead.delete(copy.base!);
          give(signature, copy, "confirmed");
        });
      } else if (fate > 0.5) later(4 + below(6), () => { if (chain.get(signature) === null) { tally.landed += 1; land(signature); } });
    }
    // The new fork can have a trade in the abandoned slots.
    const next = slot + 1 + below(2);
    if (copies < 55 && chance(0.7)) land("sig-" + chain.size, copyAt((next - slotAt(0)) >> 1, next));
  };
  /** Every bar that counts as read holds exactly the chain's trades. No bar holds a copy that the tape took back. */
  const check = (): void => {
    for (const { time, coverage, volumeBase } of chart.view().slots) {
      const start = time - T0;
      const there = [...chain.values()].reduce((sum, copy) => (copy !== null && copy.at >= start && copy.at < start + 60 ? sum + copy.base! : sum), 0n);
      const where = "seed " + seed + " at " + now + ", bar " + start;
      for (const bit of dead) assert.equal((volumeBase ?? 0n) & bit, 0n, where + " counts a trade that did not happen");
      if (coverage !== "read") continue;
      tally.read += 1;
      assert.equal(volumeBase ?? 0n, there, where + " is read but wrong");
    }
  };
  const step = async (faults: boolean): Promise<void> => {
    now += 1;
    await chart.pass(1);
    for (let slot = slotAt(now); slot < slotAt(now) + 2; slot += 1) tape.notice({ kind: "clock", observedSlot: slot });
    if (faults && chance(0.35) && copies < 55) land("sig-" + chain.size);
    if (faults && chance(0.04)) rollback();
    for (const entry of plan.splice(0)) {
      if (entry.due > now) plan.push(entry);
      else entry.run();
    }
    if (faults && chance(0.02)) {
      // The host starts a new tape, on this connection or on a new one.
      tally.tapes += 1;
      tape.close();
      tape = tapeWith(policy);
      reader = subscribeTo(tape);
      unheard = [];
      if (chance(0.5)) {
        tally.reconnects += 1;
        chart.send({ status: "ended" });
        await flush();
      }
    }
    if (chart.links.length > open) {
      open = chart.links.length;
      reader = subscribeTo(tape);
      // Only what comes after the first read is sure to arrive, because a small tape has let older trades go.
      read();
      await chart.links.at(-1)!.open(T0 + now + 1);
    }
    // A slow page does not read for a while. The host says nothing about the time then, and nobody can judge the bars.
    const reads = !faults || chance(0.6);
    if (reads) {
      if (tape.counts().resyncs > 0) tally.resyncs += 1;
      read(now);
    }
    for (; known < chart.asked.length; known += 1) {
      const asked = chart.asked[known]!;
      const { from, to } = asked.request;
      // Nothing moves or dies that long after its block.
      const [through, level] = seed % 2 === 0 ? [now - 6, "confirmed" as const] : [now - 15, "finalized" as const];
      const trades = [...chain].flatMap(([signature, copy]) =>
        (copy === null || copy.at > through || T0 + copy.at < from || T0 + copy.at > to ? [] : [listed(signature, copy, level)]));
      pending.push({ due: now + below(3), asked, page: page(trades, through, level) });
    }
    for (const entry of pending.splice(0)) {
      if (entry.due > now) pending.push(entry);
      else await entry.asked.answer(entry.page);
    }
    if (reads) check();
  };
  let open = 0;
  for (let at = 0; at < 200; at += 1) await step(true);
  for (let at = 0; at < 130; at += 1) await step(false);
  assert.equal(chart.view().stream, "live", "seed " + seed);
  // An honest history repairs everything that is old enough for it.
  for (const { time, coverage } of chart.view().slots.slice(0, -2)) assert.equal(coverage, "read", "seed " + seed + ", bar " + (time - T0));
  assert.deepEqual(chart.failures.filter((failure) => !failure.includes("in time")), []);
  chart.session.close();
}

test("on random chains no bar counts a trade that the tape took back, and no bar is read while it lacks one", async () => {
  const tally: Tally = { read: 0, moved: 0, unread: 0, unproven: 0, rollbacks: 0, ghosts: 0, proven: 0, landed: 0, tapes: 0, resyncs: 0, reconnects: 0 };
  for (let seed = 1; seed <= 60; seed += 1) await simulate(seed, tally);
  for (const [name, count] of Object.entries(tally)) assert.ok(count > 20, name + " was hardly tested: " + JSON.stringify(tally));
});
