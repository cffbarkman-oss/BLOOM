import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import fc from "fast-check";
import { decodePumpfunTransactionDetailed } from "@bark/pumpfun";
import { FileEventStore, runOnce } from "@bark/runner";
import { decodeBase58, encodeBase58, NATIVE_SOL_MINT } from "@bark/solana";
import { eventId, type EventEnvelope } from "@bark/stream";
import {
  createProgramRegistry, discover, discoverLive, fixtureTradeFromIndexer, LiveProjectionFeed, parseProgramRegistry, PipelineObserver, projectEvents,
  type Commitment, type LiveHolderFact, type LiveObservation, type LiveProjectTrack, type LiveProjectionOptions, type LiveReadModel,
  type Observation, type Projection,
} from "../src/index.js";
import { isTransactionSignature } from "../src/projection-live-trade-pipeline.js";
import { blockTime, fixture, LAUNCHLAB, PUMP, PUMP_SWAP, time } from "./fixtures/replay.synthetic.js";

// Every transaction here is hand-built. Addresses and signatures are hashes of a label, not chain data.
const signature = (label: string | number): string => encodeBase58(createHash("sha512").update("signature " + label).digest());
const address = (label: string | number): string => encodeBase58(createHash("sha256").update("address " + label).digest());
const MINT = address("mint a"), OTHER_MINT = address("mint b"), VAULT = address("vault"), ALICE = address("alice"), BOB = address("bob");
const OWNER = address("owner of alice's account");
const NOW = 1_900_000_000_000;

type Balance = readonly [account: string, before: bigint | null, after: bigint | null];
interface Spec {
  readonly tx: string | number;
  readonly slot: number;
  readonly mint?: string;
  readonly balances?: readonly Balance[] | null;
  readonly position?: number;
  readonly program?: string;
  readonly payload?: Record<string, unknown>;
}

/** An event as `indexTransactions` makes it. */
function trade({ tx, slot, mint = MINT, position, program = PUMP, payload = {} }: Spec, index = 0): EventEnvelope {
  const source = program === PUMP ? "pumpfun" : program === PUMP_SWAP ? "pumpswap" : "raydium";
  return { id: eventId(signature(tx), index, source, "trade"), kind: "trade", source, slot, index, blockTime: blockTime(slot),
    signature: signature(tx), mint, ...(position === undefined ? {} : { transactionIndex: position }),
    payload: { price: 0.5, baseSize: 10n, quoteSize: 5n, quoteMint: NATIVE_SOL_MINT, trader: ALICE, side: "buy", ...payload } };
}
/** A `getTransaction` reply with the token balances of a spec. Null balances: the node left the lists out. */
function reply({ tx, slot, mint = MINT, balances = [] }: Spec) {
  const keys = (balances ?? []).map(([account]) => account);
  const side = (at: 1 | 2) => (balances ?? []).flatMap((row, accountIndex) => row[at] === null ? []
    : [{ accountIndex, mint, uiTokenAmount: { amount: row[at].toString(), decimals: 6 } }]);
  return { signature: signature(tx), slot, blockTime: blockTime(slot), transaction: { message: { accountKeys: keys }, signatures: [signature(tx)] },
    meta: { err: null, ...(balances === null ? {} : { preTokenBalances: side(1), postTokenBalances: side(2) }) } };
}
function seenAs(commitment: Commitment, ...specs: readonly Spec[]): LiveObservation {
  return { commitment, programId: specs[0]?.program ?? PUMP, events: specs.map(spec => trade(spec)), transactions: specs.map(reply) };
}
/** Finalized deliveries that prove that a transaction made no trade: it failed, or it only holds none. */
function withoutTrade(spec: Spec): { readonly failed: LiveObservation; readonly none: LiveObservation } {
  const seen = seenAs("finalized", spec), good = reply(spec);
  return { failed: { ...seen, transactions: [{ ...good, meta: { ...good.meta, err: { InstructionError: [0, "Custom"] } } }] }, none: { ...seen, events: [] } };
}
function feed(options: Partial<LiveProjectionOptions> = {}): LiveProjectionFeed {
  return new LiveProjectionFeed({ network: "devnet", now: () => NOW, ...options });
}
const idOf = (mint: string) => "solana-devnet:" + mint;
function track(live: LiveProjectionFeed, commitment: Commitment, mint = MINT): LiveProjectTrack {
  const project = live.read().projects.get(idOf(mint));
  assert.ok(project, "the token must be in the read model");
  return project[commitment];
}
function value<T>(observation: Observation<T>): T {
  assert.equal(observation.status, "observed");
  return (observation as { value: T }).value;
}
const tradesOf = (from: LiveProjectTrack) => value(from.tradeHistory).map(item => item.value);
const signaturesOf = (from: LiveProjectTrack) => from.tradeHistory.status === "observed" ? tradesOf(from).map(item => item.signature) : [];
const holdersOf = (from: LiveProjectTrack): LiveHolderFact => value(from.holderSnapshot);
const amountsOf = (from: LiveProjectTrack) => Object.fromEntries(holdersOf(from).accounts.map(row => [row.address, row.amount]));
/** Everything a reader sees. The revision counts changes, so it depends on the way there. */
const content = (live: LiveProjectionFeed): Omit<LiveReadModel, "revision"> => {
  const { revision: _, ...rest } = live.read();
  return rest;
};

/** A real pump.fun v1 TradeEvent in the logs of a raw `getTransaction` reply. */
function pumpTransaction(tx: string, slot: number, { sol, tokens, buy = true, before, after }:
{ sol: bigint; tokens: bigint; buy?: boolean; before: bigint; after: bigint }) {
  const data = Buffer.alloc(8 + 217);
  data.set(Buffer.from("bddb7fd34ee661ee", "hex"));
  const key = (text: string) => createHash("sha256").update("address " + text).digest();
  data.set(key("mint a"), 8);
  data.writeBigUInt64LE(sol, 40);
  data.writeBigUInt64LE(tokens, 48);
  data[56] = buy ? 1 : 0;
  data.set(key("alice"), 57);
  data.writeBigInt64LE(BigInt(blockTime(slot)), 89);
  const supply = 1_000_000_000_000_000n;
  const row = (accountIndex: number, owner: string, amount: bigint) =>
    ({ accountIndex, mint: MINT, owner, uiTokenAmount: { amount: amount.toString(), decimals: 6 } });
  return { signature: signature(tx), slot, blockTime: blockTime(slot),
    transaction: { message: { accountKeys: [ALICE, MINT] }, signatures: [signature(tx)] },
    meta: { err: null, logMessages: [`Program ${PUMP} invoke [1]`, "Program data: " + data.toString("base64"), `Program ${PUMP} success`],
      loadedAddresses: { writable: [VAULT, BOB], readonly: [] },
      preTokenBalances: [row(2, PUMP_CURVE_OWNER, supply - before), ...(before === 0n ? [] : [row(3, ALICE, before)])],
      postTokenBalances: [row(2, PUMP_CURVE_OWNER, supply - after), ...(after === 0n ? [] : [row(3, ALICE, after)])] } };
}
const PUMP_CURVE_OWNER = address("curve");

test("devnet transactions pass the real decoder and indexer into discovery, trades and holders", t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-live-projection-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const live = feed();
  const port = live.connect({ programId: PUMP, decode: decodePumpfunTransactionDetailed });
  const decode = (transaction: Parameters<typeof port.decode>[0]) => ({ trades: port.decode(transaction).trades });
  const store = new FileEventStore(join(directory, "events.jsonl"));
  const deliver = (...transactions: ReturnType<typeof pumpTransaction>[]) => {
    const known = store.all().length;
    runOnce(store, transactions, "pumpfun", decode);
    port.commit({ events: store.all().slice(known) });
  };

  // The amounts are above 2^53, where a number is already wrong.
  const bought = 9_007_199_254_740_993n - 9_007_000_000_000_000n;
  deliver(pumpTransaction("first", 100, { sol: 9_007_199_254_740_993n, tokens: 18_446_744_073_709_551_615n, before: 0n, after: bought }));
  const first = track(live, "finalized");
  assert.equal(tradesOf(first).length, 1);
  const { baseSize, quoteSize, quoteMint, side, trader, price, block0Fee, signature: named } = tradesOf(first)[0]!;
  assert.deepEqual({ baseSize, quoteSize: value(quoteSize), quoteMint, side: value(side), trader, named }, {
    baseSize: 18_446_744_073_709_551_615n, quoteSize: 9_007_199_254_740_993n, quoteMint: NATIVE_SOL_MINT, side: "buy",
    trader: ALICE, named: signature("first") });
  assert.ok(value(price) > 0);
  assert.equal(block0Fee.status, "unknown", "the event does not carry this fee, so it is unknown");
  assert.deepEqual(holdersOf(first).accounts.map(({ address: at, owner, amount, slot }) => ({ at, owner, amount, slot })), [
    { at: VAULT, owner: PUMP_CURVE_OWNER, amount: 1_000_000_000_000_000n - bought, slot: 100 },
    { at: BOB, owner: ALICE, amount: bought, slot: 100 }]);
  assert.equal(holdersOf(first).decimals, 6);

  // Alice sells everything. The node then stops listing the account, and that means zero.
  deliver(pumpTransaction("second", 101, { sol: 7n, tokens: bought, buy: false, before: bought, after: 0n }));
  assert.deepEqual(amountsOf(track(live, "finalized")), { [VAULT]: 1_000_000_000_000_000n });
  const page = discoverLive(live.read(), { commitment: "finalized", programIds: [PUMP] });
  assert.equal(page.synthetic, false);
  assert.equal(page.network, "devnet");
  assert.equal(page.items.length, 1);
  const row = page.items[0]!;
  assert.deepEqual([row.id, row.synthetic, row.network, row.interpretation.group], [idOf(MINT), false, "devnet", "new"]);
  assert.deepEqual(value(row.facts.tokenId), { chain: "solana-devnet", address: MINT });
  assert.equal(value(row.facts.stage), "curve-trading");
  assert.equal(value(row.facts.curveProgramId), PUMP);
  assert.equal(value(row.facts.lastObservedActivity), time(blockTime(101)));
  assert.equal(row.facts.lastObservedActivity.observedAt, new Date(NOW).toISOString());
  assert.equal(row.risk.status, "unknown");
  assert.deepEqual(row.streamCoverage?.window, { from: 100, to: 101 });
  assert.equal(row.streamCoverage?.coverage, "partial");

  // After a restart the stored events bring the trades back. They hold no balances, so holders are unknown.
  const restarted = feed();
  restarted.observe({ commitment: "finalized", programId: PUMP, events: store.snapshot() });
  assert.deepEqual(tradesOf(track(restarted, "finalized")), tradesOf(track(live, "finalized")));
  assert.equal(track(restarted, "finalized").holderSnapshot.status, "unknown");
});

test("a repeated observation changes neither the content nor the revision", () => {
  let clock = NOW;
  const live = feed({ now: () => clock++ });
  // The balance of the first transaction is older than what an account remembers, so a repeat meets nothing to join.
  const early = seenAs("finalized", { tx: 0, slot: 9, balances: [[ALICE, 0n, 1n]] }, { tx: 1, slot: 10, balances: [[ALICE, 1n, 10n]] },
    { tx: 2, slot: 11, balances: [[ALICE, 10n, 15n]] });
  const late = seenAs("confirmed", { tx: 3, slot: 12, balances: [[ALICE, 15n, 40n]] });
  live.observe(early);
  live.observe(late);
  const before = live.read();
  assert.equal(track(live, "finalized").tokenId.observedAt, new Date(NOW).toISOString(), "the first observation gives the time");
  for (const again of [early, late, late, early, { ...early, events: [...early.events, ...early.events].reverse() }]) live.observe(again);
  live.observe({ ...early, commitment: "confirmed" });
  assert.deepEqual(live.read(), before);
  assert.equal(signaturesOf(track(live, "confirmed")).length, 4);
  assert.deepEqual(amountsOf(track(live, "confirmed")), { [ALICE]: 40n });
  assert.ok(live.status().counts.repeated > 0);

  // The same holds for a trade that was dropped to stay within the limit.
  const small = feed({ limits: { maxTradesPerToken: 1 } });
  small.observe(early);
  const { revision } = small.read();
  small.observe(early);
  assert.equal(small.read().revision, revision);
});

/** A ledger with exact balances. It is the independent truth that the feed has to find. */
function ledger(moves: readonly { mint: number; account: number; delta: number; gap: number }[]): readonly (Spec & { mint: string })[] {
  const held = new Map<string, bigint>();
  let slot = 10;
  return moves.map(({ mint, account, delta, gap }, tx) => {
    slot += gap;
    const token = mint === 0 ? MINT : OTHER_MINT;
    const balances = [address("account " + account), VAULT].map((at, index): Balance => {
      const before = held.get(token + at) ?? (index === 0 ? 0n : 50n);
      const next = before + BigInt(index === 0 ? delta : -delta);
      const after = next < 0n ? 0n : next;
      held.set(token + at, after);
      return [at, before, after];
    });
    return { tx, slot, mint: token, balances };
  });
}
const MOVES = fc.array(fc.record({ mint: fc.nat(1), account: fc.nat(1), delta: fc.integer({ min: -2, max: 2 }), gap: fc.nat(2) }), { minLength: 1, maxLength: 14 });

test("any order, duplicates, forks and a rollback give the same read model as the settled chain", () => {
  let withRollback = 0, withFork = 0, withoutAny = 0;
  fc.assert(fc.property(MOVES, fc.array(fc.nat(5), { minLength: 14, maxLength: 14 }), fc.infiniteStream(fc.nat()), (moves, fates, random) => {
    const chain = ledger(moves);
    const last = chain[chain.length - 1]!.slot;
    const end = last + 3;
    const good = chain[Math.floor(chain.length / 2)]!.slot;
    const options = { limits: { maxUnfinalizedSlots: 6 } };
    const settled = feed(options), live = feed(options);
    const first: (() => void)[] = [], second: (() => void)[] = [];
    chain.forEach((spec, at) => {
      const fate = fates[at]!;
      const finalized = fate < 4;
      settled.observe(seenAs(finalized ? "finalized" : "confirmed", spec));
      // What the settled chain holds may come before or after the notice, unless it would be removed.
      const lane = random.next().value % 2 === 0 ? first : second;
      const above = spec.slot > good ? second : lane;
      if (finalized) lane.push(() => live.observe(seenAs("finalized", spec)));
      if (!finalized || fate > 0) above.push(() => live.observe(seenAs("confirmed", spec)));
      if (fate === 1) lane.push(() => live.observe(seenAs("finalized", spec)));
      // The transaction was first seen on another fork, in a later slot and with another result.
      if (fate === 2) { withFork++; first.push(() => live.observe(seenAs("confirmed", { ...spec, slot: spec.slot + 1, balances: [[ALICE, 0n, 999n]] }))); }
      // A transaction that exists only on the abandoned fork.
      if (fate === 3) { withRollback++; first.push(() => live.observe(seenAs("confirmed", { ...spec, tx: "ghost " + at, slot: good + 1 + at }))); }
      // One that traded on a fork only. On the settled chain it failed or did something else.
      if (fate === 5) {
        withoutAny++;
        const lost = { ...spec, tx: "lost " + at }, { failed, none } = withoutTrade(lost);
        lane.push(() => live.observe(at % 2 === 0 ? failed : none));
        (random.next().value % 2 === 0 ? first : second).push(() => live.observe(seenAs("confirmed", { ...lost, slot: spec.slot + 1 })));
      }
    });
    settled.finalizedThrough(end);
    lane(first, random).forEach(run => run());
    live.rollback({ slot: good });
    lane([...second, () => live.finalizedThrough(end)], random).forEach(run => run());
    assert.deepEqual(content(live), content(settled));
    assert.equal(live.status().counts.subscriberFailures, 0);
  }), { seed: 20261230, numRuns: 250 });
  assert.ok(withRollback > 50 && withFork > 50 && withoutAny > 50, "the runs must cover forks, rollbacks and transactions without a trade");
});
function lane<T>(items: readonly T[], random: { next(): { value: number } }): T[] {
  return items.map(item => ({ item, at: random.next().value })).sort((a, b) => a.at - b.at).map(({ item }) => item);
}

test("holder amounts equal the ledger whenever the order inside a slot can be proven", () => {
  let reordered = 0, unproven = 0;
  fc.assert(fc.property(MOVES, fc.boolean(), fc.infiniteStream(fc.nat()), (moves, positions, random) => {
    const chain = ledger(moves);
    const live = feed();
    for (const at of lane(chain.map((_, index) => index), random)) {
      live.observe(seenAs("finalized", { ...chain[at]!, ...(positions ? { position: at } : {}) }));
    }
    for (const mint of new Set(chain.map(spec => spec.mint))) {
      const holders = holdersOf(track(live, "finalized", mint));
      for (const at of new Set(chain.filter(spec => spec.mint === mint).flatMap(spec => spec.balances!.map(([account]) => account)))) {
        const changes = chain.filter(spec => spec.mint === mint)
          .flatMap(spec => spec.balances!.filter(([account]) => account === at).map(([, before, after]) => ({ slot: spec.slot, before: before!, after: after! })));
        const truth = changes[changes.length - 1]!;
        const slot = changes.filter(change => change.slot === truth.slot);
        if (slot.length > 1) reordered++;
        const unsettled = holders.unsettledAccounts.find(row => row.address === at);
        if (unsettled) {
          unproven++;
          assert.equal(unsettled.reason, "order-unknown");
          assert.ok(!positions && slot.length > 1 && slot[0]!.before === truth.after, "only a path back to its start can be unproven");
        } else {
          assert.equal(holders.accounts.find(row => row.address === at)?.amount ?? 0n, truth.after);
          assert.equal(holders.accounts.find(row => row.address === at)?.slot ?? truth.slot, truth.slot);
        }
      }
    }
  }), { seed: 7, numRuns: 400 });
  assert.ok(reordered > 100 && unproven > 5, "the runs must cover shared slots and paths that end where they began");
});

test("a rollback removes what only the abandoned fork showed", () => {
  const live = feed();
  live.observe(seenAs("finalized", { tx: 1, slot: 100, balances: [[ALICE, 0n, 10n]] }));
  live.observe(seenAs("confirmed", { tx: 2, slot: 105, balances: [[ALICE, 10n, 70n], [BOB, 0n, 5n]] },
    { tx: 3, slot: 106, mint: OTHER_MINT, balances: [[ALICE, 0n, 3n]] }));
  assert.deepEqual(amountsOf(track(live, "confirmed")), { [ALICE]: 70n, [BOB]: 5n });
  assert.deepEqual(amountsOf(track(live, "finalized")), { [ALICE]: 10n }, "a confirmed balance is not finalized");
  assert.equal(live.read().projects.size, 2);

  const changes: unknown[] = [];
  live.subscribe((_, change) => changes.push(change));
  assert.deepEqual(live.rollback({ slot: 104 }), { removed: 2, finalizedAboveSlot: 0 });
  assert.deepEqual(changes[1], { changed: [idOf(MINT)], removed: [idOf(OTHER_MINT)] });
  assert.deepEqual([...live.read().projects.keys()], [idOf(MINT)]);
  assert.deepEqual(signaturesOf(track(live, "confirmed")), [signature(1)]);
  assert.deepEqual(amountsOf(track(live, "confirmed")), { [ALICE]: 10n }, "the earlier balance counts again");
  assert.deepEqual(live.read().streamCoverage[0]!.window, { from: 100, to: 100 });

  const { revision } = live.read();
  assert.deepEqual(live.rollback({ slot: 104 }), { removed: 0, finalizedAboveSlot: 0 });
  assert.equal(live.read().revision, revision);
  assert.deepEqual(live.rollback({ slot: 99 }), { removed: 0, finalizedAboveSlot: 1 }, "finality wins, and the conflict is reported");
  assert.deepEqual(signaturesOf(track(live, "finalized")), [signature(1)]);

  // The new fork includes the same transaction. That is new evidence.
  live.observe(seenAs("confirmed", { tx: 2, slot: 107, balances: [[ALICE, 10n, 60n]] }));
  assert.deepEqual(amountsOf(track(live, "confirmed")), { [ALICE]: 60n });
  assert.equal(live.status().counts.rolledBack, 2);
  for (const slot of [-1, 1.5, Number.NaN]) assert.throws(() => live.rollback({ slot }), RangeError);
});

test("the finalized copy replaces confirmed ones from any slot, also when they come late", () => {
  const confirmed = seenAs("confirmed", { tx: 1, slot: 105, balances: [[ALICE, 0n, 99n]], payload: { baseSize: 99n } });
  const finalized = seenAs("finalized", { tx: 1, slot: 103, balances: [[ALICE, 0n, 10n]] });
  for (const order of [[confirmed, finalized], [finalized, confirmed]]) {
    const live = feed();
    for (const observation of order) live.observe(observation);
    for (const commitment of ["confirmed", "finalized"] as const) {
      const [only, ...others] = value(track(live, commitment).tradeHistory);
      assert.equal(others.length, 0);
      assert.deepEqual([only!.value.baseSize, only!.slot, only!.commitment], [10n, 103, "finalized"]);
      assert.deepEqual(amountsOf(track(live, commitment)), { [ALICE]: 10n });
    }
    assert.equal(live.status().unfinalizedTransactions, 0);
  }
  // Long after finality its signature is no longer remembered, but its trade still is.
  const old = feed({ limits: { maxUnfinalizedSlots: 5 } });
  old.observe(finalized);
  old.finalizedThrough(500);
  old.observe({ ...confirmed, events: [{ ...confirmed.events[0]!, slot: 498 }], transactions: [reply({ tx: 1, slot: 498, balances: [[ALICE, 0n, 99n]] })] });
  assert.deepEqual(signaturesOf(track(old, "confirmed")), [signature(1)]);
  assert.deepEqual(amountsOf(track(old, "confirmed")), { [ALICE]: 10n });
  const live = feed();
  live.observe(finalized);
  live.observe(seenAs("confirmed", { tx: 1, slot: 106, mint: OTHER_MINT }));
  assert.deepEqual([...live.read().projects.keys()], [idOf(MINT)], "on the fork that lost, it traded another token");
  // One transaction cannot be finalized twice.
  const before = live.read();
  live.observe(seenAs("finalized", { tx: 1, slot: 104, balances: [[ALICE, 0n, 11n]] }));
  assert.deepEqual(live.read().projects, before.projects);
  assert.equal(live.status().counts.contradictory, 1);
});

test("a finalized transaction without a trade removes its confirmed copies, in either order", () => {
  const confirmed = seenAs("confirmed", { tx: 1, slot: 105, balances: [[ALICE, 0n, 99n]] });
  const other = seenAs("confirmed", { tx: 2, slot: 104, balances: [[BOB, 0n, 1n]] });
  for (const [name, final] of Object.entries(withoutTrade({ tx: 1, slot: 106, balances: [[ALICE, 0n, 0n]] }))) {
    for (const order of [[confirmed, final], [final, confirmed]]) {
      const live = feed();
      for (const observation of order) live.observe(observation);
      assert.equal(live.read().projects.size, 0, name);
      assert.equal(live.status().unfinalizedTransactions, 0, name);
      const { revision } = live.read();
      live.observe(final);
      assert.equal(live.read().revision, revision, "a repeat is not a change");
    }
    const live = feed();
    for (const observation of [other, confirmed, final]) live.observe(observation);
    assert.deepEqual(signaturesOf(track(live, "confirmed")), [signature(2)], "another transaction of the token stays");
    assert.deepEqual(amountsOf(track(live, "confirmed")), { [BOB]: 1n });

    // The same through the callbacks of a live indexer, whose decoder finds no trade.
    const connected = feed();
    const port = connected.connect({ programId: PUMP, decode: () => ({ trades: [] }) });
    connected.observe(confirmed);
    port.decode(final.transactions![0]);
    port.commit({ events: [] });
    assert.equal(connected.read().projects.size, 0, name);
    assert.equal(connected.status().unfinalizedTransactions, 0, name);
  }
});

test("a balance or list that rests on a confirmed transaction does not say finalized", () => {
  const live = feed();
  const commitments = () => holdersOf(track(live, "confirmed")).accounts.map(row => row.commitment);
  live.observe(seenAs("confirmed", { tx: 1, slot: 10, balances: [[ALICE, 5n, 9n]] }));
  live.observe(seenAs("finalized", { tx: 2, slot: 10, balances: [[ALICE, 9n, 12n]] }));
  assert.deepEqual(amountsOf(track(live, "confirmed")), { [ALICE]: 12n });
  assert.deepEqual(commitments(), ["confirmed"], "the order of the two changes rests on the confirmed one");
  // This path ends where it began, so the balance rests on the slot before.
  live.observe(seenAs("finalized", { tx: 3, slot: 11, balances: [[ALICE, 12n, 20n]] }, { tx: 4, slot: 11, balances: [[ALICE, 20n, 12n]] }));
  assert.deepEqual(commitments(), ["confirmed"]);
  const { tradeHistory, holderSnapshot } = track(live, "confirmed");
  assert.deepEqual([tradeHistory.commitment, holderSnapshot.commitment], ["confirmed", "confirmed"]);
  assert.deepEqual(value(tradeHistory).map(item => item.commitment).sort(), ["confirmed", "finalized", "finalized", "finalized"]);
  live.observe(seenAs("finalized", { tx: 5, slot: 12, balances: [[ALICE, 12n, 13n]] }));
  assert.deepEqual(commitments(), ["finalized"], "one finalized change is enough on its own");
});

test("the newest of several forks counts, and a rollback brings back the one before", () => {
  const older = seenAs("confirmed", { tx: 1, slot: 100, balances: [[ALICE, 0n, 10n]] });
  const newer = seenAs("confirmed", { tx: 1, slot: 105, balances: [[ALICE, 0n, 20n]], mint: OTHER_MINT });
  for (const order of [[older, newer], [newer, older]]) {
    const live = feed();
    for (const observation of order) live.observe(observation);
    assert.deepEqual([...live.read().projects.keys()], [idOf(OTHER_MINT)]);
    assert.deepEqual(amountsOf(track(live, "confirmed", OTHER_MINT)), { [ALICE]: 20n });
    live.rollback({ slot: 102 });
    assert.deepEqual([...live.read().projects.keys()], [idOf(MINT)]);
    assert.deepEqual(amountsOf(track(live, "confirmed")), { [ALICE]: 10n });
  }
});

test("an unfinalized transaction expires, even when its program is quiet", () => {
  const live = feed({ limits: { maxUnfinalizedSlots: 20 } });
  live.observe(seenAs("confirmed", { tx: 1, slot: 100 }, { tx: 2, slot: 101 }));
  live.finalizedThrough(120);
  assert.deepEqual(signaturesOf(track(live, "confirmed")), [signature(2)]);
  assert.equal(live.read().finalizedSlot, 120);
  live.finalizedThrough(90);
  assert.equal(live.read().finalizedSlot, 120, "finality does not go back");
  live.observe(seenAs("confirmed", { tx: 1, slot: 100 }));
  assert.deepEqual(signaturesOf(track(live, "confirmed")), [signature(2)], "a late copy does not bring it back");
  live.finalizedThrough(121);
  assert.equal(live.read().projects.size, 0);
  assert.equal(live.status().counts.expired, 3);
  assert.throws(() => live.finalizedThrough(-1), RangeError);
});

test("changes of one account in one slot are put in order by their balances or not shown", () => {
  const holders = (...specs: readonly Spec[]) => {
    const live = feed();
    for (const spec of specs) live.observe(seenAs("finalized", spec));
    return holdersOf(track(live, "finalized"));
  };
  const at = (tx: number, before: bigint, after: bigint, more: Partial<Spec> = {}): Spec => ({ tx, slot: 50, balances: [[ALICE, before, after]], ...more });
  const amount = (fact: LiveHolderFact) => fact.accounts[0]?.amount;

  assert.equal(amount(holders(at(3, 12n, 30n), at(1, 5n, 9n), at(2, 9n, 12n))), 30n);
  // The path passes 9 twice, so 9 is not the end just because one change ends there.
  assert.equal(amount(holders(at(1, 9n, 4n), at(2, 5n, 9n), at(3, 4n, 9n), at(4, 9n, 1n))), 1n);
  assert.equal(amount(holders(at(1, 5n, 9n, { position: 7 }), at(2, 9n, 5n, { position: 2 }))), 9n, "block positions decide when all are known");

  const loop = [at(1, 5n, 9n), at(2, 9n, 5n)];
  assert.deepEqual(holders(...loop).unsettledAccounts, [{ address: ALICE, slot: 50, commitment: "finalized", reason: "order-unknown" }]);
  assert.deepEqual(holders(...loop).accounts, []);
  assert.equal(amount(holders(...loop, { tx: 9, slot: 40, balances: [[ALICE, 0n, 5n]] })), 5n, "the balance from before the slot tells the start");
  assert.equal(holders(...loop, { tx: 9, slot: 40, balances: [[ALICE, 0n, 6n]] }).unsettledAccounts.length, 1, "a change between the slots was missed");
  assert.equal(holders(at(1, 5n, 9n), at(2, 11n, 30n)).unsettledAccounts.length, 1, "a change inside the slot was missed");
  assert.equal(holders(at(1, 5n, 9n), at(2, 20n, 30n), at(3, 30n, 20n)).unsettledAccounts.length, 1, "nothing says how the balance got from 9 to 20");
});

test("balances that were not read stay unknown and never become zero", () => {
  const live = feed();
  live.observe(seenAs("finalized", { tx: 1, slot: 10, balances: null }));
  assert.equal(track(live, "finalized").holderSnapshot.status, "unknown");
  live.observe(seenAs("finalized", { tx: 2, slot: 11, balances: [[ALICE, 4n, 10n], [BOB, 8n, null]] }));
  const holders = holdersOf(track(live, "finalized"));
  assert.deepEqual(holders.accounts.map(row => [row.address, row.amount]), [[ALICE, 10n]], "an account missing afterwards was closed");
  assert.equal(holders.unreadTrades, 1);
  assert.equal(holders.coverage, "partial");
  assert.equal("observedSupply" in holders, false, "amounts of different slots have no honest sum");

  const good = reply({ tx: 3, slot: 12, balances: [[ALICE, 10n, 77n]] });
  const entry = good.meta.postTokenBalances![0]!;
  const bad: Record<string, unknown> = {
    "an index outside the account list": { ...good.meta, postTokenBalances: [{ ...entry, accountIndex: 5 }] },
    "the same account twice": { ...good.meta, postTokenBalances: [entry, entry] },
    "an amount that is a number": { ...good.meta, postTokenBalances: [{ ...entry, uiTokenAmount: { amount: 77, decimals: 6 } }] },
    "a leading zero": { ...good.meta, postTokenBalances: [{ ...entry, uiTokenAmount: { amount: "077", decimals: 6 } }] },
    "more than u64": { ...good.meta, postTokenBalances: [{ ...entry, uiTokenAmount: { amount: "18446744073709551616", decimals: 6 } }] },
    "other decimals afterwards": { ...good.meta, postTokenBalances: [{ ...entry, uiTokenAmount: { amount: "77", decimals: 9 } }] },
    "a mint that is no address": { ...good.meta, postTokenBalances: [{ ...entry, mint: "mint" }] },
    "no list afterwards": { ...good.meta, postTokenBalances: null },
    "no metadata": null,
  };
  for (const [name, meta] of Object.entries(bad)) {
    const checked = feed();
    checked.observe(seenAs("finalized", { tx: 2, slot: 11, balances: [[ALICE, 4n, 10n]] }));
    checked.observe({ ...seenAs("finalized", { tx: 3, slot: 12 }), transactions: [{ ...good, meta }] });
    assert.deepEqual(amountsOf(track(checked, "finalized")), { [ALICE]: 10n }, name);
    assert.equal(holdersOf(track(checked, "finalized")).unreadTrades, 1, name);
  }
  // Balances of another slot do not belong to this observation.
  live.observe({ ...seenAs("finalized", { tx: 3, slot: 12 }), transactions: [{ ...good, slot: 13 }] });
  assert.deepEqual(amountsOf(track(live, "finalized")), { [ALICE]: 10n });
});

test("accounts from a lookup table are found in both reply shapes", () => {
  const balances: readonly Balance[] = [[ALICE, 0n, 1n], [BOB, 0n, 2n], [VAULT, 9n, 3n]];
  const whole = reply({ tx: 1, slot: 10, balances });
  const loadedAddresses = { writable: [BOB], readonly: [VAULT] };
  const listed = { ...whole, meta: { ...whole.meta, loadedAddresses } };
  const apart = { ...listed, transaction: { message: { accountKeys: [{ pubkey: ALICE }] }, signatures: [signature(1)] } };
  const { signature: _, ...unnamed } = apart;
  const lost = { ...apart, meta: whole.meta };
  const outside = { ...listed, meta: { ...listed.meta, postTokenBalances: [{ ...listed.meta.postTokenBalances![0]!, accountIndex: 3 }] } };
  for (const [transaction, expected] of [[listed, true], [apart, true], [unnamed, true], [lost, false], [outside, false]] as const) {
    const live = feed();
    live.observe({ ...seenAs("finalized", { tx: 1, slot: 10 }), transactions: [transaction] });
    const { holderSnapshot } = track(live, "finalized");
    if (expected) assert.deepEqual(amountsOf(track(live, "finalized")), { [VAULT]: 3n, [BOB]: 2n, [ALICE]: 1n });
    else assert.equal(holderSnapshot.status, "unknown", "nobody knows whose balances these are");
  }
});

test("only balances of the traded token count, so token order does not matter", () => {
  const first = { ...seenAs("finalized", { tx: 1, slot: 10 }), transactions: [reply({ tx: 1, slot: 10, mint: OTHER_MINT, balances: [[BOB, 0n, 5n]] })] };
  const second = seenAs("finalized", { tx: 2, slot: 11, mint: OTHER_MINT, balances: [[ALICE, 0n, 1n]] });
  const forward = feed(), backward = feed();
  for (const observation of [first, second]) forward.observe(observation);
  for (const observation of [second, first]) backward.observe(observation);
  assert.deepEqual(content(forward), content(backward));
  assert.deepEqual(amountsOf(track(forward, "finalized", OTHER_MINT)), { [ALICE]: 1n });

  // One transaction trades both tokens, closes an account of the first and reopens it for the second.
  const both = feed();
  const swap = reply({ tx: 3, slot: 12, balances: [[BOB, 5n, 7n]] });
  const opened = { ...swap.meta.postTokenBalances![0]!, mint: OTHER_MINT };
  both.observe({ commitment: "finalized", programId: PUMP, events: [trade({ tx: 3, slot: 12 }), trade({ tx: 3, slot: 12, mint: OTHER_MINT }, 1)],
    transactions: [{ ...swap, meta: { ...swap.meta, postTokenBalances: [opened] } }] });
  assert.deepEqual(amountsOf(track(both, "finalized")), {});
  assert.deepEqual(amountsOf(track(both, "finalized", OTHER_MINT)), { [BOB]: 7n });
});

test("unknown trade fields stay unknown and an unreadable trade stays visible", () => {
  const live = feed();
  live.observe({ commitment: "finalized", programId: PUMP, events: [
    trade({ tx: 1, slot: 10, payload: { price: null, quoteSize: undefined, quoteMint: "unknown", side: undefined, trader: undefined, layout: "extended-unknown" } }),
    trade({ tx: 2, slot: 11, payload: { quoteSize: 0n } }),
    trade({ tx: 3, slot: 12, payload: { baseSize: 1n << 64n } }),
    trade({ tx: 4, slot: 13, payload: { trader: "nobody" } }),
    trade({ tx: 5, slot: 14, payload: { quoteMint: MINT } }),
  ] });
  const from = track(live, "finalized");
  const [unpriced, zero, ...others] = tradesOf(from);
  assert.equal(others.length, 0);
  assert.deepEqual([unpriced!.price.status, unpriced!.quoteSize.status, unpriced!.side.status, unpriced!.pool.status], ["unknown", "unknown", "unknown", "unknown"]);
  assert.equal("quoteMint" in unpriced!, false);
  assert.equal("trader" in unpriced!, false);
  assert.equal(unpriced!.layout, "extended-unknown");
  assert.equal(value(zero!.quoteSize), 0n, "an observed zero is not unknown");
  assert.deepEqual(from.unavailableEvents.map(item => [item.slot, item.status, item.status === "unavailable" && item.reason]),
    [12, 13, 14].map(slot => [slot, "unavailable", "Trade payload could not be read"]));
  assert.equal(value(from.lastObservedActivity), time(blockTime(11)));

  // A delivery with a readable payload settles it, in either order.
  live.observe(seenAs("finalized", { tx: 4, slot: 13 }));
  live.observe({ commitment: "finalized", programId: PUMP, events: [trade({ tx: 4, slot: 13, payload: { trader: "nobody" } })] });
  assert.deepEqual(track(live, "finalized").unavailableEvents.map(item => item.slot), [12, 14]);
});

test("observations of one transaction complete each other, and a contradiction is not shown", () => {
  const spec: Spec = { tx: 1, slot: 10, balances: [[ALICE, 0n, 7n]] };
  const bare = { ...seenAs("finalized", spec), events: [trade({ ...spec, payload: { trader: undefined } })], transactions: [] };
  const joined = feed();
  joined.observe(bare);
  joined.observe(seenAs("finalized", { ...spec, position: 3 }));
  assert.equal(tradesOf(track(joined, "finalized"))[0]!.trader, ALICE);
  assert.equal(tradesOf(track(joined, "finalized"))[0]!.transactionIndex, 3);
  assert.deepEqual(amountsOf(track(joined, "finalized")), { [ALICE]: 7n });
  joined.observe(bare);
  assert.equal(tradesOf(track(joined, "finalized"))[0]!.trader, ALICE, "a poorer copy takes nothing away");

  for (const commitment of ["confirmed", "finalized"] as const) {
    const one = seenAs(commitment, spec);
    const two = seenAs(commitment, { ...spec, balances: [[ALICE, 0n, 8n]], payload: { quoteSize: 6n } });
    const both = { ...one, events: [...one.events, ...two.events], transactions: [...one.transactions!, ...two.transactions!] };
    for (const order of [[one, two], [two, one], [one, two, one], [both]]) {
      const live = feed();
      for (const observation of order) live.observe(observation);
      const from = track(live, commitment);
      assert.equal(from.tradeHistory.status, "unknown");
      assert.deepEqual(from.unavailableEvents.map(item => item.status === "unavailable" && item.reason), ["Observations of this trade contradict each other"]);
      assert.deepEqual(holdersOf(from).unsettledAccounts.map(row => [row.address, row.reason]), [[ALICE, "disputed"]]);
      assert.deepEqual(holdersOf(from).accounts, []);
    }
  }
});

test("synthetic data cannot enter a live read model, and live data cannot enter a synthetic one", () => {
  const live = feed();
  live.observe(seenAs("finalized", { tx: 1, slot: 10 }));
  const before = live.read();
  const good = trade({ tx: 2, slot: 11 });
  const spec: Spec = { tx: 2, slot: 11 };
  const marked = (events: readonly unknown[]) => ({ commitment: "finalized", programId: PUMP, events }) as LiveObservation;
  const refused: readonly LiveObservation[] = [
    marked([good, { ...good, synthetic: true }]),
    marked([good, Object.assign(Object.create({ synthetic: true }), good)]),
    marked([good, { ...good, synthetic: undefined }]),
    marked([good, { ...good, payload: { ...good.payload as object, synthetic: true } }]),
    marked([good, fixture(signature(3), 12, { type: "trade", baseSize: 1n, quoteSize: 1n })]),
    { ...seenAs("finalized", spec), synthetic: true } as LiveObservation,
    { ...seenAs("finalized", spec), transactions: [{ ...reply(spec), synthetic: true }] },
  ];
  for (const observation of refused) assert.throws(() => live.observe(observation), /Synthetic .* cannot enter a live read model/);
  const port = live.connect({ programId: PUMP, decode: () => "decoded" });
  assert.throws(() => port.decode({ synthetic: true }), /Synthetic transaction/);
  assert.throws(() => port.commit({ events: [], synthetic: true } as never), /Synthetic batch/);
  assert.deepEqual(live.read(), before, "a refused delivery leaves nothing behind, its good events included");
  live.observe(marked([{ ...good, synthetic: false }]));
  assert.equal(signaturesOf(track(live, "finalized")).length, 2);

  const model = live.read();
  assert.throws(() => discover(model as unknown as Projection, { commitment: "finalized" }), /synthetic projection provenance/);
  assert.throws(() => projectEvents({ synthetic: false as never, read: () => [] }), /synthetic/i);
  assert.throws(() => fixtureTradeFromIndexer(good, { synthetic: false as never, projectId: "p", chain: "solana-devnet", mint: MINT,
    programId: PUMP, commitment: "finalized", observedAt: time(1) }), /explicitly bound synthetic/);
  const synthetic = projectEvents({ synthetic: true, read: () => [fixture("s", 1, { type: "trade", baseSize: 1n, quoteSize: 1n })] });
  assert.throws(() => discoverLive(synthetic as unknown as LiveReadModel, { commitment: "confirmed" }), /live read model/);
});

test("only devnet and localnet, enabled programs and matching sources are admitted", () => {
  for (const network of ["mainnet", "mainnet-beta", "testnet", "synthetic", "", undefined]) {
    assert.throws(() => new LiveProjectionFeed({ network: network as never }), RangeError);
  }
  assert.equal(new LiveProjectionFeed({ network: "localnet" }).read().chain, "solana-localnet");
  const registry = parseProgramRegistry([...createProgramRegistry().values()].map(entry => ({ ...entry, enabled: entry.programId !== PUMP_SWAP })));
  const stages: unknown[] = [];
  const telemetry = new PipelineObserver({ logger: { log: () => {} } as never, metrics: { pipeline: (...stage: unknown[]) => stages.push(stage) } as never });
  const live = feed({ registry, telemetry });
  for (const programId of [PUMP_SWAP, address("no program"), ""]) {
    assert.throws(() => live.connect({ programId, decode: () => null }), /Unknown or disabled/);
    assert.throws(() => live.observe({ commitment: "finalized", programId, events: [] }), /Unknown or disabled/);
  }
  const good = trade({ tx: 1, slot: 10 });
  live.observe({ commitment: "finalized", programId: PUMP, events: [good,
    trade({ tx: 2, slot: 10, program: LAUNCHLAB }),
    { ...good, id: eventId(good.signature, 0, "pumpfun", "launch"), kind: "launch" },
    { ...good, id: "x:0", signature: "x" }, { ...good, mint: "mint" }, { ...good, mint: undefined }, { ...good, slot: -1 },
    { ...good, blockTime: 1.5 }, { ...good, blockTime: 1e15 }, { ...good, id: "other" }, null as never] });
  assert.deepEqual(signaturesOf(track(live, "finalized")), [signature(1)]);
  assert.deepEqual(live.status().counts.refused, { "invalid-event": 8, "unsupported-kind": 1, "venue-source-mismatch": 1, "failed-transaction": 0 });
  assert.deepEqual(stages, [["decoded", 1, "pumpfun"], ["quarantined", 10, "pumpfun"], ["deduplicated", 0, "pumpfun"]]);
  const failed = reply({ tx: 3, slot: 11 });
  live.observe({ ...seenAs("finalized", { tx: 3, slot: 11 }), transactions: [{ ...failed, meta: { ...failed.meta, err: { InstructionError: [0, "Custom"] } } }] });
  assert.equal(signaturesOf(track(live, "finalized")).length, 1, "a failed transaction moved nothing");
  assert.equal(live.status().counts.refused["failed-transaction"], 1);
});

test("a delivery that is not usable as a whole changes nothing", () => {
  const live = feed();
  live.observe(seenAs("finalized", { tx: 1, slot: 10 }));
  const before = [live.read(), live.status()];
  const good = seenAs("finalized", { tx: 2, slot: 11 });
  const broken: readonly unknown[] = [null, {}, { ...good, events: "events" }, { ...good, commitment: "processed" }, { ...good, commitment: undefined },
    { ...good, transactions: {} }, { ...good, gaps: {} }, { ...good, gaps: [{ range: { from: 5, to: 4 } }] }, { ...good, gaps: [{}] }];
  for (const observation of broken) assert.throws(() => live.observe(observation as LiveObservation));
  assert.deepEqual([live.read(), live.status()], before);
  let clock = Number.NaN;
  const unset = feed({ now: () => clock });
  assert.throws(() => unset.observe(good), RangeError);
  assert.equal(unset.read().projects.size, 0);
  clock = NOW;
  unset.observe(good);
  assert.equal(unset.read().projects.size, 1);
  for (const limit of [0, -1, 1.5, Infinity]) assert.throws(() => feed({ limits: { maxTokens: limit } }), RangeError);
});

test("limits leave out old and small items and never show an outdated value", () => {
  const few = feed({ limits: { maxTradesPerToken: 3 } });
  for (const tx of [4, 1, 5, 3, 2]) few.observe(seenAs("finalized", { tx, slot: 10 + tx }));
  assert.deepEqual(signaturesOf(track(few, "finalized")), [3, 4, 5].map(signature));
  assert.equal(track(few, "finalized").tradeHistory.coverage, "truncated");
  few.observe(seenAs("confirmed", { tx: 6, slot: 20 }));
  assert.deepEqual(signaturesOf(track(few, "confirmed")), [4, 5, 6].map(signature));
  assert.deepEqual(signaturesOf(track(few, "finalized")), [3, 4, 5].map(signature));

  const accounts = feed({ limits: { maxAccountsPerToken: 10 } });
  const at = (n: number) => address("holder " + n);
  for (let n = 1; n <= 11; n++) accounts.observe(seenAs("finalized", { tx: n, slot: 100 + n, balances: [[at(n), 0n, n === 5 ? 0n : BigInt(n)]] }));
  const kept = holdersOf(track(accounts, "finalized"));
  assert.deepEqual(kept.accounts.map(row => row.amount), [11n, 10n, 9n, 8n, 7n, 6n, 4n, 3n, 2n], "the empty account and the smallest one go first");
  assert.equal(kept.truncated, true);
  accounts.observe(seenAs("finalized", { tx: "late", slot: 100, balances: [[at(1), 0n, 500n]] }));
  assert.equal(amountsOf(track(accounts, "finalized"))[at(1)], undefined, "an older balance of a dropped account would be outdated");
  accounts.observe(seenAs("finalized", { tx: "new", slot: 200, balances: [[at(1), 1n, 600n]] }));
  assert.equal(amountsOf(track(accounts, "finalized"))[at(1)], 600n);

  const tokens = feed({ limits: { maxTokens: 2 } });
  const mint = (n: number) => address("token " + n);
  for (const n of [1, 2, 3]) tokens.observe(seenAs("finalized", { tx: n, slot: 10 * n, mint: mint(n) }));
  assert.deepEqual([...tokens.read().projects.keys()], [idOf(mint(3))]);
  tokens.observe(seenAs("finalized", { tx: "late", slot: 15, mint: mint(1) }));
  assert.equal(tokens.read().projects.size, 1, "an old trade does not bring a dropped token back");
  assert.equal(tokens.status().counts.forgotten, 1);
  tokens.observe(seenAs("finalized", { tx: "again", slot: 40, mint: mint(1), balances: [[BOB, 0n, 2n]] }));
  assert.equal(tokens.read().projects.size, 2);
  tokens.observe(seenAs("finalized", { tx: "older", slot: 12, mint: mint(1), balances: [[ALICE, 0n, 500n]] }));
  assert.deepEqual(amountsOf(track(tokens, "finalized", mint(1))), { [BOB]: 2n }, "the feed may have dropped a newer balance with the token");

  // The token was gone for a while, so the new list may be incomplete. The reader must see that.
  for (const commitment of ["confirmed", "finalized"] as const) {
    const back = track(tokens, commitment, mint(1));
    assert.deepEqual(tradesOf(back).map(item => item.signature), [signature("older"), signature("again")]);
    assert.deepEqual([back.tradeHistory.coverage, holdersOf(back).truncated, back.holderSnapshot.coverage], ["truncated", true, "truncated"]);
    assert.equal(holdersOf(back).unreadTrades, 0, "the balances were read, so only the flag tells that one is missing");
  }

  const open = feed({ limits: { maxTransactions: 10 } });
  for (let n = 1; n <= 11; n++) open.observe(seenAs("confirmed", { tx: n, slot: n }));
  assert.equal(open.status().unfinalizedTransactions, 9);
  assert.deepEqual(signaturesOf(track(open, "confirmed")).slice(0, 1), [signature(3)]);
  for (let n = 20; n <= 31; n++) open.observe(seenAs("finalized", { tx: n, slot: n }));
  assert.equal(open.status().unfinalizedTransactions, 0, "without the finalized signatures a late copy would look new");
  open.observe(seenAs("confirmed", { tx: 20, slot: 20 }));
  assert.equal(open.status().unfinalizedTransactions, 0);
});

test("holders say truncated once an account limit can hide a balance", () => {
  const at = (n: number) => address("holder " + n);
  const full = () => {
    const live = feed({ limits: { maxAccountsPerToken: 2 } });
    for (const n of [1, 2]) live.observe(seenAs("finalized", { tx: n, slot: 100 + n, balances: [[at(n), BigInt(n), 0n]] }));
    return live;
  };
  const exact = holdersOf(track(full(), "finalized"));
  assert.deepEqual([exact.truncated, exact.accounts.length], [false, 0], "nothing was left out yet");

  // Only empty accounts are dropped. After that, an older balance of an unlisted account is refused.
  const late: Spec = { tx: "late", slot: 101, balances: [[at(9), 0n, 600n]] };
  for (const commitment of ["confirmed", "finalized"] as const) {
    const live = full();
    live.observe(seenAs("finalized", { tx: 3, slot: 103, balances: [[at(3), 0n, 3n]] }));
    live.observe(seenAs(commitment, late));
    const from = track(live, commitment);
    assert.ok(tradesOf(from).some(item => item.signature === signature("late")), "the trade itself is listed");
    assert.deepEqual(amountsOf(from), { [at(3)]: 3n });
    assert.deepEqual([holdersOf(from).truncated, holdersOf(from).unreadTrades, from.holderSnapshot.coverage], [true, 0, "truncated"]);
    const { revision } = live.read();
    for (const n of [1, 2]) live.observe(seenAs("finalized", { tx: n, slot: 100 + n, balances: [[at(n), BigInt(n), 0n]] }));
    live.observe(seenAs(commitment, late));
    assert.equal(live.read().revision, revision, "a repeat after the limit is not a change");
  }
});

test("subscribers get every change, and a failing one does not stop the source or the others", () => {
  const live = feed();
  live.observe(seenAs("finalized", { tx: 1, slot: 10 }));
  const heard: [number, readonly string[]][] = [];
  assert.throws(() => live.subscribe(() => { throw new Error("not ready"); }), /not ready/);
  const stop = live.subscribe(() => { if (heard.length > 0) { live.observe(seenAs("finalized", { tx: 9, slot: 9 })); } });
  const listener = (model: LiveReadModel, change: { changed: readonly string[] }) => {
    heard.push([model.revision, change.changed]);
    (model.projects as Map<string, unknown>).clear();
  };
  live.subscribe(listener);
  assert.throws(() => live.subscribe(listener), /Invalid projection subscription/);
  live.observe(seenAs("finalized", { tx: 2, slot: 11, mint: OTHER_MINT }));
  live.observe(seenAs("finalized", { tx: 2, slot: 11, mint: OTHER_MINT }));
  assert.deepEqual(heard, [[1, [idOf(MINT)]], [2, [idOf(OTHER_MINT)]]], "a repeat is not a change");
  assert.equal(live.status().counts.subscriberFailures, 1, "a call back into the feed is refused");
  assert.equal(signaturesOf(track(live, "finalized")).length, 1);
  assert.equal(live.read().projects.size, 2, "a subscriber cannot empty the model of others");
  assert.throws(() => { (track(live, "finalized").evidenceReferences as unknown[]).push(1); }, TypeError);
  stop();
  live.observe(seenAs("finalized", { tx: 3, slot: 12 }));
  assert.equal(live.status().counts.subscriberFailures, 1);
  assert.equal(heard.length, 3);
});

test("reported gaps stay visible until the missing transaction is delivered", () => {
  const live = feed({ limits: { maxGaps: 3 } });
  const port = live.connect({ programId: PUMP, decode: () => ({ trades: [] }) });
  const hole = (tx: number, slot: number) => ({ range: { from: slot, to: slot }, holes: [{ signature: signature(tx), slot }] });
  const finalized = () => live.read().streamCoverage[1]!;
  port.commit({ events: [], gaps: [{ range: { from: 20, to: 30 }, holes: [] }, hole(1, 40), hole(2, 41), { range: { from: 28, to: 33 } }] });
  assert.deepEqual([finalized().gaps, finalized().missingTransactions, finalized().window], [[{ from: 20, to: 33 }, { from: 40, to: 41 }], 2, null]);
  live.observe(seenAs("confirmed", { tx: 1, slot: 40 }));
  assert.equal(finalized().missingTransactions, 2, "a confirmed copy can still disappear");
  live.observe(seenAs("finalized", { tx: 1, slot: 40 }));
  port.decode(reply({ tx: 2, slot: 41 }));
  port.commit({ events: [], incomplete: { transactions: 2 } });
  assert.deepEqual([finalized().gaps, finalized().missingTransactions], [[{ from: 20, to: 33 }], 0], "a transaction without a trade was delivered too");
  assert.equal(live.status().counts.incomplete, 2);
  const { revision } = live.read();
  port.commit({ events: [], gaps: [hole(1, 40), { range: { from: 21, to: 22 } }] });
  assert.equal(live.read().revision, revision, "a gap report that is already settled or known");

  // Over the limit the report gets coarser. It never forgets a slot.
  for (const slot of [50, 60, 70, 80, 90]) port.commit({ events: [], gaps: [{ range: { from: slot, to: slot + 1 } }] });
  assert.deepEqual(finalized().gaps, [{ from: 20, to: 71 }, { from: 80, to: 81 }, { from: 90, to: 91 }]);
  port.commit({ events: [], gaps: [101, 102, 103, 104].map(slot => hole(slot, slot)) });
  assert.equal(finalized().missingTransactions, 2);
  for (const slot of [101, 102, 103, 104]) assert.ok(finalized().gaps.some(gap => gap.from <= slot && gap.to >= slot));
  port.commit({ events: [], gaps: [{ range: { from: 200, to: 201 }, holes: [{ signature: "unusable", slot: 200 }] }] });
  assert.ok(finalized().gaps.some(gap => gap.from <= 200 && gap.to >= 201), "a hole nobody can name is still a gap");
});

test("live discovery groups, filters, sorts and pages by what was observed", () => {
  const live = feed();
  const mint = (n: number) => address("listed " + n);
  live.observe(seenAs("finalized", { tx: 1, slot: 10, mint: mint(1) }, { tx: 2, slot: 30, mint: mint(2) }));
  live.observe(seenAs("finalized", { tx: 3, slot: 20, mint: mint(1), program: PUMP_SWAP, payload: {} }));
  live.observe(seenAs("confirmed", { tx: 4, slot: 40, mint: mint(3), balances: [[ALICE, 0n, 1n]] }));
  const ids = (query: Parameters<typeof discoverLive>[1]) => discoverLive(live.read(), query).items.map(row => row.id);
  assert.deepEqual(ids({ commitment: "confirmed" }), [3, 2, 1].map(n => idOf(mint(n))), "newest activity first");
  assert.deepEqual(ids({ commitment: "finalized" }), [2, 1].map(n => idOf(mint(n))), "a token seen only as confirmed has no finalized row");
  assert.deepEqual(ids({ commitment: "finalized", groups: ["new"] }), [idOf(mint(2))]);
  // The newest trade of the first token was in a pool. That does not prove a graduation.
  assert.deepEqual(ids({ commitment: "finalized", groups: ["unknown"] }), [idOf(mint(1))]);
  assert.deepEqual(ids({ commitment: "finalized", groups: ["graduated"] }), []);
  assert.deepEqual(ids({ commitment: "finalized", programIds: [PUMP] }), [2, 1].map(n => idOf(mint(n))));
  assert.deepEqual(ids({ commitment: "finalized", programIds: [PUMP_SWAP] }), [idOf(mint(1))]);
  assert.deepEqual(ids({ commitment: "finalized", chain: "solana-localnet" }), []);
  const first = discoverLive(live.read(), { commitment: "confirmed", limit: 2 });
  assert.deepEqual(first.items.length, 2);
  assert.deepEqual(ids({ commitment: "confirmed", limit: 2, cursor: first.nextCursor! }), [idOf(mint(1))]);
  assert.equal(first.revision, live.read().revision);

  const aged = discoverLive(live.read(), { commitment: "confirmed", asOf: new Date(NOW + 60_000).toISOString(), holderFreshnessLimitSeconds: 59 });
  assert.deepEqual(aged.items.map(row => row.interpretation.holderAge.freshness), ["stale", "unknown", "unknown"]);
  assert.equal(aged.items[0]!.interpretation.holderAge.ageSeconds, 60);
  const empty = feed().read();
  assert.deepEqual(discoverLive(empty, { commitment: "finalized" }).items, []);
  assert.throws(() => discoverLive(empty, { commitment: "processed" as never }), /Explicit commitment/);
  assert.throws(() => discoverLive(empty, { commitment: "finalized", sort: "volume" as never }), /Unknown discovery sort/);
  assert.throws(() => discoverLive(empty, { commitment: "finalized", holderFreshnessLimitSeconds: -1 }), /freshness limit/);
});

test("a transaction signature is the base58 form of exactly 64 bytes", () => {
  // The rule before one decode was enough: the text also had to come back from its own bytes.
  const roundTrips = (text: string): boolean => {
    if (text.length < 64 || text.length > 88) return false;
    try {
      const bytes = decodeBase58(text);
      return bytes.length === 64 && encodeBase58(bytes) === text;
    } catch { return false; }
  };
  const check = (text: string, expected: boolean, label: string): void => {
    assert.equal(isTransactionSignature(text), expected, label);
    assert.equal(roundTrips(text), expected, label + ", by the round trip");
  };
  const bytesOf = (length: number, label: number): Uint8Array =>
    createHash("shake256", { outputLength: length }).update("signature bytes " + label).digest();
  for (let i = 0; i < 300; i += 1) {
    check(encodeBase58(bytesOf(64, i)), true, "64 bytes, " + i);
    check(encodeBase58(bytesOf(63, i)), false, "63 bytes, " + i);
    check(encodeBase58(bytesOf(65, i)), false, "65 bytes, " + i);
    check(encodeBase58(bytesOf(64, i).fill(0, 0, i % 65)), true, "64 bytes, the first " + i % 65 + " zero");
  }
  check(encodeBase58(new Uint8Array(64).fill(255)), true, "the largest signature");
  check(encodeBase58(new Uint8Array(64)), true, "all zero");
  // These two have as many characters as a signature can have. Only the byte count refuses them.
  const over = encodeBase58(Uint8Array.of(1, ...new Uint8Array(64)));
  const under = encodeBase58(new Uint8Array(63).fill(255));
  assert.deepEqual([over.length, under.length], [88, 87]);
  check(over, false, "2^512 needs 65 bytes");
  check(under, false, "63 bytes of 0xff");
  for (const length of [0, 1, 63, 65, 88, 89]) check("1".repeat(length), false, length + " ones");

  const good = signature("good");
  for (const char of ["0", "O", "I", "l", " ", "\u0000", "\u0131", "\ud83d"]) {
    for (const at of [0, 40, good.length - 1]) check(good.slice(0, at) + char + good.slice(at + 1), false, JSON.stringify(char) + " at " + at);
  }
  check(good + " ", false, "a trailing space");
  const untouched = new Proxy({}, { get() { throw new Error("read"); } });
  for (const value of [undefined, null, 64, 64n, true, Symbol("s"), [good], new String(good), { length: 64 }, decodeBase58(good), untouched]) {
    assert.equal(isTransactionSignature(value), false);
  }
});

test("a signature check makes one conversion and uses no BigInt", () => {
  const text = signature("one conversion");
  const once = conversions(() => decodeBase58(text));
  assert.deepEqual(once, { limbArrays: 1, bigInts: 0 });
  assert.deepEqual(conversions(() => assert.ok(isTransactionSignature(text))), once);
});

/** Counts what a base58 conversion allocates: one limb array on the fixed path, one BigInt per digit on the other. */
function conversions(run: () => unknown): { limbArrays: number; bigInts: number } {
  const { BigInt: bigInt, Uint16Array: limbs } = globalThis;
  const count = { limbArrays: 0, bigInts: 0 };
  globalThis.BigInt = new Proxy(bigInt, { apply(target, self, args) { count.bigInts += 1; return Reflect.apply(target, self, args); } });
  globalThis.Uint16Array = new Proxy(limbs, { construct(target, args) { count.limbArrays += 1; return Reflect.construct(target, args); } });
  try { run(); } finally { globalThis.BigInt = bigInt; globalThis.Uint16Array = limbs; }
  return count;
}
