/**
 * The seam between the multi-market feed of @bark/indexer and the live read model: gaps, balances and venues.
 *
 * Synthetic only. A fake node answers the ports, addresses and signatures are hashes of a label, and the timers are
 * virtual, so nothing sleeps. The feed, the merge and the indexer are the real ones. This package does not depend on
 * @bark/indexer, so its build is loaded by path, with the types that these tests need.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import fc from "fast-check";
import { encodeBase58, NATIVE_SOL_MINT } from "@bark/solana";
import type { EventEnvelope, SlotRange } from "@bark/stream";
import {
  createProgramRegistry, LiveProjectionFeed, parseProgramRegistry,
  type LiveGap, type LiveHolderFact, type LiveMarketBatch, type LiveMarketPart, type LiveProjectTrack, type LiveProjectionOptions, type Observation,
} from "../src/index.js";
import { blockTime, LAUNCHLAB, PUMP, PUMP_SWAP } from "./fixtures/replay.synthetic.js";

type Source = "pumpfun" | "pumpswap";
type Order = "slots" | "markets";
interface Trade { readonly mint: string; readonly price: number; readonly baseSize: bigint; readonly quoteSize: bigint; readonly quoteMint: string; readonly trader: string }
type Decode = (transaction: Reply) => Trade[] | null;
interface Held { readonly events: EventEnvelope[]; readonly slots: SlotRange | null; readonly splitsSlot: boolean; readonly gaps: readonly LiveGap[]; readonly incomplete: { transactions: number } }
interface Step { readonly events: EventEnvelope[]; readonly through: number; readonly told: readonly { readonly market: string; readonly batch: Held }[] }
interface IndexerBuild {
  indexTransactions(transactions: readonly Reply[], options: { source: Source; decode: Decode; network: "devnet"; onDecodeFailure?: () => void }):
  Pick<Held, "events" | "incomplete">;
  createEventMerge(options: { maxDelivered: number; order: Order }): {
    follow(market: string): void; hold(market: string, batch: Held): void; cover(market: string, through: number): boolean;
    next(): Step | null; settle(): readonly string[];
  };
  startMultiMarketFeed(options: Record<string, unknown>): {
    status(): { readonly bufferedEvents: number; readonly markets: readonly { readonly feed: { readonly phase: string } }[] };
    stop(): Promise<unknown>;
  };
}
const { createEventMerge, indexTransactions, startMultiMarketFeed } =
  await import(new URL("../../../indexer/dist/src/index.js", import.meta.url).href) as IndexerBuild;

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const NOW = 1_900_000_000_000;
const ORDERS: readonly Order[] = ["slots", "markets"];
const PROGRAMS = { pumpfun: PUMP, pumpswap: PUMP_SWAP } as const;
const signature = (label: string | number): string => encodeBase58(createHash("sha512").update("signature " + label).digest());
const address = (label: string | number): string => encodeBase58(createHash("sha256").update("address " + label).digest());

/** One trade: the buyer's account goes from `before` to `after`. */
interface Sale { readonly source: Source; readonly mint: string; readonly buyer: string; readonly before?: bigint; readonly after: bigint }
interface Spec {
  readonly tx: string | number;
  readonly slot: number;
  /** The addresses of the markets that list it. */
  readonly at: readonly string[];
  readonly sales?: readonly Sale[];
  /** The node returns it without its logs. */
  readonly bare?: boolean;
}
type Reply = ReturnType<typeof reply>;

/** A `getTransaction` reply: a trade is a log line, and the buyer's token account is in the balance lists. */
function reply({ tx, slot, at, sales = [], bare = false }: Spec) {
  const accountKeys = [...at, ...sales.map(sale => sale.buyer)];
  const balances = (amount: (sale: Sale) => bigint) => sales.flatMap(sale => amount(sale) === 0n ? []
    : [{ accountIndex: accountKeys.indexOf(sale.buyer), mint: sale.mint, uiTokenAmount: { amount: amount(sale).toString(), decimals: 6 } }]);
  return { signature: signature(tx), slot, blockTime: blockTime(slot), transaction: { message: { accountKeys } },
    meta: { err: null, logMessages: bare ? null : sales.map(({ source, mint, buyer, before = 0n, after }) => ["trade", source, mint, buyer, after - before].join(" ")),
      preTokenBalances: balances(sale => sale.before ?? 0n), postTokenBalances: balances(sale => sale.after) } };
}
/** Each decoder reads only the trades of its own program, like the real ones. */
const decoderOf = (source: Source): Decode => ({ meta }) => (meta.logMessages ?? []).flatMap(line => {
  const [, from, mint, trader, size] = line.split(" ");
  return from === source ? [{ mint: mint!, price: 0.5, baseSize: BigInt(size!), quoteSize: 5n, quoteMint: NATIVE_SOL_MINT, trader: trader! }] : [];
});

const feed = (options: Partial<LiveProjectionOptions> = {}) => new LiveProjectionFeed({ network: "devnet", now: () => NOW, ...options });
const connected = (live: LiveProjectionFeed) => live.connectMarkets({
  pumpfun: { programId: PUMP, decode: decoderOf("pumpfun") }, pumpswap: { programId: PUMP_SWAP, decode: decoderOf("pumpswap") } });
type Port = ReturnType<typeof connected>;

function track(live: LiveProjectionFeed, mint: string): LiveProjectTrack {
  const project = live.read().projects.get("solana-devnet:" + mint);
  assert.ok(project, "the token must be in the read model");
  return project.finalized;
}
function value<T>(observation: Observation<T>): T {
  assert.equal(observation.status, "observed");
  return (observation as { value: T }).value;
}
const holdersOf = (live: LiveProjectionFeed, mint: string): LiveHolderFact => value(track(live, mint).holderSnapshot);
const amountsOf = (live: LiveProjectionFeed, mint: string) => Object.fromEntries(holdersOf(live, mint).accounts.map(row => [row.address, row.amount]));
const tradesOf = (live: LiveProjectionFeed, mint: string) => value(track(live, mint).tradeHistory).map(item => item.value.signature);
/** Everything a reader sees, and what was counted on the way. */
const seen = (live: LiveProjectionFeed) => [live.read(), live.status()];
function gapsOf(live: LiveProjectionFeed) {
  const [confirmed, finalized] = live.read().streamCoverage;
  assert.deepEqual([confirmed!.coverage, finalized!.coverage], ["partial", "partial"], "a live model is never complete");
  assert.deepEqual(confirmed!.gaps, finalized!.gaps);
  return { gaps: finalized!.gaps, missing: finalized!.missingTransactions };
}

/** What `indexTransactions` and the feed make of one market's reads. The port decodes them, as in the feed. */
function heldBatch(port: Port, source: Source, specs: readonly Spec[], more: Partial<Held> = {}): Held {
  const { events, incomplete } = indexTransactions(specs.map(reply), { source, decode: port.indexers[source].decode, network: "devnet" });
  const slots = specs.length === 0 ? null : { from: specs[0]!.slot, to: specs[specs.length - 1]!.slot };
  const holes = specs.filter(spec => spec.bare).map(spec => ({ signature: signature(spec.tx), slot: spec.slot }));
  return { events, incomplete, slots, splitsSlot: false, gaps: holes.length === 0 ? [] : [{ range: slots!, holes }], ...more };
}
const partOf = (market: string, source: Source, { slots, splitsSlot, gaps, incomplete }: Held): LiveMarketPart =>
  ({ address: market, source, slots, splitsSlot, gaps, incomplete });
/** The batch of one market in market order. */
const only = (market: string, source: Source, held: Held): LiveMarketBatch => ({ events: held.events, through: null, markets: [partOf(market, source, held)] });

const settle = () => new Promise<void>(resolve => void setImmediate(resolve));
/** Runs the real feed over a chain until all markets are live and nothing waits any more. `lost` transactions are never returned. */
async function runFeed(order: Order, markets: readonly { readonly address: string; readonly source: Source }[], chain: readonly Spec[],
  { indexers, commit }: { readonly indexers: unknown; readonly commit: (batch: LiveMarketBatch) => void }, lost: readonly Spec["tx"][] = []): Promise<LiveMarketBatch[]> {
  const timers = new Map<number, { readonly at: number; readonly run: () => void }>();
  let id = 0, now = 0;
  const batches: LiveMarketBatch[] = [], failures: unknown[] = [];
  const running = startMultiMarketFeed({
    cluster: "devnet", order, indexers,
    endpoints: [{ id: "node-a", subscriptions: { subscribeLogs: async () => ({ close: () => {} }) }, rpc: {
      getGenesisHash: async () => DEVNET,
      getSlot: async () => Math.max(...chain.map(spec => spec.slot)) + 20,
      getSignaturesForAddress: async ({ address: market, limit, before }: { address: string; limit: number; before?: string }) => {
        const rows = chain.filter(spec => spec.at.includes(market)).map(({ tx, slot }) => ({ signature: signature(tx), slot, err: null })).reverse();
        const from = before === undefined ? 0 : rows.findIndex(row => row.signature === before) + 1;
        return rows.slice(from, from + limit);
      },
      getTransaction: async (wanted: string) => {
        const spec = chain.find(({ tx }) => signature(tx) === wanted)!;
        return lost.includes(spec.tx) ? null : reply(spec);
      },
    } }],
    markets: markets.map(market => {
      let text: string | null = null;
      return { ...market, checkpoint: { read: () => text, write: (next: string) => { text = next; } } };
    }),
    commit: (batch: LiveMarketBatch) => { batches.push(batch); commit(batch); },
    onFailure: (failure: unknown) => { failures.push(failure); }, marketLimits: { maxBatch: 3 },
    timers: { set: (run: () => void, ms: number) => { timers.set((id += 1), { at: now + ms, run }); return id; }, clear: (timer: number) => { timers.delete(timer); } },
  });
  const isDone = () => running.status().bufferedEvents === 0 && running.status().markets.every(market => market.feed.phase === "live");
  for (let turn = 0; !isDone(); turn += 1) {
    await settle();
    const [next] = [...timers].sort(([, a], [, b]) => a.at - b.at);
    assert.ok(turn < 5_000 && (next !== undefined || isDone()), "the feed must get through the chain");
    if (next === undefined) continue;
    timers.delete(next[0]);
    now = next[1].at;
    next[1].run();
  }
  await running.stop();
  assert.deepEqual(failures, []);
  return batches;
}

const [CURVE, CURVE_B, POOL] = [address("curve"), address("curve b"), address("pool")];
const [MINT, MINT_B, MINT_C] = [address("mint"), address("mint b"), address("mint c")];
const buy = (tx: Spec["tx"], slot: number, at: string | readonly string[] = CURVE, mint = MINT, source: Source = "pumpfun", more: Partial<Spec> = {}): Spec =>
  ({ tx, slot, at: typeof at === "string" ? [at] : at, sales: [{ source, mint, buyer: address("buyer " + tx), after: BigInt(slot) }], ...more });
/** The holders after the given purchases, each of a new buyer. */
const bought = (...specs: readonly Spec[]) => Object.fromEntries(specs.map(spec => [address("buyer " + spec.tx), BigInt(spec.slot)]));

test("one gap in the batch gives one gap in the model, in either order of the feed", async () => {
  for (const order of ORDERS) {
    const live = feed();
    const chain = [buy(1, 10), buy(2, 12, POOL, MINT_B, "pumpswap"), buy("lost", 14), buy(3, 16), buy(4, 18, POOL, MINT_B, "pumpswap")];
    const batches = await runFeed(order, [{ address: CURVE, source: "pumpfun" }, { address: POOL, source: "pumpswap" }], chain, connected(live), ["lost"]);
    const reported = batches.flatMap(batch => batch.markets.flatMap(market => market.gaps));
    assert.deepEqual(reported.map(gap => gap.holes), [[{ slot: 14, signature: signature("lost") }]], "the feed has reported one gap");
    assert.deepEqual(gapsOf(live), { gaps: [{ from: 14, to: 14 }], missing: 1 }, order);
    assert.deepEqual([...tradesOf(live, MINT), ...tradesOf(live, MINT_B)].sort(), [1, 2, 3, 4].map(signature).sort());
  }

  // A gap without names keeps its slots, also next to one with a name and in a batch without events.
  for (const through of [null, 40]) {
    const live = feed(), port = connected(live);
    const part = (market: string, source: Source, gaps: readonly LiveGap[]): LiveMarketPart => ({ address: market, source, slots: null, splitsSlot: false, gaps, incomplete: { transactions: 1 } });
    port.commit({ events: [], through, markets: [part(CURVE, "pumpfun", [{ range: { from: 5, to: 9 }, holes: [] }]),
      part(POOL, "pumpswap", [{ range: { from: 30, to: 30 }, holes: [{ slot: 30, signature: signature("lost") }] }])] });
    assert.deepEqual(gapsOf(live), { gaps: [{ from: 5, to: 9 }, { from: 30, to: 30 }], missing: 1 });
    assert.equal(live.status().counts.incomplete, 2);
    assert.equal(live.read().revision, 1, "one batch is one change");
  }
});

test("a raw multi-market batch throws and changes nothing", async () => {
  const batches = await runFeed("slots", [{ address: CURVE, source: "pumpfun" }], [buy(1, 10), buy("lost", 11)], { ...connected(feed()), commit: () => {} }, ["lost"]);
  const raw = batches[0]!;
  assert.deepEqual([raw.events.length, raw.markets[0]!.gaps.length], [1, 1], "it holds a trade and a gap");
  const live = feed();
  const port = live.connect({ programId: PUMP, decode: decoderOf("pumpfun") });
  port.decode(reply(buy(1, 10)));
  const before = seen(live);
  for (const batch of [raw, { ...raw, markets: [] }, Object.create(raw) as LiveMarketBatch]) {
    // @ts-expect-error The compiler refuses it as well.
    assert.throws(() => port.commit(batch), /multi-market batch holds its gaps per market/);
    const observation = Object.assign(batch === raw ? { ...raw } : Object.create(batch) as object, { commitment: "finalized", programId: PUMP }) as never;
    assert.throws(() => live.observe(observation), /multi-market batch/);
    assert.throws(() => live.replay(observation), /multi-market batch/);
  }
  assert.deepEqual(seen(live), before);
  // The refused batches did not use up what the port had noted.
  port.commit({ events: raw.events });
  assert.deepEqual(amountsOf(live, MINT), bought(buy(1, 10)));
});

test("a batch that is not usable as a whole changes nothing, and its repeat keeps every balance", () => {
  const live = feed(), port = connected(live);
  const held = heldBatch(port, "pumpfun", [buy(1, 10), buy(2, 11)]), good = only(CURVE, "pumpfun", held), [part] = good.markets;
  const before = seen(live);
  const broken: readonly unknown[] = [null, {}, held, { ...good, events: "events" }, { ...good, markets: {} }, { ...good, through: undefined }, { ...good, through: -1 },
    { ...good, events: [...good.events, null] }, { ...good, events: [...good.events, { ...good.events[0], source: "raydium" }] },
    ...[null, {}, { ...part, source: "raydium" }, { ...part, address: undefined }, { ...part, gaps: undefined }, { ...part, gaps: [{}] },
      { ...part, gaps: [{ range: { from: 5, to: 4 } }] }, { ...part, slots: undefined }, { ...part, slots: { from: 5, to: 4 } }]
      .map(other => ({ ...good, markets: [part, other] }))];
  for (const batch of broken) assert.throws(() => port.commit(batch as LiveMarketBatch));
  for (const batch of [{ ...good, synthetic: true }, { ...good, markets: [{ ...part!, synthetic: true }] }, { ...good, events: [{ ...good.events[0]!, synthetic: true }] }]) {
    assert.throws(() => port.commit(batch as LiveMarketBatch), /Synthetic .* cannot enter a live read model/);
  }
  assert.throws(() => port.indexers.pumpfun.decode({ ...reply(buy(3, 12)), synthetic: true } as Reply), /Synthetic transaction/);
  assert.deepEqual(seen(live), before);

  port.commit(good);
  assert.deepEqual(amountsOf(live, MINT), bought(buy(1, 10), buy(2, 11)));
  // The host stored the batch only after that and failed. So the feed commits it again, and it can have grown by then.
  const { revision } = live.read();
  port.commit(good);
  assert.equal(live.read().revision, revision, "a repeat is not a change");
  assert.deepEqual([holdersOf(live, MINT).accounts.length, holdersOf(live, MINT).unreadTrades], [2, 0]);
});

test("6 markets and 40 trades keep 40 buyer balances in slot order and in market order", async () => {
  const markets = Array.from({ length: 6 }, (_, at) => ({ address: address("market " + at), source: at % 2 === 0 ? "pumpfun" as const : "pumpswap" as const }));
  const mintOf = (at: number) => address("token " + at);
  // Above 2^53, where a number is already wrong. The markets take turns, so their batches overlap.
  const amount = (tx: number) => 9_007_199_254_740_993n + BigInt(tx);
  const chain = Array.from({ length: 40 }, (_, tx): Spec => {
    const { address: market, source } = markets[tx % 6]!;
    return { tx, slot: 100 + tx, at: [market], sales: [{ source, mint: mintOf(tx % 6), buyer: address("buyer " + tx), after: amount(tx) }] };
  });
  for (const order of ORDERS) {
    const live = feed();
    const batches = await runFeed(order, markets, chain, connected(live));
    assert.ok(batches.length >= 6, "the markets must not leave all at once");
    const kept = markets.flatMap((_, at) => {
      const { accounts, unsettledAccounts, unreadTrades, truncated } = holdersOf(live, mintOf(at));
      assert.deepEqual([unsettledAccounts, unreadTrades, truncated], [[], 0, false], order);
      return accounts.map(row => [row.address, row.amount]);
    });
    assert.equal(kept.length, 40);
    assert.deepEqual(Object.fromEntries(kept), Object.fromEntries(chain.map((_, tx) => [address("buyer " + tx), amount(tx)])));
    assert.deepEqual(gapsOf(live), { gaps: [], missing: 0 });
  }
});

test("events of two programs go to their own venue", () => {
  const live = feed(), port = connected(live);
  const both: Spec = { tx: "both", slot: 12, at: [CURVE, POOL], sales: [{ source: "pumpfun", mint: MINT, buyer: address("a"), after: 7n },
    { source: "pumpswap", mint: MINT_B, buyer: address("b"), after: 9n }] };
  const curve = heldBatch(port, "pumpfun", [buy(1, 10), both]), pool = heldBatch(port, "pumpswap", [both, buy(2, 13, POOL, MINT_B, "pumpswap")]);
  port.commit({ events: [...curve.events, ...pool.events], through: 13, markets: [partOf(CURVE, "pumpfun", curve), partOf(POOL, "pumpswap", pool)] });
  assert.deepEqual(live.status().counts.refused, { "invalid-event": 0, "unsupported-kind": 0, "venue-source-mismatch": 0, "failed-transaction": 0 });
  const onCurve = track(live, MINT), inPool = track(live, MINT_B);
  assert.deepEqual([value(onCurve.curveProgramId), onCurve.poolProgramId.status, value(onCurve.stage)], [PUMP, "unknown", "curve-trading"]);
  assert.deepEqual([inPool.curveProgramId.status, value(inPool.poolProgramId), inPool.stage.status], ["unknown", PUMP_SWAP, "unknown"]);
  for (const [from, programId] of [[onCurve, PUMP], [inPool, PUMP_SWAP]] as const) {
    for (const item of value(from.tradeHistory)) assert.deepEqual([item.programId, item.source], [programId, programId === PUMP ? "pumpfun" : "pumpswap"]);
  }
  assert.deepEqual(amountsOf(live, MINT), { ...bought(buy(1, 10)), [address("a")]: 7n });
  assert.deepEqual(amountsOf(live, MINT_B), { ...bought(buy(2, 13)), [address("b")]: 9n }, "each program brings the balances of its own token");
  assert.equal(live.read().revision, 1, "a batch with two programs is one change");

  const decode = () => null;
  const refused = (programs: Parameters<LiveProjectionFeed["connectMarkets"]>[0], why: RegExp) => assert.throws(() => live.connectMarkets(programs), why);
  refused({}, /need programs/);
  refused({ pumpswap: { programId: PUMP, decode } }, /does not have this source/);
  refused({ meteora: { programId: PUMP, decode }, pumpfun: { programId: PUMP, decode } }, /each with one source/);
  refused({ pumpfun: { programId: address("no program"), decode } }, /Unknown or disabled/);
  const registry = parseProgramRegistry([...createProgramRegistry().values()].map(entry => ({ ...entry, enabled: entry.programId !== LAUNCHLAB })));
  assert.throws(() => feed({ registry }).connectMarkets({ raydium: { programId: LAUNCHLAB, decode } }), /Unknown or disabled/);
});

test("at the bound, balances become unknown and never wrong or zero", () => {
  const live = feed({ limits: { maxTransactions: 4 } }), port = connected(live);
  // Five transactions wait and four have room. The oldest one goes: it is the first of two purchases by one buyer.
  const buyer = address("regular");
  const early: Spec = { tx: "early", slot: 10, at: [CURVE], sales: [{ source: "pumpfun", mint: MINT, buyer, after: 3n }] };
  const later: Spec = { tx: "later", slot: 11, at: [CURVE], sales: [{ source: "pumpfun", mint: MINT, buyer, before: 3n, after: 8n }] };
  const first = heldBatch(port, "pumpfun", [early, later]);
  const second = heldBatch(port, "pumpfun", [buy(1, 12, CURVE_B, MINT_B), buy(2, 13, CURVE_B, MINT_B), buy(3, 14, CURVE_B, MINT_B)]);
  port.commit(only(CURVE, "pumpfun", first));
  port.commit(only(CURVE_B, "pumpfun", second));
  assert.deepEqual(amountsOf(live, MINT), { [buyer]: 8n }, "the newest purchase decides");
  assert.deepEqual([holdersOf(live, MINT).unreadTrades, holdersOf(live, MINT_B).unreadTrades], [1, 0]);
  assert.deepEqual(amountsOf(live, MINT_B), bought(buy(1, 12), buy(2, 13), buy(3, 14)));

  // With no balance left at all the holders are unknown. The trades are there in any case.
  const other = heldBatch(port, "pumpfun", [buy(4, 20, CURVE, MINT_C), buy(5, 21, CURVE, MINT_C)]);
  const crowd = heldBatch(port, "pumpfun", [6, 7, 8, 9].map(tx => buy(tx, 20 + tx, CURVE_B, MINT_B)));
  port.commit(only(CURVE, "pumpfun", other));
  assert.deepEqual(tradesOf(live, MINT_C), [signature(4), signature(5)]);
  assert.equal(track(live, MINT_C).holderSnapshot.status, "unknown");
  port.commit(only(CURVE_B, "pumpfun", crowd));
  assert.equal(Object.keys(amountsOf(live, MINT_B)).length, 7);

  // Only what still waits takes room. One market can deliver any number of trades while another has its turn to come.
  const patient = heldBatch(port, "pumpfun", [buy("patient", 22, CURVE, MINT_C)]);
  for (let tx = 13; tx < 19; tx += 1) port.commit(only(CURVE_B, "pumpfun", heldBatch(port, "pumpfun", [buy(tx, 10 + tx, CURVE_B, MINT_B)])));
  port.commit(only(CURVE, "pumpfun", patient));
  assert.deepEqual(amountsOf(live, MINT_C), bought(buy("patient", 22)));

  // What a removed market left behind gives way too. It cannot fill the port for good.
  for (let round = 0; round < 3; round += 1) heldBatch(port, "pumpfun", [buy("gone " + round, 30 + round, address("gone"), MINT_C)]);
  const last = [buy(10, 40, CURVE_B, MINT_B), buy(11, 41, CURVE_B, MINT_B), buy(12, 42, CURVE_B, MINT_B)];
  port.commit(only(CURVE_B, "pumpfun", heldBatch(port, "pumpfun", last)));
  assert.equal(holdersOf(live, MINT_B).unreadTrades, 0);
});

test("a decoded transaction waits until one of its own markets has delivered it", () => {
  for (const through of [null, 11]) {
    const live = feed(), port = connected(live);
    const shared = buy("shared", 20, [CURVE, CURVE_B], MINT_B);
    const waits = heldBatch(port, "pumpfun", [buy(1, 9, CURVE_B, MINT_B), shared]);
    // The other market of the shared transaction has not come that far. Neither has a new one that starts above it.
    port.commit({ ...only(CURVE, "pumpfun", heldBatch(port, "pumpfun", [buy(2, 10), buy(3, 11)])), through });
    port.commit({ ...only(CURVE, "pumpfun", heldBatch(port, "pumpfun", [buy(4, 25)])), through });
    port.commit({ ...only(CURVE, "pumpfun", heldBatch(port, "pumpfun", [buy(5, 8)], { slots: null })), through });
    port.commit({ ...only(CURVE_B, "pumpfun", waits), through });
    assert.deepEqual(amountsOf(live, MINT_B), bought(buy(1, 9), shared));
    assert.equal(holdersOf(live, MINT_B).unreadTrades, 0);
  }

  // In slot order a market is named once, and the rest of its batch follows without its name.
  const live = feed(), port = connected(live);
  const held = heldBatch(port, "pumpfun", [buy(1, 10), buy(2, 20), buy(3, 30)]);
  port.commit({ events: held.events.slice(0, 1), through: 15, markets: [partOf(CURVE, "pumpfun", held)] });
  port.commit({ events: held.events.slice(1, 2), through: 25, markets: [] });
  port.commit({ events: held.events.slice(2), through: 30, markets: [] });
  assert.deepEqual(amountsOf(live, MINT), bought(buy(1, 10), buy(2, 20), buy(3, 30)));

  // A listing without the trade proves nothing against it. The confirmed copy stays until the trade arrives.
  const unsure = feed(), both = connected(unsure), trade = buy(1, 20, [CURVE, CURVE_B]), waiting = heldBatch(both, "pumpfun", [trade]);
  unsure.observe({ commitment: "confirmed", programId: PUMP, events: waiting.events });
  both.commit(only(CURVE_B, "pumpfun", heldBatch(both, "pumpfun", [buy(2, 19, CURVE_B, MINT_B), buy(3, 21, CURVE_B, MINT_B)])));
  assert.equal(unsure.status().unfinalizedTransactions, 1);
  both.commit(only(CURVE, "pumpfun", waiting));
  assert.deepEqual([amountsOf(unsure, MINT), unsure.status().unfinalizedTransactions], [bought(trade), 0]);

  // After a restart the stored trade comes back without balances. The feed then reads it again and brings them.
  const restarted = feed(), again = connected(restarted), stored = heldBatch(again, "pumpfun", [buy(1, 10)]);
  restarted.replay({ commitment: "finalized", programId: PUMP, events: stored.events });
  again.commit(only(CURVE_B, "pumpfun", heldBatch(again, "pumpfun", [buy(2, 10, CURVE_B, MINT_B)])));
  assert.equal(track(restarted, MINT).holderSnapshot.status, "unknown");
  again.commit(only(CURVE, "pumpfun", stored));
  assert.deepEqual(amountsOf(restarted, MINT), bought(buy(1, 10)));
});

test("a market that passes a shared trade without listing it leaves the balances alone", () => {
  const shared = buy("shared", 20, [CURVE, CURVE_B]);
  for (const through of [null, 30]) {
    for (const isStored of [false, true]) {
      const live = feed(), port = connected(live), waits = heldBatch(port, "pumpfun", [shared]);
      // After a restart the store has brought the trade back, but without balances. The feed reads it once more.
      if (isStored) live.replay({ commitment: "finalized", programId: PUMP, events: waits.events });
      // The node left it out of this listing, and no gap says so.
      port.commit({ ...only(CURVE, "pumpfun", heldBatch(port, "pumpfun", [buy(2, 19, CURVE, MINT_B), buy(3, 21, CURVE, MINT_B)])), through });
      port.commit({ ...only(CURVE_B, "pumpfun", waits), through });
      assert.deepEqual(amountsOf(live, MINT), bought(shared), "stored before: " + isStored);
      assert.equal(holdersOf(live, MINT).unreadTrades, 0);
    }
  }

  // Once a trade has come with its balances, its repeat from the other market goes too. It takes no room for good.
  const live = feed({ limits: { maxTransactions: 4 } }), port = connected(live), slow = buy("slow", 40, POOL, MINT_C);
  const patient = heldBatch(port, "pumpfun", [slow]);
  for (let tx = 1; tx < 9; tx += 1) {
    const both = buy(tx, 20 + tx, [CURVE, CURVE_B]);
    const first = only(CURVE, "pumpfun", heldBatch(port, "pumpfun", [both]));
    for (const batch of [first, first]) port.commit(batch); // The feed repeats a batch when the host fails after this.
    port.commit({ ...only(CURVE_B, "pumpfun", heldBatch(port, "pumpfun", [both])), events: [] });
  }
  port.commit(only(POOL, "pumpfun", patient));
  assert.deepEqual(amountsOf(live, MINT_C), bought(slow));
});

test("a gap stays until its own program has delivered the transaction in full", () => {
  const bare = buy("bare", 20, CURVE, MINT, "pumpfun", { bare: true }), hole = { signature: signature("bare"), slot: 20 };
  const open = { gaps: [{ from: 20, to: 20 }], missing: 1 }, closed = { gaps: [], missing: 0 };
  // The node returned it without logs, so the decoder saw no trade. That does not close the gap which says so.
  const single = feed(), port = single.connect({ programId: PUMP, decode: decoderOf("pumpfun") });
  single.observe({ commitment: "confirmed", programId: PUMP, events: indexTransactions([reply(buy("bare", 20))], { source: "pumpfun", decode: decoderOf("pumpfun"), network: "devnet" }).events });
  port.decode(reply(bare));
  port.commit({ events: [], gaps: [{ range: { from: 20, to: 20 }, holes: [hole] }] });
  assert.deepEqual(gapsOf(single), open);
  assert.equal(single.status().unfinalizedTransactions, 1, "the confirmed trade was not disproved");

  for (const through of [null, 20]) {
    const live = feed(), markets = connected(live);
    markets.commit({ ...only(CURVE, "pumpfun", heldBatch(markets, "pumpfun", [bare])), through });
    assert.deepEqual(gapsOf(live), open);
    // Another program has read it in full. That says nothing about the trades of this one.
    markets.commit({ ...only(POOL, "pumpswap", heldBatch(markets, "pumpswap", [{ tx: "bare", slot: 20, at: [POOL], sales: [] }])), through });
    markets.commit({ ...only(POOL, "pumpswap", heldBatch(markets, "pumpswap", [], { gaps: [{ range: { from: 20, to: 20 }, holes: [hole] }] })), through });
    assert.deepEqual(gapsOf(live), open);
    markets.commit({ ...only(CURVE, "pumpfun", heldBatch(markets, "pumpfun", [buy("bare", 20)], { slots: null })), through });
    assert.deepEqual(gapsOf(live), closed);
    assert.deepEqual(amountsOf(live, MINT), bought(buy("bare", 20)));
  }

  // The order in which two programs report does not matter, and neither does a trade: a late transaction can have none.
  const live = feed(), markets = connected(live);
  markets.commit({ ...only(POOL, "pumpswap", heldBatch(markets, "pumpswap", [{ tx: "bare", slot: 20, at: [POOL], sales: [] }])) });
  const unlisted = { gaps: [{ range: { from: 20, to: 20 }, holes: [hole] }] };
  markets.commit(only(CURVE, "pumpfun", heldBatch(markets, "pumpfun", [], unlisted)));
  markets.commit(only(CURVE_B, "pumpfun", heldBatch(markets, "pumpfun", [], unlisted)));
  assert.deepEqual(gapsOf(live), open, "two markets that miss one transaction are one gap");
  markets.commit(only(CURVE, "pumpfun", heldBatch(markets, "pumpfun", [{ tx: "bare", slot: 20, at: [CURVE], sales: [] }], { slots: null })));
  assert.deepEqual(gapsOf(live), closed);
});

test("a gap in one market does not take the balances from another that has read the transaction", () => {
  const live = feed(), port = connected(live), at = [CURVE, CURVE_B];
  const failed = heldBatch(port, "pumpfun", [buy(1, 20, at, MINT, "pumpfun", { bare: true })]), full = heldBatch(port, "pumpfun", [buy(1, 20, at)]);
  port.commit(only(CURVE, "pumpfun", failed));
  assert.deepEqual(gapsOf(live), { gaps: [{ from: 20, to: 20 }], missing: 1 });
  port.commit(only(CURVE_B, "pumpfun", full));
  assert.deepEqual(amountsOf(live, MINT), bought(buy(1, 20)));
  assert.deepEqual(gapsOf(live), { gaps: [], missing: 0 });
  // The same report once more is settled by now.
  port.commit(only(CURVE, "pumpfun", failed));
  assert.deepEqual(gapsOf(live), { gaps: [], missing: 0 });

  // The gap can come with the first part of a slot. The second part passes that slot, and still the trade has not left.
  const read = heldBatch(port, "pumpfun", [buy(2, 30, at)]);
  port.commit(only(CURVE, "pumpfun", heldBatch(port, "pumpfun", [buy(3, 30)], { splitsSlot: true, gaps: failed.gaps.map(() => (
    { range: { from: 30, to: 30 }, holes: [{ signature: signature(2), slot: 30 }] })) })));
  port.commit(only(CURVE, "pumpfun", heldBatch(port, "pumpfun", [buy(4, 30), buy(5, 31)])));
  assert.deepEqual(gapsOf(live), { gaps: [{ from: 30, to: 30 }], missing: 1 });
  port.commit(only(CURVE_B, "pumpfun", read));
  assert.deepEqual(gapsOf(live), { gaps: [], missing: 0 });
  assert.deepEqual(amountsOf(live, MINT), bought(buy(1, 20), buy(2, 30), buy(3, 30), buy(4, 30), buy(5, 31)));
});

test("two different replies to one transaction leave its balance unknown", () => {
  for (const isFirst of [true, false]) {
    const live = feed(), port = connected(live), spec = buy(1, 20, [CURVE, CURVE_B]);
    // The same trade, but the node of the other market tells another balance after it.
    const shifted = { ...spec, sales: spec.sales!.map(sale => ({ ...sale, before: 1n, after: 21n })) };
    const [held] = (isFirst ? [spec, shifted] : [shifted, spec]).map(item => heldBatch(port, "pumpfun", [item]));
    port.commit(only(CURVE, "pumpfun", held!));
    assert.deepEqual(tradesOf(live, MINT), [signature(1)]);
    assert.deepEqual(amountsOf(live, MINT), {});
    assert.deepEqual(holdersOf(live, MINT).unsettledAccounts.map(row => [row.address, row.reason]), [[address("buyer 1"), "disputed"]]);
  }
});

test("a batch with two programs keeps the first time of every confirmed trade", () => {
  let clock = NOW;
  const live = feed({ now: () => clock, limits: { maxUnfinalizedSlots: 5 } }), port = connected(live);
  const early = buy("early", 10, POOL, MINT_B, "pumpswap");
  live.observe({ commitment: "confirmed", programId: PUMP_SWAP,
    events: indexTransactions([reply(early)], { source: "pumpswap", decode: decoderOf("pumpswap"), network: "devnet" }).events });
  clock += 60_000;
  const curve = heldBatch(port, "pumpfun", [buy(1, 500)]), pool = heldBatch(port, "pumpswap", [early]);
  port.commit({ events: [...pool.events, ...curve.events], through: 500, markets: [partOf(CURVE, "pumpfun", curve), partOf(POOL, "pumpswap", pool)] });
  assert.equal(track(live, MINT_B).lastObservedActivity.observedAt, new Date(NOW).toISOString(), "the slot of one program must not expire it first");
  assert.equal(track(live, MINT).lastObservedActivity.observedAt, new Date(clock).toISOString());
});

/** One random transaction: how many slots it is after the one before, its markets by bit, and its content. */
const CHAIN = fc.array(fc.record({ gap: fc.nat(2), at: fc.integer({ min: 1, max: 15 }), kind: fc.constantFrom("trade", "trade", "trade", "none", "bare") }), { minLength: 1, maxLength: 24 });

test("any timing of four markets gives the model of the same transactions observed one by one", () => {
  const markets = ["a", "b", "c", "d"].map((name, at) => ({ address: address("lane " + name), source: at < 2 ? "pumpfun" as const : "pumpswap" as const }));
  let shared = 0, unlisted = 0, raced = 0, split = 0, late = 0, gaps = 0;
  fc.assert(fc.property(CHAIN, fc.constantFrom(...ORDERS), fc.infiniteStream(fc.nat(99)), (rows, order, random) => {
    const dice = (below: number) => random.next().value as number % below;
    let slot = 100;
    const chain = rows.map(({ gap, at, kind }, tx): Spec => {
      slot += gap;
      const own = markets.filter((_, bit) => (at >> bit) % 2 === 1), sources = [...new Set(own.map(market => market.source))];
      if (own.length > sources.length) shared++;
      return { tx, slot, at: own.map(market => market.address), bare: kind === "bare", sales: kind === "none" ? []
        : sources.map(source => ({ source, mint: source === "pumpfun" ? MINT : MINT_B, buyer: address(source + " buyer " + tx), after: BigInt(tx) + 1n })) };
    });
    const live = feed(), port = connected(live), truth = feed(), merge = createEventMerge({ maxDelivered: 1_000, order });
    const lanes = markets.map(market => ({ ...market, rest: chain.filter(spec => spec.at.includes(market.address)), late: [] as Spec[], isHeld: false }));
    // A listing can lack a shared transaction without a word. The other market of that program still delivers it.
    for (const [one, other] of [[lanes[0]!, lanes[1]!], [lanes[2]!, lanes[3]!]] as const) {
      for (const spec of one.rest.filter(item => other.rest.includes(item))) {
        if (dice(4) > 0) continue;
        const { rest } = dice(2) === 0 ? one : other;
        rest.splice(rest.indexOf(spec), 1);
        unlisted++;
      }
    }
    const isDone = () => lanes.every(lane => lane.rest.length + lane.late.length === 0 && !lane.isHeld);
    for (const lane of lanes) merge.follow(lane.address);
    /** One market reads its next transactions, decodes them and waits for its turn. */
    const read = (lane: typeof lanes[number]) => {
      if (lane.isHeld || lane.rest.length + lane.late.length === 0) return;
      lane.isHeld = true;
      if (lane.late.length > 0 && (lane.rest.length === 0 || dice(2) === 0)) {
        late++;
        return merge.hold(lane.address, heldBatch(port, lane.source, lane.late.splice(0), { slots: null }));
      }
      const specs = lane.rest.splice(0, 1 + dice(4)), last = specs[specs.length - 1]!, splitsSlot = lane.rest[0]?.slot === last.slot;
      if (splitsSlot) split++;
      // The listing lacks a transaction that was announced. The feed names it in a gap and delivers it when it turns up.
      const lacks = specs.length > 1 && specs[0]!.slot < last.slot && dice(3) === 0 ? specs.splice(0, 1) : [];
      lane.late.push(...lacks);
      const held = heldBatch(port, lane.source, specs, { splitsSlot });
      merge.hold(lane.address, { ...held, gaps: [...held.gaps, ...lacks.map(({ tx, slot: at }) => ({ range: { from: at, to: at }, holes: [{ signature: signature(tx), slot: at }] }))] });
    };
    for (let idle = 0; idle < 200; idle += 1) {
      if (dice(2) === 0) read(lanes[dice(4)]!);
      for (const lane of lanes) if (lane.rest.length === 0 && !lane.isHeld) merge.cover(lane.address, 1_000);
      const step = merge.next();
      if (step === null) {
        if (isDone()) break;
        lanes.forEach(read);
        continue;
      }
      idle = 0;
      // The host stores the batch first. Meanwhile other markets go on and decode.
      if (dice(3) === 0) { raced++; read(lanes[dice(4)]!); }
      if (step.events.length > 0 || step.told.length > 0) {
        port.commit({ events: step.events, through: step.through < 0 ? null : step.through,
          markets: step.told.map(({ market, batch }) => partOf(market, lanes.find(lane => lane.address === market)!.source, batch)) });
      }
      for (const market of merge.settle()) lanes.find(lane => lane.address === market)!.isHeld = false;
    }
    assert.ok(isDone(), "every transaction must have left");

    for (const spec of chain) {
      for (const source of new Set(markets.filter(market => spec.at.includes(market.address)).map(market => market.source))) {
        if (spec.bare) gaps++;
        const { events } = indexTransactions([reply(spec)], { source, decode: decoderOf(source), network: "devnet" });
        truth.observe({ commitment: "finalized", programId: PROGRAMS[source], events, transactions: spec.bare ? [] : [reply(spec)],
          gaps: spec.bare ? [{ range: { from: spec.slot, to: spec.slot }, holes: [{ signature: signature(spec.tx), slot: spec.slot }] }] : [] });
      }
    }
    const { revision: _, ...model } = live.read(), { revision: __, ...expected } = truth.read();
    assert.deepEqual(model, expected);
  }), { seed: 20261231, numRuns: 300 });
  assert.ok(Math.min(shared, unlisted, raced, split, late, gaps) > 100, "the runs must cover shared, unlisted, late and split transactions, races and gaps");
});
