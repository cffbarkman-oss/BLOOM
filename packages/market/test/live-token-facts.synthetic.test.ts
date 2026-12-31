import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import fc from "fast-check";
import {
  createVenueRegistry, discoverLive, liveMarketRows, LiveProjectionFeed,
  type Commitment, type LiveNetwork, type LiveObservation, type LiveProject, type LiveReadModel,
} from "@bark/projection";
import { encodeBase58, NATIVE_SOL_MINT } from "@bark/solana";
import { MAX_WATCHLIST_TOKENS, PrivateWatchlistStore } from "../src/index.js";
import { liveTokenFacts, MAX_LIVE_TOKEN_IDS, type LiveTokenFacts, type LiveTokenFactsOptions, type ObservedLiveToken } from "../src/live-token-facts.js";

/*
 * Synthetic and offline. Addresses and signatures are hashes of a label. They pass the real LiveProjectionFeed, which
 * marks its model `synthetic: false`, as a host's devnet feed does.
 */
const slotTime = (slot: number): number => 1_800_000_000 + slot;
const address = (label: string): string => encodeBase58(createHash("sha256").update("address " + label).digest());
const signature = (label: string): string => encodeBase58(createHash("sha512").update("signature " + label).digest());
const MINT = address("mint a"), OTHER = address("mint b");
const venue = (name: string): string => [...createVenueRegistry().values()].find(entry => entry.name === name)!.programId;
const PUMP = venue("pump.fun"), POOL = venue("PumpSwap");
/** Above 2^53, where a JavaScript number is already wrong. */
const BASE = 9_007_199_254_740_993n, QUOTE = 9_007_199_254_740_995n;
const idOf = (mint: string, network: LiveNetwork = "devnet"): string => "solana-" + network + ":" + mint;
const ID = idOf(MINT);

interface Trade {
  readonly tx: string;
  readonly slot: number;
  readonly mint?: string;
  readonly payload?: Record<string, unknown>;
  /** Of the transaction in its block, and of the trade in its transaction. */
  readonly position?: number;
  readonly index?: number;
  /** What each account holds after the transaction, from zero before it. */
  readonly holds?: readonly (readonly [account: string, amount: bigint])[];
}
const event = ({ tx, slot, mint = MINT, payload = {}, position, index = 0 }: Trade, source: LiveObservation["events"][number]["source"]): LiveObservation["events"][number] => ({
  id: signature(tx) + ":" + source + ":trade:" + index, kind: "trade", source, slot, index, blockTime: slotTime(slot), signature: signature(tx), mint,
  ...(position === undefined ? {} : { transactionIndex: position }),
  payload: { price: 0.5, baseSize: BASE, quoteSize: QUOTE, quoteMint: NATIVE_SOL_MINT, quoteDecimals: 9, trader: address("alice"), side: "buy", ...payload },
});
const reply = ({ tx, slot, mint = MINT, holds = [] }: Trade) => ({
  signature: signature(tx), slot, transaction: { message: { accountKeys: holds.map(([account]) => account) }, signatures: [signature(tx)] },
  meta: { err: null, preTokenBalances: [], postTokenBalances: holds.map(([, amount], accountIndex) =>
    ({ accountIndex, mint, uiTokenAmount: { amount: amount.toString(), decimals: 6 } })) },
});
const seen = (commitment: Commitment, ...trades: readonly Trade[]): LiveObservation => ({
  commitment, programId: PUMP, events: trades.map(trade => event(trade, "pumpfun")),
  transactions: trades.filter(trade => trade.holds !== undefined).map(reply),
});
const inPool = (...trades: readonly Trade[]): LiveObservation =>
  ({ commitment: "finalized", programId: POOL, events: trades.map(trade => event(trade, "pumpswap")) });
const newFeed = (options: Partial<ConstructorParameters<typeof LiveProjectionFeed>[0]> = {}) =>
  new LiveProjectionFeed({ network: "devnet", now: () => slotTime(100) * 1000, ...options });
/** The clock stands at the block time of slot 100. The limit is one minute. */
const OPTIONS: LiveTokenFactsOptions = { commitment: "finalized", asOf: slotTime(100), maxAgeSeconds: 60 };

/** The facts of one token that the model must hold. */
function facts(from: LiveProjectionFeed | LiveReadModel, options: Partial<LiveTokenFactsOptions> = {}, id = ID): ObservedLiveToken {
  const [found] = liveTokenFacts(from instanceof LiveProjectionFeed ? from.read() : from, [id], { ...OPTIONS, ...options });
  assert.equal(found?.status, "observed");
  return found as ObservedLiveToken;
}
const statuses = (found: readonly LiveTokenFacts[]) => found.map(token => [token.id, token.status]);
const notObserved = (id: string, commitment: Commitment = "finalized") => ({ id, commitment, status: "not-observed" });

// ---- Finding tokens ----

test("a token outside the first 200 gets its facts", () => {
  const live = newFeed();
  // The saved token has the oldest trade of all 251.
  live.observe(seen("finalized", { tx: "saved", slot: 60, holds: [[address("alice"), 5n]] },
    ...Array.from({ length: 250 }, (_, index) => ({ tx: "busy " + index, slot: 70 + index % 30, mint: address("busy " + index) }))));
  const model = live.read();
  assert.equal(model.projects.size, 251);
  const page = discoverLive(model, { commitment: "finalized", limit: 1_000 });
  assert.equal(page.items.length, 200, "a page never holds more");
  assert.ok(!page.items.some(row => row.id === ID), "the first page lacks the saved token");

  const age = { observedAt: slotTime(60), asOf: slotTime(100), ageSeconds: 40, limitSeconds: 60, freshness: "fresh" };
  assert.deepEqual(liveTokenFacts(model, [ID], OPTIONS), [{
    id: ID, commitment: "finalized", status: "observed", network: "devnet",
    lastTrade: {
      id: signature("saved") + ":pumpfun:trade:0", commitment: "finalized", programId: PUMP, slot: 60, blockTime: slotTime(60),
      baseSize: BASE, quoteSize: QUOTE, quoteMint: NATIVE_SOL_MINT, quoteDecimals: 9, price: 0.5, side: "buy", layout: null,
      age, mayNotBeLast: false,
    },
    stage: "curve-trading", accountsSeen: { atLeast: 1, slot: 60, age }, decimals: 6,
  }]);
});

test("a full watchlist fits in one lookup and keeps its order", () => {
  assert.equal(MAX_LIVE_TOKEN_IDS, MAX_WATCHLIST_TOKENS);
  const mints = Array.from({ length: MAX_WATCHLIST_TOKENS }, (_, index) => address("full " + index));
  const lists = PrivateWatchlistStore.memory(() => new Date(slotTime(100) * 1000).toISOString()).forAccount({ id: "synthetic-user", mode: "demo" });
  for (const mint of mints) lists.add("list", idOf(mint));
  const live = newFeed();
  // Only every second token was seen.
  live.observe(seen("finalized", ...mints.flatMap((mint, index) => index % 2 === 0 ? [{ tx: "full " + index, slot: 90, mint }] : [])));
  const known = new Set(mints.filter((_, index) => index % 2 === 0).map(mint => idOf(mint)));
  const { projectIds } = lists.get("list")!;
  assert.equal(projectIds.length, 50);
  assert.deepEqual(statuses(liveTokenFacts(live.read(), projectIds, OPTIONS)),
    projectIds.map(id => [id, known.has(id) ? "observed" : "not-observed"]));
});

test("an unseen token is not-observed, and no id is dropped", () => {
  const live = newFeed();
  live.observe(seen("finalized", { tx: "1", slot: 90 }));
  live.observe(seen("confirmed", { tx: "2", slot: 95, mint: OTHER }));
  // Unknown tokens, other networks, text that names no token, object member names, and one id twice.
  const unseen = [idOf(address("never traded")), idOf(MINT, "localnet"), "solana-mainnet:" + MINT, MINT, "alpha", "__proto__", "constructor", "", ID + " "];
  const ids = [unseen[0]!, ID, ...unseen.slice(1), ID, unseen[0]!];
  const found = liveTokenFacts(live.read(), ids, OPTIONS);
  assert.deepEqual(found.map(token => token.id), ids);
  assert.deepEqual(found.filter(token => token.id !== ID), [...unseen, unseen[0]!].map(id => notObserved(id)), "without any value");
  assert.deepEqual([found[1]!.status, found.at(-2)], ["observed", found[1]]);

  // A finalized answer lacks a token that only a confirmed transaction has shown.
  assert.deepEqual(liveTokenFacts(live.read(), [idOf(OTHER)], OPTIONS), [notObserved(idOf(OTHER))]);
  assert.equal(facts(live, { commitment: "confirmed" }, idOf(OTHER)).lastTrade?.commitment, "confirmed");
  live.rollback({ slot: 94 });
  assert.deepEqual(liveTokenFacts(live.read(), [idOf(OTHER)], { ...OPTIONS, commitment: "confirmed" }), [notObserved(idOf(OTHER), "confirmed")]);
  assert.deepEqual(liveTokenFacts(newFeed().read(), [ID], OPTIONS), [notObserved(ID)], "also in a model without any token");
  assert.deepEqual(liveTokenFacts(live.read(), [], OPTIONS), []);
});

test("a token that the feed let go does not come back as current", () => {
  const live = newFeed({ limits: { maxTokens: 2 } });
  live.observe(seen("finalized", { tx: "1", slot: 80 }));
  assert.equal(facts(live).lastTrade?.slot, 80);
  live.observe(seen("finalized", { tx: "2", slot: 81, mint: OTHER }, { tx: "3", slot: 82, mint: address("mint c") }));
  assert.deepEqual(liveTokenFacts(live.read(), [ID], OPTIONS), [notObserved(ID)]);
  live.observe(seen("finalized", { tx: "1", slot: 80 }));
  assert.deepEqual(liveTokenFacts(live.read(), [ID], OPTIONS), [notObserved(ID)], "a late copy of its old trade changes nothing");
});

test("without a model every token is unavailable, which is not the same as unseen", () => {
  assert.deepEqual(liveTokenFacts(null, [ID, idOf(OTHER), ID], OPTIONS),
    [ID, idOf(OTHER), ID].map(id => ({ id, commitment: "finalized", status: "unavailable" })));
});

test("only the chosen tokens are read, and none of the others", () => {
  const live = newFeed();
  live.observe(seen("finalized", { tx: "1", slot: 90 }, { tx: "2", slot: 90, mint: OTHER }));
  const model = live.read(), asked: string[] = [];
  class OnlyGet extends Map<string, LiveProject> {
    override get(id: string) { asked.push(id); return super.get(id); }
    override values(): never { throw new Error("walked all tokens"); }
    override entries(): never { throw new Error("walked all tokens"); }
    override keys(): never { throw new Error("walked all tokens"); }
    override forEach(): never { throw new Error("walked all tokens"); }
    override [Symbol.iterator](): never { throw new Error("walked all tokens"); }
  }
  const projects = new OnlyGet();
  for (const [id, project] of model.projects) projects.set(id, project);
  assert.equal(facts({ ...model, projects }).id, ID);
  assert.deepEqual(asked, [ID]);
});

// ---- Age ----

test("a stale trade keeps its value and is labelled stale", () => {
  const live = newFeed();
  live.observe(seen("finalized", { tx: "1", slot: 40, holds: [[address("alice"), 5n], [address("bob"), 6n]] }));
  const at = (asOf: number) => facts(live, { asOf });
  const fresh = at(slotTime(100)), stale = at(slotTime(101));
  assert.deepEqual([fresh.lastTrade?.age.freshness, fresh.lastTrade?.age.ageSeconds, fresh.stage], ["fresh", 60, "curve-trading"], "the limit itself is not over it");
  assert.deepEqual([stale.lastTrade?.age.freshness, stale.lastTrade?.age.ageSeconds], ["stale", 61]);
  // Only the age differs. Price, amounts, side and time stay as they were.
  assert.deepEqual({ ...stale.lastTrade, age: null }, { ...fresh.lastTrade, age: null });
  assert.deepEqual([stale.lastTrade?.price, stale.lastTrade?.baseSize, stale.lastTrade?.quoteSize], [0.5, BASE, QUOTE]);
  // The token may have left its curve since, so an old trade supports no current stage.
  assert.equal(stale.stage, null);
  assert.deepEqual([stale.accountsSeen?.atLeast, stale.accountsSeen?.age.freshness], [2, "stale"]);
});

test("an old trade that arrives now is stale, and it does not replace a newer one", () => {
  // The process first sees it now, for example after a restart. Its block time counts.
  const live = newFeed({ now: () => slotTime(500) * 1000 });
  live.observe(seen("finalized", { tx: "old", slot: 100, payload: { price: 1 } }));
  assert.equal(facts(live, { asOf: slotTime(500) }).lastTrade?.age.freshness, "stale");
  live.observe(seen("finalized", { tx: "new", slot: 490, payload: { price: 2 } }));
  live.observe(seen("finalized", { tx: "late", slot: 300, payload: { price: 3 } }));
  const { lastTrade } = facts(live, { asOf: slotTime(500) });
  assert.deepEqual([lastTrade?.slot, lastTrade?.price, lastTrade?.age.freshness], [490, 2, "fresh"]);
});

test("a block time slightly ahead of the clock is fresh, and further ahead its age is unknown", () => {
  const live = newFeed();
  live.observe(seen("finalized", { tx: "1", slot: 100 }));
  const at = (seconds: number) => {
    const { lastTrade, stage } = facts(live, { asOf: slotTime(100) - seconds });
    return [lastTrade?.age.freshness, lastTrade?.age.ageSeconds, lastTrade?.age.asOf, lastTrade?.price, stage];
  };
  assert.deepEqual(at(5), ["fresh", 0, slotTime(95), 0.5, "curve-trading"]);
  assert.deepEqual(at(6), ["unknown", null, slotTime(94), 0.5, null]);
});

// ---- Accounts ----

test("accounts seen read as at least", () => {
  const [alice, bob, carol] = ["alice", "bob", "carol"].map(address) as [string, string, string];
  const live = newFeed();
  live.observe(seen("finalized", { tx: "1", slot: 90, holds: [[alice, 5n], [bob, 6n], [carol, 0n]] }));
  const { accountsSeen } = facts(live);
  assert.deepEqual(Object.keys(accountsSeen!), ["atLeast", "slot", "age"], "nothing in it could pass for a total");
  assert.deepEqual([accountsSeen?.atLeast, accountsSeen?.slot], [2, 90], "an account that was emptied does not count");

  // Two changes of one slot whose order nobody can prove. What that account holds is not known, so it does not count either.
  live.observe(seen("finalized", { tx: "2", slot: 91, holds: [[bob, 7n]] }, { tx: "3", slot: 91, holds: [[bob, 9n]] }));
  const holders = live.read().projects.get(ID)!.finalized.holderSnapshot;
  assert.equal(holders.status === "observed" && holders.value.unsettledAccounts.length, 1);
  assert.deepEqual([facts(live).accountsSeen?.atLeast, facts(live).accountsSeen?.slot], [1, 91]);
});

test("accounts nobody read are unknown and not zero", () => {
  const live = newFeed();
  live.observe(seen("finalized", { tx: "1", slot: 90 }));
  assert.deepEqual([facts(live).accountsSeen, facts(live).decimals], [null, null]);

  // Balances stay at their own slot. A later trade without balances does not make them newer.
  live.observe(seen("finalized", { tx: "2", slot: 30, holds: [[address("alice"), 5n]] }));
  const { lastTrade, accountsSeen } = facts(live);
  assert.deepEqual([lastTrade?.slot, lastTrade?.age.freshness], [90, "fresh"]);
  assert.deepEqual([accountsSeen?.atLeast, accountsSeen?.slot, accountsSeen?.age.freshness, accountsSeen?.age.ageSeconds], [1, 30, "stale", 70]);
});

// ---- Incomplete data ----

test("a trade that could not be read is not passed over in silence", () => {
  const live = newFeed();
  const unreadable = { baseSize: "many" };
  live.observe(seen("finalized", { tx: "1", slot: 80, payload: unreadable, holds: [[address("alice"), 5n]] }));
  const none = facts(live);
  assert.deepEqual([none.lastTrade, none.stage], [null, null], "the token was seen, but no trade can be shown");
  assert.deepEqual([none.accountsSeen?.atLeast, none.accountsSeen?.age.freshness], [1, "unknown"], "no trade gives the time of that slot");

  live.observe(seen("finalized", { tx: "2", slot: 81 }));
  assert.deepEqual([facts(live).lastTrade?.mayNotBeLast, facts(live).stage], [false, "curve-trading"], "an older one does not matter");
  // In the same slot, nothing says which one came last.
  for (const slot of [81, 85]) {
    const other = newFeed();
    other.observe(seen("finalized", { tx: "2", slot: 81 }, { tx: "3", slot, payload: unreadable }));
    const { lastTrade, stage } = facts(other);
    assert.deepEqual([lastTrade?.slot, lastTrade?.price, lastTrade?.age.freshness, lastTrade?.mayNotBeLast, stage], [81, 0.5, "fresh", true, null]);
  }
});

test("a gap in the feed after the last trade is said", () => {
  const withGaps = (...gaps: readonly (readonly [number, number])[]) => {
    const live = newFeed();
    live.observe({ ...seen("finalized", { tx: "1", slot: 90 }), gaps: gaps.map(([from, to]) => ({ range: { from, to } })) });
    const { lastTrade, stage } = facts(live);
    return [lastTrade?.mayNotBeLast, stage];
  };
  assert.deepEqual(withGaps([70, 89]), [false, "curve-trading"]);
  for (const gaps of [[[70, 90]], [[95, 96]], [[95, 96], [70, 75]]] as [number, number][][])
    assert.deepEqual(withGaps(...gaps), [true, null]);

  // A model without any coverage cannot rule out a gap.
  const live = newFeed();
  live.observe(seen("finalized", { tx: "1", slot: 90 }));
  assert.equal(facts({ ...live.read(), streamCoverage: [] }).lastTrade?.mayNotBeLast, true);
  const unsorted = live.read().streamCoverage.map(stream => ({ ...stream, gaps: [{ from: 95, to: 96 }, { from: 70, to: 75 }] }));
  assert.equal(facts({ ...live.read(), streamCoverage: unsorted }).lastTrade?.mayNotBeLast, true, "the newest gap counts, wherever it stands");
  const confirmedOnly = live.read().streamCoverage.filter(stream => stream.commitment === "confirmed");
  assert.equal(facts({ ...live.read(), streamCoverage: confirmedOnly }).lastTrade?.mayNotBeLast, true);
});

test("what a trade did not say is null and never zero", () => {
  const live = newFeed();
  live.observe(seen("finalized", { tx: "1", slot: 90, payload: { price: null, quoteSize: undefined, quoteMint: undefined, quoteDecimals: undefined,
    side: undefined, trader: undefined, layout: "extended-unknown" } }));
  const { lastTrade } = facts(live);
  assert.deepEqual([lastTrade?.price, lastTrade?.quoteSize, lastTrade?.quoteMint, lastTrade?.quoteDecimals, lastTrade?.side], [null, null, null, null, null]);
  assert.deepEqual([lastTrade?.baseSize, lastTrade?.layout], [BASE, "extended-unknown"]);
  live.observe(seen("finalized", { tx: "2", slot: 91, payload: { quoteSize: 0n } }));
  assert.equal(facts(live).lastTrade?.quoteSize, 0n, "a zero that was read stays a zero");
});

test("a pool trade gives no stage, whatever came before", () => {
  const live = newFeed();
  live.observe(seen("finalized", { tx: "1", slot: 90 }));
  live.observe(inPool({ tx: "2", slot: 91 }));
  const { lastTrade, stage } = facts(live);
  assert.deepEqual([lastTrade?.programId, lastTrade?.slot, stage], [POOL, 91, null], "it proves no graduation");
});

test("trades of one slot are ordered only where something proves it", () => {
  const read = (...trades: readonly Trade[]) => {
    const live = newFeed();
    live.observe(seen("finalized", ...trades));
    const { lastTrade, stage } = facts(live);
    return [lastTrade?.price, lastTrade?.mayNotBeLast, stage];
  };
  const [first, second] = [{ tx: "x", slot: 90, payload: { price: 1 } }, { tx: "y", slot: 90, payload: { price: 2 } }] as const;
  // Both are on the curve, so the stage does not depend on which one was last.
  assert.deepEqual(read(first, second).slice(1), [true, "curve-trading"]);
  assert.deepEqual(read({ ...first, position: 7 }, second).slice(1), [true, "curve-trading"], "one known position is not enough");
  assert.deepEqual(read({ ...first, position: 7 }, { ...second, position: 7 }).slice(1), [true, "curve-trading"], "two transactions share no position");
  assert.deepEqual(read({ ...first, position: 7 }, { ...second, position: 3 }), [1, false, "curve-trading"]);
  assert.deepEqual(read({ ...first, position: 3 }, { ...second, position: 7 }), [2, false, "curve-trading"]);
  assert.deepEqual(read(first, { ...second, tx: first.tx, index: 1 }), [2, false, "curve-trading"], "one transaction has an order of its own");
  assert.deepEqual(read(first, { ...second, slot: 91 }), [2, false, "curve-trading"]);

  // One trade on the curve and one in a pool: the last one decides the stage, but nobody knows which one that is.
  const orders = new Set<string | undefined>();
  for (let run = 0; run < 12; run++) {
    const live = newFeed();
    live.observe(seen("finalized", { tx: "curve " + run, slot: 90 }));
    live.observe(inPool({ tx: "pool " + run, slot: 90 }));
    const { lastTrade, stage } = facts(live);
    orders.add(lastTrade?.programId);
    assert.deepEqual([lastTrade?.mayNotBeLast, stage], [true, null]);
  }
  assert.deepEqual([...orders].sort(), [PUMP, POOL].sort(), "the model put each of them last at times");
});

test("trades of one transaction on two venues have no proven order", () => {
  // Each decoder counts its own trades from zero. With two curve trades, the second one stands last.
  for (const position of [undefined, 7]) for (const curveTrades of [1, 2, 3]) for (const poolTrades of [1, 2, 3]) {
    const trades = (count: number): Trade[] => Array.from({ length: count }, (_, index) => ({ tx: "both", slot: 90, index, ...(position === undefined ? {} : { position }) }));
    const live = newFeed();
    live.observe(seen("finalized", ...trades(curveTrades)));
    live.observe(inPool(...trades(poolTrades)));
    const { lastTrade, stage } = facts(live), label = [position, curveTrades, poolTrades].join(" ");
    assert.deepEqual([lastTrade?.age.freshness, lastTrade?.mayNotBeLast, stage], ["fresh", true, null], label);
    if (curveTrades > poolTrades) assert.equal(lastTrade?.programId, PUMP, "a curve trade stands last: " + label);

    // A later trade on the curve settles it.
    live.observe(seen("finalized", { tx: "after", slot: 91 }));
    assert.deepEqual([facts(live).lastTrade?.mayNotBeLast, facts(live).stage], [false, "curve-trading"], label);
  }

  // One source name can stand for two programs, here a curve and a pool.
  const raydium = newFeed(), both = { tx: "both", slot: 90 };
  raydium.observe({ commitment: "finalized", programId: venue("Raydium LaunchLab"), events: [event({ ...both, index: 1 }, "raydium")] });
  raydium.observe({ commitment: "finalized", programId: venue("Raydium CPMM"), events: [event(both, "raydium")] });
  assert.equal(facts(raydium).lastTrade?.programId, venue("Raydium LaunchLab"));
  assert.deepEqual([facts(raydium).lastTrade?.mayNotBeLast, facts(raydium).stage], [true, null]);

  // Two decoders may read one program. Both trades are then on its curve, so only their order is open.
  const live = newFeed();
  live.observe({ commitment: "finalized", programId: venue("Meteora DBC"), events: [event(both, "meteora"), event({ ...both, index: 1 }, "meteora"), event(both, "bags")] });
  assert.deepEqual([facts(live).lastTrade?.mayNotBeLast, facts(live).stage], [true, "curve-trading"]);
});

// ---- Commitment ----

test("each trade keeps its own commitment, and a finalized answer has no confirmed fact", () => {
  const live = newFeed();
  live.observe(seen("finalized", { tx: "1", slot: 90, holds: [[address("alice"), 5n]] }));
  assert.equal(facts(live, { commitment: "confirmed" }).lastTrade?.commitment, "finalized", "a confirmed answer does not make it weaker");
  live.observe(seen("confirmed", { tx: "2", slot: 95, payload: { price: 2 }, holds: [[address("bob"), 5n]] }));
  const read = (commitment: Commitment) => {
    const { lastTrade, accountsSeen } = facts(live, { commitment });
    return [lastTrade?.commitment, lastTrade?.price, accountsSeen?.atLeast];
  };
  assert.deepEqual([read("confirmed"), read("finalized")], [["confirmed", 2, 2], ["finalized", 0.5, 1]]);
  live.rollback({ slot: 94 });
  assert.deepEqual([read("confirmed"), read("finalized")], [["finalized", 0.5, 1], ["finalized", 0.5, 1]]);
});

// ---- Refused input ----

test("a model with facts of another token, network or commitment is refused whole", () => {
  const live = newFeed();
  live.observe(seen("finalized", { tx: "1", slot: 90, holds: [[address("alice"), 5n]] }, { tx: "2", slot: 90, mint: OTHER }));
  type Loose = Record<string, any>;
  const changed = (change: (project: Loose) => void, freeze = true): LiveReadModel => {
    const model = live.read(), project: Loose = structuredClone(model.projects.get(ID)!);
    change(project);
    return { ...model, projects: new Map([[ID, (freeze ? Object.freeze(project) : project) as LiveProject]]) };
  };
  assert.equal(facts(changed(() => {})).lastTrade?.slot, 90);
  const other = live.read().projects.get(idOf(OTHER))!;
  for (const change of [
    project => { project.synthetic = true; },
    project => { project.id = idOf(OTHER); },
    project => { project.network = "localnet"; },
    project => { project.finalized = other.finalized; },
    project => { project.finalized.tokenId.value.chain = "solana-localnet"; },
    ...["tokenId", "stage", "tradeHistory", "holderSnapshot"].map(name => (project: Loose) => { project.finalized[name].commitment = "confirmed"; }),
    project => { project.finalized.tradeHistory.value[0].commitment = "confirmed"; },
    ...["quoteSize", "price", "side"].map(name => (project: Loose) => { project.finalized.tradeHistory.value[0].value[name].commitment = "confirmed"; }),
    project => { project.finalized.tokenId.commitment = "processed"; },
  ] as ((project: Loose) => void)[]) assert.throws(() => liveTokenFacts(changed(change), [ID], OPTIONS), /Inconsistent live read model/, change.toString());
  assert.throws(() => liveTokenFacts(changed(() => {}, false), [ID], OPTIONS), /Inconsistent live read model/, "it could still change");

  for (const change of [{ synthetic: true }, { synthetic: undefined }, { network: "mainnet", chain: "solana-mainnet" }, { network: "mainnet-beta" },
    { network: "localnet" }, { chain: "solana-localnet" }])
    assert.throws(() => liveTokenFacts({ ...live.read(), ...change } as LiveReadModel, [ID], OPTIONS), /live devnet or localnet model/, JSON.stringify(change));
  const local = newFeed({ network: "localnet" });
  local.observe(seen("finalized", { tx: "1", slot: 90 }));
  assert.equal(facts(local, {}, idOf(MINT, "localnet")).network, "localnet");
});

test("unusable ids and options are refused, even if nothing would be found anyway", () => {
  const model = newFeed().read();
  const ids = Array.from({ length: 51 }, (_, index) => "id " + index);
  assert.equal(liveTokenFacts(model, ids.slice(1), OPTIONS).length, 50);
  for (const from of [model, null]) {
    assert.throws(() => liveTokenFacts(from, ids, OPTIONS), { name: "RangeError" }, "never cut off");
    for (const list of [undefined, null, ID, { length: 1, 0: ID }, new Set([ID])])
      assert.throws(() => liveTokenFacts(from, list as never, OPTIONS), { name: "RangeError" });
    for (const list of [[undefined], [ID, 7], [null], [{ toString: () => ID }], new Array(3)])
      assert.throws(() => liveTokenFacts(from, list as never, OPTIONS), { name: "TypeError" });
    for (const change of [{ commitment: "processed" }, { commitment: undefined }, { asOf: NaN }, { asOf: -1 }, { asOf: undefined }, { asOf: Infinity },
      { maxAgeSeconds: -1 }, { maxAgeSeconds: undefined }, { maxAgeSeconds: Infinity }])
      assert.throws(() => liveTokenFacts(from, [ID], { ...OPTIONS, ...change } as LiveTokenFactsOptions), { name: "TypeError" }, Object.keys(change)[0]);
  }
});

test("each option and id is read once", () => {
  const live = newFeed();
  live.observe(seen("finalized", { tx: "1", slot: 90 }));
  const reads: Record<string, number> = {};
  const counted = <T extends object>(target: T): T => new Proxy(target, { get(from, key) {
    reads[String(key)] = (reads[String(key)] ?? 0) + 1;
    // A second read would get something else.
    return reads[String(key)] === 1 ? Reflect.get(from, key) as unknown : undefined;
  } });
  const [found] = liveTokenFacts(counted(live.read()), counted([ID]), counted({ ...OPTIONS }));
  assert.deepEqual(found, facts(live));
  assert.deepEqual(reads, { commitment: 1, asOf: 1, maxAgeSeconds: 1, length: 1, 0: 1, synthetic: 1, network: 1, chain: 1, projects: 1, streamCoverage: 1 });
});

// ---- Against the marketplace rows ----

test("the lookup agrees with the marketplace rows of the same model, in any order of events", () => {
  const mints = ["a", "b", "c"].map(label => address("order " + label));
  const step = fc.record({ kind: fc.constantFrom("trade", "trade", "trade", "rollback", "final"), tx: fc.integer({ min: 0, max: 8 }),
    slot: fc.integer({ min: 90, max: 112 }), commitment: fc.constantFrom<Commitment>("confirmed", "finalized") });
  let compared = 0;
  fc.assert(fc.property(fc.array(step, { minLength: 1, maxLength: 14 }), steps => {
    const live = newFeed();
    for (const { kind, tx, slot, commitment } of steps) {
      if (kind === "trade") live.observe(seen(commitment, { tx: "order " + tx, slot, mint: mints[tx % 3], payload: { baseSize: BigInt(tx + 1) } }));
      else if (kind === "rollback") live.rollback({ slot });
      else live.finalizedThrough(slot);
      const model = live.read(), rows = liveMarketRows(model).discovery;
      for (const view of ["confirmed", "finalized"] as const) {
        const found = liveTokenFacts(model, mints.map(mint => idOf(mint)), { ...OPTIONS, commitment: view });
        for (const token of found) {
          const row = rows[view].find(entry => entry.id === token.id);
          assert.equal(token.status, row === undefined ? "not-observed" : "observed");
          if (row === undefined || token.status !== "observed") continue;
          const history = row.facts.tradeHistory;
          const last = history.status === "observed" ? history.value.at(-1) : undefined;
          assert.deepEqual([token.lastTrade?.id, token.lastTrade?.slot, token.lastTrade?.baseSize], [last?.value.id, last?.slot, last?.value.baseSize]);
          compared++;
        }
      }
    }
  }), { numRuns: 60, seed: 6803 });
  assert.ok(compared > 300, "the runs did find tokens");
});
