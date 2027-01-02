import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { createProgramRegistry, FixtureReplaySource, type EventSource, type FixtureEvent } from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
// Types only: this package never loads the stream package.
import type { LiveTapeGaps, MarketplaceFillTape } from "@bark/stream";
// Only the public entry, because that is how a host gets the view.
import {
  PortfolioStore, walletMarketplaceFills, WalletTrackingInputError, WalletTrackingStore,
  type MarketplaceFillReader, type MarketplaceTapeFill, type MarketplaceTapeGaps, type TrackingChain, type WalletFeedClock,
  type WalletMarketplaceFill, type WalletMarketplaceFillPage,
} from "../src/index.js";

// Offline synthetic checks only: no keys, no signing, no network, no real funds.

const address = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const WALLET = address(7), OTHER_WALLET = address(8), STRANGER = address(9);
const MINT = address(20), OTHER_MINT = address(21), QUOTE = address(22), OTHER_QUOTE = address(23);
const PUMP = [...createProgramRegistry().values()].find(program => program.venue === "pumpfun")!.programId;
const EPOCH = 1_800_000_000;
/** Above 2^53, where a detour through a number would lose the last unit. */
const HUGE = 9_007_199_254_740_993n;
const iso = (second: number) => new Date(second * 1000).toISOString();

interface Leg {
  readonly trader?: string | null;
  readonly mint?: string;
  readonly side?: "buy" | "sell" | null;
  readonly units?: bigint;
  readonly quote?: bigint;
  readonly quoteMint?: string | null;
  readonly index?: number;
}
/** What the source states: a finalized devnet trade in the block of `slot`, one second per slot, observed a second later. */
function trade(signature: string, slot: number, leg: Leg = {}, overrides: Partial<FixtureEvent> = {}): FixtureEvent {
  const { trader = WALLET, mint = MINT, side = "buy", units = 100n, quote = 50n, quoteMint = QUOTE, index = 0 } = leg;
  return {
    synthetic: true, id: `${signature}:pumpfun:trade:${index}`, signature, kind: "trade", source: "pumpfun", slot, index,
    blockTime: EPOCH + slot, observedAt: iso(EPOCH + slot + 1), commitment: "finalized", chain: "solana-devnet",
    projectId: "project-" + mint.slice(0, 6), mint, programId: PUMP,
    payload: { type: "trade", baseSize: units, quoteSize: quote, ...(side === null ? {} : { side }),
      ...(trader === null ? {} : { trader }), ...(quoteMint === null ? {} : { quoteMint }) },
    ...overrides,
  };
}
const confirmed = { commitment: "confirmed" } as const;
/** The same trade as a tape gives it, "confirmed" unless told otherwise. */
function onTape(event: FixtureEvent, overrides: Partial<MarketplaceTapeFill> = {}): MarketplaceTapeFill {
  const { id, signature, source, index, slot, blockTime, mint, payload } = event;
  assert.ok(payload.type === "trade");
  return { id, signature, source, index, slot, blockTime, mint, side: payload.side ?? "unknown", filled: "unknown", status: "confirmed",
    baseSize: payload.baseSize, quoteSize: payload.quoteSize, quoteMint: payload.quoteMint ?? null, quoteDecimals: 9,
    remainingBaseSize: null, remainingQuoteSize: null, disputed: false, layout: null, simulated: false, ...overrides };
}
type TapeRead = ReturnType<MarketplaceFillReader["fills"]>;
type Fits<Needed, Given extends Needed> = Given;
/** Checked by the compiler: the build fails once the real tape no longer fits. The call is repeated as a plain function
 * type. A method type alone would also let a tape through that takes fewer kinds of gaps. */
export type RealTapeFits = Fits<MarketplaceFillReader & {
  readonly fills: (...asked: Parameters<MarketplaceFillReader["fills"]>) => TapeRead;
}, MarketplaceFillTape>;
/** The gaps of a real feed have to fit too. */
export type RealGapsFit = Fits<Parameters<typeof walletMarketplaceFills>[5], LiveTapeGaps>;
function tapeOf(fills: readonly MarketplaceTapeFill[], label: TapeRead["freshness"]["label"] = "live", network = "devnet"): MarketplaceFillReader {
  return { fills: () => ({ network, freshness: { label, ageMs: 250 }, fills }) };
}
const clock = (asOf = 100, maxAgeSeconds = 60): WalletFeedClock => ({ asOf: EPOCH + asOf, maxAgeSeconds });

function setup(events: readonly FixtureEvent[], chain: TrackingChain = "solana-devnet") {
  const tracking = new WalletTrackingStore({ enabled: true, chain });
  const own = tracking.add("alice", { address: WALLET, label: "Own" }, EPOCH, "own")!;
  const second = tracking.add("alice", { address: OTHER_WALLET, label: "Second" }, EPOCH, "second")!;
  tracking.add("bob", { address: STRANGER, label: "Bob's" }, EPOCH, "bob");
  const portfolio = new PortfolioStore({ tracking, quoteMint: QUOTE, quoteDecimals: 6, staleSeconds: 60 });
  const source = new FixtureReplaySource(events);
  tracking.refresh(source);
  const balance = (amountBaseUnits: bigint | "unknown", at: number, holder = WALLET, mint = MINT, decimals: number | "unknown" = 6) =>
    portfolio.observeBalance({ synthetic: true, chain, address: holder, mint, source: "rpc", observedAt: EPOCH + at, decimals, amountBaseUnits });
  const read = (tape: MarketplaceFillReader | readonly MarketplaceTapeFill[], now = clock(), from: EventSource = source, user = "alice",
    gaps: MarketplaceTapeGaps = []) => walletMarketplaceFills(portfolio, user, from, "fills" in tape ? tape : tapeOf(tape), now, gaps)!;
  return { tracking, own, second, portfolio, source, balance, read };
}
function only({ fills }: WalletMarketplaceFillPage): WalletMarketplaceFill {
  assert.equal(fills.length, 1);
  return fills[0]!;
}
/** One trade of the wallet, as the source and the tape see it. */
function row(event: FixtureEvent, fill: Partial<MarketplaceTapeFill> = {}, now = clock(), label: TapeRead["freshness"]["label"] = "live") {
  return only(setup([event]).read(tapeOf([onTape(event, fill)], label), now));
}
const FACTS = ["side", "status", "filled", "baseUnits", "quoteUnits", "quoteMint", "quoteDecimals", "remainingBaseUnits",
  "remainingQuoteUnits", "blockTime", "freshness", "balance"] as const;
/** The trade is listed, and the row states nothing about it. */
function assertUnknown(page: WalletMarketplaceFillPage, why: string): void {
  const fill = only(page);
  assert.deepEqual(FACTS.map(fact => fill[fact]), FACTS.map(() => "unknown"), why);
  assert.deepEqual([fill.signature, fill.mint, page.unattributedFills], ["tx", MINT, 0], why);
}
const refused = (code: WalletTrackingInputError["code"], message = /./) => (error: unknown) =>
  error instanceof WalletTrackingInputError && error.code === code && message.test(error.message);

test("marketplace fills: confirmed buys and sells appear with exact amounts and their side", () => {
  const buy = trade("tx-buy", 90, { units: HUGE, quote: HUGE + 2n }, confirmed);
  const sell = trade("tx-sell", 92, { trader: OTHER_WALLET, side: "sell", units: HUGE + 4n, quote: 1n }, confirmed);
  const final = trade("tx-final", 80, { side: "sell", units: 3n, quote: 0n });
  const { read, own, second, balance } = setup([buy, sell, final]);
  balance(HUGE + 6n, 95);
  const asked: number[] = [];
  const fills = [onTape(final, { status: "finalized" }), onTape(buy), onTape(sell, { status: "processed", simulated: true })];
  const page = read({ fills(maxAgeMs, gaps) { asked.push(maxAgeMs); return tapeOf(fills).fills(maxAgeMs, gaps); } });
  const labels = { synthetic: true, mint: MINT, filled: "unknown", quoteMint: QUOTE, quoteDecimals: 9, remainingBaseUnits: "unknown",
    remainingQuoteUnits: "unknown", freshness: "fresh", layout: null, simulated: false };
  const wallet = { trackingId: own.id, address: WALLET, decimals: 6,
    balance: { baseUnits: HUGE + 6n, observedAt: EPOCH + 95, freshness: "fresh" } };
  assert.deepEqual(page, {
    synthetic: true, network: "devnet", tape: { label: "live", ageMs: 250 },
    // Latest first.
    fills: [
      { ...labels, id: "tx-sell:pumpfun:trade:0", signature: "tx-sell", trackingId: second.id, address: OTHER_WALLET, decimals: "unknown",
        side: "sell", status: "processed", baseUnits: HUGE + 4n, quoteUnits: 1n, blockTime: EPOCH + 92, balance: "unknown", simulated: true },
      { ...labels, ...wallet, id: "tx-buy:pumpfun:trade:0", signature: "tx-buy", side: "buy", status: "confirmed", baseUnits: HUGE,
        quoteUnits: HUGE + 2n, blockTime: EPOCH + 90 },
      { ...labels, ...wallet, id: "tx-final:pumpfun:trade:0", signature: "tx-final", side: "sell", status: "finalized", baseUnits: 3n,
        quoteUnits: 0n, blockTime: EPOCH + 80 },
    ],
    unattributedFills: 0,
    // The store knows finalized trades only.
    history: { coverage: "partial", window: { from: 80, to: 80 }, gaps: [], gapsTruncated: false, attributionCoverage: "unknown",
      conflicts: [], conflictsTruncated: false, freshness: { level: "current", reasons: [], asOf: EPOCH + 100, maxAgeSeconds: 60,
        newestTradeAt: EPOCH + 80, ageSeconds: 20 } },
  });
  // The tape judges its own age by the reader's limit.
  assert.deepEqual(asked, [60_000]);
  for (const part of [page, page.tape, page.fills, page.history, ...page.fills, page.fills[1]!.balance]) assert.ok(Object.isFrozen(part));
});

test("marketplace fills: only trades of the user's own wallets are listed", () => {
  const mine = trade("tx", 90), theirs = trade("tx-theirs", 91, { trader: STRANGER });
  const silent = trade("tx-silent", 92, { trader: null }), unseen = trade("tx-unseen", 93), foreign = trade("tx-foreign", 94);
  const { read } = setup([mine, theirs, silent, { ...foreign, chain: "solana-localnet" }]);
  const page = read([mine, theirs, silent, unseen, foreign].map(event => onTape(event)));
  assert.equal(only(page).signature, "tx");
  // Nobody can say whose these are. Another user's trade is known not to be theirs.
  assert.equal(page.unattributedFills, 3);
  const text = JSON.stringify(page, (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value);
  for (const hidden of [STRANGER, "tx-theirs", "tx-silent", "tx-unseen", "tx-foreign"]) assert.ok(!text.includes(hidden), hidden);
  assert.deepEqual(read([onTape(mine), onTape(theirs)], clock(), undefined, "bob").fills.map(fill => fill.signature), ["tx-theirs"]);
  // A trade that the tape does not have is not made up from the source.
  assert.deepEqual([read([]).fills, read([]).unattributedFills], [[], 0]);
});

test("marketplace fills: a partial fill stays partial and keeps the open amount of its order", () => {
  for (const status of ["processed", "confirmed", "finalized", "stale", "rolled-back"] as const) {
    const { filled, remainingBaseUnits, remainingQuoteUnits, baseUnits, status: shown } =
      row(trade("tx", 90, { units: 40n }, confirmed), { status, filled: "partial", remainingBaseSize: HUGE });
    assert.deepEqual([filled, remainingBaseUnits, remainingQuoteUnits, baseUnits, shown], ["partial", HUGE, "unknown", 40n, status]);
  }
  for (const [base, quote, given, filled] of [
    // The tape knows that something is left, but not how much. That is not zero.
    [null, null, "partial", "partial"],
    [1n, null, "unknown", "partial"], [null, 1n, "full", "partial"], [0n, 5n, "full", "partial"], [5n, 0n, "full", "partial"],
    [0n, null, "full", "full"], [null, 0n, "full", "full"], [0n, 0n, "full", "full"],
    [null, null, "unknown", "unknown"], [null, null, "full", "unknown"],
  ] as const) {
    const fill = row(trade("tx", 90), { status: "finalized", filled: given, remainingBaseSize: base, remainingQuoteSize: quote });
    assert.deepEqual([fill.filled, fill.remainingBaseUnits, fill.remainingQuoteUnits], [filled, base ?? "unknown", quote ?? "unknown"]);
  }
});

test("marketplace fills: a complete order is full only while its trade is current", () => {
  const whole = { filled: "full", remainingBaseSize: 0n } as const;
  const facts = (event: FixtureEvent, status: MarketplaceTapeFill["status"], label?: TapeRead["freshness"]["label"]) => {
    const fill = row(event, { ...whole, status }, clock(), label);
    return [fill.status, fill.filled];
  };
  const event = trade("tx", 90, {}, confirmed);
  for (const status of ["processed", "confirmed", "finalized"] as const) assert.deepEqual(facts(event, status), [status, "full"]);
  for (const status of ["stale", "rolled-back"] as const) assert.deepEqual(facts(event, status), [status, "unknown"]);
  // The tape stopped, but it had this trade as finalized.
  assert.deepEqual(facts(event, "finalized", "stale"), ["finalized", "full"]);
});

test("marketplace fills: stale, future and unknown ages never read as fresh", () => {
  const event = trade("tx", 40), age = (now: WalletFeedClock) => row(event, { status: "finalized" }, now).freshness;
  assert.deepEqual([100, 101].map(asOf => age(clock(asOf))), ["fresh", "stale"]);
  // The block, then the observation a second later, is ahead of the reader's clock.
  assert.deepEqual([39, 40, 41].map(asOf => age(clock(asOf))), ["future", "future", "fresh"]);
  assert.deepEqual([41, 42].map(asOf => age({ asOf: EPOCH + asOf, maxAgeSeconds: 1 })), ["fresh", "stale"]);
  // Not finalized yet, so the source event dates it.
  const pending = (now: WalletFeedClock) => row({ ...event, ...confirmed }, {}, now).freshness;
  assert.deepEqual([40, 41, 100, 101].map(asOf => pending(clock(asOf))), ["future", "fresh", "fresh", "stale"]);
  // The block is recent, but the tape cannot vouch for it. An undone trade has no age.
  assert.equal(row({ ...event, ...confirmed }, { status: "stale" }, clock(50)).freshness, "stale");
  assert.equal(row({ ...event, ...confirmed }, { status: "stale" }, clock(39)).freshness, "future");
  assert.equal(row({ ...event, ...confirmed }, { status: "rolled-back" }, clock(50)).freshness, "unknown");
  assert.equal(row(event, { disputed: true }, clock(50)).freshness, "unknown");
});

test("marketplace fills: an age limit of zero becomes the smallest limit that a tape takes", () => {
  const { read } = setup([]);
  const asked: number[] = [];
  const tape: MarketplaceFillReader = { fills(maxAgeMs, gaps) { asked.push(maxAgeMs); return tapeOf([]).fills(maxAgeMs, gaps); } };
  for (const limit of [0, 1, 3_600]) read(tape, clock(100, limit));
  assert.deepEqual(asked, [1, 1_000, 3_600_000]);
});

test("marketplace fills: a tape that stopped vouches for finalized trades only", () => {
  const event = trade("tx", 90, {}, confirmed);
  for (const label of ["stale", "empty", "unknown"] as const) {
    for (const status of ["processed", "confirmed"] as const) {
      const fill = row(event, { status }, clock(), label);
      assert.deepEqual([fill.status, fill.freshness, fill.baseUnits], ["stale", "stale", 100n]);
    }
    assert.equal(row(event, { status: "rolled-back" }, clock(), label).status, "rolled-back");
    assert.equal(row(event, { status: "finalized" }, clock(), label).status, "finalized");
    // The store has the trade as finalized, and no rollback undoes that.
    const settled = row(trade("tx", 90), { status: "stale" }, clock(), label);
    assert.deepEqual([settled.status, settled.freshness], ["finalized", "fresh"]);
  }
  // These labels are about other slots or transactions of a tape that still runs.
  for (const label of ["partial", "awaiting", "rolled-back"] as const) assert.equal(row(event, {}, clock(), label).status, "confirmed");
  const { read } = setup([]);
  assert.deepEqual(read(tapeOf([], "stale")).tape, { label: "stale", ageMs: 250 });
  assert.deepEqual(read({ fills: () => ({ network: "devnet", freshness: { label: "stale", ageMs: null }, fills: [] }) }).tape,
    { label: "stale", ageMs: "unknown" });
});

test("marketplace fills: a partial tape is read fill by fill, an unknown one is never current", () => {
  const statuses = ["processed", "confirmed", "finalized", "stale", "rolled-back"] as const;
  const events = statuses.map((status, at) => trade("tx-" + status, 90 + at, {}, confirmed));
  const { read } = setup(events);
  // Each trade completed its order, so only doubt about the trade keeps it from being full.
  const fills = events.map((event, at) => onTape(event, { status: statuses[at]!, filled: "full", remainingBaseSize: 0n }));
  const facts = (label: TapeRead["freshness"]["label"]) => {
    const page = read(tapeOf(fills, label));
    assert.deepEqual(page.tape, { label, ageMs: 250 });
    return page.fills.map(({ status, filled, freshness }) => [status, filled, freshness]).reverse();
  };
  const settled = [["finalized", "full", "fresh"], ["stale", "unknown", "stale"], ["rolled-back", "unknown", "unknown"]];
  assert.deepEqual(facts("partial"), [["processed", "full", "fresh"], ["confirmed", "full", "fresh"], ...settled]);
  assert.deepEqual(facts("unknown"), [["stale", "unknown", "stale"], ["stale", "unknown", "stale"], ...settled]);
  // A tape without fills says whether that means no trades. The view keeps the two apart.
  for (const label of ["empty", "unknown"] as const) {
    const page = read({ fills: () => ({ network: "devnet", freshness: { label, ageMs: null }, fills: [] }) });
    assert.deepEqual([page.tape, page.fills, page.unattributedFills], [{ label, ageMs: "unknown" }, [], 0]);
  }
});

test("marketplace fills: the tape gets the gaps as the host gave them, and its answer counts", () => {
  const event = trade("tx", 90, {}, confirmed), { read, source } = setup([event]);
  const asked: (readonly [number, MarketplaceTapeGaps])[] = [];
  // As the real tape does it: an unfinalized fill at or below the end of a gap is stale.
  const tape: MarketplaceFillReader = {
    fills(maxAgeMs, gaps) {
      asked.push([maxAgeMs, gaps]);
      const isCovered = gaps === "unknown" || gaps.some(({ to }) => to === null || to >= event.slot);
      return tapeOf([onTape(event, { status: isCovered ? "stale" : "confirmed" })], gaps.length === 0 ? "live" : "partial").fills(maxAgeMs, gaps);
    },
  };
  const cases: readonly (readonly [MarketplaceTapeGaps, string, string])[] = [
    [[], "live", "confirmed"], [[{ from: null, to: 89 }], "partial", "confirmed"], [[{ from: 80, to: 90 }], "partial", "stale"],
    [[{ from: 1, to: 2 }, { from: 95, to: null }], "partial", "stale"], ["unknown", "partial", "stale"],
  ];
  for (const [at, [gaps, label, status]] of cases.entries()) {
    const page = read(tape, clock(), source, "alice", gaps);
    assert.deepEqual([page.tape.label, only(page).status], [label, status]);
    assert.equal(asked.length, at + 1);
    assert.equal(asked[at]![0], 60_000);
    // The same object, so the tape alone reads and judges the ranges.
    assert.equal(asked[at]![1], gaps);
  }
});

test("marketplace fills: missing gaps are refused before anything is read", () => {
  const { portfolio } = setup([]);
  const never = () => assert.fail("Nothing may be read");
  for (const gaps of [undefined, null, {}, { length: 0 }, { from: 1, to: 2 }, "", "none", 0, false, new Set()]) {
    assert.throws(() => walletMarketplaceFills(portfolio, "alice", { synthetic: true, read: never }, { fills: never }, clock(),
      gaps as unknown as MarketplaceTapeGaps), refused("bad_request", /need the gaps/), String(gaps));
  }
});

test("marketplace fills: a rolled-back fill is never a completed trade", () => {
  const event = trade("tx", 90, {}, confirmed);
  const { read, balance, tracking } = setup([event]);
  balance(100n, 95);
  const at = (status: MarketplaceTapeFill["status"], from?: EventSource) =>
    read([onTape(event, { status, filled: "full", remainingBaseSize: 0n })], clock(), from);
  const before = only(at("confirmed"));
  assert.deepEqual([before.status, before.filled, before.freshness], ["confirmed", "full", "fresh"]);
  const undone = only(at("rolled-back"));
  assert.deepEqual([undone.status, undone.filled, undone.freshness, undone.balance], ["rolled-back", "unknown", "unknown", "unknown"]);
  // What was undone stays exact.
  assert.deepEqual([undone.side, undone.baseUnits, undone.quoteUnits, undone.remainingBaseUnits], ["buy", 100n, 50n, 0n]);
  // The source left it out after the rollback. It must not come back as something else.
  const gone = read([onTape(event, { status: "rolled-back" })], clock(), new FixtureReplaySource([]));
  assert.deepEqual([gone.fills, gone.unattributedFills], [[], 1]);
  // Once the transaction is final in its block, the tape has to follow. Until then the two contradict each other.
  const final = new FixtureReplaySource([trade("tx", 90)]);
  tracking.refresh(final);
  assertUnknown(at("rolled-back", final), "undone on the tape, finalized in the store");
  assert.deepEqual([only(at("confirmed", final)).status, only(at("finalized", final)).status], ["finalized", "finalized"]);
});

test("marketplace fills: a replayed fill is listed once", () => {
  const event = trade("tx", 90), leg = trade("tx", 90, { index: 1, units: 7n });
  // The source repeats both, under the old identifier too, and at both commitment levels.
  const copies = [event, leg].flatMap(copy => [copy, { ...copy, ...confirmed }, { ...copy, id: "tx:" + copy.index }, copy]);
  const { read, tracking, source } = setup(copies);
  const fills = [onTape(event), onTape(leg)];
  const first = read(fills);
  // Two trades of one transaction are two fills.
  assert.deepEqual(first.fills.map(({ id, baseUnits, status }) => [id, baseUnits, status]),
    [["tx:pumpfun:trade:1", 7n, "finalized"], ["tx:pumpfun:trade:0", 100n, "finalized"]]);
  assert.deepEqual(read([...fills, ...fills, fills[0]!]), first);
  assert.deepEqual(read(fills), first);
  tracking.refresh(source);
  assert.deepEqual(read(fills), first);
  // Two versions of one fill are one row as well. Which one is true is not known.
  for (const other of [{ baseSize: 101n }, { status: "rolled-back" }, { remainingBaseSize: 5n }] as const) {
    assertUnknown(read([onTape(event), onTape(event, other)]), JSON.stringify(Object.keys(other)));
    assertUnknown(read([onTape(event, other), onTape(event), onTape(event)]), JSON.stringify(Object.keys(other)));
  }
});

test("marketplace fills: the order in which the source delivers does not matter", () => {
  const late = { ...confirmed, observedAt: iso(EPOCH + 99) };
  const events = [trade("tx-a", 90, {}, confirmed), trade("tx-a", 90, {}, late), trade("tx-b", 91), trade("tx-b", 91, {}, confirmed),
    trade("tx-c", 92, { side: "sell" }), trade("tx-c", 92, { side: "sell" }, { observedAt: iso(EPOCH + 99) })];
  const fills = [events[0]!, events[2]!, events[4]!].map(event => onTape(event));
  // The later copies were observed after this clock. The first ones were not.
  const facts = (order: readonly FixtureEvent[]) => setup(order).read(fills, clock(95)).fills
    .map(({ signature, status, freshness }) => [signature, status, freshness]);
  const expected = [["tx-c", "finalized", "fresh"], ["tx-b", "finalized", "fresh"], ["tx-a", "confirmed", "fresh"]];
  assert.deepEqual(facts(events), expected);
  assert.deepEqual(facts([...events].reverse()), expected);
});

test("marketplace fills: sources that contradict each other leave the row unknown", () => {
  const event = trade("tx", 90);
  for (const [why, fill] of [
    ["another amount", { baseSize: 101n }], ["another quote amount", { quoteSize: 51n }], ["another quote token", { quoteMint: OTHER_QUOTE }],
    ["the other side", { side: "sell" }], ["another token", { mint: OTHER_MINT }], ["another block", { slot: 91 }],
    ["another block time", { blockTime: EPOCH + 91 }], ["the tape itself is in doubt", { disputed: true }],
  ] as const) {
    for (const seen of [event, { ...event, ...confirmed }]) {
      const { read, balance } = setup([seen]);
      balance(5n, 95);
      assertUnknown(read([onTape(event, { status: "finalized", filled: "full", remainingBaseSize: 0n, ...fill })]), why);
    }
  }
  // What one of them does not state contradicts nothing, and stays unknown when the tape is the one.
  const bare = row(event, { mint: null, side: "unknown", quoteSize: null, quoteMint: null, quoteDecimals: null });
  assert.deepEqual([bare.status, bare.mint, bare.side, bare.baseUnits, bare.quoteUnits, bare.quoteMint, bare.quoteDecimals],
    ["finalized", MINT, "unknown", 100n, "unknown", "unknown", "unknown"]);
  const vague = trade("tx", 90, { side: null, quoteMint: null });
  assert.deepEqual([row(vague, { side: "sell", quoteMint: QUOTE })].map(({ status, side, quoteMint }) => [status, side, quoteMint]),
    [["finalized", "sell", QUOTE]]);
});

test("marketplace fills: the source cannot make a trade final that the store does not list", () => {
  const event = trade("tx", 90), source = new FixtureReplaySource([event]);
  // Never refreshed from this source.
  const { read, tracking } = setup([]);
  assertUnknown(read([onTape(event)], clock(), source), "the store has not seen it");
  tracking.refresh(source);
  assert.equal(only(read([onTape(event)], clock(), source)).status, "finalized");
  // The store accepted the trade with other facts before, so it withholds the new ones and says so.
  const changed = trade("tx", 90, { units: 101n }), replay = new FixtureReplaySource([changed]);
  tracking.refresh(replay);
  const page = read([onTape(changed)], clock(), replay);
  assertUnknown(page, "a contradicting replay");
  assert.deepEqual(page.history.conflicts.map(({ eventId, reason, address: named }) => [eventId, reason, named]),
    [["tx:pumpfun:trade:0", "conflicting-replay", WALLET]]);
  // It was the store's only trade, so nothing is covered now either.
  assert.deepEqual([page.history.freshness.level, page.history.freshness.reasons],
    ["unknown", ["coverage-unknown", "conflicting-activity", "no-observed-trade"]]);
  // The store lists the trade as finalized, but this source is older.
  tracking.refresh(source);
  assertUnknown(read([onTape(event)], clock(), new FixtureReplaySource([{ ...event, ...confirmed }])), "an older source");
});

test("marketplace fills: source copies that disagree name nobody", () => {
  for (const level of [{}, confirmed]) {
    const copies = [trade("tx", 90, {}, level), trade("tx", 90, { units: 101n }, level)];
    const page = setup(copies).read([onTape(copies[0]!)]);
    assert.deepEqual([page.fills, page.unattributedFills], [[], 1]);
    assert.equal(page.history.conflicts.length, level === confirmed ? 0 : 1);
  }
  // A finalized copy settles what the confirmed ones said.
  const settled = [trade("tx", 90, { trader: STRANGER }, confirmed), trade("tx", 90, { units: 101n }, confirmed), trade("tx", 90)];
  const fill = only(setup(settled).read([onTape(settled[2]!)]));
  assert.deepEqual([fill.status, fill.baseUnits], ["finalized", 100n]);
});

test("marketplace fills: a finalized trade far down the wallet's list is still found", () => {
  // More than two pages of the store. The oldest three share a slot, so the last page starts inside it.
  const events = Array.from({ length: 401 }, (_, at) => trade("tx-" + String(at).padStart(3, "0"), Math.max(3, at + 1)));
  const { read } = setup(events);
  const oldest = events.slice(0, 3);
  const page = read([...oldest, events[400]!].map(event => onTape(event)), clock(500, 1_000));
  assert.deepEqual(page.fills.map(({ signature, status }) => [signature, status]),
    [["tx-400", "finalized"], ...oldest.map(({ signature }) => [signature, "finalized"]).reverse()]);
});

test("marketplace fills: the portfolio supplies decimals and a dated balance", () => {
  const event = trade("tx", 90, {}, confirmed);
  const balanceWhen = (at: number, now = clock()) => {
    const { read, balance } = setup([event]);
    balance(HUGE, at);
    const fill = only(read([onTape(event)], now));
    assert.equal(fill.decimals, 6);
    return fill.balance;
  };
  const dated = (at: number, freshness: "fresh" | "stale") => ({ baseUnits: HUGE, observedAt: EPOCH + at, freshness });
  // Seen before the trade, or in the same second: it may not count the trade.
  assert.deepEqual([89, 90, 91].map(at => balanceWhen(at)), [dated(89, "stale"), dated(90, "stale"), dated(91, "fresh")]);
  assert.deepEqual([151, 152].map(asOf => balanceWhen(91, clock(asOf))), [dated(91, "fresh"), dated(91, "stale")]);
  const { read, balance } = setup([event]);
  // Another wallet, another token, and a balance from after the reader's clock.
  balance(1n, 95, OTHER_WALLET);
  balance(2n, 95, WALLET, OTHER_MINT);
  balance(3n, 101);
  const facts = () => { const fill = only(read([onTape(event)])); return [fill.balance, fill.decimals]; };
  assert.deepEqual(facts(), ["unknown", "unknown"]);
  balance("unknown", 96);
  assert.deepEqual(facts(), ["unknown", 6]);
  balance(0n, 97);
  assert.deepEqual(facts(), [{ baseUnits: 0n, observedAt: EPOCH + 97, freshness: "fresh" }, 6]);
});

test("marketplace fills: doubt about the decoder and made-up trades stay marked", () => {
  const event = trade("tx", 90);
  for (const fill of [{}, { disputed: true }]) {
    const { layout, simulated } = row(event, { layout: "extended-unknown", simulated: true, ...fill });
    assert.deepEqual([layout, simulated], ["extended-unknown", true]);
  }
});

test("marketplace fills: localnet works, and a tape of any other network is refused", () => {
  const event = trade("tx", 90, {}, { chain: "solana-localnet" });
  const { read } = setup([event], "solana-localnet");
  const page = read(tapeOf([onTape(event)], "live", "localnet"));
  assert.deepEqual([page.network, only(page).status], ["localnet", "finalized"]);
  for (const network of ["devnet", "mainnet", "mainnet-beta", "synthetic", "solana-localnet", ""]) {
    assert.throws(() => read(tapeOf([onTape(event)], "live", network)), refused("bad_request", /another network/), network);
  }
  assert.throws(() => setup([]).read(tapeOf([], "live", "localnet")), refused("bad_request", /another network/));
});

test("marketplace fills: a malformed tape or clock is refused as a whole", () => {
  const event = trade("tx", 90), good = onTape(event);
  const { read } = setup([event]);
  for (const [field, values] of Object.entries({
    id: ["tx:0", "tx:pumpfun:trade:1", "other:pumpfun:trade:0", null], signature: ["other", 5], source: ["pumpswap", null], index: [1, -1, 0.5, "0"],
    slot: [-1, 1.5, "90", null], blockTime: [-1, 1.5, null, 2 ** 53], mint: [5, undefined], side: ["BUY", null, undefined],
    filled: ["none", null], status: ["live", "completed", null], baseSize: [-1n, 100, "100", null, undefined],
    quoteSize: [-1n, 50, undefined], quoteMint: [5, undefined], quoteDecimals: [-1, 256, 1.5, "9", undefined],
    remainingBaseSize: [-1n, 0, undefined], remainingQuoteSize: [-1n, "0", undefined], disputed: [null, 0, undefined],
    layout: ["v1", undefined], simulated: [null, "no", undefined],
  })) {
    for (const value of values) {
      const broken = { ...good, [field]: value } as unknown as MarketplaceTapeFill;
      // Next to a good one: no part of such a tape is shown.
      assert.throws(() => read([good, broken]), refused("bad_request", /Invalid marketplace fill/), field + " " + String(value));
    }
  }
  for (const fills of [null, {}, "fills", [null], [[]], new Array(1)]) {
    assert.throws(() => read(tapeOf(fills as unknown as readonly MarketplaceTapeFill[])), refused("bad_request"));
  }
  for (const answer of [null, [], { network: "devnet", fills: [] }, { network: "devnet", freshness: { label: "fresh", ageMs: 1 }, fills: [] },
    { network: "devnet", freshness: { label: "live", ageMs: Number.NaN }, fills: [] }, { network: "devnet", freshness: { label: "live" }, fills: [] }]) {
    assert.throws(() => read({ fills: () => answer as unknown as TapeRead }), refused("bad_request"));
  }
  assert.throws(() => read(tapeOf(new Array(100_001) as MarketplaceTapeFill[])), refused("conflict"));
  for (const now of [null, {}, { asOf: EPOCH }, { ...clock(), maxAgeSeconds: -1 }, { ...clock(), asOf: 1.5 }, { ...clock(), user: "bob" }]) {
    assert.throws(() => read([good], now as WalletFeedClock), refused("bad_request"));
  }
  assert.throws(() => walletMarketplaceFills(setup([]).portfolio, "alice", new FixtureReplaySource([]), tapeOf([]),
    undefined as unknown as WalletFeedClock, []), refused("bad_request", /reader's clock/));
});

test("marketplace fills: a field that changes between two reads is read once", () => {
  const event = trade("tx", 90), { read } = setup([event]);
  let reads = 0;
  const shifty = Object.defineProperty({ ...onTape(event) }, "baseSize", { enumerable: true, get: () => reads++ === 0 ? 100n : 999n });
  const fills = Object.assign([shifty], { [Symbol.iterator]: function* () { yield onTape(event, { baseSize: 5n }); } });
  assert.deepEqual([only(read(tapeOf(fills))).baseUnits, reads], [100n, 1]);
  // What the host does to its own list later does not reach the answer.
  const list = [onTape(event)], page = read(list);
  list.length = 0;
  assert.equal(only(page).baseUnits, 100n);
});

test("marketplace fills: access follows the portfolio, also when it ends during the read", () => {
  const event = trade("tx", 90), tape = tapeOf([onTape(event)]);
  const never = { fills: () => assert.fail("The tape must not be read") };
  const during = (act: (world: ReturnType<typeof setup>) => void) => {
    const world = setup([event]);
    return world.read({ fills(maxAgeMs, gaps) { act(world); return tape.fills(maxAgeMs, gaps); } });
  };
  assert.equal(during(({ portfolio }) => portfolio.tombstoneSubject("alice")), null);
  const removed = during(({ tracking, own }) => tracking.remove("alice", own.id));
  // The wallet left the list, so its trades are nobody's business here.
  assert.deepEqual([removed.fills, removed.unattributedFills], [[], 0]);
  const { portfolio, source, read } = setup([event]);
  assert.deepEqual(read(tape, clock(), source, "carol").fills, []);
  assert.throws(() => read(never, clock(), source, "not a principal"), refused("bad_request"));
  portfolio.tombstoneSubject("alice");
  assert.equal(walletMarketplaceFills(portfolio, "alice", source, never, clock(), []), null);
  // Another user keeps the view.
  assert.deepEqual(read(tape, clock(), source, "bob").fills, []);
  assert.throws(() => walletMarketplaceFills({} as PortfolioStore, "alice", source, never, clock(), []), TypeError);
});

test("marketplace fills: a source or a tape that fails gives no answer", () => {
  const event = trade("tx", 90), { read, source } = setup([event]);
  const offline = () => { throw new Error("offline"); };
  assert.throws(() => read([onTape(event)], clock(), { synthetic: true, read: offline }), /offline/);
  assert.throws(() => read({ fills: offline }, clock(), source), /offline/);
  assert.equal(only(read([onTape(event)])).status, "finalized");
});

test("marketplace fills: the privacy gate closes the view outside the test profile", () => {
  const script = `
    const { walletMarketplaceFills, PortfolioStore } = await import(${JSON.stringify(new URL("../src/index.js", import.meta.url).href)});
    try { walletMarketplaceFills(Object.create(PortfolioStore.prototype), "alice", null, null, null); }
    catch (error) { console.log(error.code ?? error.name); }`;
  const run = (profile: string) => spawnSync(process.execPath, ["--input-type=module", "-e", script],
    { env: { BARK_FRONTIER_PROFILE: profile }, encoding: "utf8", timeout: 60_000 }).stdout.trim();
  assert.equal(run("production"), "compliance-pending");
  // With the gate open, the same call gets as far as the bare object.
  assert.equal(run("test"), "TypeError");
});
