import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { createProgramRegistry, FixtureReplaySource, type EventSource, type FixtureEvent } from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import * as walletTracking from "../src/index.js";
import {
  portfolioMarketActivity, portfolioMarketPositions, PORTFOLIO_MARKET_POSITION_REASONS, PortfolioStore, WalletTrackingInputError,
  WalletTrackingStore, type MarketTradeRecord, type PortfolioMarketPosition, type PortfolioMarketPositions,
  type PortfolioMarketPositionsOptions, type TrackingChain,
} from "../src/index.js";

// Offline synthetic checks only: no keys, no signing, no network, no real funds.

const address = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const WALLET = address(7), OTHER_WALLET = address(8), STRANGER = address(9);
const MINT = address(20), OTHER_MINT = address(21), QUOTE = address(22), OTHER_QUOTE = address(23);
const PUMP = [...createProgramRegistry().values()].find(program => program.venue === "pumpfun")!.programId;
const EPOCH = 1_800_000_000;
const iso = (second: number) => new Date(second * 1000).toISOString();

interface Leg {
  readonly trader?: string;
  readonly mint?: string;
  readonly side?: "buy" | "sell";
  readonly units?: bigint;
  readonly quote?: bigint;
  readonly quoteMint?: string | null;
  readonly index?: number;
}
/** A finalized devnet trade in the block of `slot`, one second per slot. */
function trade(signature: string, slot: number, leg: Leg = {}, overrides: Partial<FixtureEvent> = {}): FixtureEvent {
  const { trader = WALLET, mint = MINT, side = "buy", units = 100n, quote = 50n, quoteMint = QUOTE, index = 0 } = leg;
  return {
    synthetic: true, id: `${signature}:pumpfun:trade:${index}`, signature, kind: "trade", source: "pumpfun", slot, index,
    blockTime: EPOCH + slot, observedAt: iso(EPOCH + slot), commitment: "finalized", chain: "solana-devnet",
    projectId: "project-" + mint.slice(0, 6), mint, programId: PUMP,
    payload: { type: "trade", baseSize: units, quoteSize: quote, side, trader, ...(quoteMint === null ? {} : { quoteMint }) },
    ...overrides,
  };
}
function record(signature: string, overrides: Partial<MarketTradeRecord> = {}): MarketTradeRecord {
  return { synthetic: true, network: "devnet", signature, address: WALLET, mint: MINT, side: "buy", recordedAt: EPOCH,
    barkFeeBps: 0, ...overrides };
}
/** The host's record of a trade, as its marketplace would have made it. */
function recorded({ signature, mint, slot, payload }: FixtureEvent): MarketTradeRecord {
  assert.ok(payload.type === "trade");
  return record(signature, { mint, address: payload.trader!, side: payload.side!, recordedAt: EPOCH + slot });
}
const clock = (asOf = 100, maxAgeSeconds = 60) => ({ asOf: EPOCH + asOf, maxAgeSeconds });
const offline: EventSource = { synthetic: true, read: () => { throw new Error("offline"); } };

type Options = Partial<PortfolioMarketPositionsOptions>;
function setup(events: readonly FixtureEvent[], chain: TrackingChain = "solana-devnet") {
  const tracking = new WalletTrackingStore({ enabled: true, chain });
  const own = tracking.add("alice", { address: WALLET, label: "Own" }, EPOCH, "own")!;
  const second = tracking.add("alice", { address: OTHER_WALLET, label: "Second" }, EPOCH, "second")!;
  const portfolio = new PortfolioStore({ tracking, quoteMint: QUOTE, quoteDecimals: 6, staleSeconds: 60 });
  const source = new FixtureReplaySource(events);
  tracking.refresh(source);
  const records = events.filter(({ payload, commitment }) => payload.type === "trade" && commitment === "finalized").map(recorded);
  const balance = (amountBaseUnits: bigint | "unknown", at = 100, mint = MINT, holder = WALLET, decimals: number | "unknown" = 6) =>
    portfolio.observeBalance({ synthetic: true, chain, address: holder, mint, source: "rpc", observedAt: EPOCH + at, decimals, amountBaseUnits });
  const read = (options: Options = {}, from: EventSource | null = source): PortfolioMarketPositions =>
    portfolioMarketPositions(portfolio, "alice", own.id, from, { records, freshness: clock(), ...options })!;
  /** The only position. */
  const single = (options: Options = {}, from: EventSource | null = source): PortfolioMarketPosition => {
    const { positions } = read(options, from);
    assert.equal(positions.length, 1);
    return positions[0]!;
  };
  return { tracking, own, second, portfolio, source, records, balance, read, single };
}
const amounts = ({ amountBaseUnits, boughtBaseUnits, soldBaseUnits, cost }: PortfolioMarketPosition) =>
  [amountBaseUnits, boughtBaseUnits, soldBaseUnits, cost === "unknown" ? cost : cost.amountBaseUnits];
const judged = ({ status, reasons }: PortfolioMarketPosition) => [status, ...reasons];
const refused = (code: WalletTrackingInputError["code"], message = /./) => (error: unknown) =>
  error instanceof WalletTrackingInputError && error.code === code && message.test(error.message);

test("market positions: finalized buys and sells are listed with exact amounts and cost", () => {
  // Above 2^53, so a detour through a number would change them.
  const { balance, read, own } = setup([
    trade("a-buy", 1, { units: 9_007_199_254_740_993n, quote: 9_007_199_254_740_995n }),
    trade("a-more", 2, { units: 10n, quote: 7n }), trade("a-sell", 4, { side: "sell", units: 9_007_199_254_740_994n, quote: 1n }),
    trade("b-buy", 5, { mint: OTHER_MINT, units: 3n, quote: 2n }), trade("b-sell", 6, { mint: OTHER_MINT, side: "sell", units: 3n, quote: 9n }),
  ]);
  balance(9n, 90);
  balance(1_000n, 95, OTHER_MINT);
  const view = read();
  const labels = { synthetic: true, network: "devnet", status: "completed", reasons: [], decimals: 6, barkFeeBps: 0 };
  assert.deepEqual(view, {
    synthetic: true, network: "devnet", trackingId: own.id, address: WALLET, status: "completed",
    asOf: EPOCH + 100, maxAgeSeconds: 60, readAt: EPOCH + 100, refreshFailed: false, evidenceSlot: 6,
    positions: [
      // Sold in full: an exact zero. The wallet holds more, which came from elsewhere.
      { ...labels, mint: OTHER_MINT, amountBaseUnits: "0", boughtBaseUnits: "3", soldBaseUnits: "3",
        cost: { quoteMint: QUOTE, amountBaseUnits: "0", otherFees: "unknown" },
        balance: { amountBaseUnits: "1000", observedAt: EPOCH + 95 }, recordedTrades: 2, provenTrades: 2, tradedAt: EPOCH + 6 },
      // The first purchase and one unit of the second are sold. That unit cost 7 / 10, rounded down to 0.
      { ...labels, mint: MINT, amountBaseUnits: "9", boughtBaseUnits: "9007199254741003", soldBaseUnits: "9007199254740994",
        cost: { quoteMint: QUOTE, amountBaseUnits: "7", otherFees: "unknown" },
        balance: { amountBaseUnits: "9", observedAt: EPOCH + 90 }, recordedTrades: 3, provenTrades: 3, tradedAt: EPOCH + 4 },
    ],
    coverage: "partial", window: { from: 1, to: 6 }, gaps: [{ from: 3, to: 3, status: "unknown" }], gapsTruncated: false,
    attributionCoverage: "unknown",
  });
  for (const part of [view, view.window, view.gaps, ...view.gaps, view.positions, ...view.positions.flatMap(item => [item, item.reasons, item.cost, item.balance])]) {
    assert.ok(Object.isFrozen(part));
  }
});

test("market positions: the cost of what is left matches an outside FIFO ledger", () => {
  let seed = 20_261_230;
  const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
  let sales = 0;
  for (let world = 0; world < 40; world++) {
    // One lot for each purchase that is not sold in full. The oldest is first.
    let lots: { readonly bought: bigint; readonly paid: bigint; left: bigint; released: bigint }[] = [];
    const events: FixtureEvent[] = [];
    for (let at = 1; at <= 12; at++) {
      const held = lots.reduce((sum, lot) => sum + lot.left, 0n);
      const quote = BigInt(random(1_000));
      if (held === 0n || random(2) === 0) {
        const units = BigInt(1 + random(30));
        lots.push({ bought: units, paid: quote, left: units, released: 0n });
        events.push(trade("tx-" + at, at, { units, quote }));
        continue;
      }
      sales += 1;
      const units = BigInt(1 + random(Number(held)));
      let rest = units;
      for (const lot of lots) {
        const take = rest < lot.left ? rest : lot.left;
        // Each part is rounded down against what is left. The last part takes the rest.
        if (take > 0n) lot.released += (lot.paid - lot.released) * take / lot.left;
        lot.left -= take;
        rest -= take;
      }
      lots = lots.filter(lot => lot.left > 0n);
      events.push(trade("tx-" + at, at, { side: "sell", units, quote }));
    }
    const { balance, single } = setup(events.reverse());
    balance(10_000n);
    const { status, amountBaseUnits, cost } = single();
    assert.deepEqual([status, amountBaseUnits, cost], ["completed", lots.reduce((sum, lot) => sum + lot.left, 0n).toString(), {
      quoteMint: QUOTE, amountBaseUnits: lots.reduce((sum, lot) => sum + lot.paid - lot.released, 0n).toString(), otherFees: "unknown" }],
      "world " + world);
  }
  assert.ok(sales > 100);
});

test("market positions: a partial amount is unknown and not completed", () => {
  const confirmed = { commitment: "confirmed" } as const;
  const missing = record("tx", { recordedAt: EPOCH + 3 });
  const cases: readonly (readonly [string, readonly FixtureEvent[]])[] = [
    ["not observed", []],
    ["confirmed only", [trade("tx", 3, {}, confirmed)]],
    ["one part only confirmed", [trade("tx", 3), trade("tx", 3, { units: 7n, index: 1 }, confirmed)]],
    ["one part unreadable", [trade("tx", 3), trade("tx", 3, { index: 1 }, { payload: { type: "pump-trade", dataHex: "00" } })]],
    ["contradicted", [trade("tx", 3), trade("tx", 3, { units: 101n })]],
    ["the opposite side", [trade("tx", 3, { side: "sell" })]],
    ["on another network", [trade("tx", 3, {}, { chain: "solana-localnet" })]],
  ];
  const unknown = ["unknown", "unknown", "unknown", "unknown"];
  for (const [why, events] of cases) {
    const other = trade("other", 2, { mint: OTHER_MINT });
    const { balance, read } = setup([trade("known", 1), other, ...events]);
    balance(100n);
    balance(100n, 100, OTHER_MINT);
    const view = read({ records: [record("known", { recordedAt: EPOCH + 1 }), recorded(other), missing] });
    const [position, whole] = view.positions as [PortfolioMarketPosition, PortfolioMarketPosition];
    assert.deepEqual([position.mint, position.recordedTrades, position.provenTrades, position.tradedAt], [MINT, 2, 1, EPOCH + 1], why);
    assert.deepEqual([judged(position), amounts(position)], [["partial", "trades-incomplete"], unknown], why);
    // The balance is a fact of its own, and so is a position in another token.
    assert.deepEqual(position.balance, { amountBaseUnits: "100", observedAt: EPOCH + 100 }, why);
    assert.deepEqual([judged(whole), amounts(whole)], [["completed"], ["100", "100", "0", "50"]], why);
    assert.equal(view.status, "partial", why);

    const alone = read({ records: [missing] });
    assert.deepEqual([alone.status, judged(alone.positions[0]!), amounts(alone.positions[0]!), alone.positions[0]!.tradedAt],
      ["unknown", ["unknown", "trades-unproven"], unknown, "unknown"], why);
  }
});

test("market positions: a lost leg leaves the trade unproven and the amounts unknown", () => {
  const leg = (index: number, more: Leg = {}) => trade("tx", 3, { units: 10n, quote: 5n, ...more, index });
  const known = trade("known", 1);
  const records = [recorded(known), record("tx", { recordedAt: EPOCH + 3 })];
  const unknown = ["unknown", "unknown", "unknown", "unknown"];
  for (const [why, events] of [
    ["the middle leg", [leg(0), leg(2)]], ["the first leg", [leg(1), leg(2)]],
    ["below another wallet's leg", [leg(0), leg(2, { trader: STRANGER })]],
  ] as const) {
    const { balance, read } = setup([known, ...events]);
    // Enough for every leg, so the balance gives no reason of its own.
    balance(1_000n);
    const view = read({ records });
    const [position] = view.positions as [PortfolioMarketPosition];
    assert.deepEqual([view.status, judged(position), amounts(position), position.recordedTrades, position.provenTrades, position.tradedAt],
      ["partial", ["partial", "trades-incomplete"], unknown, 2, 1, EPOCH + 1], why);
    const alone = read({ records: records.slice(1) });
    assert.deepEqual([alone.status, judged(alone.positions[0]!), amounts(alone.positions[0]!), alone.positions[0]!.tradedAt],
      ["unknown", ["unknown", "trades-unproven"], unknown, "unknown"], why);
  }
  const whole = setup([known, leg(0), leg(1, { trader: STRANGER }), leg(2)]);
  whole.balance(1_000n);
  const good = whole.read({ records });
  assert.deepEqual([good.status, judged(good.positions[0]!), amounts(good.positions[0]!)],
    ["completed", ["completed"], ["120", "120", "0", "60"]]);
  // The next read lacks a leg. That is a hole and no failed refresh, so the last amounts do not come back.
  const holed = new FixtureReplaySource([known, leg(0), leg(2)]);
  whole.tracking.refresh(holed);
  const next = whole.read({ records, last: good }, holed);
  assert.deepEqual([next.refreshFailed, judged(next.positions[0]!), amounts(next.positions[0]!)],
    [false, ["partial", "trades-incomplete"], unknown]);
});

test("market positions: a missing balance is unknown, never zero", () => {
  const { balance, single, read } = setup([trade("tx", 1)]);
  const facts = () => { const { balance: held, decimals } = single(); return [held, decimals, ...judged(single())]; };
  const nothing = ["unknown", "unknown", "partial", "decimals-unknown", "balance-unknown", "stale-evidence"];
  assert.deepEqual(facts(), nothing);
  // The trades still say exactly what was bought.
  assert.deepEqual([amounts(single()), read().status], [["100", "100", "0", "50"], "partial"]);
  // Without a balance the age counts from the newest trade.
  assert.deepEqual(judged(single({ freshness: clock(61) })), ["partial", "decimals-unknown", "balance-unknown"]);
  balance(100n, 100, OTHER_MINT);
  balance(100n, 100, MINT, OTHER_WALLET);
  assert.deepEqual(facts(), nothing, "a balance of another token or wallet");
  balance("unknown", 70);
  assert.deepEqual(facts(), ["unknown", 6, "partial", "balance-unknown", "stale-evidence"]);
  balance(100n, 80, MINT, WALLET, "unknown");
  assert.deepEqual(facts(), [{ amountBaseUnits: "100", observedAt: EPOCH + 80 }, "unknown", "partial", "decimals-unknown"]);
  balance(100n, 90);
  assert.deepEqual(judged(single()), ["completed"]);
  assert.throws(() => balance(99n, 90), refused("bad_request", /Conflicting/));
  assert.deepEqual(facts(), ["unknown", 6, "partial", "balance-unknown", "stale-evidence"], "two balances of one second that disagree");
  balance(0n, 95);
  assert.deepEqual(facts(), [{ amountBaseUnits: "0", observedAt: EPOCH + 95 }, 6, "partial", "balance-below-amount"], "an observed zero");
});

test("market positions: a stale snapshot is labelled stale", () => {
  const { balance, single, read } = setup([trade("tx", 1)]);
  balance(100n, 50);
  const at = (asOf: number, maxAgeSeconds = 60) => judged(single({ freshness: clock(asOf, maxAgeSeconds) }));
  // The trade is far above the limit then. It stays true, and the balance is what can grow old.
  assert.deepEqual(at(110), ["completed"]);
  assert.deepEqual(at(111), ["stale", "stale-evidence"]);
  assert.deepEqual(at(111, 61), ["stale", "stale-evidence"], "a longer limit than the portfolio's own");
  const stale = read({ freshness: clock(111) });
  assert.deepEqual([stale.status, stale.refreshFailed, amounts(stale.positions[0]!)], ["stale", false, ["100", "100", "0", "50"]]);
  assert.deepEqual(stale.positions[0]!.balance, { amountBaseUnits: "100", observedAt: EPOCH + 50 });
});

test("market positions: a reader's longer limit cannot outrank the store's", () => {
  const { balance, portfolio, own, read } = setup([trade("tx", 1)]);
  balance(100n, 100);
  // 600 seconds old. The store allows 60 and the reader 3,600.
  const view = read({ freshness: clock(700, 3_600) });
  assert.deepEqual([view.status, view.maxAgeSeconds, judged(view.positions[0]!)], ["stale", 60, ["stale", "stale-evidence"]]);
  const { freshness } = portfolio.view("alice", own.id, EPOCH + 700)!;
  // No price was observed here, which the portfolio reports too.
  assert.deepEqual([freshness.reasons, freshness.maxAgeSeconds], [["price-unknown", "stale-amount"], 60]);
  // The kept view is no way around it: neither for the last answer nor for one that was still fresh when it was read.
  const good = read({ freshness: clock(160, 3_600) });
  assert.deepEqual([good.status, good.maxAgeSeconds], ["completed", 60]);
  for (const last of [view, good]) {
    const kept = read({ last, freshness: clock(701, 3_600) }, offline);
    assert.deepEqual([kept.status, kept.maxAgeSeconds, judged(kept.positions[0]!)],
      ["stale", 60, ["stale", "refresh-failed", "stale-evidence"]]);
  }
});

test("market positions: a reader's shorter limit still counts", () => {
  const { balance, read } = setup([trade("tx", 1)]);
  balance(100n, 100);
  const at = (asOf: number, maxAgeSeconds: number, last?: PortfolioMarketPositions) => {
    const view = read({ freshness: clock(asOf, maxAgeSeconds), ...(last && { last }) }, last ? offline : undefined);
    return [view.maxAgeSeconds, ...judged(view.positions[0]!)];
  };
  assert.deepEqual([at(110, 10), at(111, 10), at(111, 11)], [[10, "completed"], [10, "stale", "stale-evidence"], [11, "completed"]]);
  assert.deepEqual([at(100, 0), at(101, 0)], [[0, "completed"], [0, "stale", "stale-evidence"]]);
  // Each read of a kept view takes the shorter of the two again. The earlier limit does not matter.
  const good = read({ freshness: clock(105, 10) });
  assert.deepEqual([at(111, 10, good), at(111, 11, good), at(160, 600, good), at(161, 600, good)], [
    [10, "stale", "refresh-failed", "stale-evidence"], [11, "stale", "refresh-failed"],
    [60, "stale", "refresh-failed"], [60, "stale", "refresh-failed", "stale-evidence"]]);
});

test("market positions: the position and the portfolio's total judge one balance alike", () => {
  const { balance, portfolio, own, read } = setup([trade("tx", 1)]);
  balance(100n, 100);
  const verdicts = [0, 59, 60, 61, 600].map(age => {
    portfolio.observePrice({ synthetic: true, chain: "solana-devnet", mint: MINT, decimals: 6, quoteMint: QUOTE, quoteDecimals: 6,
      numerator: 1_000_000n, denominator: 1n, observedAt: EPOCH + 100 + age, source: "candles" });
    const { totalValueBaseUnits, excludedCount, freshness } = portfolio.view("alice", own.id, EPOCH + 100 + age)!;
    return [read({ freshness: clock(100 + age, 3_600) }).status, freshness.level, totalValueBaseUnits, excludedCount];
  });
  const fresh = ["completed", "current", "100", 0], stale = ["stale", "stale", "unknown", 1];
  assert.deepEqual(verdicts, [fresh, fresh, fresh, stale, stale]);
});

test("market positions: a balance from the second of a sale is stale", () => {
  const events = [trade("buy", 40), trade("sale", 60, { side: "sell", units: 40n })];
  const at = (amount: bigint, second: number) => {
    const { balance, single } = setup(events);
    balance(amount, second);
    const position = single();
    // The trades say what is left, whatever the balance is worth.
    assert.deepEqual(amounts(position), ["60", "100", "40", "30"]);
    assert.deepEqual(position.balance, { amountBaseUnits: amount.toString(), observedAt: EPOCH + second });
    return judged(position);
  };
  // It may still count the tokens that were sold. It may also miss some for another reason. Neither proves anything.
  for (const amount of [100n, 60n, 59n, 0n]) {
    for (const second of [59, 60]) assert.deepEqual(at(amount, second), ["stale", "stale-evidence"], `${amount} at ${second}`);
  }
  assert.deepEqual([100n, 60n, 59n, 0n].map(amount => at(amount, 61)),
    [["completed"], ["completed"], ["partial", "balance-below-amount"], ["partial", "balance-below-amount"]]);
  // A kept view keeps that doubt, and an unproven sale does not date anything.
  const { balance, read, records } = setup(events);
  balance(100n, 60);
  assert.deepEqual(judged(read({ last: read(), freshness: clock(101) }, offline).positions[0]!), ["stale", "refresh-failed", "stale-evidence"]);
  const early = setup(events.slice(0, 1));
  early.balance(100n, 60);
  assert.deepEqual(judged(early.single({ records })), ["partial", "trades-incomplete"]);
});

test("market positions: only a balance later than the newest trade counts", () => {
  const { balance, single } = setup([trade("tx", 40), trade("more", 60)]);
  balance(100n, 59);
  assert.deepEqual(judged(single()), ["stale", "stale-evidence"]);
  // The block's own second is too early as well. The amounts are not compared then.
  balance(199n, 60);
  assert.deepEqual(judged(single()), ["stale", "stale-evidence"]);
  balance(199n, 61);
  assert.deepEqual(judged(single()), ["partial", "balance-below-amount"]);
  balance(200n, 62);
  assert.deepEqual(judged(single()), ["completed"]);
  // A balance after the reader's clock is not shown. The older one is.
  assert.deepEqual(single({ freshness: clock(61) }).balance, { amountBaseUnits: "199", observedAt: EPOCH + 61 });
  // One unit is missing, where a number could not tell the two amounts apart.
  const large = setup([trade("tx", 1, { units: 9_007_199_254_740_993n })]);
  large.balance(9_007_199_254_740_992n);
  assert.deepEqual(judged(large.single()), ["partial", "balance-below-amount"]);
});

test("market positions: a failed refresh keeps the last good view, but labelled stale", () => {
  const events = [trade("tx", 10), trade("later", 20, { mint: OTHER_MINT })];
  const { balance, read, records, source, tracking } = setup(events);
  balance(100n, 90);
  balance(100n, 90, OTHER_MINT);
  const good = read();
  const before = JSON.stringify(good);
  assert.equal(good.status, "completed");
  const failures: readonly (readonly [string, EventSource | null])[] = [
    ["offline", offline], ["no source", null], ["not a list", { synthetic: true, read: () => null } as never],
    ["a damaged event", { synthetic: true, read: () => [{ ...events[0]!, blockTime: NaN }] }],
    ["nothing observed", new FixtureReplaySource([])], ["an older snapshot", new FixtureReplaySource(events.slice(0, 1))],
    ["newer, but only confirmed", new FixtureReplaySource([events[0]!, trade("new", 30, {}, { commitment: "confirmed" })])],
  ];
  for (const [why, from] of failures) {
    const kept = read({ last: good, freshness: clock(120) }, from);
    assert.deepEqual(kept, { ...good, status: "stale", asOf: EPOCH + 120, refreshFailed: true,
      positions: good.positions.map(position => ({ ...position, status: "stale", reasons: ["refresh-failed"] })) }, why);
    for (const part of [kept, kept.positions, ...kept.positions.flatMap(item => [item, item.reasons])]) assert.ok(Object.isFrozen(part));
    // It can be kept again. By then the balances are too old as well.
    const again = read({ last: kept, freshness: clock(151) }, from);
    assert.deepEqual([again.status, again.readAt, again.asOf], ["stale", EPOCH + 100, EPOCH + 151], why);
    assert.deepEqual(again.positions.map(judged), [1, 2].map(() => ["stale", "refresh-failed", "stale-evidence"]), why);
    // The age is judged at each read, so a longer limit takes it back. The failure stays.
    const strict = read({ last: kept, freshness: clock(121, 30) }, from);
    assert.deepEqual([strict, read({ last: strict, freshness: clock(121, 31) }, from)].map(({ positions }) => judged(positions[0]!)),
      [["stale", "refresh-failed", "stale-evidence"], ["stale", "refresh-failed"]], why);
    // A limit above the portfolio's own does not.
    assert.deepEqual(read({ last: again, freshness: clock(151, 600) }, from), again, why);
  }
  assert.equal(JSON.stringify(good), before);
  // Without a last view there is nothing to show. That is no empty list.
  assert.throws(() => read({}, offline), /offline/);
  assert.throws(() => read({ last: null }, null), /Expected synthetic wallet tracking source/);

  // An older reading does not replace a newer one, whichever way it is older.
  const early = read({ last: good, freshness: clock(95) });
  assert.deepEqual([early.status, early.asOf, early.readAt], ["stale", EPOCH + 100, EPOCH + 100]);
  // The next good read starts afresh.
  const failed = read({ last: good, freshness: clock(120) }, null);
  const next = read({ last: failed, freshness: clock(130) });
  assert.deepEqual([next.status, next.refreshFailed, next.readAt], ["completed", false, EPOCH + 130]);
  const newer = new FixtureReplaySource([...events, trade("more", 30, { units: 5n })]);
  tracking.refresh(newer);
  const grown = read({ last: next, records: [...records, record("more", { recordedAt: EPOCH + 30 })], freshness: clock(130) }, newer);
  assert.equal(grown.evidenceSlot, 30);
  assert.equal(grown.positions.find(({ mint }) => mint === MINT)!.boughtBaseUnits, "105");
  assert.equal(read({ last: grown, freshness: clock(130) }, source).refreshFailed, true, "the source of before");
  // A contradiction is not an older reading. It takes the amount back.
  const disputed = new FixtureReplaySource([...events, trade("later", 20, { mint: OTHER_MINT, units: 101n })]);
  tracking.refresh(disputed);
  const doubted = read({ last: next, freshness: clock(130) }, disputed);
  assert.deepEqual([doubted.refreshFailed, doubted.status, ...doubted.positions.map(({ mint, amountBaseUnits }) => [mint, amountBaseUnits])],
    [false, "partial", [OTHER_MINT, "unknown"], [MINT, "100"]]);
});

test("market positions: a failed refresh does not improve a partial view", () => {
  const { balance, read } = setup([trade("tx", 10)]);
  balance(100n, 90);
  const partial = read({ records: [record("tx"), record("missing"), record("gone", { mint: OTHER_MINT })] });
  const kept = read({ last: partial, freshness: clock(101) }, offline);
  assert.deepEqual([kept.status, ...kept.positions.map(judged)], ["partial", ["unknown", "trades-unproven", "decimals-unknown",
    "balance-unknown", "refresh-failed"], ["partial", "trades-incomplete", "refresh-failed"]]);
  // A view without any position stays unknown too.
  const empty = read({ records: [] });
  assert.deepEqual([empty.status, empty.positions, empty.coverage], ["unknown", [], "partial"]);
  const still = read({ records: [], last: empty }, offline);
  assert.deepEqual([still.status, still.positions, still.refreshFailed], ["unknown", [], true]);
});

test("market positions: another wallet's positions never appear", () => {
  const events = [trade("tx", 1), trade("second", 2, { trader: OTHER_WALLET, units: 7n }),
    trade("stranger", 3, { trader: STRANGER, mint: OTHER_MINT, units: 9n })];
  const { tracking, portfolio, own, second, source, records, balance, read } = setup(events);
  for (const holder of [WALLET, OTHER_WALLET, STRANGER]) for (const mint of [MINT, OTHER_MINT]) balance(1_000n, 100, mint, holder);
  // The host's records name all three wallets. One claims another wallet's trade for this one.
  const all = [...records, record("stranger", { address: WALLET, mint: OTHER_MINT, recordedAt: EPOCH + 3 })];
  const as = (user: string, trackingId: string, options: Options = {}, from: EventSource | null = source) =>
    portfolioMarketPositions(portfolio, user, trackingId, from, { records: all, freshness: clock(), ...options });
  const view = as("alice", own.id)!;
  assert.deepEqual(view.positions.map(({ mint, status, amountBaseUnits }) => [mint, status, amountBaseUnits]),
    [[OTHER_MINT, "unknown", "unknown"], [MINT, "completed", "100"]]);
  assert.equal(view.status, "partial", "one whole position does not hide an unknown one");
  assert.deepEqual(as("alice", second.id)!.positions.map(({ mint, amountBaseUnits }) => [mint, amountBaseUnits]), [[MINT, "7"]]);
  for (const hidden of [OTHER_WALLET, STRANGER]) assert.ok(!JSON.stringify(view).includes(hidden));

  // The tracking generation is private to its user, with or without a last view.
  for (const from of [source, offline, null]) for (const last of [null, view]) {
    assert.equal(as("bob", own.id, { last }, from), null);
    assert.equal(as("alice", "f".repeat(64), { last }, from), null);
  }
  const bob = tracking.add("bob", { address: WALLET, label: "Bob" }, EPOCH, "bob")!;
  for (const [user, trackingId] of [["alice", second.id], ["bob", bob.id]] as const) {
    assert.throws(() => as(user, trackingId, { last: view }), refused("bad_request", /same wallet/));
    assert.throws(() => as(user, trackingId, { last: view }, offline), refused("bad_request", /same wallet/));
  }
  // A read during which the user drops the wallet shows nothing, not even the last view.
  const bobs = as("bob", bob.id)!;
  assert.equal(bobs.positions.length, 2);
  const leaving = (broken: boolean): EventSource => ({ synthetic: true, read: () => {
    tracking.remove("bob", bob.id);
    if (broken) throw new Error("offline");
    return source.read();
  } });
  assert.equal(as("bob", bob.id, { last: bobs }, leaving(true)), null);
  const carol = tracking.add("carol", { address: WALLET, label: "Carol" }, EPOCH, "carol")!;
  assert.equal(as("carol", carol.id, {}, { synthetic: true, read: () => { tracking.remove("carol", carol.id); return source.read(); } }), null);
  // The same for a subject whose data is being deleted.
  portfolio.tombstoneSubject("alice");
  for (const from of [source, offline]) assert.equal(as("alice", own.id, { last: view }, from), null);
});

test("market positions: tokens that were sold without being bought leave the amount unknown", () => {
  const sell = trade("sell", 5, { side: "sell", units: 60n });
  for (const [why, events, ...reasons] of [
    ["more than bought", [trade("buy", 1, { units: 59n }), sell]],
    ["never bought", [sell]],
    ["more than bought, in one block", [trade("buy", 5, { units: 59n }), sell], "order-unknown"],
    // The total is positive, but the first 60 cannot have come from the later purchase.
    ["bought only later", [sell, trade("buy", 6, { units: 100n })]],
  ] as const) {
    const { balance, single } = setup(events);
    balance(1_000n);
    const position = single();
    const bought = events.reduce((sum, { payload }) => payload.type === "trade" && payload.side === "buy" ? sum + payload.baseSize : sum, 0n);
    assert.deepEqual([judged(position), amounts(position)],
      [["partial", "sells-exceed-buys", ...reasons], ["unknown", bought.toString(), "60", "unknown"]], why);
  }
});

test("market positions: the cost is unknown when the trades do not settle it", () => {
  const { MAX_SAFE_INTEGER } = Number;
  const place = (transactionIndex: number) => ({ transactionIndex });
  const cost = (events: readonly FixtureEvent[]) => {
    const { balance, single } = setup(events);
    balance(1_000n);
    const position = single();
    // The amount needs neither a price nor an order.
    assert.notEqual(position.amountBaseUnits, "unknown");
    return [amounts(position)[3], ...judged(position)];
  };
  const [first, other] = [trade("a", 1, { quote: 10n }), trade("b", 1, { quote: 20n })];
  const sale = (slot: number, overrides = {}) => trade("c", slot, { side: "sell", units: 50n }, overrides);
  const unpriced = ["unknown", "partial", "quote-unknown"], unordered = ["unknown", "partial", "order-unknown"];
  assert.deepEqual(cost([trade("a", 1, { quoteMint: null })]), unpriced, "no quote token is not SOL");
  assert.deepEqual(cost([first, trade("b", 2, { quoteMint: null })]), unpriced, "one purchase of two names none");
  assert.deepEqual(cost([trade("a", 1, { quoteMint: "native" })]), unpriced, "a quote token without an address");
  assert.deepEqual(cost([first, trade("b", 2, { quoteMint: OTHER_QUOTE })]), unpriced, "two quote tokens");
  assert.deepEqual(cost([first, trade("a", 1, { quoteMint: OTHER_QUOTE, index: 1 })]), unpriced, "two quote tokens in one transaction");
  // What a sale brought in does not change what is left. Nor does the token that it was made for.
  for (const quoteMint of [QUOTE, OTHER_QUOTE, null]) {
    assert.deepEqual(cost([first, trade("b", 2, { side: "sell", units: 49n, quote: 777n, quoteMint })]), ["6", "completed"]);
  }
  assert.deepEqual(cost([trade("a", 1, { quote: 2n ** 64n })]), unpriced, "more than a token amount holds");
  assert.deepEqual(cost([trade("a", 1, { quote: 2n ** 64n - 1n })]), ["18446744073709551615", "completed"]);
  assert.deepEqual(cost([trade("a", 1, { quote: 2n ** 63n }), trade("a", 1, { quote: 2n ** 63n, index: 1 })]), unpriced);

  assert.deepEqual(cost([first, other]), ["30", "completed"], "without a sale the order does not matter");
  assert.deepEqual(cost([first, other, sale(2)]), unordered, "one block, no places");
  assert.deepEqual(cost([{ ...first, ...place(4) }, { ...other, ...place(4) }, sale(2)]), unordered, "one place for both");
  assert.deepEqual(cost([{ ...first, ...place(4) }, { ...other, ...place(MAX_SAFE_INTEGER) }, sale(2)]), ["25", "completed"]);
  assert.deepEqual(cost([{ ...first, ...place(5) }, { ...other, ...place(4) }, sale(2)]), ["20", "completed"]);
  const split = trade("a", 1, { quote: 10n, index: 1 });
  assert.deepEqual(cost([{ ...first, ...place(4) }, { ...split, ...place(4) }, { ...other, ...place(5) }, sale(2)]), ["35", "completed"],
    "two parts are one purchase of 200 for 20");
  assert.deepEqual(cost([{ ...first, ...place(4) }, { ...split, ...place(6) }, { ...other, ...place(5) }, sale(2)]), unordered,
    "two parts in two places");
  assert.deepEqual(cost([{ ...first, blockTime: EPOCH + 9 }, sale(2)]), unordered, "a later slot with an earlier block time");
});

test("market positions: one transaction can trade two tokens", () => {
  const swap = [trade("swap", 5, { side: "sell", units: 40n, quote: 30n }), trade("swap", 5, { mint: OTHER_MINT, units: 8n, quote: 30n, index: 1 })];
  const { portfolio, own, source, records, balance, read } = setup([trade("buy", 1), ...swap]);
  balance(60n);
  balance(8n, 100, OTHER_MINT);
  const view = read();
  assert.deepEqual(view.positions.map(position => [position.mint, position.status, ...amounts(position)]), [
    [MINT, "completed", "60", "100", "40", "30"], [OTHER_MINT, "completed", "8", "8", "0", "30"]]);
  // The activity of each token shows its own half of the same transaction.
  const activity = (mint: string) => portfolioMarketActivity(portfolio, "alice", own.id, source, { mint, records, freshness: clock(100, 600) })!
    .items.map(({ signature, side, amountBaseUnits, status }) => [signature, side, amountBaseUnits, status]);
  assert.deepEqual(activity(MINT), [["swap", "sell", "40", "completed"], ["buy", "buy", "100", "completed"]]);
  assert.deepEqual(activity(OTHER_MINT), [["swap", "buy", "8", "completed"]]);
  // A part with a contradicted token could belong to either one.
  const doubtful = setup([trade("buy", 1), ...swap, trade("swap", 5, { index: 2 }), trade("swap", 5, { mint: OTHER_MINT, index: 2 })]);
  assert.deepEqual(doubtful.read({ records }).positions.map(({ mint, status, provenTrades }) => [mint, status, provenTrades]),
    [[MINT, "partial", 1], [OTHER_MINT, "unknown", 0]]);
});

test("market positions: a trade later than the reader's clock is not proven yet", () => {
  const { balance, single } = setup([trade("tx", 10), trade("later", 50)]);
  balance(200n, 11);
  assert.deepEqual(judged(single({ freshness: clock(49) })), ["partial", "trades-incomplete"]);
  assert.deepEqual(judged(single({ freshness: clock(9) })), ["unknown", "trades-unproven", "decimals-unknown", "balance-unknown"]);
});

test("market positions: a malformed request or a Bark fee is refused, also when the source fails", () => {
  const { read, records, portfolio, own, tracking, source } = setup([trade("tx", 1)]);
  const good = read();
  for (const from of [source, offline]) {
    for (const fee of [1, 1n, -1, 0.5, "0", null, undefined]) {
      const charged = { ...records[0]!, barkFeeBps: fee } as unknown as MarketTradeRecord;
      assert.throws(() => read({ last: good, records: [charged] }, from), refused("bad_request", /Bark fee of exactly zero/), String(fee));
      assert.throws(() => read({ last: good, records: [{ ...charged, address: STRANGER }] }, from), refused("bad_request"));
    }
    for (const [at, bad] of [
      { records: null }, { records: [null] }, { records: [{ ...records[0]!, mint: undefined }] }, { records: [{ ...records[0]!, mint: "x" }] },
      { records: [records[0]!, { ...records[0]!, side: "sell" }] }, { records: new Array(100_001).fill(records[0]) },
      { freshness: undefined }, { freshness: null }, { freshness: clock(NaN) }, { freshness: clock(0, -1) }, { mint: MINT }, { [Symbol("extra")]: 1 },
      // Only an unchanged answer is taken back. A copy could say anything.
      { last: { ...good } }, { last: structuredClone(good) }, { last: Object.create(good) }, { last: {} }, { last: 1 }, { last: "view" },
    ].entries()) assert.throws(() => read({ last: good, ...bad } as Options, from), refused("bad_request"), "request " + at);
    assert.throws(() => portfolioMarketPositions(portfolio, "alice", own.id, from, null as never), refused("bad_request"));
  }
  assert.throws(() => portfolioMarketPositions(tracking as unknown as PortfolioStore, "alice", own.id, source,
    { records, freshness: clock() }), { name: "TypeError", message: "Expected a portfolio store" });
  const local = setup([trade("tx", 1, {}, { chain: "solana-localnet" })], "solana-localnet");
  assert.throws(() => local.read(), refused("bad_request", /devnet only/));
});

test("market positions: reading reads each option and the source once, and changes nothing", () => {
  const { tracking, portfolio, own, source, records, balance } = setup([trade("tx", 1)]);
  balance(100n);
  const before = JSON.stringify([tracking.activity("alice", own.id), portfolio.view("alice", own.id, EPOCH + 100), portfolio.history("alice", own.id)]);
  const reads: string[] = [];
  const counted = { synthetic: true as const, read: () => { reads.push("source"); return Object.freeze(source.read()); } };
  const options = Object.defineProperties({}, Object.fromEntries(Object.entries({ records: Object.freeze(records), freshness: Object.freeze(clock()), last: null })
    .map(([key, value]) => [key, { enumerable: true, get: () => { reads.push(key); return value; } }]))) as PortfolioMarketPositionsOptions;
  const view = portfolioMarketPositions(portfolio, "alice", own.id, counted, options)!;
  assert.deepEqual(reads.sort(), ["freshness", "last", "records", "source"]);
  assert.equal(view.status, "completed");
  assert.equal(JSON.stringify([tracking.activity("alice", own.id), portfolio.view("alice", own.id, EPOCH + 100), portfolio.history("alice", own.id)]), before);
});

test("market positions: the privacy gate closes it outside the test profile", () => {
  const script = `
    const { portfolioMarketPositions, PortfolioStore } = await import(${JSON.stringify(new URL("../src/index.js", import.meta.url).href)});
    try { portfolioMarketPositions(Object.create(PortfolioStore.prototype), "alice", "id", null, null); }
    catch (error) { console.log(error.code ?? error.name); }`;
  const run = (profile: string) => spawnSync(process.execPath, ["--input-type=module", "-e", script],
    { env: { BARK_FRONTIER_PROFILE: profile }, encoding: "utf8", timeout: 60_000 }).stdout.trim();
  assert.equal(run("production"), "compliance-pending");
  // With the gate open, the same call gets as far as the bare object.
  assert.equal(run("test"), "TypeError");
});

test("market positions: the package offers the view and its reasons, not its parts", () => {
  assert.equal(typeof walletTracking.portfolioMarketPositions, "function");
  assert.ok(Object.isFrozen(PORTFOLIO_MARKET_POSITION_REASONS));
  for (const internal of ["ownRecords", "provenTrades", "marketWallet", "MAX_UNITS"]) assert.ok(!(internal in walletTracking), internal);
});
