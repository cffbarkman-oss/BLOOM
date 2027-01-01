import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CompliancePendingError } from "@bark/compliance";
import { encodeBase58 } from "@bark/solana";
import { readPortfolioCandleClose, type PortfolioCandleInterval, type PortfolioCandleRequest,
  type PortfolioCandleSource } from "../src/portfolio-candles.js";
import { PortfolioStore } from "../src/portfolio.js";
import { WalletTrackingInputError, WalletTrackingStore } from "../src/store.js";

// The first bounds of this reader are pinned in wallet-stats.test.ts, "portfolio candle close bounds".
// This file adds bucket alignment, the privacy gate, single reads, hidden data and use by the store.

const wallet = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const ADDRESS = wallet(7), MINT = wallet(9), OTHER_MINT = wallet(10), QUOTE = wallet(12), OTHER_QUOTE = wallet(14);
/** Written out here on purpose. The type makes a new interval fail to compile until it is listed. */
const SIZES: Readonly<Record<PortfolioCandleInterval, number>> =
  { "1s": 1, "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 };
const intervals = Object.entries(SIZES) as [PortfolioCandleInterval, number][];
/** The latest second the portfolio store accepts. */
const CEILING = 253402041599;
const AT = 1_800_000_000;
const request: PortfolioCandleRequest = { synthetic: true, chain: "solana-localnet", mint: MINT, decimals: 6,
  quoteMint: QUOTE, quoteDecimals: 9, interval: "1m", closedAt: AT };

type Asset = Parameters<PortfolioCandleSource["candles"]>[0];
type Query = Parameters<PortfolioCandleSource["candles"]>[1];
type Result = NonNullable<ReturnType<PortfolioCandleSource["candles"]>>;
type Row = Result["candles"][number];
type Reading = NonNullable<ReturnType<typeof readPortfolioCandleClose>>;

function row(time: number, numerator: unknown = "5", denominator: unknown = "7", change: object = {}): Row {
  return { time, status: "observed", finality: "finalized", orderingUncertain: false, priceStatus: "observed",
    quoteMint: QUOTE, priceRatios: { close: { numerator, denominator } }, ...change } as Row;
}
function answer(asset: Asset, query: Query, rows: readonly Row[]): Result {
  return { synthetic: true, candles: rows, stats: { asset: { chain: asset.chain, address: asset.address }, to: query.to } };
}

/** An in-memory market. A hidden mint answers null, as a delisted market does. */
class MemoryMarket implements PortfolioCandleSource {
  readonly reads: [Asset, Query][] = [];
  readonly #rows = new Map<number, Row>();
  #hidden = false;
  #failure: unknown;
  constructor(...rows: Row[]) { for (const entry of rows) this.#rows.set(entry.time, entry); }
  hide(): void { this.#hidden = true; }
  fail(failure: unknown): void { this.#failure = failure; }
  candles(asset: Asset, query: Query): Result | null {
    this.reads.push([asset, query]);
    if (this.#failure !== undefined) throw this.#failure;
    if (this.#hidden) return null;
    const found = this.#rows.get(query.from);
    return answer(asset, query, found === undefined ? [] : [found]);
  }
}
/** A port that ignores the stored rows and answers whatever one case builds. */
const port = (build: (asset: Asset, query: Query) => unknown): PortfolioCandleSource =>
  ({ candles: (asset, query) => build(asset, query) as Result | null });

/** The one reading a request may produce. "unknown" is a close that has no usable price. */
function expected(mark: { readonly numerator: bigint; readonly denominator: bigint } | "unknown",
  from: PortfolioCandleRequest = request): Reading {
  const bound = { synthetic: true, chain: from.chain, mint: from.mint, quoteMint: from.quoteMint,
    quoteDecimals: from.quoteDecimals, source: "market-candles-finalized:" + from.interval } as const;
  const price = mark === "unknown" ? { numerator: mark, denominator: mark } : mark;
  return { synthetic: true, indicative: true, close: { ...bound, closedAt: from.closedAt },
    price: { ...bound, observedAt: from.closedAt, candleClosed: true, decimals: from.decimals, ...price } as Reading["price"] };
}
/** The one refusal. Its fixed text never repeats any request value. */
function refused(run: () => unknown, label: string): void {
  let caught: unknown;
  try { run(); } catch (error) { caught = error; }
  assert.ok(caught instanceof WalletTrackingInputError, label + " must be refused");
  assert.deepEqual([caught.code, caught.message], ["bad_request", "Invalid portfolio candle close"], label);
}

/** Runs one step under another deployment profile, then puts the old one back. */
function underProfile(profile: string, run: () => void): void {
  const overrides = { BARK_FRONTIER_PROFILE: profile };
  const before = Object.keys(overrides).map(name => [name, process.env[name]] as const);
  Object.assign(process.env, overrides);
  try { run(); } finally {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

describe("portfolio candle close: intervals and times", () => {
  test("every interval prices its first and last bucket and a close at the watermark", () => {
    for (const [interval, size] of intervals) {
      const last = CEILING - CEILING % size;
      for (const [closedAt, watermark] of [[size, size], [size * 3, size * 3], [last, Number.MAX_SAFE_INTEGER]] as const) {
        const market = new MemoryMarket(row(closedAt - size));
        const wanted = { ...request, interval, closedAt };
        assert.deepEqual(readPortfolioCandleClose(market, wanted, watermark),
          expected({ numerator: 5_000_000n, denominator: 7n }, wanted), interval + " at " + closedAt);
        assert.deepEqual(market.reads, [[{ chain: "solana-localnet", address: MINT },
          { interval, commitment: "finalized", from: closedAt - size, to: closedAt }]]);
      }
    }
  });

  test("a time off the boundary, out of range or not finite is refused unread", () => {
    const market = new MemoryMarket();
    for (const [interval, size] of intervals) {
      const read = (closedAt: number, watermark = Number.MAX_SAFE_INTEGER) =>
        refused(() => readPortfolioCandleClose(market, { ...request, interval, closedAt }, watermark), interval + " at " + closedAt);
      // These times are all boundaries of a shorter interval. Only this interval's own size refuses them.
      for (const [, shorter] of intervals) if (shorter < size) read(size * 5 + shorter);
      for (const closedAt of [size - 1, size * 5 + 0.5, 0, -size, CEILING - CEILING % size + size,
        Number.NaN, Infinity, -Infinity]) read(closedAt);
      // With a watermark one second short of the close, the bucket is still open.
      read(size * 2, size * 2 - 1);
      for (const watermark of [Number.NaN, Infinity, -size]) read(size * 2, watermark);
    }
    assert.equal(market.reads.length, 0);
  });

  test("an unknown interval or an incomplete request is refused with one fixed text", () => {
    const market = new MemoryMarket(row(AT - 60));
    const read = (change: object, label: string) =>
      refused(() => readPortfolioCandleClose(market, { ...request, ...change } as PortfolioCandleRequest, AT), label);
    for (const interval of ["1M", "1m ", "01m", "60", "1w", "1m\n", "constructor", null]) read({ interval }, "interval " + interval);
    // Only the literal true labels synthetic data.
    for (const synthetic of [1, "true", {}]) read({ synthetic }, "synthetic " + typeof synthetic);
    for (const field of Object.keys(request)) read({ [field]: undefined }, "missing " + field);
    for (const change of [{ chain: "solana-mainnet" }, { quoteMint: MINT }, { mint: "not-a-mint" }, { quoteMint: "not-a-mint" },
      { decimals: 256 }, { quoteDecimals: 256 }, { quoteDecimals: "unknown" }]) read(change, JSON.stringify(change));
    for (const source of [null, undefined, {}, { candles: [] }]) {
      refused(() => readPortfolioCandleClose(source as unknown as PortfolioCandleSource, request, AT), "source " + JSON.stringify(source));
    }
    assert.equal(market.reads.length, 0);
    // The same request is priced once nothing is wrong with it.
    assert.deepEqual(readPortfolioCandleClose(market, request, AT), expected({ numerator: 5_000_000n, denominator: 7n }));
  });
});

describe("portfolio candle close: price", () => {
  test("each local chain reads and labels itself, never the other one", () => {
    const chains = ["solana-localnet", "solana-devnet"] as const;
    for (const [at, chain] of chains.entries()) {
      const market = new MemoryMarket(row(AT - 60));
      const wanted = { ...request, chain };
      assert.deepEqual(readPortfolioCandleClose(market, wanted, AT), expected({ numerator: 5_000_000n, denominator: 7n }, wanted));
      assert.equal(market.reads[0]?.[0].chain, chain);
      const crossed = port((asset, query) => answer({ ...asset, chain: chains[1 - at]! }, query, [row(query.from)]));
      assert.equal(readPortfolioCandleClose(crossed, wanted, AT), null);
    }
  });

  test("the price scales by the token precision alone, from zero to the widest", () => {
    const cases = [[0, 0, 5n], [0, 255, 5n], [18, 6, 5_000_000_000_000_000_000n], [255, 0, 5n * 10n ** 255n]] as const;
    for (const [decimals, quoteDecimals, numerator] of cases) {
      const wanted = { ...request, decimals, quoteDecimals };
      assert.deepEqual(readPortfolioCandleClose(new MemoryMarket(row(AT - 60)), wanted, AT),
        expected({ numerator, denominator: 7n }, wanted));
    }
  });

  test("the store values a read close at the exact floor of amount times ratio", () => {
    const widest = "9".repeat(128);
    // Amount in token base units, raw ratio, token precision, then the value worked out by hand.
    const cases = [
      [2n, "2", "3", 0, "1"],
      [1n, "2", "3", 6, "0"],
      [3n, "9007199254740993", "7", 6, "3860228252031854"],
      [9007199254740993n, "1", "9007199254740993", 9, "1"],
      [9007199254740992n, "1", "9007199254740993", 9, "0"],
      [5n, widest, widest, 255, "5"],
    ] as const;
    for (const [amountBaseUnits, numerator, denominator, decimals, value] of cases) {
      const tracking = new WalletTrackingStore({ enabled: true });
      const tracked = tracking.add("alice", { address: ADDRESS, label: "Watch" }, AT - 120, "add")!;
      const portfolio = new PortfolioStore({ tracking, quoteMint: QUOTE, quoteDecimals: 9, staleSeconds: 60 });
      portfolio.observeBalance({ synthetic: true, chain: "solana-localnet", address: ADDRESS, mint: MINT, decimals,
        amountBaseUnits, source: "balances", observedAt: AT - 60 });
      const reading = readPortfolioCandleClose(new MemoryMarket(row(AT - 60, numerator, denominator)),
        { ...request, decimals }, AT)!;
      portfolio.observePrice(reading.price);
      const snapshot = portfolio.recordClose("alice", tracked.id, reading.close)!;
      assert.deepEqual([snapshot.asOf, snapshot.totalValueBaseUnits, snapshot.excludedCount], [AT, value, 0]);
    }
  });
});

describe("portfolio candle close: missing data and failures", () => {
  test("a gap or a missing candle never borrows the price of its neighbour", () => {
    const market = new MemoryMarket(row(AT - 60, "5"), row(AT + 60, null, null, { status: "no-observations", finality: "unknown",
      priceStatus: "unknown", quoteMint: null, priceRatios: { close: null } }), row(AT + 120, "11"));
    const read = (closedAt: number) => readPortfolioCandleClose(market, { ...request, closedAt }, AT + 180);
    const priced = (closedAt: number, numerator: bigint) => expected({ numerator, denominator: 7n }, { ...request, closedAt });
    assert.deepEqual(read(AT), priced(AT, 5_000_000n));
    assert.equal(read(AT + 60), null, "no candle in the bucket");
    assert.deepEqual(read(AT + 120), expected("unknown", { ...request, closedAt: AT + 120 }), "an explicit gap");
    assert.deepEqual(read(AT + 180), priced(AT + 180, 11_000_000n));
    assert.equal(read(AT + 60), null, "still missing after a later price");
  });

  test("an answer that only resembles the requested close attests nothing", () => {
    const answers: Record<string, (asset: Asset, query: Query) => unknown> = {
      "a promise": async (asset, query) => answer(asset, query, [row(query.from)]),
      "a truthy label": (asset, query) => ({ ...answer(asset, query, [row(query.from)]), synthetic: "true" }),
      "a text end time": (asset, query) => ({ ...answer(asset, query, [row(query.from)]), stats: { asset, to: String(query.to) } }),
      "a text candle time": (asset, query) => answer(asset, query, [row(query.from, "5", "7", { time: String(query.from) })]),
      "the open bucket": (asset, query) => answer(asset, query, [row(query.to)]),
      "a confirmed candle": (asset, query) => answer(asset, query, [row(query.from, "5", "7", { finality: "confirmed" })]),
      "a partial candle": (asset, query) => answer(asset, query, [row(query.from, "5", "7", { status: "partial" })]),
      "a list in name only": (asset, query) => ({ ...answer(asset, query, []), candles: { length: 1, 0: row(query.from) } }),
      "a neighbour beside it": (asset, query) => answer(asset, query, [row(query.from), row(query.to)]),
    };
    for (const [label, build] of Object.entries(answers)) {
      assert.equal(readPortfolioCandleClose(port(build), request, AT), null, label);
    }
  });

  test("a source failure surfaces as itself and leaves nothing behind", () => {
    for (const failure of [new RangeError("synthetic outage"), new WalletTrackingInputError("conflict", "busy"), "text"]) {
      const market = new MemoryMarket(row(AT - 60));
      market.fail(failure);
      let caught: unknown;
      try { readPortfolioCandleClose(market, request, AT); } catch (error) { caught = error; }
      assert.equal(caught, failure);
      market.fail(undefined);
      assert.deepEqual(readPortfolioCandleClose(market, request, AT), expected({ numerator: 5_000_000n, denominator: 7n }));
      assert.equal(market.reads.length, 2);
    }
  });
});

describe("portfolio candle close: one reading of the request", () => {
  test("all eight request fields are read once, so no later value is used", () => {
    const later: Record<keyof PortfolioCandleRequest, unknown> = { synthetic: false, chain: "solana-devnet", mint: OTHER_MINT,
      decimals: 0, quoteMint: OTHER_QUOTE, quoteDecimals: 0, interval: "1s", closedAt: AT + 60 };
    const counts: Record<string, number> = {};
    const shifting = Object.defineProperties({}, Object.fromEntries(Object.entries(request).map(([field, first]) => [field, {
      enumerable: true,
      get: () => { counts[field] = (counts[field] ?? 0) + 1; return counts[field] === 1 ? first : later[field as keyof typeof later]; },
    }]))) as PortfolioCandleRequest;
    const market = new MemoryMarket(row(AT - 60));
    assert.deepEqual(readPortfolioCandleClose(market, shifting, AT), expected({ numerator: 5_000_000n, denominator: 7n }));
    assert.deepEqual(counts, Object.fromEntries(Object.keys(request).map(field => [field, 1])));
  });

  test("a port cannot move the close by editing its arguments or the request", () => {
    const moved = port((asset, query) => {
      Object.assign(query, { from: query.from - 60, to: query.to - 60 });
      return answer(asset, query, [row(query.from)]);
    });
    assert.equal(readPortfolioCandleClose(moved, request, AT), null);
    const renamed = port((asset, query) => {
      Object.assign(asset, { address: OTHER_MINT });
      return answer(asset, query, [row(query.from)]);
    });
    assert.equal(readPortfolioCandleClose(renamed, request, AT), null);
    const own = { ...request };
    const edited = port((asset, query) => {
      Object.assign(own, { mint: OTHER_MINT, quoteMint: OTHER_QUOTE, decimals: 0, quoteDecimals: 0, closedAt: AT + 60 });
      return answer(asset, query, [row(query.from)]);
    });
    assert.deepEqual(readPortfolioCandleClose(edited, own, AT), expected({ numerator: 5_000_000n, denominator: 7n }));
  });
});

describe("portfolio candle close: privacy", () => {
  test("a closed profile refuses before reading the request or the port", () => {
    let touched = 0;
    const watch = <T extends object>(target: T): T => new Proxy(target, {
      get(from, key) {
        touched += 1;
        const value: unknown = Reflect.get(from, key);
        return typeof value === "function" ? value.bind(from) : value;
      },
    });
    const market = new MemoryMarket(row(AT - 60));
    const watchedMarket = watch(market), watchedRequest = watch({ ...request });
    for (const profile of ["production", "devnet", "localnet", "simulation", ""]) underProfile(profile, () => {
      // Even an invalid call learns only that the scope is closed.
      for (const [from, wanted] of [[watchedMarket, watchedRequest], [null, null]] as const) {
        assert.throws(() => readPortfolioCandleClose(from as PortfolioCandleSource, wanted as PortfolioCandleRequest, AT),
          (error: unknown) => error instanceof CompliancePendingError && error.category === "privacy", "profile " + profile);
      }
    });
    assert.deepEqual([touched, market.reads.length], [0, 0]);
    // Back in the test profile, the same watched values do count.
    assert.deepEqual(readPortfolioCandleClose(watchedMarket, watchedRequest, AT), expected({ numerator: 5_000_000n, denominator: 7n }));
    assert.ok(touched > 0);
    assert.equal(market.reads.length, 1);
  });

  test("the port sees no user data and the reading repeats no extra source field", () => {
    const HIDDEN = "hidden-marker";
    const extras = { userId: HIDDEN, trackingId: HIDDEN, address: HIDDEN, trader: HIDDEN, observedAt: 1, label: HIDDEN };
    const seen: unknown[] = [];
    const noisy = (change: object) => port((asset, query) => {
      seen.push([asset, query]);
      const close = { numerator: "5", denominator: "7", ...extras };
      return { ...extras, ...answer(asset, query, [row(query.from, "5", "7",
        { ...extras, priceRatios: { open: close, high: close, low: close, close }, ...change })]),
      stats: { ...extras, asset: { ...extras, chain: asset.chain, address: asset.address }, to: query.to } };
    });
    const wanted = { ...request, ...extras };
    assert.deepEqual(readPortfolioCandleClose(noisy({}), wanted, AT), expected({ numerator: 5_000_000n, denominator: 7n }));
    // A withheld price stays withheld: neither the ratio nor the reason comes back.
    for (const change of [{ priceStatus: HIDDEN }, { orderingUncertain: true }, { orderingUncertain: undefined },
      { quoteMint: OTHER_QUOTE }, { status: "no-observations" }]) {
      assert.deepEqual(readPortfolioCandleClose(noisy(change), wanted, AT), expected("unknown"), JSON.stringify(change));
    }
    assert.deepEqual(readPortfolioCandleClose(noisy({}), { ...wanted, decimals: "unknown" }, AT),
      expected("unknown", { ...request, decimals: "unknown" }));
    assert.deepEqual(seen, new Array(7).fill([{ chain: "solana-localnet", address: MINT },
      { interval: "1m", commitment: "finalized", from: AT - 60, to: AT }]));
  });

  test("a ratio with anything beside plain digits is withheld, not repaired", () => {
    for (const value of ["5\n", "5\n7", "+5", "0x5", "5n", "1_000", "5 ", "\u0665", "0", "9".repeat(129), ["5"], true]) {
      for (const pair of [[value, "7"], ["5", value]] as const) {
        assert.deepEqual(readPortfolioCandleClose(new MemoryMarket(row(AT - 60, ...pair)), request, AT), expected("unknown"),
          JSON.stringify(pair));
      }
    }
  });

  test("a hidden market gives no close, not even an earlier one", () => {
    const market = new MemoryMarket(row(AT - 60), row(AT));
    const tracking = new WalletTrackingStore({ enabled: true });
    const alice = tracking.add("alice", { address: ADDRESS, label: "Watch" }, AT - 120, "alice-add")!;
    const portfolio = new PortfolioStore({ tracking, quoteMint: QUOTE, quoteDecimals: 9, staleSeconds: 30 });
    portfolio.observeBalance({ synthetic: true, chain: "solana-localnet", address: ADDRESS, mint: MINT, decimals: 6,
      amountBaseUnits: 14n, source: "balances", observedAt: AT - 30 });
    const first = readPortfolioCandleClose(market, request, AT)!;
    portfolio.observePrice(first.price);
    const snapshot = portfolio.recordClose("alice", alice.id, first.close)!;
    assert.equal(snapshot.totalValueBaseUnits, "10");

    market.hide();
    const next = { ...request, closedAt: AT + 60 };
    assert.equal(readPortfolioCandleClose(market, next, AT + 60), null);
    assert.equal(readPortfolioCandleClose(market, request, AT + 60), null, "the earlier close is not remembered");
    // The host has nothing to stage. A close it makes up is refused. The old price goes stale, also for a new balance.
    portfolio.observeBalance({ synthetic: true, chain: "solana-localnet", address: ADDRESS, mint: MINT, decimals: 6,
      amountBaseUnits: 14n, source: "balances", observedAt: AT + 60 });
    assert.throws(() => portfolio.recordClose("alice", alice.id, { ...first.close, closedAt: AT + 60 }), /Unbound synthetic portfolio/);
    assert.equal(portfolio.view("alice", alice.id, AT + 60)?.totalValueBaseUnits, "unknown");
    assert.deepEqual(portfolio.history("alice", alice.id), [snapshot]);
    assert.equal(portfolio.history("bob", alice.id), null);
  });
});
