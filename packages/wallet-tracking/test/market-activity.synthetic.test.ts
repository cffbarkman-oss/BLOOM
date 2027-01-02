import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createProgramRegistry, FixtureReplaySource, type FixtureEvent } from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import {
  portfolioMarketActivity, PortfolioStore, WalletTrackingInputError, WalletTrackingStore,
  type MarketTradeRecord, type PortfolioMarketActivityOptions, type PortfolioMarketTrade, type TrackingChain,
} from "../src/index.js";

// Offline synthetic checks only: no keys, no signing, no network, no real funds.

const address = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const WALLET = address(7), OTHER_WALLET = address(8), STRANGER = address(9);
const MINT = address(20), OTHER_MINT = address(21), QUOTE = address(22);
const PUMP = [...createProgramRegistry().values()].find(program => program.venue === "pumpfun")!.programId;
const EPOCH = 1_800_000_000;
const iso = (second: number) => new Date(second * 1000).toISOString();

interface Leg {
  readonly trader?: string;
  readonly mint?: string;
  readonly side?: "buy" | "sell" | null;
  readonly units?: bigint;
  readonly index?: number;
}
/** A finalized devnet trade in the block of `slot`, one second per slot, observed two seconds later. */
function trade(signature: string, slot: number, leg: Leg = {}, overrides: Partial<FixtureEvent> = {}): FixtureEvent {
  const { trader = WALLET, mint = MINT, side = "buy", units = 100n, index = 0 } = leg;
  return {
    synthetic: true, id: `${signature}:pumpfun:trade:${index}`, signature, kind: "trade", source: "pumpfun", slot, index,
    blockTime: EPOCH + slot, observedAt: iso(EPOCH + slot + 2), commitment: "finalized", chain: "solana-devnet",
    projectId: "project-" + mint.slice(0, 6), mint, programId: PUMP,
    payload: { type: "trade", baseSize: units, quoteSize: 5n, ...(side === null ? {} : { side }),
      ...(trader === "" ? {} : { trader }) },
    ...overrides,
  };
}
function record(signature: string, overrides: Partial<MarketTradeRecord> = {}): MarketTradeRecord {
  return { synthetic: true, network: "devnet", signature, address: WALLET, mint: MINT, side: "buy", recordedAt: EPOCH,
    barkFeeBps: 0, ...overrides };
}
const clock = (asOf = EPOCH + 100, maxAgeSeconds = 3600) => ({ asOf, maxAgeSeconds });

function setup(events: readonly FixtureEvent[], chain: TrackingChain = "solana-devnet") {
  const tracking = new WalletTrackingStore({ enabled: true, chain });
  const own = tracking.add("alice", { address: WALLET, label: "Own" }, EPOCH, "own")!;
  const second = tracking.add("alice", { address: OTHER_WALLET, label: "Second" }, EPOCH, "second")!;
  const portfolio = new PortfolioStore({ tracking, quoteMint: QUOTE, quoteDecimals: 6, staleSeconds: 60 });
  const source = new FixtureReplaySource(events);
  tracking.refresh(source);
  const read = (records: readonly MarketTradeRecord[], options: Partial<PortfolioMarketActivityOptions> = {}, from = source) =>
    portfolioMarketActivity(portfolio, "alice", own.id, from, { mint: MINT, records, freshness: clock(), ...options })!;
  /** The single row of one recorded buy in transaction "tx". */
  const row = (options: Partial<PortfolioMarketActivityOptions> = {}, from = source): PortfolioMarketTrade => {
    const { items } = read([record("tx")], options, from);
    assert.equal(items.length, 1);
    return items[0]!;
  };
  return { tracking, own, second, portfolio, source, read, row };
}
function assertUnknown(row: PortfolioMarketTrade, why: string): void {
  assert.deepEqual([row.status, row.amountBaseUnits, row.blockTime, row.observedAt, row.side, row.barkFeeBps],
    ["unknown", "unknown", "unknown", "unknown", "buy", 0], why);
}
const refused = (code: WalletTrackingInputError["code"], message = /./) => (error: unknown) =>
  error instanceof WalletTrackingInputError && error.code === code && message.test(error.message);

test("market activity: a recorded buy and sell become exact rows", () => {
  // Above 2^53, so a detour through a number would change it.
  const { read, own } = setup([
    trade("tx-buy", 1, { units: 9_007_199_254_740_993n }), trade("tx-sell", 3, { side: "sell", units: 1n }),
  ]);
  const page = read([record("tx-buy", { recordedAt: EPOCH + 1 }),
    record("tx-sell", { side: "sell", recordedAt: EPOCH + 3, barkFeeBps: 0n })]);
  const labels = { synthetic: true, network: "devnet", mint: MINT, barkFeeBps: 0, status: "completed" };
  assert.deepEqual(page, {
    synthetic: true, network: "devnet", trackingId: own.id, address: WALLET, mint: MINT, asOf: EPOCH + 100, maxAgeSeconds: 3600,
    items: [
      { ...labels, signature: "tx-sell", side: "sell", amountBaseUnits: "1", recordedAt: EPOCH + 3,
        blockTime: EPOCH + 3, observedAt: EPOCH + 5 },
      { ...labels, signature: "tx-buy", side: "buy", amountBaseUnits: "9007199254740993", recordedAt: EPOCH + 1,
        blockTime: EPOCH + 1, observedAt: EPOCH + 3 },
    ],
    coverage: "partial", window: { from: 1, to: 3 }, gaps: [{ from: 2, to: 2, status: "unknown" }], gapsTruncated: false,
    attributionCoverage: "unknown",
  });
  for (const part of [page, page.items, ...page.items]) assert.ok(Object.isFrozen(part));
});

test("market activity: a raw venue log supplies side and amount", () => {
  const file = JSON.parse(readFileSync("packages/projection/test/fixtures/pipeline-replay.synthetic.json", "utf8")) as {
    readonly events: readonly FixtureEvent[];
  };
  const raw = { ...file.events.find(event => event.payload.type === "pump-trade")!, chain: "solana-devnet" as const };
  const tracking = new WalletTrackingStore({ enabled: true, chain: "solana-devnet" });
  // The hand-built log names the all-zero address as its trader.
  const own = tracking.add("alice", { address: address(0), label: "Zero" }, 1, "zero")!;
  const source = new FixtureReplaySource([raw]);
  tracking.refresh(source);
  const portfolio = new PortfolioStore({ tracking, quoteMint: QUOTE, quoteDecimals: 6, staleSeconds: 60 });
  const { items } = portfolioMarketActivity(portfolio, "alice", own.id, source, { mint: raw.mint,
    records: [record(raw.signature, { address: address(0), mint: raw.mint, recordedAt: raw.blockTime })],
    freshness: clock(raw.blockTime + 3600) })!;
  assert.deepEqual(items.map(item => [item.side, item.amountBaseUnits, item.status]), [["buy", "17", "completed"]]);
});

test("market activity: other wallets, tokens, networks and unrecorded trades stay out", () => {
  const { read, portfolio, second, source } = setup([
    trade("tx", 1), trade("tx-second", 2, { trader: OTHER_WALLET }), trade("tx-token", 3, { mint: OTHER_MINT }),
    // Observed on chain, but never recorded as a marketplace trade.
    trade("tx-elsewhere", 4),
  ]);
  const records = [
    record("tx"), record("tx-second", { address: OTHER_WALLET }), record("tx-token", { mint: OTHER_MINT }),
    ...["mainnet-beta", "mainnet", "localnet", "Devnet", ""].map((network, at) => record("tx-network-" + at, { network })),
    // The same transaction, claimed for a wallet that is not on the list.
    record("tx", { address: STRANGER }),
  ];
  const signatures = (page: ReturnType<typeof read>) => page.items.map(item => item.signature);
  assert.deepEqual(signatures(read(records)), ["tx"]);
  assert.deepEqual(signatures(read(records, { mint: OTHER_MINT })), ["tx-token"]);
  assert.deepEqual(signatures(portfolioMarketActivity(portfolio, "alice", second.id, source,
    { mint: MINT, records, freshness: clock() })!), ["tx-second"]);
  assert.deepEqual(signatures(read(records, { mint: address(30) })), []);
  const text = JSON.stringify(read(records));
  for (const hidden of [OTHER_WALLET, STRANGER, OTHER_MINT, "tx-elsewhere"]) assert.ok(!text.includes(hidden));
  // Without any trade there is no row, and the coverage still says that this proves nothing.
  assert.deepEqual([read([]).items, read([]).coverage], [[], "partial"]);
});

test("market activity: a record without sufficient finalized evidence stays unknown", () => {
  const cases: readonly (readonly [string, readonly FixtureEvent[]])[] = [
    ["nothing observed", []],
    ["confirmed only", [trade("tx", 1, {}, { commitment: "confirmed" })]],
    ["finalized on another network", [trade("tx", 1, {}, { chain: "solana-localnet" })]],
    ["made by another wallet", [trade("tx", 1, { trader: OTHER_WALLET })]],
    ["no trader named", [trade("tx", 1, { trader: "" })]],
    ["no side named", [trade("tx", 1, { side: null })]],
    ["the opposite side", [trade("tx", 1, { side: "sell" })]],
    ["both sides", [trade("tx", 1), trade("tx", 1, { side: "sell", index: 1 })]],
    ["an amount of zero", [trade("tx", 1, { units: 0n })]],
    ["more than a token amount holds", [trade("tx", 1, { units: 2n ** 64n })]],
    ["an unreadable venue log", [trade("tx", 1, {}, { payload: { type: "pump-trade", dataHex: "00" } })]],
    ["copies that disagree", [trade("tx", 1), trade("tx", 1, { units: 101n })]],
    ["one transaction in two blocks", [trade("tx", 1), trade("tx", 2, { index: 1 })]],
    ["one block with two times", [trade("tx", 1), trade("tx", 1, { index: 1 }, { blockTime: EPOCH + 2 })]],
  ];
  for (const [why, events] of cases) assertUnknown(setup(events).row(), why);
  // The largest amount that fits is a real one.
  assert.equal(setup([trade("tx", 1, { units: 2n ** 64n - 1n })]).row().amountBaseUnits, "18446744073709551615");
});

test("market activity: age decides between completed, stale and unknown", () => {
  const { row, read } = setup([trade("tx", 10)]);
  const facts = (asOf: number) => {
    const { status, amountBaseUnits, observedAt } = row({ freshness: clock(EPOCH + asOf, 60) });
    return [status, amountBaseUnits, observedAt];
  };
  assert.deepEqual(facts(70), ["completed", "100", EPOCH + 12]);
  assert.deepEqual(facts(71), ["stale", "100", EPOCH + 12]);
  // The block or the observation is later than the reader's clock.
  assertUnknown(row({ freshness: clock(EPOCH + 9) }), "block after the clock");
  assertUnknown(row({ freshness: clock(EPOCH + 11) }), "observation after the clock");
  assert.deepEqual(facts(12), ["completed", "100", EPOCH + 12]);
  assertUnknown(read([record("tx", { recordedAt: EPOCH + 101 })]).items[0]!, "record after the clock");
  assert.equal(read([record("tx", { recordedAt: EPOCH + 100 })]).items[0]!.status, "completed");
});

test("market activity: a split trade adds up only when each part is known", () => {
  const split = [trade("tx", 1, { units: 30n }), trade("tx", 1, { units: 12n, index: 1 }, { observedAt: iso(EPOCH + 9) })];
  const facts = (events: readonly FixtureEvent[]) => {
    const { status, amountBaseUnits, observedAt } = setup(events).row();
    return [status, amountBaseUnits, observedAt];
  };
  // Observed as a whole only when its last part was.
  assert.deepEqual(facts(split), ["completed", "42", EPOCH + 9]);
  // A repeated delivery is the same trade, legacy id or not.
  assert.deepEqual(facts([...split, split[0]!, { ...split[1]!, id: "tx:1" }]), ["completed", "42", EPOCH + 9]);
  // Another token on the route, and another wallet in the same transaction, change nothing.
  assert.deepEqual(facts([...split, trade("tx", 1, { mint: OTHER_MINT, side: "sell", units: 7n, index: 2 }),
    trade("tx", 1, { trader: STRANGER, units: 7n, index: 3 })]), ["completed", "42", EPOCH + 9]);
  assert.deepEqual(facts([...split, trade("tx", 1, { mint: OTHER_MINT, index: 2 }, { payload: { type: "pump-trade", dataHex: "00" } })]),
    ["completed", "42", EPOCH + 9]);
  // So does a launch: a creator can launch and buy in one transaction.
  assert.deepEqual(facts([...split, trade("tx", 1, { index: 2 }, { kind: "launch", id: "tx:pumpfun:launch:2",
    payload: { type: "launch", creatorAddress: WALLET } })]), ["completed", "42", EPOCH + 9]);
  // A part that cannot be read or attributed makes the total a guess.
  const third = { units: 7n, index: 2 };
  for (const [why, part] of [
    ["no trader", [trade("tx", 1, { ...third, trader: "" })]],
    ["unreadable", [trade("tx", 1, third, { payload: { type: "pump-trade", dataHex: "00" } })]],
    ["contradicted", [trade("tx", 1, third), trade("tx", 1, { ...third, units: 8n })]],
    ["contradicted token", [trade("tx", 1, { ...third, mint: OTHER_MINT }), trade("tx", 1, third)]],
  ] as const) assertUnknown(setup([...split, ...part]).row(), why);
});

test("market activity: a part that is only confirmed makes the total a guess", () => {
  const confirmed = { commitment: "confirmed" } as const;
  const first = trade("tx", 1, { units: 30n }), second = { units: 12n, index: 1 };
  const facts = (events: readonly FixtureEvent[]) => {
    const { status, amountBaseUnits } = setup(events).row();
    return [status, amountBaseUnits];
  };
  for (const [why, part] of [
    ["the wallet's own", [trade("tx", 1, second, confirmed)]],
    ["no trader", [trade("tx", 1, { ...second, trader: "" }, confirmed)]],
    ["unreadable", [trade("tx", 1, second, { ...confirmed, payload: { type: "pump-trade", dataHex: "00" } })]],
    ["contradicted trader", [trade("tx", 1, { ...second, trader: STRANGER }, confirmed), trade("tx", 1, second, confirmed)]],
  ] as const) {
    assertUnknown(setup([first, ...part]).row(), why);
    assertUnknown(setup([...part, first]).row(), why + ", delivered first");
  }
  // Once every part is finalized, the confirmed copies add nothing and contradict nothing.
  const whole = [first, trade("tx", 1, second)];
  assert.deepEqual(facts([...whole, ...whole.map(event => ({ ...event, ...confirmed }))]), ["completed", "42"]);
  assert.deepEqual(facts([trade("tx", 1, { ...second, units: 13n }, confirmed), ...whole]), ["completed", "42"]);
  // Another token or wallet, and another transaction or network, stay irrelevant when only confirmed.
  assert.deepEqual(facts([...whole, trade("tx", 1, { mint: OTHER_MINT, index: 2 }, confirmed),
    trade("tx", 1, { trader: STRANGER, index: 3 }, confirmed), trade("tx-other", 1, {}, confirmed),
    trade("tx", 1, { index: 4 }, { ...confirmed, chain: "solana-localnet" })]), ["completed", "42"]);
});

/** Legs of transaction "tx" with these numbers, 10 units each. */
const legs = (indexes: readonly number[], leg: Leg = {}, overrides: Partial<FixtureEvent> = {}) =>
  indexes.map(index => trade("tx", 1, { units: 10n, ...leg, index }, overrides));
/** The same leg as another venue's decoder would number it. */
function from(source: "pumpswap" | "meteora", event: FixtureEvent): FixtureEvent {
  const programId = [...createProgramRegistry().values()].find(program => program.venue === source)!.programId;
  return { ...event, source, programId, id: `${event.signature}:${source}:trade:${event.index}` };
}

test("market activity: a lost leg makes the amount and the status unknown", () => {
  const whole = setup(legs([0, 1, 2])).row();
  assert.deepEqual([whole.status, whole.amountBaseUnits], ["completed", "30"]);
  for (const [why, events] of [
    ["the middle leg", legs([0, 2])],
    ["the first leg", legs([1, 2])],
    ["every leg but the last", legs([2])],
    ["two holes", legs([0, 2, 4])],
    ["a far number", legs([0, Number.MAX_SAFE_INTEGER])],
    ["delivered last leg first", legs([2, 0])],
    ["a repeat does not stand in for it", [...legs([0, 2]), ...legs([0, 2]), ...legs([0], {}, { id: "tx:0" })]],
    // Their number is only seen because another leg came after it. Whose the lost one is, nobody can say.
    ["below another wallet's leg", [...legs([0]), ...legs([2], { trader: STRANGER })]],
    ["below another token's leg", [...legs([0]), ...legs([2], { mint: OTHER_MINT })]],
    ["below a leg that is only confirmed", [...legs([0]), ...legs([2], { trader: STRANGER }, { commitment: "confirmed" })]],
    // What has the number of the lost leg, but is not that leg.
    ["a launch has its number", [...legs([0, 2]), trade("tx", 1, { index: 1 }, { kind: "launch", id: "tx:pumpfun:launch:1",
      payload: { type: "launch", creatorAddress: WALLET } })]],
    ["another source has its number", [...legs([0, 2]), ...legs([0, 1], { trader: STRANGER }).map(leg => from("pumpswap", leg))]],
    ["another transaction has its number", [...legs([0, 2]), trade("tx-other", 1, { index: 0 }), trade("tx-other", 1, { index: 1 })]],
    ["another network has its number", [...legs([0, 2]), ...legs([1], {}, { chain: "solana-localnet" })]],
    // The leg that the other source lost could be part of this trade.
    ["only in another source", [...legs([0]), ...legs([1], { trader: STRANGER }).map(leg => from("pumpswap", leg))]],
  ] as const) assertUnknown(setup(events).row(), why);
});

test("market activity: a leg that is there never counts as lost", () => {
  for (const [why, events, amount] of [
    ["another wallet's leg", [...legs([0, 2]), ...legs([1], { trader: STRANGER })], "20"],
    ["another token's leg", [...legs([0, 2]), ...legs([1], { mint: OTHER_MINT })], "20"],
    ["both before the wallet's own", [...legs([0], { trader: STRANGER }), ...legs([1], { mint: OTHER_MINT }), ...legs([2])], "10"],
    ["another wallet's leg, only confirmed", [...legs([0, 2]), ...legs([1], { trader: STRANGER }, { commitment: "confirmed" })], "20"],
    ["two sources that each count from zero", [...legs([0, 1]), ...legs([0]).map(leg => from("pumpswap", leg))], "30"],
    ["a repeated first leg", [...legs([0]), ...legs([0])], "10"],
    ["a repeat among more legs, one with a legacy id", [...legs([0, 1]), ...legs([0]), ...legs([1], {}, { id: "tx:1" })], "20"],
    ["any order of delivery", legs([2, 0, 1]), "30"],
  ] as const) {
    const { status, amountBaseUnits } = setup(events).row();
    assert.deepEqual([status, amountBaseUnits], ["completed", amount], why);
  }
});

test("market activity: a lost leg spoils every token of its transaction and no other transaction", () => {
  const { read } = setup([...legs([0]), ...legs([2], { mint: OTHER_MINT }), trade("whole", 2), trade("whole", 2, { index: 1 })]);
  const records = [record("tx"), record("tx", { mint: OTHER_MINT }), record("whole", { recordedAt: EPOCH + 2 })];
  const [whole, holed, ...none] = read(records).items as [PortfolioMarketTrade, PortfolioMarketTrade];
  assert.deepEqual([whole.signature, whole.status, whole.amountBaseUnits, none.length], ["whole", "completed", "200", 0]);
  assertUnknown(holed, "the recorded token");
  assertUnknown(read(records, { mint: OTHER_MINT }).items[0]!, "the other token of that transaction");
});

test("market activity: a lost leg that arrives late completes the trade, and losing it again takes that back", () => {
  const holed = new FixtureReplaySource(legs([0, 2])), full = new FixtureReplaySource(legs([0, 1, 2]));
  const { row, tracking } = setup(legs([0, 2]));
  assertUnknown(row(), "before it arrives");
  tracking.refresh(full);
  assert.deepEqual([row({}, full).status, row({}, full).amountBaseUnits], ["completed", "30"]);
  assertUnknown(row({}, holed), "a source without it, while the store has it");
  tracking.refresh(holed);
  assertUnknown(row({}, holed), "after it is lost again");
  // An old trade with a hole is unknown too, not stale.
  assertUnknown(row({ freshness: clock(EPOCH + 100, 10) }, holed), "above the age limit");
});

test("market activity: a source and a store that disagree never produce an amount", () => {
  const first = trade("tx", 1), part = trade("tx", 1, { units: 7n, index: 1 });
  const { row, tracking } = setup([first]);
  assert.equal(row().amountBaseUnits, "100");
  // The source is ahead of the store, behind it, or states another block.
  assertUnknown(row({}, new FixtureReplaySource([first, part])), "a part that the store has not accepted");
  assertUnknown(row({}, new FixtureReplaySource([])), "a trade that the source does not have");
  const early = trade("tx", 1, {}, { commitment: "confirmed" });
  assertUnknown(row({}, new FixtureReplaySource([early])), "a trade that the source has only confirmed");
  assertUnknown(row({}, new FixtureReplaySource([{ ...first, slot: 2 }])), "another block");
  assertUnknown(row({}, new FixtureReplaySource([first, trade("tx", 1, { units: 101n })])), "copies that disagree in the source");
  tracking.refresh(new FixtureReplaySource([first, part]));
  assertUnknown(row({}, new FixtureReplaySource([first])), "a part that only the store has");
  // The store withholds a part, which this source never saw.
  tracking.refresh(new FixtureReplaySource([first, part, { ...part, blockTime: part.blockTime + 1 }]));
  assertUnknown(row({}, new FixtureReplaySource([first])), "a part that the store withholds");
  tracking.refresh(new FixtureReplaySource([first, part]));
  assert.equal(row({}, new FixtureReplaySource([first, part])).amountBaseUnits, "107");
});

test("market activity: any Bark fee except an exact zero is refused", () => {
  const { read, row } = setup([trade("tx", 1)]);
  assert.equal(row().barkFeeBps, 0);
  assert.ok(Object.is(read([record("tx", { barkFeeBps: -0 as 0 })]).items[0]!.barkFeeBps, 0));
  for (const fee of [1, 1n, -1, 0.5, 68, NaN, Infinity, "0", "", null, undefined, false, [], {}]) {
    const charged = { ...record("tx"), barkFeeBps: fee } as unknown as MarketTradeRecord;
    assert.throws(() => read([charged]), refused("bad_request", /Bark fee of exactly zero/), String(fee));
    // Even on a record that would not be listed.
    assert.throws(() => read([record("tx"), { ...charged, address: OTHER_WALLET, network: "localnet" }]), refused("bad_request"));
  }
  const { barkFeeBps: _missing, ...unstated } = record("tx");
  assert.throws(() => read([unstated as MarketTradeRecord]), refused("bad_request"));
});

test("market activity: malformed records and requests are refused as a whole", () => {
  const { read } = setup([trade("tx", 1)]);
  const good = record("tx");
  const badRecords: readonly unknown[] = [
    null, undefined, 1, "tx", [], [good], new (class Record { })(), Object.create(good), {},
    { ...good, amountBaseUnits: 100n }, { ...good, [Symbol("extra")]: 1 },
    ...["synthetic", "network", "signature", "address", "mint", "side", "recordedAt"].map(key => ({ ...good, [key]: undefined })),
    { ...good, synthetic: false }, { ...good, network: 1 }, { ...good, side: "BUY" }, { ...good, side: "unknown" },
    { ...good, signature: "" }, { ...good, signature: "t x" }, { ...good, signature: "tx\n" }, { ...good, signature: "t".repeat(129) },
    { ...good, address: "not-an-address" }, { ...good, address: WALLET + "\n" }, { ...good, mint: MINT.slice(2) },
    { ...good, recordedAt: -1 }, { ...good, recordedAt: 1.5 }, { ...good, recordedAt: NaN }, { ...good, recordedAt: String(EPOCH) },
    { ...good, recordedAt: 1e15 },
  ];
  for (const [at, bad] of badRecords.entries()) {
    assert.throws(() => read([good, bad as MarketTradeRecord]), refused("bad_request"), "record " + at);
  }
  const holed: MarketTradeRecord[] = [good];
  holed.length = 2;
  for (const records of [holed, null, undefined, {}, "tx", new Array(100_001).fill(good)]) {
    assert.throws(() => read(records as readonly MarketTradeRecord[]), refused("bad_request"));
  }
  for (const [at, bad] of [
    { mint: "not-a-mint" }, { mint: undefined }, { limit: 0 }, { limit: 201 }, { limit: 1.5 }, { limit: "5" }, { freshness: undefined },
    { freshness: null }, { freshness: { asOf: EPOCH } }, { freshness: clock(NaN) }, { freshness: { ...clock(), extra: 1 } },
    { userId: "bob" }, { [Symbol("extra")]: 1 },
  ].entries()) {
    assert.throws(() => read([good], bad as Partial<PortfolioMarketActivityOptions>), refused("bad_request"), "request " + at);
  }
});

test("market activity: a repeated record counts once and a contradicting one is refused", () => {
  const { read } = setup([trade("tx", 1)]);
  assert.equal(read([record("tx"), record("tx", { barkFeeBps: 0n }), record("tx")]).items.length, 1);
  for (const other of [{ side: "sell" }, { recordedAt: EPOCH + 1 }] as const) {
    assert.throws(() => read([record("tx"), record("tx", other)]), refused("bad_request", /Conflicting/));
  }
  // A hostile name is an ordinary signature.
  assert.deepEqual(read([record("__proto__"), record("constructor")]).items.map(item => [item.signature, item.status]),
    [["__proto__", "unknown"], ["constructor", "unknown"]]);
});

test("market activity: only the owner reads it, and only from a devnet store", () => {
  const { portfolio, tracking, own, source } = setup([trade("tx", 1)]);
  const options = { mint: MINT, records: [record("tx")], freshness: clock() };
  const read = (userId: string, trackingId: string) => portfolioMarketActivity(portfolio, userId, trackingId, source, options);
  assert.equal(read("alice", own.id)!.items.length, 1);
  assert.equal(read("bob", own.id), null);
  assert.equal(read("alice", "f".repeat(64)), null);
  assert.throws(() => read("alice\n", own.id), refused("bad_request"));
  assert.throws(() => portfolioMarketActivity(tracking as unknown as PortfolioStore, "alice", own.id, source, options),
    { name: "TypeError", message: "Expected a portfolio store" });
  const removed = tracking.add("carol", { address: WALLET, label: "Gone" }, EPOCH, "carol")!;
  assert.equal(read("carol", removed.id)!.items.length, 1);
  tracking.remove("carol", removed.id);
  assert.equal(read("carol", removed.id), null);
  portfolio.tombstoneSubject("alice");
  assert.equal(read("alice", own.id), null);

  const local = setup([trade("tx", 1, {}, { chain: "solana-localnet" })], "solana-localnet");
  assert.throws(() => local.read([record("tx")]), refused("bad_request", /devnet only/));
});

test("market activity: the privacy gate closes it outside the test profile", () => {
  const script = `
    const { portfolioMarketActivity, PortfolioStore, WalletTrackingStore } = await import(${JSON.stringify(
      new URL("../src/index.js", import.meta.url).href)});
    try { portfolioMarketActivity(Object.create(PortfolioStore.prototype), "alice", "id", null, null); }
    catch (error) { console.log(error.code ?? error.name); }`;
  const run = (profile: string) => spawnSync(process.execPath, ["--input-type=module", "-e", script],
    { env: { BARK_FRONTIER_PROFILE: profile }, encoding: "utf8", timeout: 60_000 }).stdout.trim();
  for (const profile of ["production", "devnet"]) assert.equal(run(profile), "compliance-pending");
  // With the gate open, the same call gets as far as the bare object.
  assert.equal(run("test"), "TypeError");
});

test("market activity: pages walk every record once, and a cursor fits one view", () => {
  const signatures = ["a", "b", "c", "d", "e"];
  const { read, portfolio, second, source, tracking } = setup(signatures.map((name, at) => trade(name, at + 1)));
  // Two records share a second, so the signature decides between them.
  const times = [5, 4, 4, 2, 1];
  const records = signatures.map((name, at) => record(name, { recordedAt: EPOCH + times[at]! })).reverse();
  const walk = (all: readonly MarketTradeRecord[], limit: number, cursor?: string): readonly string[] => {
    const page = read(all, { limit, cursor });
    assert.ok(page.items.length <= limit);
    const names = page.items.map(item => item.signature);
    return page.nextCursor === undefined ? names : [...names, ...walk(all, limit, page.nextCursor)];
  };
  for (const limit of [1, 2, 4, 5, 200]) assert.deepEqual(walk(records, limit), signatures, "limit " + limit);
  assert.equal(read(records, { limit: 5 }).nextCursor, undefined);

  const cursor = read(records, { limit: 2 }).nextCursor!;
  // A newer record appears at the top and does not move the next page.
  assert.deepEqual(walk([...records, record("new", { recordedAt: EPOCH + 9 })], 2, cursor), ["c", "d", "e"]);
  const again = tracking.add("bob", { address: WALLET, label: "Bob" }, EPOCH, "bob")!;
  // Every other view also has a transaction "b", so only the cursor's own scope can refuse it.
  const shared = [...records, record("b", { mint: OTHER_MINT }), record("b", { address: OTHER_WALLET })];
  assert.deepEqual(walk(shared, 2, cursor), ["c", "d", "e"]);
  const options = { records: shared, freshness: clock(), cursor };
  for (const reuse of [
    () => read(records, { cursor: "" }), () => read(records, { cursor: cursor + "x" }), () => read(shared, { mint: OTHER_MINT, cursor }),
    () => read(records.filter(({ signature }) => signature !== "b"), { cursor }),
    () => portfolioMarketActivity(portfolio, "alice", second.id, source, { mint: MINT, ...options }),
    () => portfolioMarketActivity(portfolio, "bob", again.id, source, { mint: MINT, ...options }),
  ]) assert.throws(reuse, refused("invalid_cursor"));
});

test("market activity: an old trade is found behind several store pages", () => {
  const { read, row } = setup([trade("tx", 1, { units: 77n }),
    ...Array.from({ length: 450 }, (_, at) => trade("later-" + at, at + 2))]);
  const freshness = clock(EPOCH + 1000);
  assert.deepEqual([row({ freshness }).status, row({ freshness }).amountBaseUnits], ["completed", "77"]);
  assert.equal(read([record("tx"), record("later-449"), record("missing")], { freshness }).items
    .map(({ status }) => status).join(), "completed,unknown,completed");
});

test("market activity: reading changes nothing and reads the source once", () => {
  const { tracking, portfolio, own, source } = setup([trade("tx", 1)]);
  const before = JSON.stringify([tracking.activity("alice", own.id), tracking.list("alice"), portfolio.view("alice", own.id, EPOCH)]);
  let reads = 0;
  const counted = { synthetic: true as const, read: () => { reads += 1; return Object.freeze(source.read()); } };
  const options = Object.freeze({ mint: MINT, records: Object.freeze([Object.freeze(record("tx"))]), freshness: Object.freeze(clock()) });
  const first = portfolioMarketActivity(portfolio, "alice", own.id, counted, options);
  assert.equal(reads, 1);
  assert.deepEqual(portfolioMarketActivity(portfolio, "alice", own.id, counted, options), first);
  assert.equal(JSON.stringify([tracking.activity("alice", own.id), tracking.list("alice"),
    portfolio.view("alice", own.id, EPOCH)]), before);
  // A source that fails is not an empty activity.
  for (const broken of [null, { synthetic: false, read: () => [] }, { synthetic: true, read: () => null },
    { synthetic: true, read: () => { throw new Error("offline"); } }]) {
    assert.throws(() => portfolioMarketActivity(portfolio, "alice", own.id, broken as never, options), Error);
  }
});
