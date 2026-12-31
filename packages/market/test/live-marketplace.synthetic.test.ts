import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import test from "node:test";
import fc from "fast-check";
import { createEvidenceBundle, evidence } from "@bark/evidence";
import { InMemoryRepository } from "@bark/project";
import {
  createVenueRegistry, liveMarketRows, LiveProjectionFeed,
  type Commitment, type LiveMarketRows, type LiveNetwork, type LiveObservation, type LiveReadModel, type PipelineResult,
} from "@bark/projection";
import { encodeBase58, NATIVE_SOL_MINT } from "@bark/solana";
import {
  capturedAlertSourceId, ListingService, ListingWorkflow, MarketSearchStore, MarketService, pipelineRows, RouteQuoteService,
  type ListingRecord, type ListingRequest, type LiveMarketplace, type MarketOptions, type SearchIndexSnapshot,
} from "../src/index.js";
import { fixture } from "./fixtures/service.synthetic.js";

/*
 * Synthetic and offline. Every transaction is made up: addresses and signatures are hashes of a label. They pass the
 * real LiveProjectionFeed, which marks its model `synthetic: false`, as a host's devnet feed does.
 */
const NOW = 1_900_000_000_000;
const at = new Date(NOW).toISOString();
const slotTime = (slot: number): number => 1_800_000_000 + slot;
const address = (label: string): string => encodeBase58(createHash("sha256").update("address " + label).digest());
const signature = (label: string): string => encodeBase58(createHash("sha512").update("signature " + label).digest());
const MINT = address("mint a"), OTHER = address("mint b");
const PUMP = [...createVenueRegistry().values()].find(venue => venue.name === "pump.fun")!.programId;
/** Above 2^53, where a JavaScript number is already wrong. */
const BASE = 9_007_199_254_740_993n, QUOTE = 9_007_199_254_740_995n;
const tools = { evidence, createEvidenceBundle };
const origin = { status: "observed", value: "bark-launched",
  evidence: { id: "synthetic-origin", source: "synthetic-registry", observedAt: at } } as const;
const idOf = (mint: string, network: LiveNetwork = "devnet"): string => "solana-" + network + ":" + mint;
const assetOf = (mint: string) => ({ chain: "solana-devnet", address: mint });

function trade(tx: string, slot: number, mint = MINT): LiveObservation["events"][number] {
  return { id: signature(tx) + ":pumpfun:trade:0", kind: "trade", source: "pumpfun", slot, index: 0, blockTime: slotTime(slot),
    signature: signature(tx), mint,
    payload: { price: 0.5, baseSize: BASE, quoteSize: QUOTE, quoteMint: NATIVE_SOL_MINT, trader: address("alice"), side: "buy" } };
}
const seen = (commitment: Commitment, ...events: LiveObservation["events"]): LiveObservation => ({ commitment, programId: PUMP, events });
const newFeed = (network: LiveNetwork = "devnet") => new LiveProjectionFeed({ network, now: () => NOW });
const newListings = () => new ListingService(new InMemoryRepository<ListingRecord>(() => at));
const list = (listings: ListingService, id: string) => listings.review({ projectId: id, origin }, "synthetic-operator", at);

/** A marketplace over a live feed. */
function open(feed: LiveProjectionFeed, listings: ListingService, commitment: Commitment = "finalized",
  options: Partial<LiveMarketplace> & Pick<Partial<MarketOptions>, "workflow" | "quotes" | "inputs"> = {}): MarketService {
  const { network = "devnet", rows = liveMarketRows, feed: source = feed, ...rest } = options;
  return new MarketService({ live: { network, feed: source, rows }, commitment, tools, listings, clock: () => NOW / 1000,
    freshnessLimitSeconds: 60, ...rest });
}
const shown = (service: MarketService): readonly string[] => service.discovery().results.map(hit => hit.id);
const minute = (slot: number, commitment: Commitment) => {
  const from = slotTime(slot) - slotTime(slot) % 60;
  return { interval: "1m", commitment, from, to: from + 60 } as const;
};

// ---- The list ----

test("a listed live token appears", () => {
  for (const network of ["devnet", "localnet"] as const) {
    const live = newFeed(network), listings = newListings();
    const service = open(live, listings, "finalized", { network });
    assert.equal(service.liveNetwork, network);
    assert.equal(service.discovery().state, "unknown", "an empty model is no proof of an empty market");
    live.observe(seen("finalized", trade("1", 100), trade("2", 101, OTHER)));
    assert.deepEqual([service.discovery().state, service.discovery().total], ["observed", 0], "no token is public before its listing");
    assert.equal(service.project(idOf(MINT, network)), null);

    list(listings, idOf(MINT, network));
    const { total, results: [hit] } = service.discovery();
    assert.equal(total, 1);
    assert.equal(hit!.id, idOf(MINT, network));
    assert.deepEqual(hit!.address.value, { chain: "solana-" + network, address: MINT });
    assert.deepEqual([hit!.listing.value?.status, hit!.commitment, hit!.stage.value, hit!.group], ["listed", "finalized", "curve-trading", "new"]);
    assert.equal(hit!.rankingInputs.recency.value, slotTime(100));
    assert.deepEqual([hit!.name.state, hit!.symbol.state, hit!.rankingInputs.volume.state], ["unknown", "unknown", "unknown"], "nobody supplied these");
    assert.equal(service.search(MINT).results[0]?.match, "exact-address");
    const history = service.project(idOf(MINT, network))!.history.value!;
    assert.deepEqual(history.map(entry => [entry.value?.baseSize, entry.value?.quoteSize]), [[BASE, QUOTE]]);
  }
});

test("a delisted token leaves at once", async () => {
  const live = newFeed(), listings = newListings();
  live.observe(seen("finalized", trade("1", 100), trade("2", 101, OTHER)));
  // The quote venue answers only after the token was delisted.
  let answer = (): void => {};
  const quotes = new RouteQuoteService({ quote: () => new Promise(resolve => { answer = () => resolve({ state: "unavailable" }); }) }, tools);
  const service = open(live, listings, "finalized", { quotes }), another = open(live, listings, "confirmed");
  for (const mint of [MINT, OTHER]) list(listings, idOf(mint));
  assert.deepEqual([...shown(service)].sort(), [idOf(MINT), idOf(OTHER)].sort());
  const quoteRequest = { inputMint: NATIVE_SOL_MINT, outputMint: MINT, amount: 1n, network: "devnet" } as const;
  const [late, unaffected] = [service.quote(idOf(MINT), quoteRequest), another.quote(idOf(MINT), quoteRequest)];
  assert.equal((await unaffected)?.listing.value?.status, "listed");

  // One marketplace delists. The other one shares the listings and gets no notice.
  assert.equal(another.delist(idOf(MINT), "listing-policy", "synthetic-operator", at)?.record.status, "delisted");
  answer();
  assert.equal(await late, null, "a quote that was under way is not published");
  const gone = () => {
    for (const from of [service, another]) {
      assert.deepEqual(shown(from), [idOf(OTHER)]);
      assert.equal(from.search(MINT).total, 0);
      assert.deepEqual([from.project(idOf(MINT)), from.holders(idOf(MINT)), from.evidence(idOf(MINT), NOW / 1000)], [null, null, null]);
    }
  };
  gone();
  live.observe(seen("finalized", trade("3", 102)));
  gone();
  assert.throws(() => list(listings, idOf(MINT)), { name: "ListingConflictError" });

  // A token without a row right now keeps its listing. It can be delisted before its next trade brings it back.
  live.observe(seen("confirmed", trade("4", 103, address("mint c"))));
  list(listings, idOf(address("mint c")));
  assert.equal(another.discovery().total, 2);
  live.rollback({ slot: 102 });
  assert.equal(another.discovery().total, 1, "a rolled back token has no row");
  assert.equal(another.delist(idOf(address("mint c")), "administrative", "synthetic-operator", at)?.record.status, "delisted");
  assert.equal(another.delist(idOf(address("never listed")), "administrative", "synthetic-operator", at), null);
  live.observe(seen("finalized", trade("4", 103, address("mint c"))));
  gone();
});

test("the listing workflow decides about live tokens too", () => {
  const live = newFeed(), listings = newListings();
  const workflow = new ListingWorkflow(new InMemoryRepository<ListingRequest>(() => at), {
    synthetic: true, assetOf: id => id === idOf(MINT) ? { asset: assetOf(MINT), origin } : null,
    legacyListing: id => listings.get(id), independentReviewer: () => false,
  });
  live.observe(seen("finalized", trade("1", 100)));
  const service = open(live, listings, "finalized", { workflow });
  workflow.submit({ id: "request", projectId: idOf(MINT), asset: assetOf(MINT), evidenceRefs: [origin.evidence.id] }, "requester", at);
  workflow.startReview("request", "reviewer", at);
  assert.equal(service.discovery().total, 0, "a token under review is not public");
  workflow.decide("request", "reviewer", at);
  assert.deepEqual(shown(service), [idOf(MINT)]);
  assert.throws(() => service.delist(idOf(MINT), "administrative", "synthetic-operator", at), { name: "ListingConflictError" });
  workflow.remove("request", "listing-policy", "remover", at);
  assert.equal(service.discovery().total, 0);
  assert.equal(service.project(idOf(MINT)), null);
});

// ---- Commitment ----

test("confirmed-only facts are not shown as finalized", () => {
  const live = newFeed(), listings = newListings();
  for (const mint of [MINT, OTHER]) list(listings, idOf(mint));
  live.observe(seen("finalized", trade("1", 100)));
  live.observe(seen("confirmed", trade("2", 101), trade("3", 102, OTHER)));
  const [finalized, confirmed] = [open(live, listings, "finalized"), open(live, listings, "confirmed")];
  const trades = (service: MarketService, mint: string) => service.project(idOf(mint))?.history.value?.length ?? null;
  const labels = (service: MarketService) => service.discovery().results.map(hit =>
    [hit.commitment, hit.streamCoverage.value?.commitment, hit.rankingInputs.recency.value]);

  assert.deepEqual(shown(finalized), [idOf(MINT)], "a token that is only confirmed is missing from the finalized list");
  assert.deepEqual(labels(finalized), [["finalized", "finalized", slotTime(100)]]);
  assert.deepEqual([trades(finalized, MINT), trades(finalized, OTHER)], [1, null]);
  assert.deepEqual(labels(confirmed), [["confirmed", "confirmed", slotTime(102)], ["confirmed", "confirmed", slotTime(101)]]);
  assert.deepEqual([trades(confirmed, MINT), trades(confirmed, OTHER)], [2, 1]);

  // The confirmed trade is rolled back. The other one becomes final, and only then does the finalized list show it.
  live.rollback({ slot: 101 });
  assert.deepEqual([shown(confirmed), shown(finalized)], [[idOf(MINT)], [idOf(MINT)]]);
  live.observe(seen("finalized", trade("2", 101)));
  assert.deepEqual([trades(finalized, MINT), labels(finalized)[0]![2]], [2, slotTime(101)]);
});

test("rows of a wrong commitment, network or token are refused as a whole", () => {
  const live = newFeed();
  live.observe(seen("finalized", trade("1", 100), trade("2", 100, OTHER)));
  type Row = Record<string, any>;
  /** The real rows with one thing wrong in the first finalized one. */
  const wrong = (change: (row: Row) => void) => (model: LiveReadModel): LiveMarketRows => {
    const read = structuredClone(liveMarketRows(model));
    change(read.discovery.finalized[0]!);
    return read;
  };
  const open1 = (rows: LiveMarketplace["rows"]) => open(live, newListings(), "confirmed", { rows });
  open1(wrong(() => {}));
  // Every fact, replaced one by one, so that no other fact changes with it.
  const names = Object.entries(liveMarketRows(live.read()).discovery.finalized[0]!.facts).flatMap(([name, fact]) => Array.isArray(fact) ? [] : [name]);
  assert.ok(names.length > 15);
  for (const change of [
    ...names.map(name => (row: Row) => { row.facts[name] = { ...row.facts[name], commitment: "confirmed" }; }),
    (row: Row) => { row.facts.evidenceReferences[0].commitment = "confirmed"; },
    (row: Row) => { row.facts.tradeHistory.value[0].commitment = "confirmed"; },
    (row: Row) => { row.facts.poolLinks.push({ poolEvidence: { commitment: "confirmed" } }); },
    (row: Row) => { row.commitment = "confirmed"; },
    (row: Row) => { row.synthetic = true; },
    (row: Row) => { row.network = "localnet"; },
    (row: Row) => { row.id = idOf(address("unknown")); },
    (row: Row) => { row.facts.tokenId = { ...row.facts.tokenId, value: assetOf(address("another")) }; },
    (row: Row) => { row.facts.tokenId = { ...row.facts.tokenId, status: "unknown" }; },
  ]) assert.throws(() => open1(wrong(change)), /Inconsistent live marketplace snapshot/, change.toString());
  // A row that is missing is not silently left out.
  assert.throws(() => open1(model => { const read = liveMarketRows(model); return { ...read, discovery: { ...read.discovery, finalized: [] } }; }),
    /Inconsistent live marketplace snapshot/);
  // Rows are kept for as long as their project exists, so a project that can still change is not accepted.
  const thawed: LiveMarketplace["feed"] = { subscribe: listener => live.subscribe((model, change) =>
    listener({ ...model, projects: new Map([...model.projects].map(([id, project]) => [id, { ...project }])) }, change)) };
  assert.throws(() => open(live, newListings(), "confirmed", { feed: thawed }), /Inconsistent live marketplace snapshot/);
});

// ---- Synthetic and live ----

test("synthetic and live data never mix", async () => {
  const live = newFeed(), listings = newListings(), example = fixture();
  live.observe(seen("finalized", trade("1", 100)));
  const common = { commitment: "finalized", tools, listings } as const;
  const source: LiveMarketplace = { network: "devnet", feed: live, rows: liveMarketRows };
  const build = (options: object) => new MarketService({ ...common, ...options } as MarketOptions);
  const { discover } = await import("@bark/projection");

  // One source for each service, and no stored index that both kinds could share.
  const searchStore = new MarketSearchStore(new InMemoryRepository<SearchIndexSnapshot>(() => at), "synthetic-store");
  for (const extra of [{ projection: example.projection, discover }, { discover }, { pipeline: live }, { searchStore }])
    assert.throws(() => build({ live: source, ...extra }), /no other discovery source/);
  // A synthetic marketplace refuses live data.
  assert.throws(() => build({ pipeline: live }), /Invalid projection feed/);
  assert.throws(() => build({ projection: live.read(), discover }), /Only synthetic market projection/);
  const rows = liveMarketRows(live.read()).discovery;
  assert.throws(() => pipelineRows({ synthetic: true, discovery: rows } as unknown as PipelineResult, "finalized"), /Inconsistent discovery/);
  // A live one refuses synthetic data, another network and mainnet.
  const relabelled = (change: object): LiveMarketplace["feed"] => ({ subscribe: listener => live.subscribe((model, changes) => listener({ ...model, ...change }, changes)) });
  for (const change of [{ synthetic: true }, { synthetic: undefined }, { network: "localnet" }, { network: "localnet", chain: "solana-localnet" }])
    assert.throws(() => build({ live: { ...source, feed: relabelled(change) } }), /live read model|synthetic project/, JSON.stringify(change));
  for (const change of [{ synthetic: true }, { network: "localnet" }]) {
    assert.throws(() => build({ live: { ...source, rows: (model: LiveReadModel) => ({ ...liveMarketRows(model), ...change }) } }), /Only live data/);
    // Also when the reader does not notice.
    assert.throws(() => build({ live: { ...source, feed: relabelled(change), rows: () => liveMarketRows(live.read()) } }), /Only live data/);
  }
  assert.throws(() => build({ live: { ...source, network: "localnet" } }), /Only live data/);
  for (const network of ["mainnet", "mainnet-beta", "simulation", undefined])
    assert.throws(() => build({ live: { ...source, network } }), /only devnet and localnet/);
  for (const broken of [{ feed: undefined }, { feed: {} }, { rows: undefined }]) assert.throws(() => build({ live: { ...source, ...broken } }), /needs a feed/);

  // Each kind says what it is.
  const service = build({ live: source });
  assert.deepEqual([service.liveNetwork, example.service.liveNetwork], ["devnet", null]);
  list(listings, idOf(MINT));
  example.service.review("alpha", "synthetic-operator", at);
  assert.equal(service.discovery().total, 1);
  // Candles and alert observations say `synthetic: true` by their type, so a live token has neither.
  assert.equal(service.candles(assetOf(MINT), minute(100, "finalized")), null);
  assert.equal(example.service.candles({ chain: "solana-localnet", address: "mint-alpha" }, { interval: "1m", commitment: "confirmed", from: 0, to: 60 })?.synthetic, true);
  assert.equal(service.alertObservation({ synthetic: true, asset: assetOf(MINT), metric: "price", unit: "quote:" + NATIVE_SOL_MINT + "-per-base-unit",
    sourceId: "market-candles-finalized", closedAt: minute(100, "finalized").to, intervalSeconds: 60 }, NOW / 1000), null);
  // A live token gets no simulated quote.
  const quote = { inputMint: NATIVE_SOL_MINT, outputMint: MINT, amount: 1n };
  await assert.rejects(service.quote(idOf(MINT), { ...quote, network: "simulation" }), { name: "MarketInputError" });
  assert.equal((await service.quote(idOf(MINT), { ...quote, network: "devnet" }))?.state, "unknown");
});

// ---- Holders ----

test("three known accounts do not become a holder count", () => {
  const live = newFeed(), listings = newListings();
  const accounts = ["one", "two", "three"].map(address);
  const balances = accounts.map((_, index) => ({ accountIndex: index, mint: MINT, uiTokenAmount: { amount: String(index + 1), decimals: 6 } }));
  live.observe({ ...seen("finalized", trade("1", 100)), transactions: [{ signature: signature("1"), slot: 100,
    transaction: { message: { accountKeys: accounts }, signatures: [signature("1")] },
    meta: { err: null, preTokenBalances: [], postTokenBalances: balances } }] });
  const snapshot = live.read().projects.get(idOf(MINT))!.finalized.holderSnapshot;
  assert.equal(snapshot.status === "observed" ? snapshot.value.accounts.length : 0, 3, "the live model knows three accounts");
  list(listings, idOf(MINT));

  const service = open(live, listings);
  for (const hit of [service.discovery("holders").results[0]!, service.project(idOf(MINT))!])
    assert.deepEqual([hit.rankingInputs.holders.state, hit.rankingInputs.holders.value], ["unknown", null]);
  const holders = service.holders(idOf(MINT))!;
  assert.deepEqual([holders.snapshot.state, holders.snapshot.value], ["unavailable", null]);
  assert.deepEqual([holders.holderCount.state, holders.totalSupply.state, holders.supplyCoverage.state], ["unknown", "unavailable", "unavailable"]);
  // Only a count that a provider supplied is one.
  const count = evidence("fact", "synthetic.owner-count", { state: "observed", value: 812 },
    { source: "synthetic-provider", observedAt: NOW / 1000 - 1, coverage: { examined: 812, total: null }, confidence: null });
  const supplied = open(live, listings, "finalized", { inputs: new Map([[idOf(MINT), { ranking: { holders: count } }]]) });
  assert.equal(supplied.holders(idOf(MINT))!.holderCount.value, 812);
  // Even that one gives no alert observation, because its type would call the live token synthetic.
  assert.equal(supplied.alertObservation({ synthetic: true, asset: assetOf(MINT), metric: "holders", unit: "holders",
    sourceId: capturedAlertSourceId("holders", count)!, closedAt: NOW / 1000, intervalSeconds: 1 }, NOW / 1000), null);
});

// ---- Updates ----

test("a model that cannot be read closes the marketplace until the next good one", async () => {
  const live = newFeed(), listings = newListings();
  let broken = false;
  const rows: LiveMarketplace["rows"] = model => { if (broken) throw new Error("synthetic failure"); return liveMarketRows(model); };
  live.observe(seen("finalized", trade("1", 100)));
  list(listings, idOf(MINT));
  const service = open(live, listings, "finalized", { rows });
  assert.equal(service.discovery().total, 1);

  broken = true;
  live.observe(seen("finalized", trade("2", 101)));
  assert.equal(live.status().counts.subscriberFailures, 1, "the feed went on and only counted the failure");
  const quote = { inputMint: NATIVE_SOL_MINT, outputMint: MINT, amount: 1n, network: "devnet" } as const;
  for (const read of [() => service.discovery(), () => service.search(MINT), () => service.project(idOf(MINT)), () => service.holders(idOf(MINT)),
    () => service.evidence(idOf(MINT), NOW / 1000), () => service.candles(assetOf(MINT), minute(100, "finalized"))])
    assert.throws(read, /snapshot unavailable/, "the older rows are not passed off as current: " + read.toString());
  await assert.rejects(service.quote(idOf(MINT), quote), /snapshot unavailable/);
  assert.equal(service.delist(idOf(address("no listing")), "administrative", "synthetic-operator", at), null, "delisting stays possible");

  // The next model brings what the failed one had, although it changed another token.
  broken = false;
  live.observe(seen("finalized", trade("3", 102, OTHER)));
  assert.equal(service.project(idOf(MINT))!.history.value!.length, 2);
  // After close() the last rows stay, and nothing new arrives.
  service.close();
  live.observe(seen("finalized", trade("4", 103)));
  assert.equal(service.project(idOf(MINT))!.history.value!.length, 2);
  // A marketplace does not open over a model that cannot be read.
  broken = true;
  assert.throws(() => open(live, listings, "finalized", { rows }), /synthetic failure/);
});

test("one more trade reads one token again, and every row gets the newest stream coverage", () => {
  const live = newFeed(), listings = newListings(), reads: number[] = [];
  const mints = Array.from({ length: 40 }, (_, index) => address("many " + index));
  for (const mint of mints) list(listings, idOf(mint));
  live.observe(seen("finalized", ...mints.map((mint, index) => trade("many " + index, 100, mint))));
  const service = open(live, listings, "finalized", { rows: model => { reads.push(model.projects.size); return liveMarketRows(model); } });
  live.observe(seen("finalized", trade("more", 105, mints[7])));
  live.observe({ ...seen("finalized"), gaps: [{ range: { from: 102, to: 104 } }] });
  assert.deepEqual(reads, [40, 1, 1], "all, then the changed one, then one that stands in to bring the gap");
  const { results } = service.discovery();
  assert.equal(results.length, 40);
  for (const { streamCoverage: { value } } of results)
    assert.deepEqual([value?.window, value?.coverage, value?.missingSlots], [{ from: 100, to: 105 }, "partial", 3]);
});

test("updates in any order show what a new marketplace over the same feed shows", () => {
  const mints = ["a", "b", "c"].map(label => address("order " + label));
  const slot = fc.integer({ min: 100, max: 112 }), tx = fc.integer({ min: 0, max: 7 });
  const step = fc.oneof(
    { weight: 5, arbitrary: fc.record({ kind: fc.constant("trade" as const), commitment: fc.constantFrom<Commitment>("confirmed", "finalized"), tx, slot }) },
    fc.record({ kind: fc.constant("gap" as const), slot }), fc.record({ kind: fc.constant("rollback" as const), slot }),
    fc.record({ kind: fc.constant("final" as const), slot }), fc.record({ kind: fc.constant("delist" as const), tx }));
  let listed = 0;
  fc.assert(fc.property(fc.array(step, { minLength: 1, maxLength: 12 }), steps => {
    const live = newFeed(), listings = newListings();
    for (const mint of mints) list(listings, idOf(mint));
    const services = (["confirmed", "finalized"] as const).map(commitment => open(live, listings, commitment));
    for (const next of steps) {
      if (next.kind === "trade") live.observe(seen(next.commitment, trade("order " + next.tx, next.slot, mints[next.tx % 3])));
      else if (next.kind === "gap") live.observe({ ...seen("finalized"), gaps: [{ range: { from: next.slot, to: next.slot + 1 } }] });
      else if (next.kind === "rollback") live.rollback({ slot: next.slot });
      else if (next.kind === "final") live.finalizedThrough(next.slot);
      else if (listings.get(idOf(mints[next.tx % 3]!))?.record.status === "listed")
        services[0]!.delist(idOf(mints[next.tx % 3]!), "administrative", "synthetic-operator", at);
      for (const service of services) {
        const fresh = open(live, listings, service === services[0] ? "confirmed" : "finalized");
        assert.deepEqual(service.discovery(), fresh.discovery());
        listed += service.discovery().total;
        for (const mint of mints) assert.deepEqual(service.project(idOf(mint)), fresh.project(idOf(mint)));
        fresh.close();
      }
    }
    assert.equal(live.status().counts.subscriberFailures, 0);
  }), { numRuns: 40, seed: 6807 });
  assert.ok(listed > 100, "the runs did show tokens");
});

// ---- Publication ----

test("publication stays closed outside tests", () => {
  // A process of its own, because a test process counts as the test profile. The listing is stored, not decided there.
  const listings = newListings();
  const script = `
    import { LiveProjectionFeed, liveMarketRows } from ${JSON.stringify(import.meta.resolve("@bark/projection"))};
    import { createEvidenceBundle, evidence } from ${JSON.stringify(import.meta.resolve("@bark/evidence"))};
    import { MarketService } from ${JSON.stringify(new URL("../src/index.js", import.meta.url).href)};
    const [id, event, stored] = JSON.parse(process.argv[1], (key, value) => key.endsWith("Size") ? BigInt(value) : value);
    const feed = new LiveProjectionFeed({ network: "devnet", now: () => ${NOW} });
    feed.observe({ commitment: "finalized", programId: ${JSON.stringify(PUMP)}, events: [event] });
    const service = new MarketService({ live: { network: "devnet", feed, rows: liveMarketRows }, commitment: "finalized",
      tools: { evidence, createEvidenceBundle }, listings: { get: () => stored, status: () => stored.record.status } });
    const reads = { discovery: () => service.discovery().total, search: () => service.search("").total, project: () => service.project(id)?.id,
      holders: () => service.holders(id)?.projectId, evidence: () => service.evidence(id, 0)?.projectId };
    console.log(JSON.stringify(Object.entries(reads).map(([name, read]) => { try { return [name, read()]; } catch (error) { return [name, error.code]; } })));`;
  const input = JSON.stringify([idOf(MINT), trade("1", 100), list(listings, idOf(MINT))],
    (_, value: unknown) => typeof value === "bigint" ? value.toString() : value);
  const run = (env: Record<string, string>): unknown => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "-e", script, input], { env, encoding: "utf8", timeout: 60_000 });
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout);
  };
  const names = ["discovery", "search", "project", "holders", "evidence"];
  for (const env of [{}, { BARK_FRONTIER_PROFILE: "production" }] as Record<string, string>[])
    assert.deepEqual(run(env), names.map(name => [name, "compliance-pending"]));
  const id = idOf(MINT);
  assert.deepEqual(run({ BARK_FRONTIER_PROFILE: "test" }), [["discovery", 1], ["search", 1], ["project", id], ["holders", id], ["evidence", id]],
    "the same reads answer in the test profile, so the refusals above are about the profile");
});
