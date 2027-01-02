import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import fc from "fast-check";
import {
  createVenueRegistry, LiveProjectionFeed,
  type Commitment, type LiveObservation, type LiveProject, type LiveReadModel,
} from "@bark/projection";
import { encodeBase58, NATIVE_SOL_MINT } from "@bark/solana";
import { DEFAULT_TRENDING_POLICY, MarketDataSeries, rankTrending, scoreTrendingToken, type TrendingPolicy } from "../src/index.js";
import {
  liveWindowStats, type LiveBlock, type LiveFigure, type LiveTokenWindowStats, type LiveWindow, type LiveWindowStatsOptions,
} from "../src/live-window-stats.js";
import { marketPriceChange } from "../src/price-change.js";

/*
 * Synthetic and offline. Addresses and signatures are hashes of a label. They pass the real LiveProjectionFeed, which
 * marks its model `synthetic: false`, as a host's devnet feed does.
 *
 * One slot lasts one second here. The previous window holds slots 100 to 199. The current window holds the slots 200 to 299.
 */
const slotTime = (slot: number): number => 1_800_000_000 + slot;
const block = (slot: number): LiveBlock => ({ slot, blockTime: slotTime(slot) });
const address = (label: string): string => encodeBase58(createHash("sha256").update("address " + label).digest());
const signature = (label: string): string => encodeBase58(createHash("sha512").update("signature " + label).digest());
const MINT = address("mint a"), OTHER = address("mint b"), USD = address("usd");
const venue = (name: string): string => [...createVenueRegistry().values()].find(entry => entry.name === name)!.programId;
const PUMP = venue("pump.fun"), POOL = venue("PumpSwap");
const idOf = (mint: string): string => "solana-devnet:" + mint;
const ID = idOf(MINT);
/** Above 2^53, where a JavaScript number is already wrong. */
const BASE = 9_007_199_254_740_993n, QUOTE = 9_007_199_254_740_995n;
const WINDOW = 100;
const OPTIONS: LiveWindowStatsOptions =
  { asOf: slotTime(300), windowSeconds: WINDOW, read: { from: block(50), to: block(300) }, firstSeenAt: () => slotTime(10) };

interface Trade {
  readonly tx: string;
  readonly slot: number;
  readonly mint?: string;
  readonly payload?: Record<string, unknown>;
  /** Of the transaction in its block, and of the trade in its transaction. */
  readonly position?: number;
  readonly index?: number;
}
const event = ({ tx, slot, mint = MINT, payload = {}, position, index = 0 }: Trade, source: "pumpfun" | "pumpswap"): LiveObservation["events"][number] => ({
  id: signature(tx) + ":" + source + ":trade:" + index, kind: "trade", source, slot, index, blockTime: slotTime(slot), signature: signature(tx), mint,
  ...(position === undefined ? {} : { transactionIndex: position }),
  payload: { price: 0.5, baseSize: BASE, quoteSize: QUOTE, quoteMint: NATIVE_SOL_MINT, quoteDecimals: 9, trader: address("alice"), side: "buy", ...payload },
});
const seen = (commitment: Commitment, ...trades: readonly Trade[]): LiveObservation =>
  ({ commitment, programId: PUMP, events: trades.map(trade => event(trade, "pumpfun")) });
const inPool = (...trades: readonly Trade[]): LiveObservation =>
  ({ commitment: "finalized", programId: POOL, events: trades.map(trade => event(trade, "pumpswap")) });
const newFeed = (options: Partial<ConstructorParameters<typeof LiveProjectionFeed>[0]> = {}) =>
  new LiveProjectionFeed({ network: "devnet", now: () => slotTime(300) * 1000, ...options });
/** A clock that moves on with each reading. It skips whole seconds, because a replayed trade has one. */
const ticking = (): (() => number) => {
  let now = slotTime(300) * 1000;
  return () => ++now % 1000 === 0 ? ++now : now;
};
const feedOf = (...trades: readonly Trade[]): LiveProjectionFeed => {
  const live = newFeed();
  live.observe(seen("finalized", ...trades));
  return live;
};
const lose = (live: LiveProjectionFeed, from: number, to: number): void =>
  live.observe({ commitment: "finalized", programId: PUMP, events: [], gaps: [{ range: { from, to } }] });
/** A trade for `quote` raw units in exchange for `base`. */
const sized = (tx: string, slot: number, quote: bigint, base: bigint, payload: Record<string, unknown> = {}): Trade =>
  ({ tx, slot, payload: { quoteSize: quote, baseSize: base, ...payload } });

/** The stats of one token that the model must hold. */
function stats(from: LiveProjectionFeed | LiveReadModel, options: Partial<LiveWindowStatsOptions> = {}, id = ID): LiveTokenWindowStats {
  const found = liveWindowStats(from instanceof LiveProjectionFeed ? from.read() : from, { ...OPTIONS, ...options }).tokens.find(token => token.id === id);
  assert.ok(found, "the token has a row");
  return found;
}
const exact = <T extends number | bigint>(value: T) => ({ status: "exact", value }) as const;
const atLeast = <T extends number | bigint>(value: T | null) => ({ status: "unknown", atLeast: value }) as const;
const figures = ({ trades, baseVolume, quoteVolume, uniqueBuyers, largestWalletQuote }: LiveWindow): readonly LiveFigure<number | bigint>[] =>
  [trades, baseVolume, quoteVolume, uniqueBuyers, largestWalletQuote];
/** With a volume floor for SOL. Without a floor, every token would be excluded. */
const POLICY: TrendingPolicy = { ...DEFAULT_TRENDING_POLICY, windowSeconds: WINDOW, minUniqueBuyers: 2, minTrades: 2,
  minCurrentEffectiveVolumeQuote: { [NATIVE_SOL_MINT]: 1n } };
const reasonsAgainst = (token: LiveTokenWindowStats) => {
  const score = scoreTrendingToken(token.ranking, OPTIONS.asOf, POLICY);
  return score.status === "excluded" ? score.reasons : [];
};

// ---- Exact totals ----

test("a window that was read in full adds up exactly, over all venues", () => {
  const live = feedOf(
    { tx: "too early", slot: 99 },
    { tx: "previous first", slot: 100, payload: { trader: address("bob"), side: "sell", quoteSize: 7n } },
    { tx: "previous last", slot: 199, payload: { trader: address("bob"), quoteSize: 8n } },
    { tx: "current first", slot: 200, payload: { quoteSize: 3n, baseSize: 5n } },
    { tx: "alice again", slot: 210, payload: { side: "sell" } },
    { tx: "carol", slot: 299, payload: { trader: address("carol"), quoteSize: QUOTE + 1n } },
    { tx: "too late", slot: 300 },
    { tx: "another token", slot: 250, mint: OTHER },
  );
  live.observe(inPool({ tx: "bob in a pool", slot: 220, payload: { trader: address("bob"), quoteSize: 1n, baseSize: 2n } }));
  const model = live.read(), result = liveWindowStats(model, OPTIONS);
  assert.deepEqual([result.revision, result.asOf, result.windowSeconds], [model.revision, slotTime(300), WINDOW]);
  assert.deepEqual(result.tokens.map(token => token.id), [...model.projects.keys()], "one row for each token, in the order of the model");

  const { current, previous, ranking } = stats(live);
  assert.deepEqual(current, {
    from: slotTime(200), to: slotTime(300), missing: [], trades: exact(4), baseVolume: exact(2n * BASE + 7n),
    quoteMint: NATIVE_SOL_MINT, quoteVolume: exact(2n * QUOTE + 5n), uniqueBuyers: exact(3), largestWalletQuote: exact(QUOTE + 3n),
    priceChange: current.priceChange,
  });
  assert.equal(current.priceChange.status, "exact");
  assert.deepEqual(previous, {
    from: slotTime(100), to: slotTime(200), missing: [], trades: exact(2), baseVolume: exact(2n * BASE),
    quoteMint: NATIVE_SOL_MINT, quoteVolume: exact(15n), uniqueBuyers: exact(1), largestWalletQuote: exact(15n),
    priceChange: previous.priceChange,
  });
  assert.deepEqual(ranking, {
    asset: { chain: "solana-devnet", address: MINT }, firstObservedAt: slotTime(10),
    current: { volumeQuote: 2n * QUOTE + 5n, largestWalletVolumeQuote: QUOTE + 3n, quoteMint: NATIVE_SOL_MINT, trades: 4, uniqueBuyers: 3 },
    previous: { volumeQuote: 15n, largestWalletVolumeQuote: 15n, quoteMint: NATIVE_SOL_MINT },
  });
});

test("a quiet window is an exact zero only when it was read in full", () => {
  const live = feedOf({ tx: "previous", slot: 150 });
  assert.deepEqual(figures(stats(live).current), [exact(0), exact(0n), exact(0n), exact(0), exact(0n)]);
  assert.deepEqual([stats(live).current.quoteMint, stats(live).current.priceChange], [null, { status: "unknown", reason: "no-trades" }]);
  assert.deepEqual(stats(live).ranking.current, { volumeQuote: 0n, largestWalletVolumeQuote: 0n, quoteMint: null, trades: 0, uniqueBuyers: 0 });
  lose(live, 250, 250);
  assert.deepEqual(figures(stats(live).current), Array(5).fill(atLeast(null)), "nothing seen is not zero");
});

// ---- A cut history ----

test("201 trades with 200 kept are unknown, and at least 200", () => {
  // Two trades in slot 200, so even the first slot of the window may have lost one.
  const trades = Array.from({ length: 201 }, (_, at): Trade => sized("busy " + at, 200 + Math.floor(at / 3), 10n, 5n, { trader: address("wallet " + at) }));
  const whole = stats(feedOf(...trades.slice(1)));
  assert.deepEqual([whole.current.missing, figures(whole.current)], [[], [exact(200), exact(1_000n), exact(2_000n), exact(200), exact(10n)]]);

  const live = feedOf(...trades), [project] = live.read().projects.values();
  assert.equal(project!.finalized.tradeHistory.status === "observed" && project!.finalized.tradeHistory.value.length, 200, "the feed keeps 200");
  const { current, previous, ranking } = stats(live);
  assert.deepEqual([current.missing, previous.missing], [["cut"], ["cut"]]);
  assert.deepEqual(figures(current), [atLeast(200), atLeast(1_000n), atLeast(2_000n), atLeast(200), atLeast(10n)]);
  assert.deepEqual(figures(previous), Array(5).fill(atLeast(null)));
  assert.deepEqual(current.priceChange, { status: "unknown", reason: "missing-trades" });
  assert.deepEqual([ranking.current, ranking.previous], [
    { volumeQuote: null, largestWalletVolumeQuote: null, quoteMint: NATIVE_SOL_MINT, trades: null, uniqueBuyers: null },
    { volumeQuote: null, largestWalletVolumeQuote: null, quoteMint: null },
  ]);
});

test("a cut history never reads as falling activity", () => {
  // The previous window has 150 trades, the current one 250. The feed keeps the newest 200, which hides the growth.
  const at = (name: string, slot: number, count: number) => Array.from({ length: count }, (_, i): Trade =>
    sized(name + i, slot + i % 90, 10n, 5n, { trader: address("wallet " + i) }));
  const live = feedOf(...at("before ", 105, 150));
  const early = { asOf: slotTime(200), read: { from: block(50), to: block(200) } };
  assert.deepEqual(stats(live, early).current.trades, exact(150));
  live.observe(seen("finalized", ...at("after ", 205, 250)));
  const token = stats(live);
  assert.deepEqual([token.current.trades, token.previous.trades], [atLeast(200), atLeast(null)]);
  assert.deepEqual(reasonsAgainst(token), ["unknown-volume", "unknown-trades", "unknown-buyers"]);
  // The same window as before. All its trades are gone now, but it does not become an empty one.
  assert.deepEqual([stats(live, early).current.missing, stats(live, early).current.trades], [["cut"], atLeast(null)]);
});

test("a cut that lies before a window leaves the window exact", () => {
  // The feed keeps 199 trades of the current window, but only one of the two before it. They come one by one: of trades that come
  // together, each could be the first after a return.
  const live = newFeed({ now: ticking() });
  for (const trade of [{ tx: "gone", slot: 150 }, { tx: "kept", slot: 151 },
    ...Array.from({ length: 199 }, (_, at): Trade => ({ tx: "busy " + at, slot: 200 + at % 100 }))]) live.observe(seen("finalized", trade));
  const { current, previous, ranking } = stats(live);
  assert.deepEqual([current.missing, current.trades], [[], exact(199)]);
  assert.deepEqual([previous.missing, previous.trades], [["cut"], atLeast(1)]);
  assert.equal(ranking.current.trades, 199);
  assert.deepEqual(reasonsAgainst(stats(live)).includes("unknown-volume"), true, "growth over an unknown window is unknown");
});

test("a token that was pushed out and came back has a cut history", () => {
  const live = newFeed({ limits: { maxTokens: 2 } });
  live.observe(seen("finalized", { tx: "1", slot: 210 }));
  live.observe(seen("finalized", { tx: "2", slot: 220, mint: OTHER }, { tx: "3", slot: 230, mint: address("mint c") }));
  assert.ok(!live.read().projects.has(ID), "the feed let it go");
  live.observe(seen("finalized", { tx: "4", slot: 240 }));
  assert.deepEqual([stats(live).current.missing, stats(live).current.trades], [["cut"], atLeast(1)]);
});

/** The feed holds two tokens. It lets MINT go with its trade of slot 210, and takes it back with the one of slot 240. */
function returned(how: "observe" | "replay", now: () => number, comesBack: Commitment = "finalized"): LiveProjectionFeed {
  const live = newFeed({ limits: { maxTokens: 2 }, now });
  live[how](seen("finalized", { tx: "gone", slot: 210 }));
  live[how](seen("finalized", { tx: "2", slot: 220, mint: OTHER }, { tx: "3", slot: 230, mint: address("mint c") }));
  assert.ok(!live.read().projects.has(ID), "the feed let it go");
  live[how](seen(comesBack, { tx: "back", slot: 240 }));
  // The source of the pool is behind. Its trade is now the oldest one. The trade of slot 210 is still missing there.
  live[how](inPool({ tx: "slow", slot: 150 }));
  return live;
}

test("an old trade that comes after the return of a token does not hide what was cut", () => {
  const stopped = slotTime(300) * 1000 + 1;
  // The last two do not show which trade came first: both have one time, or each has its block time.
  for (const live of [returned("observe", ticking()), returned("observe", () => stopped), returned("replay", ticking())]) {
    assert.deepEqual([stats(live).current.missing, stats(live).current.trades], [["cut"], atLeast(1)]);
    assert.deepEqual([stats(live).previous.missing, stats(live).previous.trades], [["cut"], atLeast(1)]);
  }
  const later = (live: LiveProjectionFeed, windowSeconds: number) => {
    const { current } = stats(live, { asOf: slotTime(400), windowSeconds, read: { from: block(50), to: block(400) } });
    return [current.missing, current.trades];
  };
  // Later, the window lies after all of it.
  const live = returned("observe", ticking());
  live.observe(seen("finalized", { tx: "new", slot: 380 }));
  assert.deepEqual(later(live, 50), [[], exact(1)]);
  // After a replay, the first live trade could also be the one that brought the token back. What follows it is whole.
  const replayed = returned("replay", ticking());
  replayed.observe(seen("finalized", { tx: "new", slot: 380 }));
  replayed.observe(seen("finalized", { tx: "newer", slot: 390 }));
  assert.deepEqual([later(replayed, 50), later(replayed, 15)], [[["cut"], atLeast(2)], [[], exact(1)]]);
});

test("a token that only a confirmed trade brought back has a cut history", () => {
  // Finality has reached slot 235. The trade of slot 240 is not final yet. Without it, the feed would refuse the one of slot 150.
  const live = returned("observe", ticking(), "confirmed");
  const { current, previous } = stats(live, { asOf: slotTime(235), windowSeconds: 35, read: { from: block(50), to: block(235) } });
  assert.deepEqual([current.missing, current.trades], [["cut"], atLeast(null)], "the trade of slot 210 is not a quiet window");
  assert.deepEqual([previous.missing, previous.trades], [["cut"], atLeast(null)]);
});

// ---- Gaps ----

test("a gap inside the window gives unknown plus at least", () => {
  const live = feedOf(sized("p1", 120, 4n, 2n), sized("p2", 190, 4n, 2n), sized("c1", 200, 6n, 2n), sized("c2", 290, 9n, 3n));
  assert.deepEqual(stats(live).current.missing, []);
  lose(live, 240, 245);
  const { current, previous, ranking } = stats(live);
  assert.deepEqual(current, {
    from: slotTime(200), to: slotTime(300), missing: ["gap"], trades: atLeast(2), baseVolume: atLeast(5n),
    quoteMint: NATIVE_SOL_MINT, quoteVolume: atLeast(15n), uniqueBuyers: atLeast(1), largestWalletQuote: atLeast(15n),
    priceChange: { status: "unknown", reason: "missing-trades" },
  });
  assert.deepEqual([previous.missing, previous.quoteVolume], [[], exact(8n)], "the window before it is whole");
  assert.deepEqual([ranking.current.volumeQuote, ranking.current.trades, ranking.previous.volumeQuote], [null, null, 8n]);
  assert.ok(reasonsAgainst(stats(live)).includes("unknown-volume"));
});

test("a gap counts for each window that it can reach, and for no other", () => {
  const around = [99, 100, 101, 198, 199, 200, 201, 298, 299, 300, 301];
  const lost = (from: number, to: number) => {
    // Another token trades in every slot around the ends, so each slot there has a known time.
    const live = feedOf({ tx: "mine", slot: 150 }, ...around.map((slot): Trade => ({ tx: "at " + slot, slot, mint: OTHER })));
    lose(live, from, to);
    const { previous, current } = stats(live);
    return [previous.missing.includes("gap"), current.missing.includes("gap")];
  };
  assert.deepEqual([[60, 99], [99, 100], [100, 100], [199, 199], [199, 200], [200, 200], [299, 299], [299, 301], [300, 400], [0, 900]]
    .map(([from, to]) => lost(from!, to!)), [
    [false, false], [true, false], [true, false], [true, false], [true, true], [false, true], [false, true], [false, true], [false, false], [true, true],
  ]);
});

test("a gap counts as inside until a trade shows that it is not", () => {
  const live = feedOf({ tx: "mine", slot: 250 });
  lose(live, 120, 130);
  assert.deepEqual(stats(live).current.missing, ["gap"], "the slots after 50 have no known time");
  live.observe(seen("finalized", { tx: "still too early", slot: 129, mint: OTHER }));
  assert.deepEqual(stats(live).current.missing, ["gap"]);
  // A trade of any token is enough, if it comes after the gap and before the window.
  live.observe(seen("finalized", { tx: "proof", slot: 130, mint: OTHER }));
  assert.deepEqual([stats(live).current.missing, stats(live).previous.missing], [[], ["gap"]]);
  // The host knows the times of two blocks, so nothing else is needed before the first and after the last.
  const ends = feedOf({ tx: "mine", slot: 250 });
  lose(ends, 20, 50);
  lose(ends, 300, 310);
  assert.deepEqual([stats(ends).current.missing, stats(ends).previous.missing], [[], []]);
});

test("a missing transaction is a gap until it arrives", () => {
  const live = feedOf({ tx: "1", slot: 210 }, { tx: "2", slot: 290 });
  live.observe({ commitment: "finalized", programId: PUMP, events: [],
    gaps: [{ range: { from: 200, to: 290 }, holes: [{ slot: 250, signature: signature("late") }] }] });
  assert.deepEqual([stats(live).current.missing, stats(live).current.trades], [["gap"], atLeast(2)]);
  live.observe(seen("finalized", { tx: "late", slot: 250 }));
  assert.deepEqual([stats(live).current.missing, stats(live).current.trades], [[], exact(3)]);
});

test("without a coverage report nothing is exact", () => {
  const model = feedOf({ tx: "1", slot: 210 }).read();
  for (const streamCoverage of [[], model.streamCoverage.filter(stream => stream.commitment === "confirmed")])
    assert.deepEqual([stats({ ...model, streamCoverage }).current.missing, stats({ ...model, streamCoverage }).previous.missing], [["gap"], ["gap"]]);
});

test("where block times contradict the slots, a gap next to them counts as inside", () => {
  const live = feedOf({ tx: "mine", slot: 250 });
  // Slot 210 claims to be from the previous window, and slot 205 claims to be from the current one.
  const other = (tx: string, slot: number, time: number) => ({ ...event({ tx, slot, mint: OTHER }, "pumpfun"), blockTime: slotTime(time) });
  live.observe({ commitment: "finalized", programId: PUMP, events: [other("ahead", 205, 201), other("behind", 210, 199)] });
  lose(live, 206, 209);
  assert.deepEqual([stats(live).previous.missing, stats(live).current.missing], [["gap"], ["gap"]]);
});

// ---- What the feed has read ----

test("only what every source has read is exact", () => {
  const live = feedOf({ tx: "1", slot: 150 }, { tx: "2", slot: 250 });
  const missing = (read: LiveWindowStatsOptions["read"]) => [stats(live, { read }).previous.missing, stats(live, { read }).current.missing];
  const whole: readonly string[] = [], part = ["not-read"];
  assert.deepEqual(missing(null), [part, part], "the host does not know");
  assert.deepEqual(missing({ from: block(99), to: block(300) }), [whole, whole]);
  // An earlier block can share the second in which reading began.
  assert.deepEqual(missing({ from: block(100), to: block(300) }), [part, whole]);
  assert.deepEqual(missing({ from: block(200), to: block(300) }), [part, part]);
  assert.deepEqual(missing({ from: block(99), to: block(299) }), [whole, part], "the last second is missing");
  assert.deepEqual(missing({ from: block(99), to: block(199) }), [part, part]);
  assert.deepEqual(stats(live, { read: null }).current.trades, atLeast(1));
});

test("a feed that stopped does not show a drop in activity", () => {
  const live = feedOf({ tx: "1", slot: 150 }, { tx: "2", slot: 250 }), read = { from: block(50), to: block(300) };
  // The clock moves on, and the feed does not.
  const later = stats(live, { asOf: slotTime(400), read });
  assert.deepEqual([later.current.missing, figures(later.current)], [["not-read"], Array(5).fill(atLeast(null))]);
  assert.deepEqual([later.previous.trades, later.ranking.current.trades], [exact(1), null]);
});

// ---- Trades that say too little ----

test("a trade that could not be read makes its window unknown", () => {
  const broken = { baseSize: 1n << 64n };
  const live = feedOf({ tx: "1", slot: 150 }, { tx: "2", slot: 210 }, { tx: "broken", slot: 220, payload: broken }, { tx: "3", slot: 230 });
  assert.deepEqual([stats(live).previous.missing, stats(live).current.missing], [[], ["unreadable-trade"]]);
  assert.deepEqual([stats(live).current.trades, stats(live).current.baseVolume], [atLeast(2), atLeast(2n * BASE)]);

  // Two deliveries contradict each other, so neither counts.
  const disputed = feedOf({ tx: "1", slot: 150 }, { tx: "2", slot: 210 });
  disputed.observe(seen("finalized", { tx: "2", slot: 210, payload: { baseSize: 1n } }));
  assert.deepEqual([stats(disputed).current.missing, stats(disputed).current.trades], [["unreadable-trade"], atLeast(null)]);

  // Bytes that the decoder does not know. The amounts may no longer be what they were.
  const changed = feedOf({ tx: "1", slot: 210 }, { tx: "2", slot: 220, payload: { layout: "extended-unknown" } });
  assert.deepEqual([stats(changed).current.missing, stats(changed).current.trades, stats(changed).current.quoteVolume],
    [["unreadable-trade"], atLeast(1), atLeast(QUOTE)]);
  assert.deepEqual(stats(changed).previous.missing, []);
});

test("a token without any readable trade is not a quiet one", () => {
  const broken = { baseSize: 1n << 64n };
  const clock = [199, 200].map((slot): Trade => ({ tx: "clock " + slot, slot, mint: OTHER }));
  const inside = stats(feedOf({ tx: "broken", slot: 220, payload: broken }, ...clock));
  // If no trade could be read, the model does not say whether it dropped older ones.
  assert.deepEqual([inside.current.missing, inside.previous.missing], [["cut", "unreadable-trade"], ["cut"]]);
  assert.deepEqual(figures(inside.current), Array(5).fill(atLeast(null)));
  const before = stats(feedOf({ tx: "broken", slot: 150, payload: broken }, ...clock));
  assert.deepEqual([before.current.missing, before.current.trades], [[], exact(0)]);
});

test("a figure is exact only if each trade says enough", () => {
  const of = (payload: Record<string, unknown>) => {
    const { current } = stats(feedOf(sized("1", 210, 4n, 2n), sized("2", 220, 5n, 2n, { trader: address("bob"), ...payload })));
    assert.deepEqual([current.missing, current.trades, current.baseVolume], [[], exact(2), exact(4n)]);
    return [current.quoteMint, current.quoteVolume, current.uniqueBuyers, current.largestWalletQuote];
  };
  const SOL = NATIVE_SOL_MINT;
  assert.deepEqual(of({}), [SOL, exact(9n), exact(2), exact(5n)]);
  assert.deepEqual(of({ side: "sell" }), [SOL, exact(9n), exact(1), exact(5n)]);
  assert.deepEqual(of({ side: undefined }), [SOL, exact(9n), atLeast(1), exact(5n)]);
  assert.deepEqual(of({ trader: undefined }), [SOL, exact(9n), atLeast(1), atLeast(4n)]);
  assert.deepEqual(of({ trader: undefined, side: "sell" }), [SOL, exact(9n), exact(1), atLeast(4n)]);
  assert.deepEqual(of({ price: null, quoteSize: undefined }), [SOL, atLeast(4n), exact(2), atLeast(4n)]);
  // Amounts in two currencies have no sum.
  assert.deepEqual(of({ quoteMint: USD }), [null, atLeast(null), exact(2), atLeast(null)]);
  assert.deepEqual(of({ quoteMint: undefined }), [null, atLeast(null), exact(2), atLeast(null)]);
});

// ---- Price change ----

const changeOf = (...trades: readonly Trade[]) => stats(feedOf(...trades)).current.priceChange;
const unknownFor = (reason: string) => ({ status: "unknown", reason });

test("the price change runs exactly from the first to the last trade inside", () => {
  assert.deepEqual(changeOf(sized("before", 199, 1n, 1n), sized("first", 200, 3n, 7n), sized("middle", 250, 900n, 1n), sized("last", 299, 5n, 6n), sized("after", 300, 1n, 9n)), {
    // 5/6 against 3/7 is 35/18, so 17/18 more.
    status: "exact", change: { numerator: "17", denominator: "18" }, quoteMint: NATIVE_SOL_MINT,
    first: { slot: 200, blockTime: slotTime(200), price: { numerator: "3", denominator: "7" } },
    last: { slot: 299, blockTime: slotTime(299), price: { numerator: "5", denominator: "6" } },
  });
  const of = (...trades: readonly Trade[]) => {
    const found = changeOf(...trades);
    return found.status === "exact" ? found.change.numerator + "/" + found.change.denominator : found.reason;
  };
  assert.equal(of(sized("1", 210, 4n, 1n), sized("2", 220, 1n, 1n)), "-3/4");
  assert.equal(of(sized("1", 210, 4n, 2n), sized("2", 220, 2n, 1n)), "0/1", "two trades at one price are a real 0%");
  // One unit in the last place. A number would give 0.
  assert.equal(of(sized("1", 210, BASE, BASE), sized("2", 220, BASE + 1n, BASE)), "1/" + BASE);
});

test("a price change that nothing proves is unknown and never 0%", () => {
  assert.deepEqual(changeOf(sized("before", 150, 1n, 1n)), unknownFor("no-trades"), "an old price is not carried into the window");
  assert.deepEqual(changeOf(sized("before", 150, 1n, 1n), sized("only", 250, 9n, 1n)), unknownFor("one-trade"));
  assert.deepEqual(changeOf(sized("1", 210, 1n, 1n), sized("2", 220, 0n, 1n)), unknownFor("no-price"));
  assert.deepEqual(changeOf(sized("1", 210, 1n, 0n), sized("2", 220, 1n, 1n)), unknownFor("missing-trades"), "the feed cannot read a trade of nothing");
  const model = feedOf(sized("1", 210, 1n, 1n), sized("2", 220, 1n, 1n)).read(), project = model.projects.get(ID)!, { tradeHistory } = project.finalized;
  const [one, two] = tradeHistory.status === "observed" ? tradeHistory.value : assert.fail();
  for (const value of [[one!, { ...two!, value: { ...two!.value, baseSize: 0n } }], [{ ...one!, value: { ...one!.value, baseSize: 0n } }, two!]]) {
    const changed = Object.freeze({ ...project, finalized: { ...project.finalized, tradeHistory: { ...tradeHistory, value } } }) as LiveProject;
    assert.deepEqual(stats({ ...model, projects: new Map([[ID, changed]]) }).current.priceChange, unknownFor("no-price"));
  }
  assert.deepEqual(changeOf({ tx: "1", slot: 210, payload: { price: null, quoteSize: undefined } }, sized("2", 220, 1n, 1n)), unknownFor("no-price"));
  assert.deepEqual(changeOf(sized("1", 210, 1n, 1n, { quoteMint: USD }), sized("2", 220, 1n, 1n)), unknownFor("no-common-quote"));
  for (const quoteMint of [undefined, "unknown"])
    assert.deepEqual(changeOf(sized("1", 210, 1n, 1n, { quoteMint }), sized("2", 220, 1n, 1n, { quoteMint })), unknownFor("no-common-quote"));
  // What lies between the two ends does not matter for them.
  assert.equal(changeOf(sized("1", 210, 1n, 1n), sized("m", 215, 1n, 1n, { quoteMint: USD }), sized("2", 220, 1n, 1n)).status, "exact");
});

test("trades of one slot need a proven order at both ends", () => {
  const end = sized("end", 290, 1n, 1n), begin = sized("begin", 201, 1n, 1n);
  const at = (slot: number, tx: string, quote: bigint, more: Partial<Trade> = {}): Trade => ({ ...sized(tx, slot, quote, 1n), ...more });
  for (const [slot, far] of [[210, end], [280, begin]] as const) {
    assert.deepEqual(changeOf(far, at(slot, "a", 2n), at(slot, "b", 3n)), unknownFor("order-unknown"));
    assert.deepEqual(changeOf(far, at(slot, "a", 2n, { position: 1 }), at(slot, "b", 3n)), unknownFor("order-unknown"));
    assert.deepEqual(changeOf(far, at(slot, "a", 2n, { position: 4 }), at(slot, "b", 3n, { position: 4 })), unknownFor("order-unknown"), "one place for two");
    assert.equal(changeOf(far, at(slot, "a", 2n), at(slot, "b", 2n)).status, "exact", "at one price, the order makes no difference");
    // The same number in another currency is another price.
    for (const [a, b] of [[NATIVE_SOL_MINT, USD], [USD, NATIVE_SOL_MINT]])
      assert.deepEqual(changeOf(far, sized("a", slot, 2n, 1n, { quoteMint: a }), sized("b", slot, 2n, 1n, { quoteMint: b })), unknownFor("order-unknown"));
    // The position in the block decides, not the order of delivery.
    const found = changeOf(far, at(slot, "a", 2n, { position: 7 }), at(slot, "b", 3n, { position: 4 }));
    assert.equal(found.status === "exact" && (slot === 210 ? found.first : found.last).price.numerator, slot === 210 ? "3" : "2");
    const inOne = changeOf(far, at(slot, "a", 2n, { index: 0 }), at(slot, "a", 3n, { index: 1 }));
    assert.equal(inOne.status === "exact" && (slot === 210 ? inOne.first : inOne.last).price.numerator, slot === 210 ? "2" : "3");
  }
  // One transaction on two venues: each decoder counts its own trades from zero.
  const live = feedOf(end, at(210, "a", 2n, { index: 0, position: 1 }));
  live.observe(inPool(at(210, "a", 3n, { index: 1, position: 1 })));
  assert.deepEqual(stats(live).current.priceChange, unknownFor("order-unknown"));
  // Nor does a block time that falls from one slot to the next.
  const turned = feedOf(sized("late", 230, 5n, 1n));
  turned.observe({ commitment: "finalized", programId: PUMP, events: [{ ...event(sized("early", 220, 1n, 1n), "pumpfun"), blockTime: slotTime(240) }] });
  assert.deepEqual(stats(turned).current.priceChange, unknownFor("order-unknown"));
});

test("the price change equals that of the marketplace candles", () => {
  const start = 1_800_000_000, hour = 3_600, amount = fc.bigInt(1n, (1n << 64n) - 1n);
  assert.equal(start % hour, 0);
  fc.assert(fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: hour - 1 }), amount, amount), { minLength: 1, maxLength: 12 }), drawn => {
    // One candle of an hour is the window itself.
    const trades = [...new Map(drawn.map(trade => [trade[0], trade])).values()];
    const series = new MarketDataSeries({ chain: "solana-devnet", address: MINT });
    series.update(trades.map(([second, quoteSize, baseSize]) => ({ asset: { chain: "solana-devnet", address: MINT }, id: "t" + second, slot: 1_000 + second,
      blockTime: start + second, baseSize, quoteSize, quoteMint: NATIVE_SOL_MINT, commitment: "finalized" as const })));
    const candle = marketPriceChange(series, { asset: { chain: "solana-devnet", address: MINT }, window: "1h", interval: "1h", asOf: start + hour });
    const live = newFeed();
    live.observe({ commitment: "finalized", programId: PUMP, events: trades.map(([second, quoteSize, baseSize]) =>
      ({ ...event({ tx: "t" + second, slot: 1_000 + second, payload: { quoteSize, baseSize } }, "pumpfun"), blockTime: start + second })) });
    const found = stats(live, { asOf: start + hour, windowSeconds: hour,
      read: { from: { slot: 0, blockTime: start - 1 }, to: { slot: 9_999, blockTime: start + hour } } }).current;
    assert.deepEqual([found.trades, found.missing], [exact(trades.length), []]);
    if (trades.length === 1) assert.deepEqual(found.priceChange, unknownFor("one-trade"));
    else assert.deepEqual(found.priceChange.status === "exact" && [found.priceChange.change, found.priceChange.first.price, found.priceChange.last.price],
      [candle.change, candle.baseline.price, candle.current.price]);
  }), { numRuns: 60, seed: 6_811 });
});

// ---- Ranking ----

test("exact figures rank, and a token with an unknown one is left out with a reason", () => {
  const busy = (mint: string, name: string, now: bigint, then: bigint): Trade[] => ["alice", "bob"].flatMap(trader => [
    { ...sized(name + " now " + trader, 250, now, 1n, { trader: address(trader) }), mint },
    { ...sized(name + " then " + trader, 150, then, 1n, { trader: address(trader) }), mint }]);
  const live = feedOf(...busy(MINT, "a", 30n, 10n), ...busy(OTHER, "b", 10n, 10n));
  const rank = (from: LiveProjectionFeed) => rankTrending(liveWindowStats(from.read(), OPTIONS).tokens.map(token => token.ranking), OPTIONS.asOf, POLICY);
  const list = rank(live);
  assert.deepEqual(list.entries.map(entry => [entry.asset.address, entry.components.volumeGrowthPpm, entry.basis.ageSeconds]), [[MINT, 750_000, 290], [OTHER, 500_000, 290]]);
  assert.deepEqual([list.excluded, list.current, list.previous],
    [[], { from: slotTime(200), to: slotTime(300) }, { from: slotTime(100), to: slotTime(200) }], "the windows are those of the ranking");
  live.observe(seen("finalized", { tx: "broken", slot: 260, payload: { baseSize: 1n << 64n } }));
  assert.deepEqual(rank(live).entries.map(entry => entry.asset.address), [OTHER]);
  assert.deepEqual(rank(live).excluded, [{ asset: { chain: "solana-devnet", address: MINT }, reasons: ["unknown-volume", "unknown-trades", "unknown-buyers"] }]);
});

test("the age of a token comes from the host and is never made up", () => {
  const live = feedOf({ tx: "1", slot: 150 }, { tx: "2", slot: 250 }), asked: string[] = [];
  const since = (firstSeenAt: LiveWindowStatsOptions["firstSeenAt"]) => stats(live, { firstSeenAt }).ranking.firstObservedAt;
  assert.equal(since(id => { asked.push(id); return slotTime(20); }), slotTime(20));
  assert.deepEqual(asked, [ID], "asked once, by project id");
  assert.equal(since(() => slotTime(200)), slotTime(150), "an older trade shows that the token is older");
  assert.equal(since(() => null), null, "the first trade that this feed saw is no birthday");
  assert.ok(reasonsAgainst(stats(live, { firstSeenAt: () => null })).includes("unknown-age"));
  for (const bad of [-1, 1.5, NaN, Infinity, undefined, "5"])
    assert.throws(() => since((() => bad) as unknown as LiveWindowStatsOptions["firstSeenAt"]), /must be whole Unix seconds or null/);
});

test("nobody can pay for a better input", () => {
  const model = feedOf({ tx: "1", slot: 150 }, { tx: "2", slot: 250 }).read();
  const paid = { sponsored: true, boost: 9_000n, promoted: true, featured: true, plan: "gold", sale: { price: 1n } };
  const [project] = model.projects.values();
  const boosted = Object.freeze({ ...project!, ...paid, finalized: { ...project!.finalized, ...paid } }) as LiveProject;
  const options = { ...OPTIONS, ...paid };
  assert.deepEqual(liveWindowStats({ ...model, ...paid, projects: new Map([[ID, boosted]]) } as LiveReadModel, options), liveWindowStats(model, OPTIONS));
  const { ranking } = stats(model);
  assert.deepEqual([Object.keys(ranking), Object.keys(ranking.current), Object.keys(ranking.previous)], [
    ["asset", "firstObservedAt", "current", "previous"],
    ["volumeQuote", "largestWalletVolumeQuote", "quoteMint", "trades", "uniqueBuyers"], ["volumeQuote", "largestWalletVolumeQuote", "quoteMint"],
  ]);
});

// ---- Only final trades of this model ----

test("only final trades count", () => {
  const live = feedOf({ tx: "1", slot: 210 });
  live.observe(seen("confirmed", { tx: "2", slot: 220 }, { tx: "3", slot: 230, mint: OTHER }));
  assert.deepEqual(stats(live).current.trades, exact(1));
  assert.deepEqual(liveWindowStats(live.read(), OPTIONS).tokens.map(token => token.id), [ID], "a token without a final trade has no row");
  live.observe(seen("finalized", { tx: "2", slot: 220 }));
  assert.deepEqual(stats(live).current.trades, exact(2));
  assert.deepEqual(liveWindowStats(newFeed().read(), OPTIONS).tokens, []);
});

test("a model that is not live, or contradicts itself, is refused as a whole", () => {
  const live = feedOf({ tx: "1", slot: 210 }), model = live.read(), project = model.projects.get(ID)!, { finalized } = project;
  const refused = (change: object, error: RegExp) => assert.throws(() => liveWindowStats({ ...model, ...change } as LiveReadModel, OPTIONS), error);
  for (const change of [{ synthetic: true }, { synthetic: undefined }, { network: "mainnet", chain: "solana-mainnet" }, { network: "localnet" }, { chain: "solana-localnet" }])
    refused(change, /need a live devnet or localnet model/);
  const holding = (id: string, change: object) => ({ projects: new Map([[id, Object.freeze({ ...project, ...change })]]) });
  const trade = finalized.tradeHistory.status === "observed" ? finalized.tradeHistory.value[0]! : assert.fail();
  const confirmed = "confirmed" as const;
  for (const change of [
    holding(idOf(OTHER), {}), holding(idOf(OTHER), { id: idOf(OTHER) }), holding(ID, { id: idOf(OTHER) }), holding(ID, { synthetic: true }), holding(ID, { network: "localnet" }),
    { projects: new Map([[ID, { ...project }]]) },
    holding(ID, { finalized: { ...finalized, tokenId: { ...finalized.tokenId, commitment: confirmed } } }),
    holding(ID, { finalized: { ...finalized, tokenId: { ...finalized.tokenId, value: { chain: "solana-localnet", address: MINT } } } }),
    // A localnet token that agrees with its own id, in a devnet model.
    holding("solana-localnet:" + MINT, { id: "solana-localnet:" + MINT, finalized: { ...finalized, tokenId: { ...finalized.tokenId, value: { chain: "solana-localnet", address: MINT } } } }),
    holding(ID, { finalized: { ...finalized, tradeHistory: { ...finalized.tradeHistory, commitment: confirmed } } }),
    holding(ID, { finalized: { ...finalized, tradeHistory: { ...finalized.tradeHistory, value: [{ ...trade, commitment: confirmed }] } } }),
    holding(ID, { finalized: { ...finalized, unavailableEvents: [{ ...trade, status: "unavailable", commitment: confirmed }] } }),
  ]) refused(change, /^Error: Inconsistent live read model$/);
  // The rows between two networks do not mix, and localnet works like devnet.
  const local = newFeed({ network: "localnet" });
  local.observe(seen("finalized", { tx: "1", slot: 210 }));
  assert.deepEqual(liveWindowStats(local.read(), OPTIONS).tokens.map(token => token.ranking.asset), [{ chain: "solana-localnet", address: MINT }]);
});

test("a cut or an unread event of no known slot can be anywhere", () => {
  const model = feedOf({ tx: "1", slot: 210 }).read(), project = model.projects.get(ID)!;
  const nowhere = { status: "unknown", coverage: "unknown", commitment: "finalized", source: null, observedAt: null, programId: null, evidence: null, slot: null };
  for (const [change, reason] of [
    [{ unavailableEvents: [nowhere] }, "unreadable-trade"],
    [{ evidenceReferences: [], tradeHistory: { ...project.finalized.tradeHistory, coverage: "truncated" } }, "cut"],
    // Only the label that says "nothing was cut" counts as one.
    [{ evidenceReferences: [], tradeHistory: { ...project.finalized.tradeHistory, coverage: "unknown" } }, "cut"],
  ] as const) {
    const changed = Object.freeze({ ...project, confirmed: { ...project.confirmed, evidenceReferences: [] },
      finalized: { ...project.finalized, ...change } }) as unknown as LiveProject;
    const token = stats({ ...model, projects: new Map([[ID, changed]]) });
    assert.deepEqual([token.current.missing, token.previous.missing], [[reason], [reason]]);
  }
});

test("unusable options are refused, even if there is no token", () => {
  const empty = newFeed().read();
  const refused = (change: object, error: RegExp) => assert.throws(() => liveWindowStats(empty, { ...OPTIONS, ...change } as LiveWindowStatsOptions), error);
  for (const windowSeconds of [0, -1, 1.5, NaN, Infinity, "100", undefined, 1e9]) refused({ windowSeconds }, /whole seconds and room for two windows/);
  for (const asOf of [2 * WINDOW - 1, 0.5, NaN, Infinity, null, undefined, 2 ** 53]) refused({ asOf }, /whole seconds and room for two windows/);
  refused({ firstSeenAt: undefined }, /lookup of when a token was first seen/);
  for (const bad of [{ slot: -1, blockTime: 1 }, { slot: 1.5, blockTime: 1 }, { slot: 1, blockTime: NaN }, { slot: 1 }]) {
    refused({ read: { from: bad, to: block(300) } }, /whole slots and block times/);
    refused({ read: { from: block(0), to: bad } }, /whole slots and block times/);
  }
  refused({ read: { from: block(300), to: block(299) } }, /ends before it starts/);
  refused({ read: { from: { slot: 1, blockTime: 9 }, to: { slot: 2, blockTime: 8 } } }, /ends before it starts/);
  refused({ read: { from: { slot: 2, blockTime: 8 }, to: { slot: 1, blockTime: 9 } } }, /ends before it starts/);
  assert.deepEqual(liveWindowStats(empty, { ...OPTIONS, asOf: 2 * WINDOW }).tokens, []);
});

test("each option is read once", () => {
  const live = feedOf({ tx: "1", slot: 210 }), reads: string[] = [];
  const watched = <T extends object>(value: T, name: string): T => new Proxy(value, { get: (target, key, self) => {
    reads.push(name + String(key));
    return Reflect.get(target, key, self) as unknown;
  } });
  const read = watched({ from: watched(block(50), "from."), to: watched(block(300), "to.") }, "read.");
  assert.deepEqual(liveWindowStats(live.read(), watched({ ...OPTIONS, read }, "")), liveWindowStats(live.read(), OPTIONS));
  assert.deepEqual(reads.sort(), ["asOf", "firstSeenAt", "from.blockTime", "from.slot", "read", "read.from", "read.to", "to.blockTime", "to.slot", "windowSeconds"]);
});

// ---- Against the full truth ----

test("an exact figure is always the truth, and a lower bound never exceeds it", () => {
  const minted = [MINT, OTHER, address("mint c")], wallets = ["alice", "bob", "carol"].map(address);
  // Each second has two slots here. The windows hold slots 20 to 39 and 40 to 59.
  const timeOf = (slot: number): number => 1_800_000_000 + Math.floor(slot / 2);
  const tally = { exact: 0, unknown: 0, changes: 0, exactAfterCut: 0 };
  const drawnTrade = fc.record({ slot: fc.integer({ min: 0, max: 70 }), mint: fc.integer({ min: 0, max: 2 }), wallet: fc.integer({ min: 0, max: 2 }),
    quote: fc.bigInt(1n, 9n), base: fc.bigInt(1n, 9n), sells: fc.boolean(), pooled: fc.boolean() });
  // With fewer tokens than mints, the feed lets tokens go and takes them back. The clock moves on, stops now and then, or stands still.
  const drawnFeed = fc.record({ maxTradesPerToken: fc.integer({ min: 2, max: 40 }), maxTokens: fc.integer({ min: 1, max: 3 }),
    arrival: fc.constantFrom("ticking", "some ties", "one time", "replay"), disorder: fc.constantFrom(1, 20, 1_000) });
  fc.assert(fc.property(
    fc.array(drawnTrade, { minLength: 1, maxLength: 40 }), fc.array(fc.integer({ min: 0, max: 70 }), { maxLength: 3 }),
    fc.integer({ min: 0, max: 24 }), fc.integer({ min: 54, max: 70 }), drawnFeed, fc.infiniteStream(fc.nat()),
    (drawn, lost, from, to, { arrival, disorder, ...limits }, shuffle) => {
      const truth = drawn.map((trade, at) => ({ ...trade, at, time: timeOf(trade.slot) }));
      // The feed reports neither where it starts nor where it stops. It reports only what it loses in between.
      const delivered = truth.filter(({ slot }) => slot >= from && slot <= to && !lost.includes(slot))
        .map(trade => ({ trade, key: trade.slot + (shuffle.next().value as number) % disorder })).sort((a, b) => a.key - b.key).map(({ trade }) => trade);
      const tick = ticking();
      let now = tick();
      const live = newFeed({ limits, now: () => {
        if (arrival === "ticking" || (arrival === "some ties" && (shuffle.next().value as number) % 2 === 0)) now = tick();
        return now;
      } });
      for (const slot of lost) lose(live, slot, slot);
      for (const { slot, mint, wallet, quote, base, sells, pooled, at } of delivered) {
        const { payload, ...rest } = event({ tx: "random " + at, slot, position: at, mint: minted[mint]!,
          payload: { quoteSize: quote, baseSize: base, trader: wallets[wallet]!, side: sells ? "sell" : "buy" } }, pooled ? "pumpswap" : "pumpfun");
        live[arrival === "replay" ? "replay" : "observe"]({ commitment: "finalized", programId: pooled ? POOL : PUMP, events: [{ ...rest, payload, blockTime: timeOf(slot) }] });
      }
      const span = { from: { slot: from, blockTime: timeOf(from) }, to: { slot: to, blockTime: timeOf(to) } };
      const model = live.read(), { tokens } = liveWindowStats(model, { asOf: timeOf(60), windowSeconds: 10, read: span, firstSeenAt: () => null });
      for (const token of tokens) for (const window of [token.current, token.previous]) {
        const real = truth.filter(({ mint, time }) => idOf(minted[mint]!) === token.id && time >= window.from && time < window.to)
          .sort((a, b) => a.slot - b.slot || a.at - b.at);
        const spent = wallets.map((_, wallet) => real.filter(trade => trade.wallet === wallet).reduce((sum, { quote }) => sum + quote, 0n));
        const expected = [real.length, real.reduce((sum, { base }) => sum + base, 0n), real.reduce((sum, { quote }) => sum + quote, 0n),
          new Set(real.filter(({ sells }) => !sells).map(({ wallet }) => wallet)).size, spent.reduce((most, sum) => sum > most ? sum : most, 0n)];
        for (const [at, figure] of figures(window).entries()) {
          if (figure.status === "exact") assert.equal(figure.value, expected[at]);
          else assert.ok(figure.atLeast === null || (figure.atLeast > 0 && figure.atLeast <= expected[at]!), "a lower bound");
          tally[figure.status]++;
          if (figure.status === "exact" && model.projects.get(token.id)!.finalized.tradeHistory.coverage === "truncated") tally.exactAfterCut++;
        }
        assert.equal(window.missing.length === 0, window.trades.status === "exact");
        if (window.priceChange.status !== "exact") continue;
        const { numerator, denominator } = window.priceChange.change, first = real[0]!, last = real.at(-1)!;
        assert.equal(BigInt(numerator) * first.quote * last.base, BigInt(denominator) * (last.quote * first.base - first.quote * last.base));
        tally.changes++;
      }
    }), { numRuns: 2_000, seed: 6_812 });
  assert.ok(tally.exact > 1_000 && tally.unknown > 1_000 && tally.changes > 100 && tally.exactAfterCut > 100, "the draw covers all four: " + JSON.stringify(tally));
});
