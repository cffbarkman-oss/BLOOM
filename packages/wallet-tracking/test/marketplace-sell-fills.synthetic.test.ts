import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { createProgramRegistry, FixtureReplaySource, type EventSource, type FixtureEvent } from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import {
  PortfolioStore, walletMarketplaceFills, WalletTrackingInputError, WalletTrackingStore, type MarketplaceFillReader,
  type MarketplaceTapeFill, type MarketplaceTapeGaps, type TrackingChain, type WalletFeedClock,
} from "../src/index.js";
import { marketplaceSellFills, type WalletMarketplaceSellFill, type WalletMarketplaceSellFillPage } from "../src/marketplace-sell-fills.js";

// Offline synthetic checks only: no keys, no signing, no network, no real funds.

const address = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const WALLET = address(7), SECOND_WALLET = address(8), STRANGER = address(9);
const MINT = address(20), QUOTE = address(22);
const PUMP = [...createProgramRegistry().values()].find(program => program.venue === "pumpfun")!.programId;
const EPOCH = 1_800_000_000;
/** Above 2^53. A detour through a number would lose the last unit. */
const HUGE = 9_007_199_254_740_993n;
const SIDES = ["buy", "sell", "unknown"] as const;
const STATUSES = ["processed", "confirmed", "finalized", "stale", "rolled-back"] as const;
type TapeLabel = ReturnType<MarketplaceFillReader["fills"]>["freshness"]["label"];

interface Leg {
  readonly trader?: string | null;
  readonly side?: "buy" | "sell" | null;
  readonly units?: bigint;
  readonly quote?: bigint;
}
/** What the source states: by default a confirmed devnet sell. A slot is one second long. */
function trade(signature: string, slot: number, leg: Leg = {}, overrides: Partial<FixtureEvent> = {}): FixtureEvent {
  const { trader = WALLET, side = "sell", units = 100n, quote = 50n } = leg;
  return {
    synthetic: true, id: `${signature}:pumpfun:trade:0`, signature, kind: "trade", source: "pumpfun", slot, index: 0,
    blockTime: EPOCH + slot, observedAt: new Date((EPOCH + slot + 1) * 1000).toISOString(), commitment: "confirmed",
    chain: "solana-devnet", projectId: "project-" + MINT.slice(0, 6), mint: MINT, programId: PUMP,
    payload: { type: "trade", baseSize: units, quoteSize: quote, quoteMint: QUOTE, ...(side === null ? {} : { side }),
      ...(trader === null ? {} : { trader }) },
    ...overrides,
  };
}
const finalized = { commitment: "finalized" } as const;
/** The same trade on the tape, "confirmed" by default. */
function onTape(event: FixtureEvent, overrides: Partial<MarketplaceTapeFill> = {}): MarketplaceTapeFill {
  const { id, signature, source, index, slot, blockTime, mint, payload } = event;
  assert.ok(payload.type === "trade");
  return { id, signature, source, index, slot, blockTime, mint, side: payload.side ?? "unknown", filled: "unknown", status: "confirmed",
    baseSize: payload.baseSize, quoteSize: payload.quoteSize, quoteMint: payload.quoteMint ?? null, quoteDecimals: 9,
    remainingBaseSize: null, remainingQuoteSize: null, disputed: false, layout: null, simulated: false, ...overrides };
}
function tapeOf(fills: readonly MarketplaceTapeFill[], label: TapeLabel = "live", network = "devnet"): MarketplaceFillReader {
  return { fills: () => ({ network, freshness: { label, ageMs: 250 }, fills }) };
}
const clock = (asOf = 100, maxAgeSeconds = 60): WalletFeedClock => ({ asOf: EPOCH + asOf, maxAgeSeconds });
const never = () => assert.fail("Nothing may be read");
const UNREAD_SOURCE: EventSource = { synthetic: true, read: never };
const UNREAD_TAPE: MarketplaceFillReader = { fills: never };

/** Alice tracks two wallets, Bob tracks one. */
function setup(events: readonly FixtureEvent[], chain: TrackingChain = "solana-devnet") {
  const tracking = new WalletTrackingStore({ enabled: true, chain });
  const own = tracking.add("alice", { address: WALLET, label: "Own" }, EPOCH, "own")!;
  const second = tracking.add("alice", { address: SECOND_WALLET, label: "Second" }, EPOCH, "second")!;
  const bobs = tracking.add("bob", { address: STRANGER, label: "Bob's" }, EPOCH, "bob")!;
  const portfolio = new PortfolioStore({ tracking, quoteMint: QUOTE, quoteDecimals: 6, staleSeconds: 60 });
  const source = new FixtureReplaySource(events);
  tracking.refresh(source);
  const ask = (user: string, trackingId: string, from: EventSource, tape: MarketplaceFillReader, now = clock(),
    gaps: MarketplaceTapeGaps = []) => marketplaceSellFills(portfolio, user, trackingId, from, tape, now, gaps);
  /** Alice's first wallet. */
  const read = (tape: MarketplaceFillReader | readonly MarketplaceTapeFill[], now = clock(), from: EventSource = source) =>
    ask("alice", own.id, from, "fills" in tape ? tape : tapeOf(tape), now)!;
  return { tracking, own, second, bobs, portfolio, source, ask, read };
}
function only({ fills }: WalletMarketplaceSellFillPage): WalletMarketplaceSellFill {
  assert.equal(fills.length, 1);
  return fills[0]!;
}
/** One trade of the wallet, as the source and the tape see it. */
function row(event: FixtureEvent, fill: Partial<MarketplaceTapeFill> = {}, label: TapeLabel = "live") {
  return only(setup([event]).read(tapeOf([onTape(event, fill)], label)));
}
const FACTS = ["side", "status", "filled", "baseUnits", "quoteUnits", "quoteMint", "quoteDecimals", "remainingBaseUnits",
  "remainingQuoteUnits", "blockTime", "freshness", "balance"] as const;
const factsOf = (fill: WalletMarketplaceSellFill) => FACTS.map(fact => fill[fact]);
const NOTHING_KNOWN = FACTS.map(() => "unknown");
const signatures = ({ fills }: WalletMarketplaceSellFillPage) => fills.map(({ signature }) => signature);
const refused = (code: WalletTrackingInputError["code"], message = /./) => (error: unknown) =>
  error instanceof WalletTrackingInputError && error.code === code && message.test(error.message);

test("marketplace sells: a recorded sell of the wallet is listed as a sell, with exact amounts", () => {
  const older = trade("tx-older", 80, { units: 3n, quote: 0n }, finalized);
  const newer = trade("tx-newer", 90, { units: HUGE, quote: HUGE + 2n });
  const { portfolio, own, read } = setup([older, newer]);
  portfolio.observeBalance({ synthetic: true, chain: "solana-devnet", address: WALLET, mint: MINT, source: "rpc", observedAt: EPOCH + 95,
    decimals: 6, amountBaseUnits: HUGE + 6n });
  const page = read([onTape(older, { status: "finalized" }), onTape(newer, { simulated: true, layout: "extended-unknown" })]);
  const shared = { synthetic: true, trackingId: own.id, address: WALLET, mint: MINT, decimals: 6, side: "sell", filled: "unknown",
    quoteMint: QUOTE, quoteDecimals: 9, remainingBaseUnits: "unknown", remainingQuoteUnits: "unknown", freshness: "fresh",
    balance: { baseUnits: HUGE + 6n, observedAt: EPOCH + 95, freshness: "fresh" } };
  assert.deepEqual(page, {
    synthetic: true, network: "devnet", trackingId: own.id, address: WALLET, tape: { label: "live", ageMs: 250 },
    // Latest first.
    fills: [
      { ...shared, id: "tx-newer:pumpfun:trade:0", signature: "tx-newer", status: "confirmed", baseUnits: HUGE, quoteUnits: HUGE + 2n,
        blockTime: EPOCH + 90, layout: "extended-unknown", simulated: true },
      { ...shared, id: "tx-older:pumpfun:trade:0", signature: "tx-older", status: "finalized", baseUnits: 3n, quoteUnits: 0n,
        blockTime: EPOCH + 80, layout: null, simulated: false },
    ],
    unattributedFills: 0,
  });
  for (const part of [page, page.tape, page.fills, ...page.fills]) assert.ok(Object.isFrozen(part));
});

test("marketplace sells: a partial sell stays partial, with its open amount", () => {
  for (const status of STATUSES) {
    const fill = row(trade("tx", 90, { units: 40n }), { status, filled: "partial", remainingBaseSize: HUGE });
    assert.deepEqual([fill.side, fill.status, fill.filled, fill.baseUnits, fill.remainingBaseUnits, fill.remainingQuoteUnits],
      ["sell", status, "partial", 40n, HUGE, "unknown"]);
  }
  // Something is left, but nobody knows how much. Then a rest that contradicts the label "full".
  for (const [filled, remainingBaseSize, shown] of [["partial", null, "unknown"], ["full", 1n, 1n]] as const) {
    const fill = row(trade("tx", 90), { filled, remainingBaseSize });
    assert.deepEqual([fill.filled, fill.remainingBaseUnits], ["partial", shown]);
  }
});

test("marketplace sells: an unknown fill stays unknown, and full needs a landed sell", () => {
  for (const status of STATUSES) {
    // No decoder said what the order wanted. That holds for a finalized trade too.
    assert.equal(row(trade("tx", 90), { status }).filled, "unknown");
    assert.equal(row(trade("tx", 90), { status, filled: "full" }).filled, "unknown");
    const hasLanded = status !== "stale" && status !== "rolled-back";
    assert.equal(row(trade("tx", 90), { status, filled: "full", remainingBaseSize: 0n }).filled, hasLanded ? "full" : "unknown");
  }
});

test("marketplace sells: a buy is never listed as a sell", () => {
  const sell = trade("tx-sell", 90), buy = trade("tx-buy", 91, { side: "buy" }), unclear = trade("tx-unclear", 92, { side: null });
  const { read } = setup([sell, buy, unclear]);
  for (const status of STATUSES) {
    for (const filled of ["partial", "full", "unknown"] as const) {
      const page = read([sell, buy, unclear].map(event => onTape(event, { status, filled })));
      // The side of the last one is not known. It may be a sell, so it is shown, but not as one.
      assert.deepEqual(page.fills.map(fill => [fill.signature, fill.side]), [["tx-unclear", "unknown"], ["tx-sell", "sell"]]);
    }
  }
  assert.deepEqual(read([onTape(buy)]).fills, []);
  // The tape and the source disagree about the side. Neither of them wins.
  for (const [stated, seen] of [["buy", "sell"], ["sell", "buy"]] as const) {
    assert.deepEqual(factsOf(row(trade("tx", 90, { side: stated }), { side: seen })), NOTHING_KNOWN);
  }
});

test("marketplace sells: the fills of every other wallet are left out", () => {
  const mine = trade("tx-mine", 90), second = trade("tx-second", 91, { trader: SECOND_WALLET });
  const theirs = trade("tx-theirs", 92, { trader: STRANGER });
  const { ask, own, second: other, bobs, source } = setup([mine, second, theirs]);
  const tape = tapeOf([mine, second, theirs].map(event => onTape(event)));
  const page = ask("alice", own.id, source, tape)!;
  assert.deepEqual(signatures(page), ["tx-mine"]);
  // Their traders are known, so none of them counts as a possible sell of this wallet.
  assert.equal(page.unattributedFills, 0);
  const text = JSON.stringify(page, (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value);
  for (const hidden of [SECOND_WALLET, STRANGER, other.id, bobs.id, "tx-second", "tx-theirs"]) assert.ok(!text.includes(hidden), hidden);
  // Each wallet has its own view, also on the same list.
  const ofSecond = ask("alice", other.id, source, tape)!;
  assert.deepEqual([signatures(ofSecond), ofSecond.trackingId, ofSecond.address], [["tx-second"], other.id, SECOND_WALLET]);
  assert.deepEqual(signatures(ask("bob", bobs.id, source, tape)!), ["tx-theirs"]);
});

test("marketplace sells: every kind of fill is listed, left out or counted as its facts say", () => {
  const traders = [WALLET, SECOND_WALLET, STRANGER, null];
  const cases = traders.flatMap(trader => SIDES.flatMap(side => STATUSES.flatMap(status => [false, true].map(disputed =>
    ({ trader, side, status, disputed })))));
  const fills = cases.map(({ trader, side, status, disputed }, at) => {
    const event = trade("tx-" + at, 1 + at, { trader, side: side === "unknown" ? null : side });
    return { event, fill: onTape(event, { status, disputed }) };
  });
  assert.equal(fills.length, 120);
  const page = setup(fills.map(({ event }) => event)).read(fills.map(({ fill }) => fill), clock(200, 200));
  // Written from the facts of each case. A disputed trade keeps its place, but all its facts are in doubt.
  const expected = cases.flatMap(({ trader, side, status, disputed }, at) =>
    trader !== WALLET || (side === "buy" && !disputed) ? []
      : [disputed ? ["tx-" + at, "unknown", "unknown", "unknown"] : ["tx-" + at, side, status, 100n]]).reverse();
  assert.equal(expected.length, 25);
  assert.deepEqual(page.fills.map(({ signature, side, status, baseUnits }) => [signature, side, status, baseUnits]), expected);
  assert.equal(page.unattributedFills, 30);
});

test("marketplace sells: an unknown amount is unknown, never a zero", () => {
  const amounts = (fill: WalletMarketplaceSellFill) => [fill.baseUnits, fill.quoteUnits, fill.quoteMint, fill.quoteDecimals,
    fill.remainingBaseUnits, fill.remainingQuoteUnits];
  const silent = row(trade("tx", 90), { quoteSize: null, quoteMint: null, quoteDecimals: null });
  assert.deepEqual(amounts(silent), [100n, "unknown", "unknown", "unknown", "unknown", "unknown"]);
  assert.deepEqual([silent.decimals, silent.balance], ["unknown", "unknown"]);
  const zero = row(trade("tx", 90, { quote: 0n }), { quoteDecimals: 0, remainingBaseSize: 0n, remainingQuoteSize: 0n });
  assert.deepEqual(amounts(zero), [100n, 0n, QUOTE, 0, 0n, 0n]);
});

test("marketplace sells: a sell that its sources contradict stays listed and states nothing", () => {
  const event = trade("tx", 90);
  for (const fill of [{ disputed: true }, { baseSize: 101n }, { quoteSize: 51n }, { slot: 91 }, { mint: QUOTE }]) {
    const doubted = row(event, { status: "finalized", filled: "full", remainingBaseSize: 0n, ...fill });
    assert.deepEqual([doubted.signature, doubted.mint, ...factsOf(doubted)], ["tx", MINT, ...NOTHING_KNOWN], Object.keys(fill).join());
  }
  // Finalized for the source, but the tracking store never accepted it.
  const unseen = setup([]), claimed = new FixtureReplaySource([{ ...event, ...finalized }]);
  assert.deepEqual(factsOf(only(unseen.read([onTape(event)], clock(), claimed))), NOTHING_KNOWN);
});

test("marketplace sells: the status is that of the fill itself, and a stopped tape vouches for no open one", () => {
  const event = trade("tx", 90);
  for (const status of STATUSES) {
    for (const label of ["live", "partial", "awaiting", "rolled-back"] as const) assert.equal(row(event, { status }, label).status, status);
    const isOpen = status === "processed" || status === "confirmed";
    for (const label of ["stale", "empty", "unknown"] as const) {
      const fill = row(event, { status }, label);
      assert.deepEqual([fill.side, fill.status], ["sell", isOpen ? "stale" : status], label + " " + status);
    }
  }
  const undone = row(event, { status: "rolled-back", filled: "full", remainingBaseSize: 0n });
  // The amounts say what was undone. It is no completed sell, and it has no age.
  assert.deepEqual([undone.filled, undone.freshness, undone.balance, undone.baseUnits], ["unknown", "unknown", "unknown", 100n]);
  // One finalized sell says nothing about the next one.
  const other = trade("tx-other", 91), { read } = setup([{ ...event, ...finalized }, other]);
  assert.deepEqual(read([onTape(event), onTape(other, { status: "processed" })]).fills.map(({ signature, status }) => [signature, status]),
    [["tx-other", "processed"], ["tx", "finalized"]]);
});

test("marketplace sells: an older tape read does not take back a finalized sell", () => {
  const event = trade("tx", 90), final = new FixtureReplaySource([{ ...event, ...finalized }]);
  const { read, tracking } = setup([event]);
  assert.equal(only(read([onTape(event)])).status, "confirmed");
  tracking.refresh(final);
  for (const status of ["finalized", "confirmed", "processed", "stale"] as const) {
    assert.equal(only(read([onTape(event, { status })], clock(), final)).status, "finalized");
  }
  // The tape dropped it. The view does not bring it back from the store.
  assert.deepEqual(read([], clock(), final).fills, []);
});

test("marketplace sells: a restart and another order of delivery give the same rows", () => {
  const events = [trade("tx-a", 90), trade("tx-b", 91, {}, finalized), trade("tx-c", 92, { side: "buy" }),
    trade("tx-d", 93, { side: null })];
  const fills = events.map(event => onTape(event));
  // A new process gives the wallet a new tracking identifier. Nothing else may differ.
  const rows = (order: readonly FixtureEvent[]) => setup(order).read(fills).fills.map(({ trackingId: _trackingId, ...facts }) => facts);
  const first = rows(events);
  assert.deepEqual(first.map(({ signature, status }) => [signature, status]),
    [["tx-d", "confirmed"], ["tx-b", "finalized"], ["tx-a", "confirmed"]]);
  assert.deepEqual(rows([...events].reverse()), first);
  assert.deepEqual(rows([...events, ...events]), first);
});

test("marketplace sells: the page says when a sell may be missing", () => {
  const silent = trade("tx-silent", 90, { trader: null }), unseen = trade("tx-unseen", 91), { read } = setup([silent]);
  // Nobody can say whose these two are.
  const page = read([silent, unseen].map(event => onTape(event)));
  assert.deepEqual([page.fills, page.unattributedFills], [[], 2]);
  for (const label of ["live", "partial", "awaiting", "rolled-back", "stale", "empty", "unknown"] as const) {
    assert.deepEqual(read(tapeOf([], label)).tape, { label, ageMs: 250 });
  }
  const undated: MarketplaceFillReader = { fills: () => ({ network: "devnet", freshness: { label: "unknown", ageMs: null }, fills: [] }) };
  assert.deepEqual(read(undated).tape, { label: "unknown", ageMs: "unknown" });
});

test("marketplace sells: each row equals the one in the view of all wallets", () => {
  const events = [trade("tx-a", 90), trade("tx-b", 91, { side: "buy" }), trade("tx-c", 92, { trader: SECOND_WALLET }),
    trade("tx-d", 93, {}, finalized)];
  const { portfolio, own, source, read } = setup(events);
  const tape = tapeOf([onTape(events[0]!, { filled: "partial" }), onTape(events[1]!), onTape(events[2]!),
    onTape(events[3]!, { baseSize: 1n })]);
  const all = walletMarketplaceFills(portfolio, "alice", source, tape, clock(), [])!;
  assert.deepEqual(all.fills.map(({ signature }) => signature), ["tx-d", "tx-c", "tx-b", "tx-a"]);
  const page = read(tape);
  assert.deepEqual(page.fills, [all.fills[0], all.fills[3]]);
  assert.deepEqual([page.network, page.tape, page.unattributedFills, page.fills[0]!.trackingId],
    [all.network, all.tape, all.unattributedFills, own.id]);
});

test("marketplace sells: nobody reads a wallet that is not on their own list", () => {
  const event = trade("tx", 90), { ask, own, bobs, tracking, portfolio, source } = setup([event]);
  const unread = (user: string, trackingId: string) => ask(user, trackingId, UNREAD_SOURCE, UNREAD_TAPE);
  // Another user's wallet, an address as identifier, and unknown identifiers.
  for (const [user, trackingId] of [["alice", bobs.id], ["bob", own.id], ["carol", own.id], ["alice", WALLET],
    ["alice", "0".repeat(64)], ["alice", ""]] as const) {
    assert.equal(unread(user, trackingId), null);
  }
  assert.equal(unread("alice", undefined as unknown as string), null);
  assert.throws(() => unread("not a principal", own.id), refused("bad_request"));
  assert.throws(() => marketplaceSellFills({} as PortfolioStore, "alice", own.id, UNREAD_SOURCE, UNREAD_TAPE, clock(), []),
    /Expected a portfolio store/);

  const tape = tapeOf([onTape(event)]);
  assert.deepEqual(signatures(ask("alice", own.id, source, tape)!), ["tx"]);
  tracking.remove("alice", own.id);
  assert.equal(unread("alice", own.id), null);
  // Tracked again, the wallet has a new identifier. The old one stays closed.
  const again = tracking.add("alice", { address: WALLET, label: "Again" }, EPOCH, "again")!;
  assert.deepEqual([unread("alice", own.id), signatures(ask("alice", again.id, source, tape)!)], [null, ["tx"]]);
  portfolio.tombstoneSubject("alice");
  assert.equal(unread("alice", again.id), null);
});

test("marketplace sells: access that ends during the read gives null", () => {
  const event = trade("tx", 90), fills = [onTape(event)];
  const endings: readonly ((world: ReturnType<typeof setup>) => unknown)[] = [
    ({ tracking, own }) => tracking.remove("alice", own.id),
    ({ portfolio }) => portfolio.tombstoneSubject("alice"),
    ({ tracking, own }) => tracking.remove("alice", own.id) && tracking.add("alice", { address: WALLET, label: "Again" }, EPOCH, "again"),
  ];
  for (const end of endings) {
    const world = setup([event]);
    assert.equal(world.read({ fills: (maxAgeMs, gaps) => { end(world); return tapeOf(fills).fills(maxAgeMs, gaps); } }), null);
    const other = setup([event]);
    assert.equal(other.read(fills, clock(), { synthetic: true, read: () => { end(other); return other.source.read(); } }), null);
  }
  // The other wallet on the list may go without an effect on this one.
  const kept = setup([event]);
  const page = kept.read({ fills: (maxAgeMs, gaps) => {
    kept.tracking.remove("alice", kept.second.id);
    return tapeOf(fills).fills(maxAgeMs, gaps);
  } });
  assert.deepEqual(signatures(page), ["tx"]);
});

test("marketplace sells: what cannot be read is refused as a whole", () => {
  const event = trade("tx", 90), good = onTape(event), { ask, own, portfolio, read, source } = setup([event]);
  for (const broken of [{ side: "SELL" }, { filled: "none" }, { status: "completed" }, { baseSize: 100 }, { baseSize: null },
    { quoteSize: -1n }]) {
    // Next to a good one: no part of such a tape is shown.
    assert.throws(() => read([good, { ...good, ...broken } as unknown as MarketplaceTapeFill]),
      refused("bad_request", /Invalid marketplace fill/));
  }
  for (const network of ["mainnet", "mainnet-beta", "localnet", "synthetic", ""]) {
    assert.throws(() => read(tapeOf([good], "live", network)), refused("bad_request", /another network/), network);
  }
  // Gaps that are missing must not pass for none.
  for (const gaps of [undefined, null, {}, "none"] as unknown as readonly MarketplaceTapeGaps[]) {
    assert.throws(() => marketplaceSellFills(portfolio, "alice", own.id, UNREAD_SOURCE, UNREAD_TAPE, clock(), gaps),
      refused("bad_request", /need the gaps/), String(gaps));
  }
  assert.throws(() => read([good], null as unknown as WalletFeedClock), refused("bad_request"));
  const offline = () => { throw new Error("offline"); };
  assert.throws(() => read({ fills: offline }), /offline/);
  assert.throws(() => read([good], clock(), { synthetic: true, read: offline }), /offline/);
  // The gaps and the age limit reach the tape as the host gave them.
  const asked: unknown[] = [], gaps = [{ from: 80, to: null }];
  ask("alice", own.id, source, { fills: (...args) => { asked.push(...args); return tapeOf([good]).fills(...args); } }, clock(), gaps);
  assert.equal(asked[0], 60_000);
  assert.equal(asked[1], gaps);
});

test("marketplace sells: localnet works like devnet", () => {
  const event = trade("tx", 90, {}, { chain: "solana-localnet" }), { read } = setup([event], "solana-localnet");
  const page = read(tapeOf([onTape(event)], "live", "localnet"));
  assert.deepEqual([page.network, only(page).side], ["localnet", "sell"]);
});

test("marketplace sells: the privacy gate closes it outside the test profile", () => {
  const script = `
    const { PortfolioStore } = await import(${JSON.stringify(new URL("../src/index.js", import.meta.url).href)});
    const { marketplaceSellFills } = await import(${JSON.stringify(new URL("../src/marketplace-sell-fills.js", import.meta.url).href)});
    try { marketplaceSellFills(Object.create(PortfolioStore.prototype), "alice", "0".repeat(64), null, null, null, null); }
    catch (error) { console.log(error.code ?? error.name); }`;
  const run = (profile: string) => spawnSync(process.execPath, ["--input-type=module", "-e", script],
    { env: { BARK_FRONTIER_PROFILE: profile }, encoding: "utf8", timeout: 60_000 }).stdout.trim();
  assert.equal(run("production"), "compliance-pending");
  // With the gate open, the same call gets as far as the bare object.
  assert.equal(run("test"), "TypeError");
});
