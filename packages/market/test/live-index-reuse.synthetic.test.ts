/** A live marketplace reuses the rows and search documents of all tokens without a new trade. That must never show in an
 * answer, and it must save the work. Synthetic and offline: addresses and signatures are hashes of a label. They pass
 * the real LiveProjectionFeed, as a host's devnet feed does. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { createEvidenceBundle, evidence } from "@bark/evidence";
import { InMemoryRepository } from "@bark/project";
import {
  createVenueRegistry, liveMarketRows, LiveProjectionFeed, type Commitment, type LiveMarketRows, type LiveObservation, type LiveReadModel,
} from "@bark/projection";
import { encodeBase58, NATIVE_SOL_MINT } from "@bark/solana";
import {
  ListingService, MarketSearchIndex, MarketService, MARKET_SORTS,
  type ListingRecord, type LiveMarketplace, type MarketProjectInputs, type MarketSort,
} from "../src/index.js";

const NOW = 1_900_000_000_000, at = new Date(NOW).toISOString(), actor = "synthetic-operator";
const COMMITMENTS = ["confirmed", "finalized"] as const;
const PUMP = [...createVenueRegistry().values()].find(venue => venue.name === "pump.fun")!.programId;
const origin = { status: "observed", value: "bark-launched",
  evidence: { id: "synthetic-origin", source: "synthetic-registry", observedAt: at } } as const;
const hash = (algorithm: string, label: string): string => encodeBase58(createHash(algorithm).update(label).digest());
const mint = (index: number): string => hash("sha256", "reuse mint " + index);
const idOf = (index: number): string => "solana-devnet:" + mint(index);
const context = { source: "synthetic-provider", observedAt: NOW / 1000 - 1, coverage: { examined: 1, total: null }, confidence: null };
const fact = <T>(value: T) => evidence("fact", "synthetic.fact", { state: "observed", value }, context);

function trade(tx: string, slot: number, index: number): LiveObservation["events"][number] {
  const signature = hash("sha512", "reuse signature " + tx);
  return { id: signature + ":pumpfun:trade:0", kind: "trade", source: "pumpfun", slot, index: 0, blockTime: 1_800_000_000 + slot, signature,
    mint: mint(index), payload: { price: 0.5, baseSize: 9_007_199_254_740_993n, quoteSize: 9_007_199_254_740_995n, quoteMint: NATIVE_SOL_MINT,
      trader: hash("sha256", "alice"), side: "buy" } };
}
const seen = (commitment: Commitment, ...events: LiveObservation["events"]): LiveObservation => ({ commitment, programId: PUMP, events });
const upTo = (count: number): readonly number[] => Array.from({ length: count }, (_, index) => index);

/** A feed with one finalized trade in slot 100 for each of `count` tokens. Four of five tokens, counted up to `known`,
 * have a name and numbers to sort by. */
function market(count: number, listedCount = count, known = count) {
  const feed = new LiveProjectionFeed({ network: "devnet", now: () => NOW });
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
  const list = (index: number) => listings.review({ projectId: idOf(index), origin }, actor, at);
  for (const index of upTo(listedCount)) list(index);
  feed.observe(seen("finalized", ...upTo(count).map(index => trade("first " + index, 100, index))));
  const inputs = new Map<string, MarketProjectInputs>(upTo(known).filter(index => index % 5 !== 4).map(index => [idOf(index),
    { identity: fact({ name: "Token " + index, symbol: "T" + index }), ranking: { volume: fact(index % 7), holders: fact(index % 3) } }]));
  /** `next` runs once, inside the next answer that is being made. */
  const counter: { evidence: number; next?: () => void } = { evidence: 0 };
  const open = (commitment: Commitment = "finalized", rows: LiveMarketplace["rows"] = liveMarketRows) => new MarketService({
    live: { network: "devnet", feed, rows }, commitment, listings, inputs, clock: () => NOW / 1000, freshnessLimitSeconds: 60,
    tools: { createEvidenceBundle, evidence: ((...args: Parameters<typeof evidence>) => {
      const { next } = counter;
      counter.evidence++;
      counter.next = undefined;
      next?.();
      return evidence(...args);
    }) as typeof evidence },
  });
  return { feed, listings, list, inputs, counter, open };
}
/** The row objects that a service has now. */
const rowsOf = (service: MarketService) => new Map(service["rows"]);
const replaced = (before: ReturnType<typeof rowsOf>, service: MarketService) =>
  [...rowsOf(service)].filter(([id, row]) => before.get(id) !== row).map(([id]) => id);

function everyObject(value: unknown, visit: (item: object) => void): void {
  if (typeof value !== "object" || value === null) return;
  visit(value);
  for (const part of Object.values(value)) everyObject(part, visit);
}

// ---- What stays ----

test("one trade among 50 tokens replaces exactly one row; a model without a trade replaces none", () => {
  const { feed, open } = market(50);
  const services = COMMITMENTS.map(commitment => open(commitment));
  let before = services.map(rowsOf);
  feed.observe(seen("finalized", trade("second", 105, 7)));
  services.forEach((service, i) => {
    assert.equal(rowsOf(service).size, 50);
    assert.deepEqual(replaced(before[i]!, service), [idOf(7)]);
    assert.equal(service.project(idOf(7))!.history.value!.length, 2, "the new row has the new trade");
  });

  // A model that only moves the coverage. One token stands in to bring it, and keeps its row as well.
  before = services.map(rowsOf);
  feed.observe({ ...seen("finalized"), gaps: [{ range: { from: 102, to: 104 } }] });
  services.forEach((service, i) => {
    assert.deepEqual(replaced(before[i]!, service), []);
    assert.equal(service.project(idOf(7))!.streamCoverage.value?.missingSlots, 3, "the model did arrive");
  });

  // Nothing can change what is kept, and no kept row states a coverage that would get old.
  let objects = 0;
  for (const service of services) for (const row of rowsOf(service).values()) {
    assert.equal(row.streamCoverage, null);
    everyObject(row, item => { objects++; assert.ok(Object.isFrozen(item)); });
  }
  assert.ok(objects > 5_000);
});

test("the work of a list after one trade does not grow with the number of tokens", () => {
  const measure = (count: number) => {
    const { feed, counter, open } = market(count), service = open();
    const cost = () => { counter.evidence = 0; service.discovery("volume", 1); return counter.evidence; };
    const first = cost();
    feed.observe(seen("finalized", trade("second", 105, 7)));
    return { first, afterTrade: cost(), again: cost() };
  };
  const few = measure(50), many = measure(400);
  assert.ok(many.first > 7 * few.first, "the first list makes every document");
  assert.equal(many.afterTrade, few.afterTrade);
  assert.ok(few.afterTrade > few.again, "the changed token did get a new document");
});

// ---- What must still change ----

test("a gap that comes with a trade on one token shows on every token", () => {
  const { feed, open } = market(3);
  const services = COMMITMENTS.map(commitment => open(commitment));
  for (const service of services) assert.deepEqual(service.project(idOf(1))!.streamCoverage.value?.gaps, []);
  feed.observe({ ...seen("finalized", trade("second", 110, 0)), gaps: [{ range: { from: 103, to: 106 } }] });
  for (const service of services) {
    const shown = [...service.discovery().results, ...[0, 1, 2].map(index => service.project(idOf(index))!)];
    assert.equal(shown.length, 6);
    for (const { commitment, streamCoverage: { state, value } } of shown) {
      assert.deepEqual([state, value?.commitment, value?.coverage, value?.window, value?.missingSlots], ["observed", commitment, "partial", { from: 100, to: 110 }, 4]);
      assert.deepEqual(value?.gaps.map(({ from, to, status }) => [from, to, status]), [[103, 106, "unknown"]]);
    }
  }
});

test("a trade that arrives while an answer is made does not mix two models", () => {
  const { feed, counter, open } = market(3), service = open();
  service.discovery();
  const arrive = (slot: number) => () => feed.observe(seen("finalized", trade("during " + slot, slot, 1)));
  const models = (of: { history?: { value: readonly unknown[] | null }; rankingInputs: { recency: { value: number | null } }; streamCoverage: { value: { window: { to: number } } | null } }) =>
    [of.history?.value?.length, of.rankingInputs.recency.value! - 1_800_000_000, of.streamCoverage.value!.window.to];
  counter.next = arrive(105);
  assert.deepEqual(models(service.project(idOf(1))!), [1, 100, 100], "the page is of the model it began with");
  assert.deepEqual(models(service.project(idOf(1))!), [2, 105, 105]);
  counter.next = arrive(106);
  assert.deepEqual(service.discovery("recency").results.map(models), [[undefined, 106, 106], [undefined, 100, 106], [undefined, 100, 106]], "a list starts again");
  assert.equal(counter.next, undefined, "the trade did arrive during the list");
});

test("a reader that throws once closes the reads, and the next model shows both changed tokens", () => {
  const { feed, open } = market(50);
  let broken = false;
  const service = open("finalized", model => { if (broken) throw new Error("synthetic failure"); return liveMarketRows(model); });
  service.discovery();
  const before = rowsOf(service);
  broken = true;
  feed.observe({ ...seen("finalized", trade("unread", 105, 7)), gaps: [{ range: { from: 102, to: 103 } }] });
  for (const read of [() => service.discovery(), () => service.project(idOf(7)), () => service.project(idOf(8))])
    assert.throws(read, /snapshot unavailable/);
  assert.equal(feed.status().counts.subscriberFailures, 1);

  broken = false;
  feed.observe(seen("finalized", trade("read", 106, 9)));
  assert.deepEqual(replaced(before, service).sort(), [idOf(7), idOf(9)].sort());
  assert.deepEqual([7, 8, 9].map(index => service.project(idOf(index))!.history.value!.length), [2, 1, 2]);
  assert.deepEqual(service.discovery("recency", 2).results.map(hit => hit.id), [idOf(9), idOf(7)]);
  assert.equal(service.project(idOf(8))!.streamCoverage.value?.missingSlots, 2);
});

test("nothing of a refused model is used later", () => {
  const { feed, open } = market(3);
  let refuse = false;
  // The confirmed rows fit, but one has a wrong stage. The finalized ones do not fit, which refuses the whole model.
  const service = open("confirmed", model => {
    const read = liveMarketRows(model);
    if (!refuse) return read;
    const { confirmed, finalized } = structuredClone(read.discovery) as unknown as Record<Commitment, Record<string, any>[]>;
    for (const row of confirmed) row.facts.stage.value = "published";
    for (const row of finalized) row.commitment = "confirmed";
    return { ...read, discovery: { confirmed, finalized } as unknown as LiveMarketRows["discovery"] };
  });
  refuse = true;
  feed.observe(seen("finalized", trade("refused", 105, 1)));
  assert.throws(() => service.discovery(), /snapshot unavailable/);
  refuse = false;
  feed.observe(seen("finalized", trade("accepted", 106, 2)));
  assert.deepEqual([0, 1, 2].map(index => service.project(idOf(index))!.stage.value), ["curve-trading", "curve-trading", "curve-trading"]);
});

// ---- The same answers ----

/** A small seeded generator. Every run has the same steps. */
function random(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return below => {
    state = (state + 0x6d2b79f5) >>> 0;
    let v = Math.imul(state ^ (state >>> 15), state | 1);
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61);
    return ((v ^ (v >>> 14)) >>> 0) % below;
  };
}

test("200 random steps answer like a new service over the same feed, errors included", () => {
  // Tokens 8 to 11 have confirmed trades only. So a rollback can remove them.
  const tokens = 12, pick = random(7201), { feed, listings, list, inputs, open } = market(8, 4, tokens);
  // While this token is listed, from step 120 to step 140, no search can be answered.
  const unusable = 7;
  inputs.set(idOf(unusable), { ranking: { volume: fact(-1) } });
  let broken = false, closed = false;
  const reader = (model: LiveReadModel): LiveMarketRows => {
    closed = true;
    if (broken) throw new Error("synthetic failure");
    const rows = liveMarketRows(model);
    closed = false;
    return rows;
  };
  const services = COMMITMENTS.map(commitment => open(commitment, reader));
  const outcome = (read: () => unknown): unknown => {
    try { return { answer: read() }; } catch (error) { return { refused: String(error) }; }
  };
  const met = { shown: 0, refused: 0, closed: 0, delisted: 0, gone: 0 };
  const rowCounts = services.map(service => service["rows"].size);
  let slot = 110;
  for (let step = 0; step < 200; step++) {
    if (step === 120) list(unusable);
    if (step === 140) listings.delist(idOf(unusable), "source-unavailable", actor, at);
    const index = pick(tokens), action = pick(12), commitment = index >= 8 ? "confirmed" : COMMITMENTS[pick(2)]!;
    const status = listings.get(idOf(index))?.record.status;
    broken = action === 0;
    if (action <= 5) feed.observe({ ...seen(commitment, trade("step " + pick(150), slot += pick(3), index)),
      ...(pick(4) === 0 ? { gaps: [{ range: { from: slot - 2, to: slot - 1 } }] } : {}) });
    else if (action === 6) feed.rollback({ slot: slot - pick(20) });
    else if (action === 7) feed.finalizedThrough(slot - pick(6));
    else if (action <= 9) { if (status === undefined && index !== unusable) list(index); }
    else if (status === "listed" && index !== unusable && pick(2)) {
      met.delisted++;
      if (pick(2)) listings.delist(idOf(index), "administrative", actor, at); // no service is told
      else services[pick(2)]!.delist(idOf(index), "administrative", actor, at);
    }
    broken = false;
    const sort = MARKET_SORTS[pick(4)]!, limit = 1 + pick(tokens), query = ["", "token", "t1", mint(index), "tokne", "none"][pick(6)]!;
    const pages = [index, pick(tokens), pick(tokens)];
    services.forEach((service, i) => {
      const fresh = open(COMMITMENTS[i]);
      const reads: readonly ((from: MarketService) => unknown)[] = [from => from.discovery(sort, limit), from => from.search(query, sort, limit),
        ...pages.map(token => (from: MarketService) => from.project(idOf(token))), from => from.holders(idOf(index)), from => from.evidence(idOf(index), NOW / 1000)];
      for (const read of reads) {
        const expected = outcome(() => read(fresh)), actual = outcome(() => read(service));
        if (closed) { met.closed++; assert.match(JSON.stringify(actual), /snapshot unavailable/, `step ${step}`); continue; }
        assert.deepEqual(actual, expected, `step ${step}, ${COMMITMENTS[i]}, ${read.toString()}`);
        if ("refused" in (actual as object)) met.refused++;
      }
      if (!closed && listings.get(idOf(unusable))?.record.status !== "listed") met.shown += fresh.discovery().total;
      if (fresh["rows"].size < rowCounts[i]!) met.gone++;
      rowCounts[i] = fresh["rows"].size;
      fresh.close();
    });
  }
  assert.ok(met.shown > 500 && met.refused > 10 && met.closed > 50 && met.delisted > 3 && met.gone > 3, JSON.stringify(met));
});

test("changing a returned row changes no later answer, in no sort", () => {
  const { feed, open } = market(8), service = open();
  const reads: readonly (() => unknown)[] = [...MARKET_SORTS.map(sort => () => service.discovery(sort)), () => service.search("token"), () => service.project(idOf(1))];
  const answers = () => reads.map(read => JSON.stringify(read(), (_, value: unknown) => typeof value === "bigint" ? value + "n" : value));
  const before = answers();
  for (const read of reads) {
    everyObject(read(), item => {
      assert.equal(Object.isFrozen(item), false, "an answer belongs to its caller");
      for (const [key, value] of Object.entries(item)) if (typeof value !== "object" || value === null) (item as Record<string, unknown>)[key] = "changed";
    });
    assert.deepEqual(answers(), before);
  }
  // Also after the next model, which keeps the documents of the seven other tokens.
  feed.observe(seen("finalized", trade("second", 105, 7)));
  const fresh = open();
  for (const sort of MARKET_SORTS) assert.deepEqual(service.discovery(sort), fresh.discovery(sort));
});

test("rank answers and refuses as search does, and what it shares cannot be changed", () => {
  const { open } = market(8);
  const documents = open().discovery().results.map(({ id, name, symbol, address, rankingInputs }) => ({ id, name, symbol, address, rankingInputs }));
  const index = new MarketSearchIndex(documents);
  for (const args of [[""], ["token", "volume", 3], ["tokne", "holders"], [mint(2), "recency", 1], ["none"]] as [string, MarketSort?, number?][])
    assert.equal(JSON.stringify(index.rank(...args)), JSON.stringify(index.search(...args)), "every byte, in the same order");
  for (const args of [["", "price"], ["", "volume", 0], ["", "volume", 201], ["x".repeat(129)], [7]] as unknown as [string, MarketSort?, number?][])
    for (const read of [() => index.rank(...args), () => index.search(...args)]) assert.throws(read, { name: "TypeError", message: "Invalid search parameters" });

  const before = JSON.stringify(index.search("")), ranked = index.rank("");
  for (const hit of ranked.results) for (const part of [hit.name, hit.symbol, hit.address, hit.rankingInputs]) everyObject(part, item => assert.ok(Object.isFrozen(item)));
  assert.throws(() => { (ranked.results[0]!.name as { value: unknown }).value = "changed"; }, TypeError);
  (ranked.results as unknown[]).length = 0;
  (ranked.rankingInputs as MarketSort[]).reverse();
  assert.equal(JSON.stringify(index.search("")), before);

  // Publication is refused in the same way, by the one check.
  const profile = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "production";
    for (const read of [() => index.rank(""), () => index.search("")]) assert.throws(read, { code: "compliance-pending" });
  } finally {
    if (profile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = profile;
  }
});

// ---- What goes away ----

test("a delisted token leaves with the next read, and the row of a removed token is freed", async () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  const { feed, listings, list, open } = market(3);
  feed.observe(seen("confirmed", trade("later", 105, 3)));
  list(3);
  const service = open("confirmed");
  const row = (index: number) => service["rows"].get(idOf(index))!;
  const kept = () => service["view"]!.listed;
  assert.equal(service.discovery().total, 4);

  const delisted = row(0);
  listings.delist(idOf(0), "listing-policy", actor, at);
  assert.equal(service.discovery().total, 3);
  assert.equal(service.search(mint(0)).total, 0);
  assert.equal(service.project(idOf(0)), null);
  assert.deepEqual([kept().length, kept().includes(delisted)], [3, false]);

  // The service must not hold the row of token 3 after the rollback and the next read.
  const gone = (() => new WeakRef(row(3)))();
  feed.rollback({ slot: 104 });
  assert.deepEqual([service.discovery().total, service["rows"].has(idOf(3))], [2, false]);
  await turn();
  collect();
  assert.equal(gone.deref(), undefined);
});

// ---- Budgets ----

/** Milliseconds of each run. Other processes can take the processor away, and that is not the time of this code. So
 * each run counts with the smaller of two: its time on the clock and its processor time. */
function timed(runs: number, prepare: (run: number) => void, run: () => void): readonly number[] {
  return upTo(runs).map(index => {
    prepare(index);
    const cpu = process.cpuUsage(), start = process.hrtime.bigint();
    run();
    const clock = Number(process.hrtime.bigint() - start) / 1e6, { user, system } = process.cpuUsage(cpu);
    return Math.min(clock, (user + system) / 1000);
  }).sort((a, b) => a - b);
}
const percentile = (sorted: readonly number[], share: number): number => sorted[Math.ceil(sorted.length * share) - 1]!;

test("budgets: a list after a trade, at 1,000 and at 200 tokens", t => {
  for (const { count, runs, limit, share, budget } of [
    { count: 1_000, runs: 60, limit: 50, share: 0.5, budget: 30 }, { count: 200, runs: 100, limit: 200, share: 0.99, budget: 150 },
  ]) {
    const { feed, open } = market(count), service = open();
    const next = (run: number) => { feed.observe(seen("finalized", trade("budget " + run, 200 + run, run * 7 % count))); };
    const read = () => { assert.equal(service.discovery("volume", limit).total, count); };
    timed(10, run => next(1_000 + run), read); // warm-up
    const times = timed(runs, run => next(2_000 + run), read), measured = percentile(times, share);
    t.diagnostic(`${count} tokens: p50 ${percentile(times, 0.5).toFixed(2)} ms, p99 ${percentile(times, 0.99).toFixed(2)} ms`);
    assert.ok(measured < budget, `p${share * 100} at ${count} tokens: ${measured.toFixed(2)} ms, budget ${budget} ms`);
  }
});
