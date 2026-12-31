import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import fc from "fast-check";
import { createEvidenceBundle, evidence } from "@bark/evidence";
import { InMemoryRepository } from "@bark/project";
import { encodeBase58, NATIVE_SOL_MINT } from "@bark/solana";
import { eventId, type EventEnvelope } from "@bark/stream";
import {
  discoverLive, FixtureReplaySource, liveMarketRows, LiveProjectionFeed, projectEvents,
  type Commitment, type DiscoveryRow, type LiveMarketplaceRow, type LiveObservation, type LiveReadModel, type Observation,
} from "../src/index.js";
import { blockTime, fixture, PUMP, PUMP_SWAP, time } from "./fixtures/replay.synthetic.js";

/*
 * Synthetic and offline. Every transaction is hand-built: addresses and signatures are hashes of a label. They pass
 * the real LiveProjectionFeed, which marks its model `synthetic: false`, as a host's devnet feed does.
 */
const signature = (label: string | number): string => encodeBase58(createHash("sha512").update("signature " + label).digest());
const address = (label: string | number): string => encodeBase58(createHash("sha256").update("address " + label).digest());
const MINT = address("mint a"), OTHER_MINT = address("mint b"), ALICE = address("alice"), POOL = address("pool");
const NOW = 1_900_000_000_000;
const COMMITMENTS = ["confirmed", "finalized"] as const;
/** Above 2^53, where a JavaScript number is already wrong. */
const BASE = 9_007_199_254_740_993n, QUOTE = 9_007_199_254_740_995n;

interface Spec {
  readonly tx: string | number;
  readonly slot: number;
  readonly mint?: string;
  readonly program?: string;
  readonly pool?: string;
  readonly payload?: Record<string, unknown>;
}
function trade({ tx, slot, mint = MINT, program = PUMP, pool, payload = {} }: Spec): EventEnvelope {
  const source = program === PUMP ? "pumpfun" : "pumpswap";
  return { id: eventId(signature(tx), 0, source, "trade"), kind: "trade", source, slot, index: 0, blockTime: blockTime(slot),
    signature: signature(tx), mint, ...(pool === undefined ? {} : { pool }),
    payload: { price: 0.5, baseSize: BASE, quoteSize: QUOTE, quoteMint: NATIVE_SOL_MINT, trader: ALICE, side: "buy", ...payload } };
}
const seenAs = (commitment: Commitment, ...specs: readonly Spec[]): LiveObservation =>
  ({ commitment, programId: specs[0]?.program ?? PUMP, events: specs.map(trade) });
function feed(...observations: readonly LiveObservation[]): LiveProjectionFeed {
  const live = new LiveProjectionFeed({ network: "devnet", now: () => NOW });
  for (const observation of observations) live.observe(observation);
  return live;
}
const gap = (from: number, to: number): LiveObservation => ({ ...seenAs("finalized"), gaps: [{ range: { from, to } }] });
const idOf = (mint: string) => "solana-devnet:" + mint;
/** What a decoder gives when it cannot name the quote side. */
const NO_QUOTE = { quoteSize: undefined, quoteMint: "unknown", price: null };

function value<T>(observation: Observation<T>): T {
  assert.equal(observation.status, "observed");
  return (observation as { value: T }).value;
}
function rowOf(model: LiveReadModel, commitment: Commitment, mint = MINT): LiveMarketplaceRow {
  const row = liveMarketRows(model).discovery[commitment].find(item => item.id === idOf(mint));
  assert.ok(row, "the token must have a row");
  return row;
}
const signaturesOf = (row: LiveMarketplaceRow) => value(row.facts.tradeHistory).map(item => item.value.signature);
/** Every commitment that a value states, at any depth. */
function commitmentsIn(item: unknown): readonly unknown[] {
  if (typeof item !== "object" || item === null) return [];
  return [...new Set(Object.entries(item).flatMap(([key, inner]) => key === "commitment" ? [inner] : commitmentsIn(inner)))];
}

type Draft<T> = T extends ReadonlyMap<infer K, infer V> ? Map<K, Draft<V>> : T extends object ? { -readonly [K in keyof T]: Draft<T[K]> } : T;
/** A copy that shares nothing, not even with itself. All unknown facts of a track are one object, and a structured
 * clone keeps it that way: a change to one of them would then change them all. */
function separate(item: unknown): unknown {
  if (item instanceof Map) return new Map([...item as ReadonlyMap<string, unknown>].map(([key, inner]) => [key, separate(inner)]));
  if (Array.isArray(item)) return item.map(separate);
  if (typeof item !== "object" || item === null) return item;
  return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, separate(inner)]));
}
/** A copy of the model with one thing wrong. */
function changed(model: LiveReadModel, change: (draft: Draft<LiveReadModel>) => void): LiveReadModel {
  const draft = separate(model) as Draft<LiveReadModel>;
  change(draft);
  return draft as LiveReadModel;
}

// ---- The real readers. Market depends on this package, so they are loaded by path. ----

const load = async (path: string): Promise<unknown> => import(new URL("../../../" + path, import.meta.url).href);
interface Hit { readonly id: string; readonly streamCoverage: { readonly value: { readonly missingSlots: number } } }
interface Found { readonly total: number; readonly results: readonly Hit[] }
interface Candle { readonly volumeBase: bigint | null; readonly volumeQuote: bigint | null; readonly finality: string }
interface Service {
  discovery(): Found;
  project(id: string): { readonly history: { readonly state: string; readonly value: readonly unknown[] | null } } | null;
  candles(asset: object, request: object): { readonly candles: readonly Candle[]; readonly stats: { readonly finality: string } } | null;
}
const { MarketService, ListingService } = await load("market/dist/src/index.js") as {
  readonly MarketService: new (options: object) => Service;
  readonly ListingService: new (repository: object) => { review(subject: object, actorId: string, at: string): unknown };
};
const { publicView } = await load("compliance/dist/src/index.js") as {
  publicView(surface: "marketplace", response: unknown): { readonly body: Found; readonly withheld: number };
};
const { schemaProblems } = await load("api-client/dist/src/index.js") as {
  schemaProblems(schema: unknown, body: unknown, schemas: object): readonly string[];
};
const { schemas } = await load("api-client/dist/src/generated.js") as { readonly schemas: Readonly<Record<string, unknown>> };

/** A real MarketService over the given rows. It has no live input yet and takes only a page that says `synthetic: true`.
 * That is true of this file's data. The rows go in as they are. */
function marketplace(discovery: Readonly<Record<Commitment, readonly unknown[]>>, commitment: Commitment, mints: readonly string[]): Service {
  const at = new Date(NOW).toISOString();
  const listings = new ListingService(new InMemoryRepository<{ readonly id: string }>(() => at));
  const origin = { status: "observed", value: "bark-launched", evidence: { id: "synthetic-origin", source: "synthetic-registry", observedAt: at } };
  for (const mint of mints) listings.review({ projectId: idOf(mint), origin }, "synthetic-operator", at);
  return new MarketService({
    projection: { synthetic: true, projects: new Map(), streamCoverage: [] },
    discover: (_: unknown, query: { readonly commitment: Commitment }) => ({ synthetic: true, items: discovery[query.commitment] }),
    commitment, tools: { evidence, createEvidenceBundle }, listings, clock: () => NOW / 1000, freshnessLimitSeconds: 60,
  });
}
/** What a client receives: exact amounts travel as decimal strings. */
const overTheWire = (body: unknown): unknown =>
  JSON.parse(JSON.stringify(body, (_, item: unknown) => typeof item === "bigint" ? item.toString() : item));

// ---- Commitment ----

test("a finalized trade fits both tracks that accept it", () => {
  const model = feed(seenAs("finalized", { tx: 1, slot: 100 })).read();
  const asset = { chain: "solana-devnet", address: MINT };
  const from = blockTime(100) - blockTime(100) % 60, minute = { interval: "1m", from, to: from + 60 };
  for (const [commitment, finality] of [["confirmed", "provisional"], ["finalized", "finalized"]] as const) {
    const row = rowOf(model, commitment);
    assert.deepEqual(signaturesOf(row), [signature(1)]);
    assert.deepEqual(commitmentsIn(row), [commitment], "a row states one commitment, in every fact");
    // The market reads both tracks at once. It refuses a fact with another commitment than its track.
    const service = marketplace(liveMarketRows(model).discovery, commitment, [MINT]);
    const read = service.candles(asset, { ...minute, commitment });
    assert.ok(read);
    assert.deepEqual(read.candles.map(({ volumeBase, volumeQuote, finality: said }) => ({ volumeBase, volumeQuote, said })),
      [{ volumeBase: BASE, volumeQuote: QUOTE, said: finality }]);
    assert.equal(read.stats.finality, finality);
  }
  // Without the conversion, the market refuses the token as a whole.
  const unconverted = { confirmed: discoverLive(model, { commitment: "confirmed" }).items, finalized: [] };
  assert.throws(() => marketplace(unconverted, "confirmed", [MINT]), /candle identity commitment/);
});

test("a confirmed fact never appears on the finalized track", () => {
  const live = feed(
    seenAs("finalized", { tx: 1, slot: 100 }, { tx: 2, slot: 101, payload: NO_QUOTE }, { tx: 4, slot: 101, payload: { baseSize: -1n } }),
    seenAs("confirmed", { tx: 3, slot: 102 }, { tx: "other", slot: 103, mint: OTHER_MINT }));
  const model = live.read();
  const { confirmed, finalized } = liveMarketRows(model).discovery;
  assert.deepEqual(confirmed.map(row => row.id), [idOf(MINT), idOf(OTHER_MINT)].sort());
  assert.deepEqual(finalized.map(row => row.id), [idOf(MINT)], "a token that is only confirmed has no finalized row");
  assert.deepEqual(signaturesOf(rowOf(model, "confirmed")), [signature(1), signature(3)]);
  assert.deepEqual(signaturesOf(rowOf(model, "finalized")), [signature(1)]);
  assert.deepEqual(commitmentsIn(finalized), ["finalized"]);
  assert.equal(value(rowOf(model, "finalized").facts.lastObservedActivity), time(blockTime(101)));

  // A model that breaks this rule itself gives no rows at all, whichever fact is wrong.
  type Stated = { commitment: string };
  const places = (draft: Draft<LiveReadModel>, commitment: Commitment): readonly Stated[] => {
    const track = draft.projects.get(idOf(MINT))![commitment];
    const history = track.tradeHistory as unknown as { value: readonly (Stated & { value: object })[] };
    const facts = [...Object.values(track), ...track.evidenceReferences, ...track.unavailableEvents, ...history.value,
      ...Object.values(history.value[0]!.value)] as readonly unknown[];
    return facts.filter((fact): fact is Stated => typeof fact === "object" && fact !== null && "commitment" in fact);
  };
  const count = places(model as Draft<LiveReadModel>, "finalized").length;
  // 19 facts of the track, 3 references, 1 trade that could not be read, 2 trades in the history, 5 facts of the first one.
  assert.equal(count, 19 + 3 + 1 + 2 + 5);
  for (let at = 0; at < count; at++) {
    assert.throws(() => liveMarketRows(changed(model, draft => { places(draft, "finalized")[at]!.commitment = "confirmed"; })),
      /is not finalized but stands in that track/, "place " + at);
    assert.throws(() => liveMarketRows(changed(model, draft => { places(draft, "confirmed")[at]!.commitment = "processed"; })),
      /is not confirmed but stands in that track/, "place " + at);
  }

  // A rollback also removes what only the lost fork showed.
  live.rollback({ slot: 101 });
  assert.deepEqual(liveMarketRows(live.read()).discovery.confirmed.map(row => row.id), [idOf(MINT)]);
  assert.deepEqual(signaturesOf(rowOf(live.read(), "confirmed")), [signature(1)]);
});

// ---- Coverage ----

test("gap 102–104 gives missingSlots 3", () => {
  const model = feed(seenAs("finalized", { tx: 1, slot: 101 }, { tx: 2, slot: 105 }), gap(102, 104)).read();
  for (const commitment of COMMITMENTS) {
    assert.deepEqual(rowOf(model, commitment).streamCoverage, {
      chain: "solana-devnet", commitment, window: { from: 101, to: 105 }, coverage: "partial", missingSlots: 3,
      gaps: [{ from: 102, to: 104, status: "unknown", coverage: "unknown", source: null, observedAt: null, evidence: null, commitment }],
    });
  }
  const missingIn = (from: LiveReadModel) => rowOf(from, "finalized").streamCoverage?.missingSlots;
  assert.equal(missingIn(feed(seenAs("finalized", { tx: 1, slot: 101 })).read()), 0);

  // The newest transactions are the missing ones, so the gap lies after everything that was observed.
  const behind = feed(seenAs("finalized", { tx: 1, slot: 101 }), gap(102, 104)).read();
  assert.deepEqual(rowOf(behind, "finalized").streamCoverage?.window, { from: 101, to: 101 });
  assert.equal(missingIn(behind), 3);
  // A transaction that a source named but has not delivered counts with its slot, until it arrives.
  const named = { ...gap(107, 107), gaps: [{ range: { from: 107, to: 107 }, holes: [{ signature: signature("late"), slot: 107 }] }] };
  const waiting = feed(seenAs("finalized", { tx: 1, slot: 101 }), gap(102, 104), named);
  assert.equal(missingIn(waiting.read()), 4);
  waiting.observe(seenAs("finalized", { tx: "late", slot: 107 }));
  assert.equal(missingIn(waiting.read()), 3);
  // Slots that two gaps share are missing once.
  assert.equal(missingIn(changed(model, draft => { for (const stream of draft.streamCoverage) stream.gaps.push({ from: 104, to: 106 }); })), 5);

  // No observation, or only one of another place: the coverage is unknown. It is not a stream without gaps.
  for (const lost of [
    changed(model, draft => { for (const stream of draft.streamCoverage) stream.window = null; }),
    changed(model, draft => { for (const stream of draft.streamCoverage) stream.chain = "solana-localnet"; }),
    changed(model, draft => { draft.streamCoverage.length = 0; }),
  ]) assert.equal(rowOf(lost, "finalized").streamCoverage, null);
});

// ---- Trade size ----

test("a trade without quoteSize is left out and history says partial", () => {
  let clock = NOW;
  const live = new LiveProjectionFeed({ network: "devnet", now: () => clock });
  live.observe(seenAs("finalized", { tx: 1, slot: 100, payload: { quoteSize: 0n } }));
  clock += 5_000;
  live.observe(seenAs("finalized", { tx: 2, slot: 101, payload: NO_QUOTE }));
  for (const commitment of COMMITMENTS) {
    const { facts } = rowOf(live.read(), commitment);
    const [only, ...others] = value(facts.tradeHistory);
    assert.equal(others.length, 0);
    assert.deepEqual([only!.value.signature, only!.value.baseSize, only!.value.quoteSize], [signature(1), BASE, 0n], "an observed zero stays");
    assert.equal(facts.tradeHistory.coverage, "partial");
    // The list is as old as its newest trade. The later one that it leaves out does not make it look fresher.
    assert.equal(facts.tradeHistory.observedAt, new Date(NOW).toISOString());
    assert.deepEqual(facts.unavailableEvents.map(({ status, slot, observedAt, commitment: said }) => ({ status, slot, observedAt, said })),
      [{ status: "unavailable", slot: 101, observedAt: new Date(NOW + 5_000).toISOString(), said: commitment }]);
    assert.match(facts.unavailableEvents.map(event => event.status === "unavailable" ? event.reason : "").join(), /quote amount .* unknown/);
    assert.equal(value(facts.lastObservedActivity), time(blockTime(101)), "the trade itself did happen");
  }
  // A list that dropped older trades misses some as well.
  const short = new LiveProjectionFeed({ network: "devnet", now: () => NOW, limits: { maxTradesPerToken: 1 } });
  short.observe(seenAs("finalized", { tx: 1, slot: 100 }, { tx: 2, slot: 101 }));
  assert.equal(short.read().projects.get(idOf(MINT))!.finalized.tradeHistory.coverage, "truncated");
  assert.equal(rowOf(short.read(), "finalized").facts.tradeHistory.coverage, "partial");
});

test("a token without any usable trade has an unavailable history, not an empty one", () => {
  const model = feed(seenAs("finalized", { tx: 1, slot: 100, payload: NO_QUOTE }, { tx: 2, slot: 101, payload: NO_QUOTE })).read();
  const { facts } = rowOf(model, "finalized");
  assert.equal(facts.tradeHistory.status, "unavailable");
  assert.equal(facts.tradeHistory.slot, 101);
  assert.equal(facts.unavailableEvents.length, 2);
  const page = marketplace(liveMarketRows(model).discovery, "finalized", [MINT]).project(idOf(MINT));
  assert.deepEqual([page?.history.state, page?.history.value], ["unavailable", null], "the market shows no list, instead of one with zero trades");

  // A payload that nobody could read was unavailable before. It stays so.
  const unread = rowOf(feed(seenAs("finalized", { tx: 1, slot: 100, payload: { baseSize: -1n } })).read(), "finalized");
  assert.equal(unread.facts.tradeHistory.status, "unknown");
  assert.deepEqual(unread.facts.unavailableEvents.map(event => event.status), ["unavailable"]);
});

test("a trade keeps its live details, and unknown ones stay unknown (layout, side, price)", () => {
  const payload = { layout: "extended-unknown", side: undefined, price: null, trader: undefined };
  const model = feed(seenAs("finalized", { tx: 1, slot: 100, program: PUMP_SWAP, pool: POOL, payload })).read();
  const row = rowOf(model, "confirmed");
  const fact = value(row.facts.tradeHistory)[0]!.value;
  assert.equal(fact.layout, "extended-unknown", "the warning about the venue's layout is not lost");
  assert.equal(value(fact.pool), POOL);
  assert.deepEqual([fact.price.status, fact.side.status, fact.block0Fee.status, "trader" in fact], ["unknown", "unknown", "unknown", false]);
  assert.equal(row.interpretation.group, "unknown", "a pool trade proves no graduation");
  assert.deepEqual(row.interpretation.stage, row.facts.stage);
  // The type says that a row can stand wherever a DiscoveryRow is read, apart from its provenance.
  const facts: DiscoveryRow["facts"] = row.facts;
  assert.equal(facts, row.facts);
});

// ---- Whole rows ----

test("rows pass publicView(\"marketplace\") and the generated client's validator", () => {
  const model = feed(gap(102, 104), seenAs("finalized", { tx: 1, slot: 101 }, { tx: 2, slot: 105, payload: NO_QUOTE }),
    seenAs("confirmed", { tx: 3, slot: 106 }, { tx: "other", slot: 103, mint: OTHER_MINT })).read();
  const mints = { confirmed: [MINT, OTHER_MINT], finalized: [MINT] };
  for (const commitment of COMMITMENTS) {
    const service = marketplace(liveMarketRows(model).discovery, commitment, mints[commitment]);
    const { body, withheld } = publicView("marketplace", overTheWire(service.discovery()));
    assert.deepEqual(body.results.map(hit => hit.id).sort(), mints[commitment].map(idOf).sort());
    assert.deepEqual(body.results.map(hit => hit.streamCoverage.value.missingSlots), mints[commitment].map(() => 3));
    assert.deepEqual(schemaProblems(schemas.MarketSearch, body, schemas), []);
    assert.equal(withheld, 0, "the rows bring no field beyond those of a public marketplace");
    assert.deepEqual(schemaProblems(schemas.MarketProject, overTheWire(service.project(idOf(MINT))), schemas), []);
  }
  // A live row that skips the conversion does not pass, so the checks above can fail.
  const { streamCoverage } = discoverLive(model, { commitment: "finalized" }).items[0]!;
  const raw = liveMarketRows(model).discovery.finalized.map(row => ({ ...row, streamCoverage }));
  const found = overTheWire(marketplace({ confirmed: [], finalized: raw }, "finalized", [MINT]).discovery());
  assert.throws(() => publicView("marketplace", found), /streamCoverage.*missing-field/);
  assert.notDeepEqual(schemaProblems(schemas.MarketSearch, found, schemas), []);
});

test("live balances are not passed off as a snapshot of the largest accounts", () => {
  const spec = { tx: 1, slot: 100 };
  const balances = [{ accountIndex: 0, mint: MINT, uiTokenAmount: { amount: "7", decimals: 6 } }];
  const reply = { signature: signature(1), slot: 100, transaction: { message: { accountKeys: [ALICE] }, signatures: [signature(1)] },
    meta: { err: null, preTokenBalances: [], postTokenBalances: balances } };
  const read = feed({ ...seenAs("finalized", spec), transactions: [reply] }).read();
  assert.equal(read.projects.get(idOf(MINT))!.finalized.holderSnapshot.status, "observed");
  for (const commitment of COMMITMENTS) {
    const { holderSnapshot, holderSnapshotReference } = rowOf(read, commitment).facts;
    assert.deepEqual([holderSnapshot.status, holderSnapshot.commitment, holderSnapshotReference.status], ["unavailable", commitment, "unknown"]);
    assert.equal("value" in holderSnapshot, false);
  }
  assert.equal(rowOf(feed(seenAs("finalized", spec)).read(), "finalized").facts.holderSnapshot.status, "unknown", "nothing was observed");
});

test("the rows of more than one page are complete, in order and unique", () => {
  const specs = Array.from({ length: 401 }, (_, at): Spec => ({ tx: at, slot: 100 + at % 50, mint: address("mint " + at) }));
  const model = feed(seenAs("finalized", ...specs.slice(0, 400)), seenAs("confirmed", specs[400]!)).read();
  const { confirmed, finalized } = liveMarketRows(model).discovery;
  assert.deepEqual(confirmed.map(row => row.id), specs.map(spec => idOf(spec.mint!)).sort());
  assert.deepEqual(finalized.map(row => row.id), specs.slice(0, 400).map(spec => idOf(spec.mint!)).sort());
  assert.deepEqual(liveMarketRows(feed().read()), { synthetic: false, network: "devnet", revision: 0, discovery: { confirmed: [], finalized: [] } });
});

test("a live track still has no pool link and no migration, so a row leaves none out", () => {
  // If this fails, the live projection has learned about graduation. The rows must then carry those facts over.
  const model = feed(seenAs("finalized", { tx: 1, slot: 100 }), seenAs("finalized", { tx: 2, slot: 101, program: PUMP_SWAP, pool: POOL })).read();
  for (const commitment of COMMITMENTS) {
    const { poolLinks, migrationObservations } = model.projects.get(idOf(MINT))![commitment];
    assert.deepEqual([poolLinks, migrationObservations], [[], []]);
    assert.equal(rowOf(model, commitment).facts.migrationTime.status, "unknown");
  }
});

// ---- Refusals ----

test("a synthetic model is refused", () => {
  const model = feed(seenAs("finalized", { tx: 1, slot: 100 })).read();
  assert.equal(liveMarketRows(model).synthetic, false);
  assert.deepEqual(liveMarketRows(model).discovery.finalized.map(row => row.synthetic), [false]);

  const replay = projectEvents(new FixtureReplaySource([fixture("synthetic-trade", 100, { type: "trade", baseSize: 1n, quoteSize: 1n, price: 1 })]));
  const refused = (input: unknown, reason: RegExp) => assert.throws(() => liveMarketRows(input as LiveReadModel), reason);
  refused(replay, /explicit live read model/);
  refused({ ...model, synthetic: true }, /explicit live read model/);
  const { synthetic: _, ...unlabelled } = model;
  for (const input of [unlabelled, null, undefined, { ...model, synthetic: 0 }]) refused(input, /explicit live read model/);
  refused(changed(model, draft => { (draft.projects.get(idOf(MINT)) as { synthetic: boolean }).synthetic = true; }), /synthetic project/);
  // A label that changes between two reads does not help either: it is read once.
  let reads = 0;
  refused({ ...model, get synthetic() { reads++; return reads === 1; } }, /explicit live read model/);
  assert.equal(reads, 1);
});

test("a model of another network or with the facts of another token is refused", () => {
  const model = feed(seenAs("finalized", { tx: 1, slot: 100 }, { tx: 2, slot: 100, mint: OTHER_MINT })).read();
  const refused = (change: (draft: Draft<LiveReadModel>) => void, reason: RegExp) =>
    assert.throws(() => liveMarketRows(changed(model, change)), reason);
  refused(draft => { (draft as { network: string }).network = "mainnet"; }, /only devnet and localnet/);
  refused(draft => { draft.chain = "solana-localnet"; }, /two networks/);
  refused(draft => { draft.projects.get(idOf(MINT))!.network = "localnet"; }, /a wrong id or network/);
  refused(draft => { draft.projects.set(idOf(MINT), draft.projects.get(idOf(OTHER_MINT))!); }, /a wrong id or network/);
  refused(draft => {
    const mine = draft.projects.get(idOf(MINT))!, theirs = draft.projects.get(idOf(OTHER_MINT))!;
    mine.confirmed = theirs.confirmed;
  }, /facts of another token/);
  refused(draft => {
    const { tokenId } = draft.projects.get(idOf(MINT))!.finalized;
    (tokenId as unknown as { value: { chain: string } }).value.chain = "solana-localnet";
  }, /facts of another token/);
});

// ---- Any history ----

const HISTORY = fc.record({
  trades: fc.array(fc.record({
    mint: fc.constantFrom(MINT, OTHER_MINT), slot: fc.integer({ min: 100, max: 140 }), finalized: fc.boolean(),
    quote: fc.option(fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }), { nil: undefined, freq: 2 }),
  }), { minLength: 1, maxLength: 10 }),
  gaps: fc.array(fc.tuple(fc.integer({ min: 90, max: 150 }), fc.nat(6)), { maxLength: 4 }),
});

test("in any order, each trade is shown or named as missing and no label gets stronger", () => {
  let without = 0, mixed = 0;
  fc.assert(fc.property(HISTORY, fc.infiniteStream(fc.nat()), ({ trades, gaps }, random) => {
    const specs = trades.map(({ mint, slot, quote }, tx): Spec =>
      ({ tx, slot, mint, payload: quote === undefined ? NO_QUOTE : { quoteSize: quote } }));
    const deliveries = [...specs.map((spec, at) => seenAs(trades[at]!.finalized ? "finalized" : "confirmed", spec)),
      ...gaps.map(([from, length]) => gap(from, from + length))];
    const shuffled = [...deliveries, deliveries[0]!].map(item => ({ item, at: random.next().value }))
      .sort((a, b) => a.at - b.at).map(({ item }) => item);
    const { discovery } = liveMarketRows(feed(...shuffled).read());
    assert.deepEqual(discovery, liveMarketRows(feed(...deliveries).read()).discovery);

    const missing = new Set(gaps.flatMap(([from, length]) => Array.from({ length: length + 1 }, (_, at) => from + at)));
    for (const commitment of COMMITMENTS) {
      const counted = trades.map((item, tx) => ({ ...item, tx })).filter(item => commitment === "confirmed" || item.finalized);
      assert.deepEqual(discovery[commitment].map(row => row.id), [...new Set(counted.map(item => idOf(item.mint)))].sort());
      for (const row of discovery[commitment]) {
        const mine = counted.filter(item => idOf(item.mint) === row.id);
        const known = mine.filter(item => item.quote !== undefined);
        const { tradeHistory, unavailableEvents } = row.facts;
        if (known.length < mine.length) without++;
        if (known.length > 0 && known.length < mine.length) mixed++;
        assert.equal(tradeHistory.status, known.length > 0 ? "observed" : "unavailable");
        assert.equal(tradeHistory.coverage, known.length > 0 ? "partial" : "unknown");
        const shown = tradeHistory.status === "observed" ? tradeHistory.value : [];
        assert.deepEqual(Object.fromEntries(shown.map(item => [item.value.signature, item.value.quoteSize])),
          Object.fromEntries(known.map(item => [signature(item.tx), item.quote])));
        assert.equal(shown.length + unavailableEvents.length, mine.length);
        assert.deepEqual(shown.map(item => item.slot), known.map(item => item.slot).sort((a, b) => a - b), "in replay order");
        assert.deepEqual(commitmentsIn(row), [commitment]);
        assert.deepEqual([row.streamCoverage?.missingSlots, row.streamCoverage?.coverage], [missing.size, "partial"]);
      }
    }
  }), { seed: 20261231, numRuns: 200 });
  assert.ok(without > 40 && mixed > 20, "the runs must cover tokens with and without usable trades");
});
