import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import fc from "fast-check";
import { createEvidenceBundle, evidence } from "@bark/evidence";
import { InMemoryRepository } from "@bark/project";
import { FileEventStore } from "@bark/runner";
import { encodeBase58, NATIVE_SOL_MINT } from "@bark/solana";
import { eventId, type EventEnvelope } from "@bark/stream";
import {
  discoverLive, liveMarketRows, LiveProjectionFeed,
  type Commitment, type LiveObservation, type LiveProjectionOptions, type LiveProjectTrack, type LiveReadModel, type Observation,
} from "../src/index.js";
import { PUMP, PUMP_SWAP } from "./fixtures/replay.synthetic.js";

/*
 * Synthetic and offline. Every transaction is hand-built: addresses and signatures are hashes of a label. The clock is a
 * number that the test sets. Times below are in seconds, as in a block.
 */
const signature = (label: string | number): string => encodeBase58(createHash("sha512").update("signature " + label).digest());
const address = (label: string | number): string => encodeBase58(createHash("sha256").update("address " + label).digest());
const MINT = address("mint a"), OTHER_MINT = address("mint b"), ALICE = address("alice"), BOB = address("bob");
const ID = "solana-devnet:" + MINT;
const COMMITMENTS = ["confirmed", "finalized"] as const;
const DAY = 86_400;
const NOW = 1_900_000_000;
const LIMIT = 60;

interface Spec {
  readonly tx: string | number;
  readonly slot: number;
  /** Block time. */
  readonly at: number;
  readonly mint?: string;
  readonly program?: string;
  /** Position of the trade in its transaction. */
  readonly index?: number;
  /** What Alice's account holds afterwards. Absent: the host kept no reply, only the event. */
  readonly holds?: bigint;
}
function trade({ tx, slot, at, mint = MINT, program = PUMP, index = 0 }: Spec): EventEnvelope {
  const source = program === PUMP ? "pumpfun" : "pumpswap";
  return { id: eventId(signature(tx), index, source, "trade"), kind: "trade", source, slot, index, blockTime: at, signature: signature(tx), mint,
    payload: { price: 0.5, baseSize: 10n, quoteSize: 5n, quoteMint: NATIVE_SOL_MINT, trader: ALICE, side: "buy" } };
}
/** The `getTransaction` reply of a spec with a balance. */
const replies = ({ tx, slot, at, mint = MINT, holds }: Spec): readonly unknown[] => holds === undefined ? [] : [{
  signature: signature(tx), slot, blockTime: at, transaction: { message: { accountKeys: [ALICE] }, signatures: [signature(tx)] },
  meta: { err: null, preTokenBalances: [], postTokenBalances: [{ accountIndex: 0, mint, uiTokenAmount: { amount: holds.toString(), decimals: 6 } }] } }];
const seenAs = (commitment: Commitment, ...specs: readonly Spec[]): LiveObservation =>
  ({ commitment, programId: specs[0]?.program ?? PUMP, events: specs.map(trade), transactions: specs.flatMap(replies) });
/** A reply that holds no trade of this program, only of another one. */
const withoutTrade = (commitment: Commitment, spec: Spec): LiveObservation => ({ ...seenAs(commitment, { holds: 7n, ...spec }), events: [] });

/** A feed with a clock that the test can move. */
function clocked(options: Partial<LiveProjectionOptions> = {}): { readonly live: LiveProjectionFeed; readonly clock: { seconds: number } } {
  const clock = { seconds: NOW };
  return { clock, live: new LiveProjectionFeed({ network: "devnet", now: () => clock.seconds * 1000, ...options }) };
}
const iso = (seconds: number): string => new Date(seconds * 1000).toISOString();
function track(live: LiveProjectionFeed, commitment: Commitment, id = ID): LiveProjectTrack {
  const project = live.read().projects.get(id);
  assert.ok(project, "the token must be in the read model");
  return project[commitment];
}
function value<T>(observation: Observation<T>): T {
  assert.equal(observation.status, "observed");
  return (observation as { value: T }).value;
}
/** The time of observation of each trade, by transaction. */
const timesOf = (from: LiveProjectTrack) => Object.fromEntries(value(from.tradeHistory).map(item => [item.value.signature, item.observedAt]));
/** Every time of observation that a value states, at any depth. */
function observedTimes(item: unknown): readonly string[] {
  if (typeof item !== "object" || item === null) return [];
  return [...new Set(Object.entries(item).flatMap(([key, inner]) =>
    key === "observedAt" ? typeof inner === "string" ? [inner] : [] : observedTimes(inner)))].sort();
}
const holderAge = (live: LiveProjectionFeed, commitment: Commitment, asOf: number) => {
  const [row, ...others] = discoverLive(live.read(), { commitment, asOf: iso(asOf), holderFreshnessLimitSeconds: LIMIT }).items;
  assert.equal(others.length, 0);
  const { ageSeconds, freshness } = row!.interpretation.holderAge;
  return { ageSeconds, freshness };
};
/** Everything a reader sees. The revision counts changes, so it depends on the way there. */
const content = (live: LiveProjectionFeed): Omit<LiveReadModel, "revision"> => {
  const { revision: _, ...rest } = live.read();
  return rest;
};

// ---- The real marketplace. It depends on this package, so it is loaded by path. ----

interface Age { readonly ageSeconds: number | null; readonly freshness: string }
interface Service { project(id: string): { readonly projectionAge: Age; readonly fieldAges: Readonly<Record<"history" | "stage", Age>> } | null }
const { MarketService, ListingService } = await import(new URL("../../../market/dist/src/index.js", import.meta.url).href) as {
  readonly MarketService: new (options: object) => Service;
  readonly ListingService: new (repository: object) => { review(subject: object, actorId: string, at: string): unknown };
};
/** The age labels that a token page shows. The service has no live input yet. So the page around the rows says `synthetic: true`. */
function pageAges(live: LiveProjectionFeed, commitment: Commitment, asOf: number) {
  const listings = new ListingService(new InMemoryRepository<{ readonly id: string }>(() => iso(NOW)));
  listings.review({ projectId: ID, origin: { status: "observed", value: "bark-launched",
    evidence: { id: "synthetic-origin", source: "synthetic-registry", observedAt: iso(NOW) } } }, "synthetic-operator", iso(NOW));
  const { discovery } = liveMarketRows(live.read());
  const page = new MarketService({
    projection: { synthetic: true, projects: new Map(), streamCoverage: [] },
    discover: (_: unknown, query: { readonly commitment: Commitment }) => ({ synthetic: true, items: discovery[query.commitment] }),
    commitment, tools: { evidence, createEvidenceBundle }, listings, clock: () => asOf, freshnessLimitSeconds: LIMIT,
  }).project(ID);
  assert.ok(page);
  return [page.projectionAge, page.fieldAges.history, page.fieldAges.stage].map(({ ageSeconds, freshness }) => ({ ageSeconds, freshness }));
}

// ---- Replay ----

test("a day-old replayed trade is 86,400 s old and stale", () => {
  const old: Spec = { tx: 1, slot: 100, at: NOW - DAY, holds: 7n };
  for (const commitment of COMMITMENTS) {
    const { live } = clocked();
    live.replay(seenAs(commitment, old));
    const from = track(live, commitment);
    assert.deepEqual(observedTimes(from), [iso(NOW - DAY)], "no fact of the token has another time");
    assert.equal((NOW * 1000 - Date.parse(value(from.tradeHistory)[0]!.observedAt)) / 1000, DAY);
    assert.deepEqual(holderAge(live, commitment, NOW), { ageSeconds: DAY, freshness: "stale" });
    assert.deepEqual(pageAges(live, commitment, NOW), Array(3).fill({ ageSeconds: DAY, freshness: "stale" }));

    // The limit itself is still fresh. One second more is stale.
    assert.deepEqual(holderAge(live, commitment, NOW - DAY + LIMIT), { ageSeconds: LIMIT, freshness: "fresh" });
    assert.deepEqual(holderAge(live, commitment, NOW - DAY + LIMIT + 1), { ageSeconds: LIMIT + 1, freshness: "stale" });

    // The same event as a new observation. So the labels above come from the replay and not from the readers.
    const { live: watching } = clocked();
    watching.observe(seenAs(commitment, old));
    assert.deepEqual(holderAge(watching, commitment, NOW), { ageSeconds: 0, freshness: "fresh" });
  }
});

test("each replayed trade of one delivery has the time of its own block", () => {
  const { live } = clocked();
  live.replay(seenAs("finalized", { tx: 1, slot: 100, at: NOW - DAY }, { tx: 2, slot: 101, at: NOW - 3_600, holds: 5n }, { tx: 3, slot: 102, at: NOW - 1 }));
  const from = track(live, "finalized");
  assert.deepEqual(timesOf(from), { [signature(1)]: iso(NOW - DAY), [signature(2)]: iso(NOW - 3_600), [signature(3)]: iso(NOW - 1) });
  assert.deepEqual(from.evidenceReferences.map(item => item.value.observedAt), [NOW - DAY, NOW - 3_600, NOW - 1].map(iso));
  assert.equal(from.tokenId.observedAt, iso(NOW - 1), "the newest trade gives the time of the token");
  assert.deepEqual(holderAge(live, "finalized", NOW), { ageSeconds: 3_600, freshness: "stale" }, "a later trade without balances does not refresh them");
});

test("restarts at different times give the same model, from the real event store and without a clock", t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-replay-source-time-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, "events.jsonl");
  const events = [trade({ tx: 1, slot: 100, at: NOW - DAY }), trade({ tx: 2, slot: 101, at: NOW - DAY + 5 })];
  new FileEventStore(file).append(events);

  const restart = (now: () => number): LiveReadModel => {
    const live = new LiveProjectionFeed({ network: "devnet", now });
    const stored: LiveObservation = { commitment: "finalized", programId: PUMP, events: new FileEventStore(file).snapshot() };
    live.replay(stored);
    const model = live.read();
    live.replay(stored);
    assert.deepEqual(live.read(), model, "a second replay changes neither the content nor the revision");
    assert.equal(live.status().counts.repeated, 2);
    return model;
  };
  const model = restart(() => NOW * 1000);
  assert.deepEqual(observedTimes(model.projects.get(ID)!.finalized), [iso(NOW - DAY), iso(NOW - DAY + 5)]);
  assert.deepEqual(restart(() => (NOW + 30 * DAY) * 1000), model, "a month later the facts are no newer");
  assert.deepEqual(restart(() => Number.NaN), model);
  assert.deepEqual(restart(() => { throw new Error("no clock"); }), model);
});

// ---- Live after a replay ----

test("a live copy after the replay keeps the earlier time", () => {
  const at = NOW - DAY;
  for (const stored of COMMITMENTS) for (const delivered of COMMITMENTS) for (const holds of [undefined, 7n]) {
    const name = [stored, "then", delivered, holds === undefined ? "without stored balances" : "with stored balances"].join(" ");
    const replayed = seenAs(stored, { tx: 1, slot: 100, at, ...(holds === undefined ? {} : { holds }) });
    const copy = seenAs(delivered, { tx: 1, slot: 100, at, holds: 7n });
    const { live, clock } = clocked();
    live.replay(replayed);
    live.observe(copy);
    const { revision } = live.read();
    clock.seconds += 10;
    live.observe(copy);
    assert.equal(live.read().revision, revision, name + ": a repeat is not a change");
    // A finalized trade counts in both tracks. A confirmed one counts only in its own.
    const final = stored === "finalized" || delivered === "finalized";
    assert.deepEqual(COMMITMENTS.map(commitment => observedTimes(track(live, commitment))), [[iso(at)], final ? [iso(at)] : []], name);
    // A confirmed copy after the finalized one is not used. So it brings no balances.
    const balances = holds !== undefined || !(stored === "finalized" && delivered === "confirmed");
    assert.deepEqual(holderAge(live, "confirmed", NOW), balances ? { ageSeconds: DAY, freshness: "stale" } : { ageSeconds: null, freshness: "unknown" }, name);

    // The source can be faster than the replay. That gives the same model.
    const { live: reversed } = clocked();
    reversed.observe(copy);
    reversed.replay(replayed);
    assert.deepEqual(content(reversed), content(live), name);
  }
});

test("a new live trade has its own source time", () => {
  const { live, clock } = clocked();
  live.replay(seenAs("finalized", { tx: 1, slot: 100, at: NOW - DAY, holds: 7n }));
  clock.seconds = NOW + 2;
  live.observe(seenAs("finalized", { tx: 2, slot: 500, at: NOW, holds: 9n }));
  const from = track(live, "finalized");
  assert.deepEqual(timesOf(from), { [signature(1)]: iso(NOW - DAY), [signature(2)]: iso(NOW + 2) }, "neither trade takes the time of the other");
  assert.deepEqual(value(from.tradeHistory).map(item => item.value.blockTime), [NOW - DAY, NOW], "the block time is that of the source");
  assert.equal(value(from.lastObservedActivity), iso(NOW));
  assert.deepEqual(holderAge(live, "finalized", NOW + 2), { ageSeconds: 0, freshness: "fresh" });

  // The new trade speaks for its own token only.
  live.replay(seenAs("finalized", { tx: 3, slot: 90, at: NOW - 2 * DAY, mint: OTHER_MINT }));
  assert.deepEqual(observedTimes(track(live, "finalized", "solana-devnet:" + OTHER_MINT)), [iso(NOW - 2 * DAY)]);
  // The market reads the newest trade for the page. A second later than the limit, that is stale as well.
  assert.deepEqual(pageAges(live, "finalized", NOW + 2 + LIMIT)[0], { ageSeconds: LIMIT, freshness: "fresh" });
  assert.deepEqual(pageAges(live, "finalized", NOW + 3 + LIMIT)[0], { ageSeconds: LIMIT + 1, freshness: "stale" });
});

test("a transaction that lands again in another slot is new evidence", () => {
  const before: Spec = { tx: 1, slot: 100, at: NOW - 50, holds: 7n }, again: Spec = { tx: 1, slot: 120, at: NOW - 1, holds: 8n };
  for (const commitment of COMMITMENTS) {
    const { live } = clocked();
    live.replay(seenAs("confirmed", before));
    live.rollback({ slot: 99 });
    assert.equal(live.read().projects.size, 0);
    live.observe(seenAs(commitment, again));
    assert.deepEqual(observedTimes(track(live, commitment)), [iso(NOW)], "after a rollback");

    const { live: forked } = clocked();
    forked.replay(seenAs("confirmed", before));
    forked.observe(seenAs(commitment, again));
    assert.deepEqual(observedTimes(track(forked, commitment)), [iso(NOW)], "while the copy of the lost fork is still there");
  }
  // A late copy of the lost fork says nothing about the finalized block.
  const { live } = clocked();
  live.observe(seenAs("finalized", again));
  const model = live.read();
  live.replay(seenAs("confirmed", before));
  assert.deepEqual(live.read(), model);
  live.replay(seenAs("finalized", before));
  assert.deepEqual(live.read(), model);
  assert.equal(live.status().counts.contradictory, 1);
});

test("a subscriber hears that a replay made a fact older, but no repeat", () => {
  const { live } = clocked();
  live.observe(seenAs("finalized", { tx: 1, slot: 100, at: NOW - DAY, holds: 7n }, { tx: 2, slot: 101, at: NOW, holds: 9n }));
  const heard: (readonly [number, readonly string[]])[] = [];
  live.subscribe((model, change) => heard.push([model.revision, change.changed]));
  for (const commitment of ["confirmed", "finalized", "confirmed"] as const) live.replay(seenAs(commitment, { tx: 1, slot: 100, at: NOW - DAY }));
  assert.deepEqual(heard, [[1, [ID]], [2, [ID]]]);
  assert.deepEqual(timesOf(track(live, "finalized")), { [signature(1)]: iso(NOW - DAY), [signature(2)]: iso(NOW) });
  assert.deepEqual(holderAge(live, "finalized", NOW), { ageSeconds: 0, freshness: "fresh" }, "the balance of the later transaction is not touched");
});

// ---- Two programs in one transaction ----

/** The times of the trades of each program, over all tokens. */
const timesByProgram = (live: LiveProjectionFeed, commitment: Commitment) => Object.fromEntries([...live.read().projects.values()]
  .flatMap(project => project[commitment].tradeHistory.status === "observed" ? value(project[commitment].tradeHistory) : [])
  .map(item => [item.programId, item.observedAt]));

test("a replayed trade stays stale when another program makes the transaction final first", () => {
  const at = NOW - DAY;
  for (const mint of [MINT, OTHER_MINT]) for (const swapped of [false, true]) {
    const curve: Spec = { tx: 1, slot: 100, at }, pool: Spec = { ...curve, program: PUMP_SWAP, mint };
    const [first, second] = swapped ? [pool, curve] : [curve, pool];
    const live7 = (spec: Spec) => (live: LiveProjectionFeed) => live.observe(seenAs("finalized", { ...spec, holds: 7n }));
    const stored = (commitment: Commitment, spec: Spec) => (live: LiveProjectionFeed) => live.replay(seenAs(commitment, spec));
    const ways: Readonly<Record<string, readonly ((live: LiveProjectionFeed) => void)[]>> = {
      "both replayed as confirmed": [stored("confirmed", first), stored("confirmed", second), live7(first), live7(second)],
      "one replayed as finalized": [stored("finalized", first), stored("confirmed", second), live7(second)],
      "replayed as confirmed after the other was final": [live7(first), stored("confirmed", first), stored("confirmed", second), live7(second)],
      "replayed after both were final": [live7(first), live7(second), stored("confirmed", first), stored("confirmed", second)],
      "a finalized reply without a trade in between": [stored("confirmed", first), stored("confirmed", second),
        live => live.observe(withoutTrade("finalized", first)), live7(first), live7(second)],
    };
    for (const [name, steps] of Object.entries(ways)) {
      const { live } = clocked();
      for (const step of steps) step(live);
      for (const commitment of COMMITMENTS) {
        assert.deepEqual(timesByProgram(live, commitment), { [PUMP]: iso(at), [PUMP_SWAP]: iso(at) }, name);
        const { items } = discoverLive(live.read(), { commitment, asOf: iso(NOW), holderFreshnessLimitSeconds: LIMIT });
        const labels = items.map(row => row.interpretation.holderAge).filter(age => age.freshness !== "unknown");
        // The program that was replayed as finalized brought no balances. Its own token then has none.
        assert.equal(labels.length, mint === MINT || name === "one replayed as finalized" ? 1 : 2, name);
        for (const { ageSeconds, freshness } of labels) assert.deepEqual({ ageSeconds, freshness }, { ageSeconds: DAY, freshness: "stale" }, name);
      }
    }

    // Only the program without a trade is final so far. The trade of the other arrives later.
    const { live } = clocked();
    live.replay(seenAs("confirmed", second));
    live.observe(withoutTrade("finalized", first));
    assert.equal(live.read().projects.size, 0);
    live7(second)(live);
    assert.deepEqual(timesByProgram(live, "finalized"), { [second.program ?? PUMP]: iso(at) });
    assert.deepEqual(discoverLive(live.read(), { commitment: "finalized", asOf: iso(NOW), holderFreshnessLimitSeconds: LIMIT })
      .items.map(row => row.interpretation.holderAge.freshness), ["stale"]);
  }
});

test("balances are as old as the first trade of their token, from whichever program", () => {
  const curve: Spec = { tx: 1, slot: 100, at: NOW - DAY }, pool: Spec = { ...curve, program: PUMP_SWAP, holds: 7n };
  for (const stored of COMMITMENTS) {
    const { live } = clocked();
    live.replay(seenAs(stored, curve));
    for (const commitment of COMMITMENTS) {
      live.observe(seenAs(commitment, pool));
      if (stored === "finalized" && commitment === "confirmed") continue; // The transaction is final, so this copy is not used.
      assert.deepEqual(holderAge(live, commitment, NOW), { ageSeconds: DAY, freshness: "stale" }, "finality does not refresh a balance");
    }
    assert.equal(timesByProgram(live, "finalized")[PUMP_SWAP], iso(NOW), "the trade of the other program was not in the store");

    const { live: reversed } = clocked();
    for (const commitment of COMMITMENTS) reversed.observe(seenAs(commitment, pool));
    assert.deepEqual(holderAge(reversed, "finalized", NOW), { ageSeconds: 0, freshness: "fresh" });
    const heard: (readonly string[])[] = [];
    reversed.subscribe((_, change) => heard.push(change.changed));
    for (let repeat = 0; repeat < 2; repeat++) reversed.replay(seenAs(stored, curve));
    assert.deepEqual(heard, [[ID], [ID]], "the replay is one change and its repeat is none");
    assert.deepEqual(content(reversed), content(live));

    // A balance of a token that the stored trade does not name is new.
    const { live: apart } = clocked();
    apart.replay(seenAs(stored, curve));
    apart.observe(seenAs("finalized", { ...pool, mint: OTHER_MINT }));
    assert.deepEqual(observedTimes(track(apart, "finalized", "solana-devnet:" + OTHER_MINT)), [iso(NOW)]);
  }
});

test("another program's final slot decides whether a replayed copy counts", () => {
  const before: Spec = { tx: 1, slot: 100, at: NOW - 50, program: PUMP_SWAP }, again: Spec = { tx: 1, slot: 120, at: NOW - 1 };
  for (const late of [false, true]) {
    const { live } = clocked();
    const steps = [() => live.replay(seenAs("confirmed", before)), () => live.observe(seenAs("finalized", again))];
    for (const step of late ? steps.reverse() : steps) step();
    live.observe(seenAs("finalized", { ...again, program: PUMP_SWAP }));
    assert.deepEqual(timesByProgram(live, "finalized"), { [PUMP]: iso(NOW), [PUMP_SWAP]: iso(NOW) }, "the copy is from a fork that lost");
  }
});

test("what the feed remembers of finalized transactions stays within its limits", () => {
  const maxTransactions = 10;
  const { live } = clocked({ limits: { maxTransactions, maxTradesPerToken: 5 } });
  // Every map that starts empty. The list of programs does not.
  const kept = Object.values(live).filter((field): field is Map<unknown, unknown> => field instanceof Map && field.size === 0);
  const sizes = () => kept.map(field => field.size);
  for (let tx = 0; tx < 50; tx++) {
    const curve: Spec = { tx, slot: 100 + tx, at: NOW - DAY + tx };
    live.replay(seenAs("confirmed", { ...curve, program: PUMP_SWAP }));
    live.observe(seenAs("finalized", curve));
    live.replay(seenAs("confirmed", { ...curve, program: PUMP_SWAP }));
    assert.ok(Math.max(...sizes()) <= maxTransactions, "after transaction " + tx);
  }
  assert.ok(sizes().filter(size => size > 1).length >= 2, "the signatures and the times are both kept for a while");
  live.finalizedThrough(10_000);
  assert.ok(Math.max(...sizes()) <= 1, "only the token itself is left");
});

/** One observation of one transaction, `after` seconds past its block. In "none", the program has no trade in it. */
interface Seen {
  readonly tx: number; readonly by: "curve" | "pool" | "none"; readonly replayed: boolean; readonly commitment: Commitment;
  readonly balances: boolean; readonly after: number;
}

test("any order of replays and live copies gives the same times, and the earliest one counts", () => {
  const seen = fc.record({ tx: fc.nat(3), by: fc.constantFrom("curve", "curve", "pool", "pool", "none"), replayed: fc.boolean(),
    commitment: fc.constantFrom(...COMMITMENTS), balances: fc.boolean(), after: fc.nat(200) });
  let mixed = 0, crossed = 0, borrowed = 0;
  fc.assert(fc.property(fc.array(seen, { minLength: 1, maxLength: 16 }), fc.infiniteStream(fc.nat()), (all: readonly Seen[], random) => {
    const blockOf = (tx: number) => NOW - DAY + 10 * tx;
    // In every second transaction the two programs trade different tokens.
    const mintOf = (tx: number, by: Seen["by"]) => by === "pool" && tx % 2 === 1 ? OTHER_MINT : MINT;
    const run = (order: readonly Seen[]): LiveProjectionFeed => {
      const { live, clock } = clocked();
      for (const { tx, by, replayed, commitment, balances, after } of order) {
        clock.seconds = blockOf(tx) + after;
        const spec: Spec = { tx, slot: 100 + tx, at: blockOf(tx), mint: mintOf(tx, by), program: by === "pool" ? PUMP_SWAP : PUMP,
          ...(balances ? { holds: BigInt(tx + 1) } : {}) };
        const observation = by === "none" ? withoutTrade(commitment, spec) : seenAs(commitment, spec);
        if (replayed) live.replay(observation); else live.observe(observation);
      }
      return live;
    };
    const shuffled = all.map(item => ({ item, at: random.next().value })).sort((a, b) => a.at - b.at).map(({ item }) => item);
    const live = run(all), other = run(shuffled);
    assert.deepEqual(content(other), content(live));

    const firstOf = (copies: readonly Seen[]) => iso(Math.min(...copies.map(item => blockOf(item.tx) + (item.replayed ? 0 : item.after))));
    for (const tx of new Set(all.map(item => item.tx))) {
      const copies = all.filter(item => item.tx === tx), traded = copies.filter(item => item.by !== "none");
      const final = copies.some(item => item.commitment === "finalized");
      if (traded.some(item => item.replayed) && traded.some(item => !item.replayed && item.after > 0)) mixed++;
      for (const by of ["curve", "pool"] as const) {
        const own = traded.filter(item => item.by === by), ownFinal = own.some(item => item.commitment === "finalized");
        const shown = COMMITMENTS.map(commitment => live.read().projects.get("solana-devnet:" + mintOf(tx, by))?.[commitment].tradeHistory)
          .map(history => history?.status === "observed" ? value(history) : [])
          .map(trades => trades.find(item => item.value.signature === signature(tx) && item.programId === (by === "pool" ? PUMP_SWAP : PUMP))?.observedAt);
        // Any finalized copy ends the confirmed ones of both programs. The finalized trade still has their time.
        assert.deepEqual(shown, own.length === 0 ? [undefined, undefined]
          : [ownFinal || !final ? firstOf(own) : undefined, ownFinal ? firstOf(own) : undefined]);
        if (ownFinal && firstOf(own) < firstOf(own.filter(item => item.commitment === "finalized"))) crossed++;
      }
      // Balances are as old as the first trade of their token. It does not matter which copy or which program brought them.
      for (const mint of [MINT, OTHER_MINT]) for (const commitment of COMMITMENTS) {
        const snapshot = live.read().projects.get("solana-devnet:" + mint)?.[commitment].holderSnapshot;
        if (snapshot?.slot !== 100 + tx) continue;
        const about = traded.filter(item => mintOf(tx, item.by) === mint);
        assert.equal(snapshot.observedAt, firstOf(about));
        if (new Set(about.map(item => item.by)).size === 2) borrowed++;
      }
    }
  }), { seed: 20261231, numRuns: 400 });
  assert.ok(mixed > 100 && crossed > 50 && borrowed > 50, "the runs must mix replays, finality and both programs: " + [mixed, crossed, borrowed].join());
});

test("a program that reports the same transaction keeps the time of its own trade", () => {
  const { live } = clocked();
  live.replay(seenAs("finalized", { tx: 1, slot: 100, at: NOW - DAY }));
  live.observe(seenAs("finalized", { tx: 1, slot: 100, at: NOW - DAY, program: PUMP_SWAP }));
  const byProgram = value(track(live, "finalized").tradeHistory).map(item => [item.programId, item.observedAt]);
  assert.deepEqual(Object.fromEntries(byProgram), { [PUMP]: iso(NOW - DAY), [PUMP_SWAP]: iso(NOW) });
});

test("a live copy can bring trades that the stored transaction did not hold", () => {
  const stored: Spec = { tx: 1, slot: 100, at: NOW - DAY }, second: Spec = { ...stored, index: 1 }, other: Spec = { ...stored, index: 2, mint: OTHER_MINT, holds: 4n };
  for (const commitment of COMMITMENTS) {
    const { live } = clocked();
    live.replay(seenAs(commitment, stored));
    live.observe(seenAs("finalized", { ...stored, holds: 7n }, second, other));
    const from = track(live, "finalized");
    assert.deepEqual(value(from.tradeHistory).map(item => [item.value.eventIndex, item.observedAt]), [[0, iso(NOW - DAY)], [1, iso(NOW)]]);
    assert.equal(from.holderSnapshot.observedAt, iso(NOW - DAY), "the balance is as old as the stored trade");
    assert.deepEqual(observedTimes(track(live, "finalized", "solana-devnet:" + OTHER_MINT)), [iso(NOW)], "the other token was not in the store");
  }
});

// ---- Unusable input ----

test("a block time ahead of the clock gives an unknown age", () => {
  const { live } = clocked();
  live.replay(seenAs("finalized", { tx: 1, slot: 100, at: NOW + 30, holds: 7n }));
  assert.deepEqual(holderAge(live, "finalized", NOW), { ageSeconds: null, freshness: "unknown" });
  assert.deepEqual(pageAges(live, "finalized", NOW)[0], { ageSeconds: null, freshness: "unknown" });
  live.observe(seenAs("finalized", { tx: 1, slot: 100, at: NOW + 30, holds: 7n }));
  assert.deepEqual(observedTimes(track(live, "finalized")), [iso(NOW)], "this process did see it by now");
});

test("a refused replay changes nothing", () => {
  const { live } = clocked();
  live.replay(seenAs("finalized", { tx: 1, slot: 100, at: NOW - DAY }));
  const model = live.read(), status = live.status();
  const good = seenAs("finalized", { tx: 2, slot: 101, at: NOW - DAY });
  const marked = { ...good.events[0]!, synthetic: true };
  for (const broken of [null, { ...good, events: {} }, { ...good, commitment: "processed" }, { ...good, programId: BOB }, { ...good, transactions: {} },
    { ...good, synthetic: true }, { ...good, events: [...good.events, marked] }, { ...good, gaps: [{}] }]) {
    assert.throws(() => live.replay(broken as LiveObservation));
  }
  assert.deepEqual([live.read(), live.status()], [model, status]);

  // An event without a usable block time is counted. It is not shown with a made-up time.
  const event = good.events[0]!;
  live.replay({ ...good, events: [0, -1, 1.5, Number.NaN, 8.64e12 + 1].map(blockTime => ({ ...event, blockTime })) });
  assert.equal(live.status().counts.refused["invalid-event"], 5);
  assert.deepEqual(live.read(), model);
  live.replay({ ...good, events: [{ ...event, blockTime: 8.64e12 }] });
  assert.equal(timesOf(track(live, "finalized"))[signature(2)], "+275760-09-13T00:00:00.000Z", "the last date there is stays exact");
});
