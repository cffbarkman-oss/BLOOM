import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import { WalletTrackingInputError } from "../src/index.js";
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
