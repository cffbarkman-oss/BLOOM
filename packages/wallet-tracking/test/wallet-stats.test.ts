import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import { WalletTrackingInputError } from "../src/index.js";
import { readPortfolioCandleClose, type PortfolioCandleRequest,
  type PortfolioCandleSource } from "../src/portfolio-candles.js";
import { walletStats, type WalletStats, type WalletStatsFill } from "../src/wallet-stats.js";

const wallet = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const ADDRESS = wallet(7);
const OTHER = wallet(8);
const MINT_A = wallet(9);
const MINT_B = wallet(10);
const QUOTE = wallet(12);
const OTHER_QUOTE = wallet(14);
const epoch = 1_800_000_000;
const options = { chain: "solana-localnet", quoteMint: QUOTE } as const;

/** One synthetic fill; block time follows the slot unless overridden. */
function fill(mint: string, slot: number, side: WalletStatsFill["side"], baseUnits: bigint,
  quoteUnits: bigint | "unknown", overrides: Partial<WalletStatsFill> = {}): WalletStatsFill {
  const base = {
    synthetic: true as const, chain: "solana-localnet" as const, address: ADDRESS, mint, side, baseUnits, quoteUnits,
    quoteMint: QUOTE, blockTime: epoch + slot, slot, transactionIndex: 0, eventIndex: 0, ...overrides,
  };
  const tag = mint === MINT_A ? "a" : mint === MINT_B ? "b" : "x";
  return { ...base, id: overrides.id ?? `fill-${tag}-${slot}-${String(base.transactionIndex)}-${String(base.eventIndex)}-${side}` };
}
function mintRow(stats: WalletStats, mint: string) {
  const row = stats.mints.find(entry => entry.mint === mint);
  assert.ok(row, "missing mint row");
  return row;
}
function refused(run: () => unknown, message?: RegExp) {
  assert.throws(run, (error: unknown) => error instanceof WalletTrackingInputError && error.code === "bad_request" &&
    (message === undefined || message.test(error.message)));
}

// Each position is one outcome, whatever its sells did on their own.
// Mint A, first position: one lot sold at +200 (10 s) then -300 (30 s), so a
// loss of 100 held (40*10 + 60*30)/100 = 22 s. Second position: +30, held 5 s.
// Mint B: two lots sold at +50 then -50, so break-even, held
// (10*20 + 5*18 + 5*20)/20 = 19.5 s, rounded down to 19.
const roundTrips: readonly WalletStatsFill[] = [
  fill(MINT_A, 1, "buy", 100n, 1000n),
  fill(MINT_A, 11, "sell", 40n, 600n),
  fill(MINT_A, 31, "sell", 60n, 300n),
  fill(MINT_A, 41, "buy", 10n, 100n),
  fill(MINT_A, 46, "sell", 10n, 130n),
  fill(MINT_B, 2, "buy", 10n, 100n),
  fill(MINT_B, 4, "buy", 10n, 300n),
  fill(MINT_B, 22, "sell", 15n, 300n),
  fill(MINT_B, 24, "sell", 5n, 100n),
];

describe("wallet stats from observed fills", () => {
  test("FIFO round trips give exact win rate, hold and realized PnL", () => {
    const stats = walletStats(ADDRESS, roundTrips, options);
    assert.equal(stats.synthetic, true);
    assert.equal(stats.address, ADDRESS);
    assert.equal(stats.quoteMint, QUOTE);
    assert.equal(stats.coverage, "partial");
    assert.deepEqual(stats.span, { first: epoch + 1, last: epoch + 46 });
    assert.equal(stats.fills, 9);
    assert.equal(stats.sells, 5);
    // Five sells, but three separate positions, so three outcomes.
    assert.equal(stats.positions, 3);
    assert.deepEqual([stats.wins, stats.losses, stats.breakeven, stats.unknownOutcomes], [1, 1, 1, 0]);
    // Unreduced: the denominator is the positions; break-even counts there, not as a win.
    assert.deepEqual(stats.winRate, { numerator: 1, denominator: 3 });
    // Position holds 22, 5 and 19 seconds; their mean 15.33 rounds down.
    assert.equal(stats.averageHoldSeconds, 15);
    assert.equal(stats.realizedPnlQuoteUnits, "-70");
    assert.equal(stats.smallSample, true);
    assert.equal(stats.minimumSample, 20);
    assert.deepEqual(stats.unknownReasons, []);

    const a = mintRow(stats, MINT_A);
    assert.deepEqual([a.fills, a.sells, a.positions, a.wins, a.losses, a.breakeven], [5, 3, 2, 1, 1, 0]);
    assert.deepEqual(a.winRate, { numerator: 1, denominator: 2 });
    assert.equal(a.averageHoldSeconds, 13);
    assert.equal(a.realizedPnlQuoteUnits, "-70");
    const b = mintRow(stats, MINT_B);
    assert.deepEqual([b.fills, b.sells, b.positions, b.wins, b.losses, b.breakeven], [4, 2, 1, 0, 0, 1]);
    assert.deepEqual(b.winRate, { numerator: 0, denominator: 1 });
    assert.equal(b.averageHoldSeconds, 19);
    assert.equal(b.realizedPnlQuoteUnits, "0");
    assert.deepEqual(stats.mints.map(row => row.mint), [MINT_A, MINT_B].sort());

    assert.ok(Object.isFrozen(stats) && Object.isFrozen(stats.mints) && Object.isFrozen(stats.winRate));
    assert.ok(stats.mints.every(row => Object.isFrozen(row) && Object.isFrozen(row.unknownReasons)));
    assert.equal(Object.keys(stats).some(key => /fee/i.test(key)), false);
  });

  test("pro rata cost release loses no quote unit to rounding", () => {
    // One lot of 3 base for 10 quote, closed in thirds: released cost 3, 3, then the remainder 4.
    const stats = walletStats(ADDRESS, [
      fill(MINT_A, 1, "buy", 3n, 10n),
      fill(MINT_A, 2, "sell", 1n, 4n),
      fill(MINT_A, 3, "sell", 1n, 3n),
      fill(MINT_A, 4, "sell", 1n, 4n),
    ], options);
    // One position: proceeds 11 minus the whole lot cost 10.
    assert.deepEqual([stats.positions, stats.wins, stats.losses, stats.breakeven], [1, 1, 0, 0]);
    assert.deepEqual(stats.winRate, { numerator: 1, denominator: 1 });
    assert.equal(stats.realizedPnlQuoteUnits, "1");
    // Base-weighted age (1 + 2 + 3) / 3.
    assert.equal(stats.averageHoldSeconds, 2);

    // Still open after one third: the slice released floor(10 / 3) = 3, realized so far.
    const open = walletStats(ADDRESS, [fill(MINT_A, 1, "buy", 3n, 10n), fill(MINT_A, 2, "sell", 1n, 4n)], options);
    assert.equal(open.realizedPnlQuoteUnits, "1");
  });

  test("unknown prices leave PnL unknown and never zero", () => {
    const unpricedBuy = walletStats(ADDRESS, [
      ...roundTrips.filter(entry => entry.mint === MINT_B),
      fill(MINT_A, 1, "buy", 100n, "unknown"),
      fill(MINT_A, 11, "sell", 100n, 600n),
    ], options);
    assert.equal(unpricedBuy.realizedPnlQuoteUnits, "unknown");
    assert.equal(unpricedBuy.winRate, "unknown");
    assert.equal(unpricedBuy.unknownOutcomes, 1);
    assert.deepEqual([unpricedBuy.positions, unpricedBuy.wins, unpricedBuy.losses, unpricedBuy.breakeven], [2, 0, 0, 1]);
    assert.deepEqual(unpricedBuy.unknownReasons, ["quote-unknown"]);
    // Holding time does not depend on the price: (10 + 19) / 2 rounds down to 14.
    assert.equal(unpricedBuy.averageHoldSeconds, 14);
    const a = mintRow(unpricedBuy, MINT_A);
    assert.equal(a.realizedPnlQuoteUnits, "unknown");
    assert.equal(a.averageHoldSeconds, 10);
    // The fully observed mint keeps its own figures.
    assert.equal(mintRow(unpricedBuy, MINT_B).realizedPnlQuoteUnits, "0");
    assert.deepEqual(mintRow(unpricedBuy, MINT_B).winRate, { numerator: 0, denominator: 1 });

    // One unpriced sell leaves its whole position unknown, though its other sell is a known win.
    const partlyPriced = walletStats(ADDRESS, [
      fill(MINT_A, 1, "buy", 10n, 100n),
      fill(MINT_A, 2, "sell", 5n, 80n),
      fill(MINT_A, 3, "sell", 5n, "unknown"),
    ], options);
    assert.deepEqual([partlyPriced.positions, partlyPriced.wins, partlyPriced.unknownOutcomes], [1, 0, 1]);
    assert.equal(partlyPriced.winRate, "unknown");
    assert.equal(partlyPriced.averageHoldSeconds, 1);

    const unpricedSell = walletStats(ADDRESS, [
      fill(MINT_A, 1, "buy", 10n, 100n),
      fill(MINT_A, 2, "sell", 10n, "unknown"),
    ], options);
    assert.equal(unpricedSell.realizedPnlQuoteUnits, "unknown");
    assert.equal(unpricedSell.winRate, "unknown");

    // An amount without an observed denomination is in no unit.
    const undenominated = walletStats(ADDRESS, [
      fill(MINT_A, 1, "buy", 10n, 100n),
      fill(MINT_A, 2, "sell", 10n, 150n, { quoteMint: "unknown" }),
    ], options);
    assert.equal(undenominated.realizedPnlQuoteUnits, "unknown");
    assert.deepEqual(undenominated.unknownReasons, ["quote-unknown"]);
    for (const stats of [unpricedBuy, unpricedSell, undenominated]) assert.notEqual(stats.realizedPnlQuoteUnits, "0");
  });

  test("sells beyond observed buys leave the whole mint unknown", () => {
    const stats = walletStats(ADDRESS, [
      ...roundTrips.filter(entry => entry.mint === MINT_B),
      fill(MINT_A, 1, "buy", 10n, 100n),
      // Alone this sell would be a win, but the next sell shows earlier history is missing.
      fill(MINT_A, 2, "sell", 5n, 80n),
      fill(MINT_A, 3, "sell", 10n, 50n),
    ], options);
    const a = mintRow(stats, MINT_A);
    // No position of the mint counts: its observed history is incomplete.
    assert.deepEqual([a.sells, a.positions, a.wins, a.losses, a.breakeven, a.unknownOutcomes], [2, 0, 0, 0, 0, 2]);
    assert.equal(stats.positions, 1);
    assert.equal(a.winRate, "unknown");
    assert.equal(a.averageHoldSeconds, "unknown");
    assert.equal(a.realizedPnlQuoteUnits, "unknown");
    assert.deepEqual(a.unknownReasons, ["sells-exceed-buys"]);
    assert.equal(stats.winRate, "unknown");
    assert.equal(stats.averageHoldSeconds, "unknown");
    assert.equal(stats.realizedPnlQuoteUnits, "unknown");
    assert.deepEqual(stats.unknownReasons, ["sells-exceed-buys"]);
    assert.deepEqual(mintRow(stats, MINT_B).winRate, { numerator: 0, denominator: 1 });

    // A sell with no observed buy at all.
    const sellOnly = walletStats(ADDRESS, [fill(MINT_A, 1, "sell", 10n, 50n)], options);
    assert.equal(sellOnly.realizedPnlQuoteUnits, "unknown");
    assert.deepEqual(sellOnly.unknownReasons, ["sells-exceed-buys"]);
  });

  test("an unknown side leaves it and later sells unknown", () => {
    const stats = walletStats(ADDRESS, [
      fill(MINT_A, 1, "buy", 10n, 100n),
      fill(MINT_A, 2, "sell", 5n, 80n),
      fill(MINT_A, 3, "unknown", 2n, 30n),
      fill(MINT_A, 4, "sell", 5n, 40n),
    ], options);
    assert.equal(stats.sells, 2);
    // The first sell's win is not the outcome: a later fill may close the same position.
    assert.deepEqual([stats.positions, stats.wins], [1, 0]);
    // The open position, the later sell and the unknown-side fill (which may be a sell).
    assert.equal(stats.unknownOutcomes, 3);
    assert.equal(stats.winRate, "unknown");
    assert.equal(stats.averageHoldSeconds, "unknown");
    assert.equal(stats.realizedPnlQuoteUnits, "unknown");
    assert.deepEqual(stats.unknownReasons, ["side-unknown"]);

    // Even with no sell after it, an unknown-side fill may itself be a sell.
    const last = walletStats(ADDRESS, [
      fill(MINT_A, 1, "buy", 10n, 100n),
      fill(MINT_A, 2, "sell", 10n, 120n),
      fill(MINT_A, 3, "unknown", 2n, 30n),
    ], options);
    // The position closed before it keeps its outcome.
    assert.deepEqual([last.positions, last.wins, last.unknownOutcomes], [1, 1, 1]);
    assert.equal(last.winRate, "unknown");
    assert.equal(last.averageHoldSeconds, "unknown");
    assert.deepEqual(last.unknownReasons, ["side-unknown"]);
  });

  test("fills sharing a slot need an observed order", () => {
    const earlier = [fill(MINT_A, 1, "buy", 10n, 100n), fill(MINT_A, 2, "sell", 10n, 150n)];
    const unordered = walletStats(ADDRESS, [
      ...earlier,
      fill(MINT_A, 5, "buy", 10n, 100n, { transactionIndex: "unknown" }),
      fill(MINT_A, 5, "sell", 10n, 90n, { transactionIndex: 1 }),
    ], options);
    // The earlier slot keeps its outcome; the shared slot does not, nor its position.
    assert.deepEqual([unordered.sells, unordered.positions, unordered.wins, unordered.unknownOutcomes], [2, 1, 1, 1]);
    assert.equal(unordered.winRate, "unknown");
    assert.equal(unordered.averageHoldSeconds, "unknown");
    assert.deepEqual(unordered.unknownReasons, ["order-unknown"]);

    const sameEvent = walletStats(ADDRESS, [
      ...earlier,
      fill(MINT_A, 5, "buy", 10n, 100n, { transactionIndex: 3, eventIndex: 0, id: "fill-one" }),
      fill(MINT_A, 5, "sell", 10n, 90n, { transactionIndex: 3, eventIndex: 0, id: "fill-two" }),
    ], options);
    assert.deepEqual(sameEvent.unknownReasons, ["order-unknown"]);

    // Observed transaction or event positions order a shared slot.
    for (const [buy, sell] of [[{ transactionIndex: 0 }, { transactionIndex: 1 }],
      [{ transactionIndex: 2, eventIndex: 0 }, { transactionIndex: 2, eventIndex: 1 }]] as const) {
      const ordered = walletStats(ADDRESS, [
        ...earlier,
        fill(MINT_A, 5, "buy", 10n, 100n, buy),
        fill(MINT_A, 5, "sell", 10n, 90n, sell),
      ], options);
      assert.deepEqual(ordered.winRate, { numerator: 1, denominator: 2 });
      assert.equal(ordered.realizedPnlQuoteUnits, "40");
      // Holds 1 and 0 seconds.
      assert.equal(ordered.averageHoldSeconds, 0);
      assert.deepEqual(ordered.unknownReasons, []);
    }

    // An unordered pair of buys with no later sell leaves every figure known.
    const quiet = walletStats(ADDRESS, [
      ...earlier,
      fill(MINT_A, 5, "buy", 10n, 100n, { transactionIndex: "unknown", id: "fill-three" }),
      fill(MINT_A, 5, "buy", 10n, 200n, { transactionIndex: "unknown", id: "fill-four" }),
    ], options);
    assert.deepEqual(quiet.winRate, { numerator: 1, denominator: 1 });
    assert.deepEqual(quiet.unknownReasons, []);
  });

  test("small samples are flagged below twenty separate positions", () => {
    const trips = (count: number) => Array.from({ length: count }, (_, i) => [
      fill(MINT_A, 10 * i + 1, "buy", 10n, 100n),
      fill(MINT_A, 10 * i + 4, "sell", 10n, i % 4 === 0 ? 90n : 130n),
    ]).flat();
    const nineteen = walletStats(ADDRESS, trips(19), options);
    assert.equal(nineteen.positions, 19);
    assert.equal(nineteen.smallSample, true);
    assert.deepEqual(nineteen.winRate, { numerator: 14, denominator: 19 });
    const twenty = walletStats(ADDRESS, trips(20), options);
    assert.equal(twenty.positions, 20);
    assert.equal(twenty.smallSample, false);
    assert.equal(mintRow(twenty, MINT_A).smallSample, false);
    assert.deepEqual(twenty.winRate, { numerator: 15, denominator: 20 });
    assert.equal(twenty.realizedPnlQuoteUnits, String(15 * 30 - 5 * 10));
    assert.equal(twenty.averageHoldSeconds, 3);
  });

  test("one position sold in many parts is one outcome and a small sample", () => {
    // One buy of 20 base for 200 quote, then twenty sells of 1 base for 11 quote each.
    const chunked = walletStats(ADDRESS, [
      fill(MINT_A, 1, "buy", 20n, 200n),
      ...Array.from({ length: 20 }, (_, i) => fill(MINT_A, i + 2, "sell", 1n, 11n)),
    ], options);
    assert.equal(chunked.sells, 20);
    assert.deepEqual(chunked.winRate, { numerator: 1, denominator: 1 });
    assert.deepEqual([chunked.wins, chunked.losses, chunked.breakeven], [1, 0, 0]);
    assert.equal(chunked.realizedPnlQuoteUnits, "20");
    // Base-weighted age of the closed base: (1 + 2 + ... + 20) / 20 = 10.5, rounded down.
    assert.equal(chunked.averageHoldSeconds, 10);
    assert.equal(chunked.positions, 1);
    assert.equal(chunked.smallSample, true);
    const a = mintRow(chunked, MINT_A);
    assert.deepEqual([a.positions, a.smallSample], [1, true]);

    // Later buys while the position is open join it; a buy at zero open base starts the next one.
    const joined = walletStats(ADDRESS, [
      fill(MINT_A, 1, "buy", 10n, 100n),
      fill(MINT_A, 2, "sell", 5n, 60n),
      fill(MINT_A, 3, "buy", 10n, 100n),
      fill(MINT_A, 4, "sell", 15n, 180n),
      fill(MINT_A, 5, "buy", 10n, 100n),
      fill(MINT_A, 6, "sell", 10n, 120n),
    ], options);
    assert.deepEqual([joined.sells, joined.positions], [3, 2]);
    assert.deepEqual(joined.winRate, { numerator: 2, denominator: 2 });
    assert.equal(joined.realizedPnlQuoteUnits, "60");

    // A still-open position with a known sell counts once, one per mint, with what it realized so far.
    const open = walletStats(ADDRESS, Array.from({ length: 20 }, (_, i) => {
      const mint = wallet(40 + i);
      return [fill(mint, 10 * i + 1, "buy", 10n, 100n), fill(mint, 10 * i + 2, "sell", 4n, 50n)];
    }).flat(), options);
    assert.deepEqual([open.sells, open.positions, open.smallSample], [20, 20, false]);
    assert.deepEqual(open.winRate, { numerator: 20, denominator: 20 });
    assert.equal(open.realizedPnlQuoteUnits, "200");
    assert.ok(open.mints.every(row => row.positions === 1 && row.smallSample));
    // Buys alone are no position.
    assert.equal(walletStats(ADDRESS, [fill(MINT_A, 1, "buy", 10n, 100n)], options).positions, 0);
  });

  test("a winner sold in parts among losers counts as one outcome", () => {
    // Nineteen separate losing positions on mint B: 10 base bought for 100, sold for 90 after 3 s.
    const losers = Array.from({ length: 19 }, (_, i) => [
      fill(MINT_B, 10 * i + 10, "buy", 10n, 100n),
      fill(MINT_B, 10 * i + 13, "sell", 10n, 90n),
    ]).flat();
    const buy = fill(MINT_A, 1, "buy", 100n, 1000n);
    // The winner on mint A sold once, or the same sell split into 100 ordered parts in its slot.
    const whole = walletStats(ADDRESS, [...losers, buy, fill(MINT_A, 2, "sell", 100n, 1100n)], options);
    const parts = walletStats(ADDRESS, [...losers, buy,
      ...Array.from({ length: 100 }, (_, i) => fill(MINT_A, 2, "sell", 1n, 11n, { eventIndex: i }))], options);
    assert.deepEqual([whole.sells, parts.sells], [20, 119]);
    for (const stats of [whole, parts]) {
      assert.deepEqual([stats.positions, stats.smallSample], [20, false]);
      assert.deepEqual([stats.wins, stats.losses, stats.breakeven, stats.unknownOutcomes], [1, 19, 0, 0]);
      assert.deepEqual(stats.winRate, { numerator: 1, denominator: 20 });
      // Holds of 1 s and nineteen of 3 s: 58 / 20 rounds down to 2.
      assert.equal(stats.averageHoldSeconds, 2);
      assert.equal(stats.realizedPnlQuoteUnits, String(100 - 19 * 10));
      assert.deepEqual(mintRow(stats, MINT_A).winRate, { numerator: 1, denominator: 1 });
    }
    const outcome = (stats: WalletStats) => [stats.winRate, stats.averageHoldSeconds, stats.realizedPnlQuoteUnits,
      stats.positions, stats.smallSample];
    assert.deepEqual(outcome(parts), outcome(whole));
  });

  test("input order and identical repeats do not change the result", () => {
    const expected = walletStats(ADDRESS, roundTrips, options);
    const reordered = [...roundTrips.slice(4), ...roundTrips.slice(0, 4)].reverse();
    assert.deepEqual(walletStats(ADDRESS, [...reordered, { ...roundTrips[2]! }], options), expected);
  });

  test("no observed fills or no sells leave every figure unknown", () => {
    const empty = walletStats(ADDRESS, [], options);
    assert.equal(empty.coverage, "unknown");
    assert.equal(empty.span, null);
    assert.deepEqual([empty.fills, empty.sells, empty.mints.length], [0, 0, 0]);
    assert.equal(empty.smallSample, true);
    const buysOnly = walletStats(ADDRESS, [fill(MINT_A, 1, "buy", 10n, 100n)], options);
    assert.equal(buysOnly.coverage, "partial");
    for (const stats of [empty, buysOnly]) {
      assert.equal(stats.winRate, "unknown");
      assert.equal(stats.averageHoldSeconds, "unknown");
      assert.equal(stats.realizedPnlQuoteUnits, "unknown");
    }
  });

  test("fills of another wallet, chain or denomination are refused", () => {
    refused(() => walletStats(ADDRESS, [fill(MINT_A, 1, "buy", 10n, 100n, { address: OTHER })], options));
    refused(() => walletStats(ADDRESS, [fill(MINT_A, 1, "buy", 10n, 100n, { chain: "solana-devnet" })], options));
    refused(() => walletStats(ADDRESS, [fill(MINT_A, 1, "buy", 10n, 100n, { quoteMint: OTHER_QUOTE })], options),
      /another denomination/);
  });

  test("contradictory or malformed fills are refused", () => {
    const good = fill(MINT_A, 1, "buy", 10n, 100n);
    refused(() => walletStats(ADDRESS, [good, { ...good, quoteUnits: 101n }], options), /Conflicting/);
    refused(() => walletStats(ADDRESS, [good, fill(MINT_B, 1, "buy", 1n, 1n, { blockTime: epoch + 2 })], options),
      /contradict slot order/);
    refused(() => walletStats(ADDRESS, [good, fill(MINT_B, 2, "buy", 1n, 1n, { blockTime: epoch })], options),
      /contradict slot order/);
    const { eventIndex: _omitted, ...missingKey } = good;
    for (const bad of [
      { ...good, extra: true }, missingKey, { ...good, synthetic: false }, { ...good, baseUnits: 0n },
      { ...good, baseUnits: 10 }, { ...good, quoteUnits: -1n }, { ...good, side: "transfer" },
      { ...good, mint: "not-a-mint" }, { ...good, id: "" }, { ...good, slot: -1 }, { ...good, blockTime: 1.5 },
      { ...good, transactionIndex: null }, { ...good, eventIndex: "later" }, null, [],
    ]) refused(() => walletStats(ADDRESS, [bad as unknown as WalletStatsFill], options));
    // A hole in a sparse array is refused, not skipped.
    refused(() => walletStats(ADDRESS, [good, , good] as unknown as WalletStatsFill[], options));
  });

  test("invalid addresses and options are refused", () => {
    refused(() => walletStats("not-an-address", [], options));
    refused(() => walletStats(ADDRESS, [], { ...options, chain: "solana-mainnet" } as unknown as typeof options));
    refused(() => walletStats(ADDRESS, [], { ...options, quoteMint: "unknown" }));
    refused(() => walletStats(ADDRESS, [], { ...options, extra: 1 } as unknown as typeof options));
    refused(() => walletStats(ADDRESS, {} as unknown as WalletStatsFill[], options));
  });
});

/** Every number is finite and no text figure reads as NaN or Infinity. */
function assertFinite(value: unknown): void {
  if (typeof value === "number") assert.ok(Number.isFinite(value), "non-finite figure");
  else if (typeof value === "string") assert.doesNotMatch(value, /^-?(NaN|Infinity)$/);
  else if (value !== null && typeof value === "object") for (const part of Object.values(value)) assertFinite(part);
}
function permutations<T>(values: readonly T[]): T[][] {
  return values.length < 2 ? [[...values]] : values.flatMap((value, i) =>
    permutations([...values.slice(0, i), ...values.slice(i + 1)]).map(rest => [value, ...rest]));
}
function figuresOf(stats: WalletStats) {
  return { fills: stats.fills, sells: stats.sells, positions: stats.positions, wins: stats.wins, losses: stats.losses,
    breakeven: stats.breakeven, unknownOutcomes: stats.unknownOutcomes, winRate: stats.winRate,
    averageHoldSeconds: stats.averageHoldSeconds, realizedPnlQuoteUnits: stats.realizedPnlQuoteUnits,
    unknownReasons: stats.unknownReasons };
}
const unknownFigures = { positions: 0, wins: 0, losses: 0, breakeven: 0, winRate: "unknown",
  averageHoldSeconds: "unknown", realizedPnlQuoteUnits: "unknown" } as const;

// A small stack, so spreading a long run into arguments fails.
const LONG_RUN = `
const [module, address, mint, quoteMint] = process.argv.slice(1);
const { walletStats } = await import(module);
const fills = Array.from({ length: 60000 }, (_, i) => ({ synthetic: true, id: "f" + i, chain: "solana-localnet",
  address, mint, side: i % 2 === 0 ? "buy" : "sell", baseUnits: 1n, quoteUnits: "unknown", quoteMint,
  blockTime: i, slot: i, transactionIndex: 0, eventIndex: 0 }));
const stats = walletStats(address, fills, { chain: "solana-localnet", quoteMint });
process.stdout.write(JSON.stringify([stats.positions, stats.unknownOutcomes, stats.winRate, stats.unknownReasons]));
`;

describe("wallet stats aggregation invariants", () => {
  test("empty and single-fill histories hold no ratio over zero", () => {
    const cases = [
      { history: [], unknownOutcomes: 0, unknownReasons: [] },
      { history: [fill(MINT_A, 1, "buy", 10n, 100n)], unknownOutcomes: 0, unknownReasons: [] },
      { history: [fill(MINT_A, 1, "buy", 10n, "unknown")], unknownOutcomes: 0, unknownReasons: [] },
      { history: [fill(MINT_A, 1, "sell", 10n, 100n)], unknownOutcomes: 1, unknownReasons: ["sells-exceed-buys"] },
      { history: [fill(MINT_A, 1, "unknown", 10n, 100n)], unknownOutcomes: 1, unknownReasons: ["side-unknown"] },
    ];
    for (const { history, unknownOutcomes, unknownReasons } of cases) {
      const stats = walletStats(ADDRESS, history, options);
      const sells = history.filter(entry => entry.side === "sell").length;
      assert.deepEqual(figuresOf(stats),
        { ...unknownFigures, fills: history.length, sells, unknownOutcomes, unknownReasons });
      assert.deepEqual(stats.span, history.length === 0 ? null : { first: epoch + 1, last: epoch + 1 });
      assertFinite(stats);
    }
  });

  test("duplicate block times give zero holds and exact figures", () => {
    // Two slots and one shared slot, every fill stamped with the same second.
    const same = { blockTime: epoch };
    const stats = walletStats(ADDRESS, [
      fill(MINT_A, 1, "buy", 10n, 100n, same),
      fill(MINT_A, 2, "sell", 10n, 150n, same),
      fill(MINT_B, 3, "buy", 10n, 0n, same),
      fill(MINT_B, 3, "sell", 10n, 0n, { ...same, transactionIndex: 1 }),
    ], options);
    assert.deepEqual(figuresOf(stats), { fills: 4, sells: 2, positions: 2, wins: 1, losses: 0, breakeven: 1,
      unknownOutcomes: 0, winRate: { numerator: 1, denominator: 2 }, averageHoldSeconds: 0,
      realizedPnlQuoteUnits: "50", unknownReasons: [] });
    assert.deepEqual(stats.span, { first: epoch, last: epoch });
    assertFinite(stats);
  });

  test("negative, fractional and non-finite numbers are refused", () => {
    const good = fill(MINT_A, 1, "buy", 10n, 100n);
    const counts = [-1, 1.5, Number.NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, "1", 1n, null, undefined];
    const amounts = [-1n, 1, 1.5, Number.NaN, Infinity, "1", 10n ** 128n, null, undefined];
    const bad: Record<string, unknown>[] = [
      ...["slot", "blockTime", "transactionIndex", "eventIndex"].flatMap(key =>
        counts.map(value => ({ [key]: value }))),
      ...["baseUnits", "quoteUnits"].flatMap(key => amounts.map(value => ({ [key]: value }))),
      { baseUnits: 0n }, { blockTime: 253402041600 }, { slot: "unknown" }, { blockTime: "unknown" },
    ];
    for (const change of bad) {
      refused(() => walletStats(ADDRESS, [{ ...good, ...change } as unknown as WalletStatsFill], options),
        /Invalid wallet stats fill/);
    }
  });

  test("the widest admitted amounts net to the last unit", () => {
    const most = 10n ** 128n - 1n;
    const stats = walletStats(ADDRESS, [
      fill(MINT_A, 1, "buy", most, most),
      // Cost released for all but one unit is most - 1, and the last unit keeps the remainder.
      fill(MINT_A, 2, "sell", most - 1n, 0n),
      fill(MINT_A, 3, "sell", 1n, most),
    ], options);
    assert.equal(stats.realizedPnlQuoteUnits, "0");
    const loss = walletStats(ADDRESS, [fill(MINT_A, 1, "buy", 1n, most), fill(MINT_A, 2, "sell", 1n, 0n)], options);
    assert.equal(loss.realizedPnlQuoteUnits, "-" + "9".repeat(128));
  });

  test("every input order of a tied history gives one result", () => {
    // All fills share one block time. Slot 3 also ties on transaction and event position.
    const at = { blockTime: epoch };
    const shared = [
      fill(MINT_A, 1, "buy", 10n, 100n, at), fill(MINT_A, 2, "sell", 10n, 150n, at),
      fill(MINT_B, 2, "buy", 10n, 100n, at), fill(MINT_B, 3, "sell", 10n, 90n, at),
    ];
    const cases = [{
      pair: [fill(MINT_A, 3, "buy", 10n, 100n, at), fill(MINT_A, 3, "sell", 10n, 130n, at)],
      expected: { fills: 6, sells: 3, positions: 2, wins: 1, losses: 1, breakeven: 0, unknownOutcomes: 1,
        winRate: "unknown", averageHoldSeconds: "unknown", realizedPnlQuoteUnits: "unknown",
        unknownReasons: ["order-unknown"] },
    }, {
      pair: [fill(MINT_A, 3, "buy", 10n, 100n, at),
        fill(MINT_A, 3, "sell", 10n, 130n, { ...at, transactionIndex: 1 })],
      expected: { fills: 6, sells: 3, positions: 3, wins: 2, losses: 1, breakeven: 0, unknownOutcomes: 0,
        winRate: { numerator: 2, denominator: 3 }, averageHoldSeconds: 0, realizedPnlQuoteUnits: "70",
        unknownReasons: [] },
    }];
    for (const { pair, expected } of cases) {
      const history = [...shared, ...pair];
      const first = walletStats(ADDRESS, history, options);
      assert.deepEqual(figuresOf(first), expected);
      assert.deepEqual(first.mints.map(row => row.mint), [MINT_A, MINT_B].sort());
      const orders = permutations(history);
      assert.equal(orders.length, 720);
      // The repeated first fill must count once.
      for (const order of orders) assert.deepEqual(walletStats(ADDRESS, [...order, { ...order[0]! }], options), first);
    }
  });

  test("options are read once and the checked values are reported", () => {
    let chainReads = 0;
    let quoteReads = 0;
    const shifting = {
      get chain() { return ++chainReads > 1 ? "solana-mainnet" : "solana-localnet"; },
      get quoteMint() { return ++quoteReads > 1 ? "not-a-mint" : QUOTE; },
    } as unknown as typeof options;
    const stats = walletStats(ADDRESS, [fill(MINT_A, 1, "buy", 10n, 100n)], shifting);
    assert.deepEqual([stats.chain, stats.quoteMint, chainReads, quoteReads], ["solana-localnet", QUOTE, 1, 1]);
  });

  test("the longest runs aggregate without overflowing the call stack", () => {
    const child = spawnSync(process.execPath, ["--stack-size=200", "--input-type=module", "-e", LONG_RUN,
      new URL("../src/wallet-stats.js", import.meta.url).href, ADDRESS, MINT_A, QUOTE],
    { encoding: "utf8", timeout: 120_000 });
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(JSON.parse(child.stdout), [30000, 30000, "unknown", ["quote-unknown"]]);
    // One fill past the bound: refused before any row is read.
    refused(() => walletStats(ADDRESS, new Array<WalletStatsFill>(100001), options), /Invalid wallet stats fills/);
  });
});

// Candle close cases sit here, beside the statistics.
const minute = 1_800_000_000;
const request: PortfolioCandleRequest = { synthetic: true, chain: "solana-localnet", mint: MINT_A, decimals: 6,
  quoteMint: QUOTE, quoteDecimals: 9, interval: "1m", closedAt: minute };
type SourceResult = NonNullable<ReturnType<PortfolioCandleSource["candles"]>>;
type SourceCandle = SourceResult["candles"][number];
type SourceAsset = Parameters<PortfolioCandleSource["candles"]>[0];
type SourceQuery = Parameters<PortfolioCandleSource["candles"]>[1];

function candle(from: number, change: Record<string, unknown> = {}): SourceCandle {
  return { time: from, status: "observed", finality: "finalized", orderingUncertain: false, priceStatus: "observed",
    quoteMint: QUOTE, priceRatios: { close: { numerator: "9007199254740993", denominator: "7" } },
    ...change } as SourceCandle;
}
function attested(asset: SourceAsset, query: SourceQuery, rows = [candle(query.from)]): SourceResult {
  return { synthetic: true, candles: rows, stats: { asset: { ...asset }, to: query.to } };
}
/** Candle port answering with whatever the case builds. It records each read. */
function port(answer: (asset: SourceAsset, query: SourceQuery) => unknown = attested) {
  const calls: unknown[] = [];
  const source: PortfolioCandleSource = {
    candles(asset, query) {
      calls.push({ asset, query });
      return answer(asset, query) as SourceResult | null;
    },
  };
  return { source, calls };
}

describe("portfolio candle close bounds", () => {
  test("an attested finalized close is priced in exact integers", () => {
    const { source, calls } = port();
    const reading = readPortfolioCandleClose(source, request, minute);
    const close = { synthetic: true, chain: "solana-localnet", mint: MINT_A, quoteMint: QUOTE, quoteDecimals: 9,
      closedAt: minute, source: "market-candles-finalized:1m" };
    assert.deepEqual(reading, { synthetic: true, indicative: true, close, price: { synthetic: true,
      chain: "solana-localnet", mint: MINT_A, quoteMint: QUOTE, quoteDecimals: 9,
      source: "market-candles-finalized:1m", observedAt: minute, candleClosed: true, decimals: 6,
      numerator: 9007199254740993000000n, denominator: 7n } });
    assert.deepEqual(calls, [{ asset: { chain: "solana-localnet", address: MINT_A },
      query: { interval: "1m", commitment: "finalized", from: minute - 60, to: minute } }]);

    // The widest precision and ratio stay exact.
    const long = "9".repeat(128);
    const wide = readPortfolioCandleClose(port((asset, query) => attested(asset, query,
      [candle(query.from, { priceRatios: { close: { numerator: long, denominator: long } } })])).source,
    { ...request, decimals: 255 }, minute);
    assert.equal(wide?.price.numerator, BigInt(long) * 10n ** 255n);
    assert.equal(wide?.price.denominator, BigInt(long));
  });

  test("each interval reads exactly its own bucket", () => {
    const sizes = { "1s": 1, "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 } as const;
    for (const [interval, size] of Object.entries(sizes)) {
      const closedAt = size * 2;
      const { source, calls } = port();
      const reading = readPortfolioCandleClose(source,
        { ...request, interval: interval as PortfolioCandleRequest["interval"], closedAt }, closedAt);
      assert.equal(reading?.close.source, "market-candles-finalized:" + interval);
      assert.deepEqual(calls, [{ asset: { chain: "solana-localnet", address: MINT_A },
        query: { interval, commitment: "finalized", from: size, to: closedAt } }]);
    }
  });

  test("an invalid request is refused before any read", () => {
    const { source, calls } = port();
    const changes: Record<string, unknown>[] = [
      { synthetic: false }, { chain: "solana-mainnet" }, { mint: "not-a-mint" }, { mint: "" }, { mint: 7 },
      { quoteMint: "unknown" }, { quoteMint: MINT_A },
      ...[-1, 256, 1.5, Number.NaN, Infinity, "6", undefined].map(decimals => ({ decimals })),
      ...[-1, 256, 1.5, Number.NaN, Infinity, "unknown"].map(quoteDecimals => ({ quoteDecimals })),
      // An array or object that reads as a key is not an interval.
      ...["2m", "", "toString", "__proto__", 60, undefined, ["1m"], { toString: () => "1m" }]
        .map(interval => ({ interval })),
      // Empty, negative, unaligned, non-finite, inverted and out-of-range windows.
      ...[0, -60, 30, minute + 1, minute + 0.5, Number.NaN, Infinity, -Infinity, String(minute), minute + 60]
        .map(closedAt => ({ closedAt })),
    ];
    const invalid = (run: () => unknown) => refused(run, /Invalid portfolio candle close/);
    for (const change of changes) {
      invalid(() => readPortfolioCandleClose(source, { ...request, ...change } as PortfolioCandleRequest, minute));
    }
    for (const missing of [null, undefined, "1m"]) {
      invalid(() => readPortfolioCandleClose(source, missing as unknown as PortfolioCandleRequest, minute));
    }
    for (const watermark of [Number.NaN, Infinity, -Infinity, -1, 0, minute - 1, minute + 0.5, String(minute)]) {
      invalid(() => readPortfolioCandleClose(source, request, watermark as number));
    }
    for (const absent of [null, undefined, {}, { candles: [] }]) {
      invalid(() => readPortfolioCandleClose(absent as unknown as PortfolioCandleSource, request, minute));
    }
    assert.equal(calls.length, 0);
  });

  test("a close past the portfolio time ceiling is refused", () => {
    const { source, calls } = port();
    // 253402041599 is the ceiling, so these are the minute closes on either side.
    const last = 253402041540;
    assert.equal(readPortfolioCandleClose(source, { ...request, closedAt: last }, Number.MAX_SAFE_INTEGER)?.close.closedAt,
      last);
    refused(() => readPortfolioCandleClose(source, { ...request, closedAt: last + 60 }, Number.MAX_SAFE_INTEGER),
      /Invalid portfolio candle close/);
    assert.equal(calls.length, 1);
  });

  test("a missing or unbound source result attests nothing", () => {
    const answers: ((asset: SourceAsset, query: SourceQuery) => unknown)[] = [
      () => null,
      () => undefined,
      () => ({}),
      (asset, query) => ({ ...attested(asset, query), synthetic: false }),
      (asset, query) => ({ ...attested(asset, query), stats: undefined }),
      (asset, query) => ({ ...attested(asset, query), stats: { to: query.to } }),
      (asset, query) => attested({ ...asset, chain: "solana-devnet" }, query),
      (asset, query) => attested({ ...asset, address: MINT_B }, query),
      (asset, query) => attested(asset, { ...query, to: query.to + 60 }),
      (asset, query) => ({ ...attested(asset, query), candles: undefined }),
      (asset, query) => ({ ...attested(asset, query), candles: { length: 1, 0: candle(query.from) } }),
      (asset, query) => attested(asset, query, []),
      (asset, query) => attested(asset, query, [candle(query.from), candle(query.from)]),
      (asset, query) => attested(asset, query, [null as unknown as SourceCandle]),
      (asset, query) => attested(asset, query, [candle(query.from - 60)]),
      (asset, query) => attested(asset, query, [candle(query.from, { finality: "confirmed" })]),
      (asset, query) => attested(asset, query, [candle(query.from, { status: "partial" })]),
    ];
    for (const [at, answer] of answers.entries()) {
      const { source, calls } = port(answer);
      assert.equal(readPortfolioCandleClose(source, request, minute), null, "answer " + at);
      assert.equal(calls.length, 1);
    }
    const failing = port(() => { throw new RangeError("synthetic candle port failure"); });
    assert.throws(() => readPortfolioCandleClose(failing.source, request, minute), RangeError);
  });

  test("an unusable ratio or ordering is an explicit unknown price", () => {
    const ratio = (numerator: unknown, denominator: unknown) => ({ priceRatios: { close: { numerator, denominator } } });
    const unusable = ["0", "-1", "1.5", "1e3", "NaN", "Infinity", "", " 5", "05", "9".repeat(129), 5, 1.5, 5n, null,
      undefined];
    const changes: Record<string, unknown>[] = [
      { priceRatios: undefined }, { priceRatios: null }, { priceRatios: {} }, { priceRatios: { close: null } },
      ...unusable.flatMap(value => [ratio(value, "7"), ratio("5", value)]),
      // Only an explicit false attests that the close is ordered.
      ...[true, undefined, null, 0, "false"].map(orderingUncertain => ({ orderingUncertain })),
      { priceStatus: "unknown" }, { quoteMint: OTHER_QUOTE }, { quoteMint: null },
      { status: "no-observations", finality: "unknown" },
    ];
    for (const change of changes) {
      const reading = readPortfolioCandleClose(port((asset, query) =>
        attested(asset, query, [candle(query.from, change)])).source, request, minute);
      assert.equal(reading?.close.closedAt, minute);
      assert.deepEqual([reading?.price.numerator, reading?.price.denominator, reading?.price.decimals],
        ["unknown", "unknown", 6]);
    }
    const unscaled = readPortfolioCandleClose(port().source, { ...request, decimals: "unknown" }, minute);
    assert.deepEqual([unscaled?.price.numerator, unscaled?.price.decimals], ["unknown", "unknown"]);
  });

  test("request fields are read once before the source sees them", () => {
    let intervalReads = 0;
    let closeReads = 0;
    const shifting = { ...request,
      get interval() { return ++intervalReads > 1 ? "1d" as const : "1m" as const; },
      get closedAt() { return ++closeReads > 1 ? minute + 60 : minute; },
    };
    const { source, calls } = port();
    const reading = readPortfolioCandleClose(source, shifting, minute);
    // Read twice, this request would emit a close past the watermark.
    assert.deepEqual([reading?.close.closedAt, reading?.close.source, intervalReads, closeReads],
      [minute, "market-candles-finalized:1m", 1, 1]);
    assert.deepEqual(calls, [{ asset: { chain: "solana-localnet", address: MINT_A },
      query: { interval: "1m", commitment: "finalized", from: minute - 60, to: minute } }]);
  });

  test("direct imports of both read models stay offline", () => {
    const imports = (name: string) => {
      const built = readFileSync(new URL("../src/" + name + ".js", import.meta.url), "utf8");
      assert.doesNotMatch(built, /\bimport\(|\bfetch\(|\brequire\(/);
      // Named, re-exported and side-effect imports, on one line or several.
      return [...built.matchAll(/^(?:import|export)\b(?:[^;"]*?\bfrom)?\s*"([^"]+)"/gm)].map(match => match[1]).sort();
    };
    assert.deepEqual(imports("wallet-stats"), ["./store.js", "node:util"]);
    assert.deepEqual(imports("portfolio-candles"), ["./store.js", "@bark/compliance"]);
  });
});
