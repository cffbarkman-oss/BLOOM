/** Reused work in MarketService searches must never show: every answer has to equal
 * that of a service that has served nothing before. All data here is synthetic. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileRepository, InMemoryRepository, type Repository, type VersionedRecord } from "@bark/project";
import { discover, emptyPipelineState, FixtureReplaySource, projectEvents, ProjectionPipelineFeed, createProgramRegistry,
  type FixtureEvent, type PipelineState } from "@bark/projection";
import { ListingService, MarketSearchIndex, MarketService, MARKET_SORTS, type ListingRecord, type ListingStatus, type MarketProjectInputs } from "../src/index.js";
import { at, context, event, originReference, registry, seconds, tools } from "./fixtures/service.synthetic.js";

const origin = { status: "observed", value: "bark-launched", evidence: originReference } as const;
const actor = "synthetic-admin";
const pumpRegistry = createProgramRegistry();
const pumpProgram = [...pumpRegistry.values()].find(row => row.venue === "pumpfun")!.programId;

function random(seed: number) {
  let state = seed >>> 0;
  return (below: number): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let v = Math.imul(state ^ (state >>> 15), state | 1);
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61);
    return ((v ^ (v >>> 14)) >>> 0) % below;
  };
}

function inputsFor(count: number): ReadonlyMap<string, MarketProjectInputs> {
  const words = ["bark", "doge", "moon", "cat"];
  return new Map(Array.from({ length: count }, (_, i) => ["p" + i, {
    origin,
    // Every fifth project has no identity or volume observation.
    ...(i % 5 === 4 ? {} : {
      identity: tools.evidence("fact", "synthetic.identity",
        { state: "observed" as const, value: { name: `${words[i % 4]} ${i}`, symbol: "S" + i } }, context),
      ranking: { volume: tools.evidence("fact", "synthetic.volume", { state: "observed" as const, value: (i * 7) % 5 }, context) },
    }),
  }]));
}

/** The repository port without the optional immutable read, as a host may supply. */
function copiesOnly(repository: Repository<ListingRecord>): Repository<ListingRecord> {
  return { append: (value, version) => repository.append(value, version), get: id => repository.get(id),
    history: id => repository.history(id), all: () => repository.all() };
}

test("seeded: answers equal those of a fresh service across listing changes, replays, time and caller edits", () => {
  for (const seed of [1, 2]) {
    const pick = random(seed), projects = 8, inputs = inputsFor(projects);
    const repository = new InMemoryRepository<ListingRecord>(() => at);
    const listings = new ListingService(repository);
    const direct = new ListingService(copiesOnly(repository));
    let state: PipelineState = emptyPipelineState();
    const pipeline = new ProjectionPipelineFeed({ load: () => structuredClone(state), save: next => { state = structuredClone(next); } }, pumpRegistry);
    const publish = (id: string, slot: number, payload: FixtureEvent["payload"], commitment: FixtureEvent["commitment"]): FixtureEvent =>
      ({ ...event(id, slot, payload, commitment), programId: pumpProgram, source: "pumpfun" });
    const events: FixtureEvent[] = [];
    let slot = 0;
    for (let i = 0; i < projects; i++) events.push(publish("p" + i, ++slot, { type: "stage", stage: "published" }, i % 6 === 5 ? "finalized" : "confirmed"));
    const run = () => pipeline.run(new FixtureReplaySource([...events]), { sourceId: "synthetic-reuse-feed", from: 1, to: 1000 });
    run();
    let now = seconds + 5;
    const common = { commitment: "confirmed" as const, tools, inputs, clock: () => now, freshnessLimitSeconds: 60 };
    const service = new MarketService({ ...common, pipeline, listings });
    const status = new Map<string, ListingStatus>();
    const known = Array.from({ length: projects }, (_, i) => "p" + i).filter(id => service.project(id) !== null);

    for (let step = 0; step < 60; step++) {
      const id = "p" + pick(projects), action = pick(8);
      if (action === 0 && status.get(id) !== "delisted") {
        if (service.review(id, actor, at)) status.set(id, "listed");
      } else if (action === 1 && status.get(id) === "listed") {
        service.delist(id, "owner-request", actor, at); status.set(id, "delisted");
      } else if (action === 2 && status.get(id) !== "delisted") { // the service is not told
        direct.review({ projectId: id, origin }, actor, at); status.set(id, "listed");
      } else if (action === 3 && status.get(id) === "listed") { // the service is not told
        direct.delist(id, "administrative", actor, at); status.set(id, "delisted");
      } else if (action === 4) {
        events.push(publish(id, ++slot, { type: "trade", baseSize: BigInt(1 + pick(1e6)), quoteSize: BigInt(1 + pick(1e6)), side: pick(2) ? "buy" : "sell" }, "confirmed"));
        run();
      } else if (action === 5) now += pick(40);

      const fresh = new MarketService({ ...common, pipeline, listings: direct });
      const query = ["", "bark", "dgoe", "s1", id, "mint-" + id, "nothing"][pick(7)]!;
      const sort = MARKET_SORTS[pick(MARKET_SORTS.length)], limit = 1 + pick(20);
      const found = service.search(query, sort, limit);
      assert.deepEqual(found, fresh.search(query, sort, limit), `seed ${seed} step ${step} search`);
      const page = service.project(id);
      assert.deepEqual(page, fresh.project(id), `seed ${seed} step ${step} project`);
      assert.equal(JSON.stringify(page, bigints), JSON.stringify(fresh.project(id), bigints), "field order too");
      assert.deepEqual(service.holders(id), fresh.holders(id));
      assert.deepEqual(service.evidence(id, now), fresh.evidence(id, now));
      // Independent of any service: exactly the listed projects that are in this track.
      assert.deepEqual(service.discovery("recency", 200).results.map(row => row.id).sort(),
        known.filter(p => status.get(p) === "listed").sort());
      // A caller owns what it received. Nothing it does may reach a later answer.
      scribble(found); scribble(page);
      fresh.close();
    }
    service.close();
  }
});

const bigints = (_key: string, value: unknown): unknown => typeof value === "bigint" ? value + "n" : value;

function scribble(value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  assert.equal(Object.isFrozen(value), false, "returned data stays private and writable");
  for (const key of Object.keys(value)) {
    const child = (value as Record<string, unknown>)[key];
    scribble(child);
    if (typeof child !== "object" || child === null) (value as Record<string, unknown>)[key] = "scribbled";
  }
}

function small(repository: Repository<ListingRecord>, trades = 0, projects = 3, counted = tools, inputs = inputsFor(projects)) {
  const events = [
    ...Array.from({ length: projects }, (_, i) => event("p" + i, i + 1, { type: "stage", stage: "published" })),
    ...Array.from({ length: trades }, (_, i) => event("p0", projects + i + 1, { type: "trade", baseSize: 5n, quoteSize: 3n, side: "buy" })),
  ];
  const listings = new ListingService(repository);
  return { listings, service: new MarketService({ projection: projectEvents(new FixtureReplaySource(events), registry), discover,
    commitment: "confirmed", tools: counted, listings, inputs }) };
}
const ids = (service: MarketService) => service.search("", "recency", 200).results.map(row => row.id).sort();

test("a repository that changes a listing in place is seen by the very next request", () => {
  const rows = new Map<string, VersionedRecord<ListingRecord>[]>();
  // Hands out its live objects: same version, same object, different content.
  const live: Repository<ListingRecord> = {
    append(value, version) {
      const row = { id: value.id, version: version + 1, revisionId: "synthetic", recordedAt: at, value: structuredClone(value) };
      rows.set(value.id, [...rows.get(value.id) ?? [], row]);
      return row;
    },
    get: id => rows.get(id)?.at(-1), history: id => rows.get(id) ?? [], all: () => [...rows.values()].map(all => all.at(-1)!),
  };
  const { service } = small(live);
  for (const id of ["p0", "p1", "p2"]) service.review(id, actor, at);
  assert.deepEqual(ids(service), ["p0", "p1", "p2"]);
  assert.deepEqual(ids(service), ["p0", "p1", "p2"]);
  const value = rows.get("p1")![0].value as { status: ListingStatus; admission: unknown; audit: unknown };
  const listed = { ...value };
  value.status = "pending";
  value.admission = { state: "pending", reason: "origin-not-established", evidenceReferences: [] };
  value.audit = { action: "admission", status: "pending", actorId: actor, at, reason: "origin-not-established" };
  assert.deepEqual(ids(service), ["p0", "p2"]);
  Object.assign(value, listed);
  assert.deepEqual(ids(service), ["p0", "p1", "p2"]);
  value.status = "delisted"; // contradicts its own audit entry
  assert.throws(() => service.search(""), /Invalid listing decision/);
});

test("a host that replaces a repository read or the listing read is obeyed", () => {
  const repository = new InMemoryRepository<ListingRecord>(() => at);
  const { service, listings } = small(repository);
  for (const id of ["p0", "p1", "p2"]) service.review(id, actor, at);
  assert.deepEqual(ids(service), ["p0", "p1", "p2"]);
  const get = repository.get.bind(repository);
  repository.get = id => id === "p1" ? undefined : get(id);
  assert.deepEqual(ids(service), ["p0", "p2"]);
  Reflect.deleteProperty(repository, "get");
  assert.deepEqual(ids(service), ["p0", "p1", "p2"]);
  const read = listings.get.bind(listings);
  listings.get = id => id === "p2" ? null : read(id);
  assert.deepEqual(ids(service), ["p0", "p1"]);
  // p2 would not be on this page, so only the total can show that the replaced read was asked.
  const first = service.search("", "recency", 1);
  assert.deepEqual([first.results.length, first.results[0]!.id === "p2", first.total], [1, false, 2]);
});

test("a repeated search does no work per listed project; one delisting builds no document", () => {
  let calls = 0;
  const counted = { ...tools, evidence: ((...args: Parameters<typeof tools.evidence>) => { calls++; return tools.evidence(...args); }) as typeof tools.evidence };
  const measure = (projects: number) => {
    const repository = new InMemoryRepository<ListingRecord>(() => at);
    const { service } = small(repository, 0, projects, counted);
    for (let i = 0; i < projects; i++) service.review("p" + i, actor, at);
    const cost = () => { calls = 0; service.search("bark", "volume", 1); return calls; };
    const first = cost(), again = cost();
    new ListingService(repository).delist("p" + (projects - 1), "administrative", actor, at);
    return { first, again: [again, cost()] };
  };
  const few = measure(5), many = measure(60);
  assert.ok(many.first > few.first, "the first search does the work");
  assert.deepEqual(many.again, few.again);
});

test("a repository that breaks the promise of stored cannot get a project shown", () => {
  const repository = new InMemoryRepository<ListingRecord>(() => at);
  const stored = repository.stored.bind(repository), outside = new ListingService(repository);
  const { service } = small(repository);
  for (const id of ["p0", "p1", "p2"]) service.review(id, actor, at);
  assert.deepEqual(ids(service), ["p0", "p1", "p2"]);

  // Keeps handing out the revision from before the delisting.
  const before = stored("p1");
  repository.stored = id => id === "p1" ? before : stored(id);
  outside.delist("p1", "listing-policy", actor, at);
  for (const query of ["", "p1", "S1", "mint-p1"]) {
    const found = service.search(query);
    assert.deepEqual(found, small(copiesOnly(repository)).service.search(query), "same as without stored, totals included");
    assert.equal(found.results.some(row => row.id === "p1"), false);
  }

  const late = new ListingService(repository);
  for (let i = 0; i < 2; i++) assert.equal(late.status("p1"), "delisted", "a revision that disagrees with get is not kept");

  // Answers for one project with the revision of another.
  repository.stored = () => stored("p0");
  assert.deepEqual(ids(service), ["p0", "p2"]);
  assert.equal(outside.status("p0"), "listed");
  assert.equal(outside.status("p1"), "delisted");

  // Hands out an object that can still change: it is read in full every time.
  const row = repository.get("p2")!;
  repository.stored = id => id === "p2" ? row : stored(id);
  const listings = new ListingService(repository);
  assert.equal(listings.status("p2"), "listed");
  (row.value as { status: ListingStatus }).status = "delisted";
  assert.equal(listings.status("p2"), "listed", "the changed object is not believed");
});

test("revise refuses a duplicate id and an id it does not hold", () => {
  const { service } = small(new InMemoryRepository<ListingRecord>(() => at));
  for (const id of ["p0", "p1"]) service.review(id, actor, at);
  const [a, b] = service.search("").results.map(({ id, name, symbol, address, rankingInputs }) => ({ id, name, symbol, address, rankingInputs }));
  const index = new MarketSearchIndex([a, b]), all = (from: MarketSearchIndex) => from.search("").results.map(row => row.id).sort();
  assert.deepEqual(all(index.revise(new Set([a.id]), [b])), ["p0", "p1"]);
  assert.deepEqual(all(index.revise(new Set([a.id]), [])), [a.id]);
  assert.deepEqual(all(index), ["p0", "p1"], "the old index is unchanged");
  assert.throws(() => index.revise(new Set([a.id]), [a]), /Invalid or duplicate project id/);
  assert.throws(() => index.revise(new Set(), [a, a]), /Invalid or duplicate project id/);
  assert.throws(() => index.revise(new Set(["unknown"]), []), /Invalid or duplicate project id/);
});

test("rows published while a search is being built are in the next search", () => {
  // The first build has nothing held; the second reuses p0 and p1 and only builds p2.
  for (const listedBefore of [[], ["p0", "p1"]]) {
    const events = ["p0", "p1", "p2"].map((id, i) => event(id, i + 1, { type: "stage", stage: "published" }));
    const snapshot = () => {
      const projection = projectEvents(new FixtureReplaySource(events), registry);
      const items = (commitment: "confirmed" | "finalized") => discover(projection, { commitment, limit: 200, sort: "projectId" }).items;
      return { synthetic: true, discovery: { confirmed: items("confirmed"), finalized: items("finalized") } };
    };
    let listener: (result: unknown) => void = () => {}, armed = false;
    const publishing = { ...tools, evidence: ((...args: Parameters<typeof tools.evidence>) => {
      if (armed) {
        armed = false;
        events.push(event("p0", 9, { type: "trade", baseSize: 5n, quoteSize: 3n, side: "buy" }));
        listener(snapshot());
      }
      return tools.evidence(...args);
    }) as typeof tools.evidence };
    const pipeline = { subscribe(next: typeof listener) { listener = next; next(snapshot()); return () => {}; } } as unknown as ProjectionPipelineFeed;
    const service = new MarketService({ pipeline, commitment: "confirmed", tools: publishing, inputs: inputsFor(3),
      listings: new ListingService(new InMemoryRepository<ListingRecord>(() => at)) });
    for (const id of listedBefore) service.review(id, actor, at);
    if (listedBefore.length) service.search("");
    for (const id of ["p0", "p1", "p2"]) if (!listedBefore.includes(id)) service.review(id, actor, at);
    armed = true;
    service.search("");
    assert.equal(armed, false, "the publication happened during that search");
    const recency = service.project("p0")!.rankingInputs.recency;
    assert.equal(recency.state, "observed");
    for (let i = 0; i < 2; i++) assert.deepEqual(service.search("p0").results.find(row => row.id === "p0")!.rankingInputs.recency, recency);
    assert.deepEqual(ids(service), ["p0", "p1", "p2"]);
  }
});

test("an unusable project input fails every search while it is listed, and only then", () => {
  const inputs = new Map(inputsFor(3));
  inputs.set("p1", { origin, ranking: { volume: tools.evidence("fact", "synthetic.volume", { state: "observed", value: -1 }, context) } });
  const { service } = small(new InMemoryRepository<ListingRecord>(() => at), 0, 3, tools, inputs);
  service.review("p0", actor, at);
  assert.deepEqual(ids(service), ["p0"]);
  service.review("p1", actor, at);
  for (let i = 0; i < 2; i++) assert.throws(() => service.search(""), /Invalid observed value/);
  service.delist("p1", "source-unavailable", actor, at);
  assert.deepEqual(ids(service), ["p0"]);
});

test("between two queries: one listing swapped for another, and a new revision that breaks the listing rules", () => {
  const repository = new InMemoryRepository<ListingRecord>(() => at);
  const { service } = small(repository), outside = new ListingService(repository);
  for (const id of ["p0", "p1"]) service.review(id, actor, at);
  assert.deepEqual(ids(service), ["p0", "p1"]);
  outside.delist("p0", "listing-policy", actor, at);
  outside.review({ projectId: "p2", origin }, actor, at);
  assert.deepEqual(ids(service), ["p1", "p2"], "same number listed, other projects");
  assert.equal(outside.status("p1"), "listed");
  const { version, value } = repository.get("p1")!;
  repository.append({ ...value, delistReason: "administrative" }, version);
  for (let i = 0; i < 2; i++) assert.throws(() => service.search(""), /Invalid listing admission history/);
  assert.throws(() => outside.status("p1"), /Invalid listing admission history/);
});

test("consecutive delistings during initial search and fallback retry fail closed", () => {
  const repository = new InMemoryRepository<ListingRecord>(() => at);
  const listings = new ListingService(repository);
  const inputs = inputsFor(2);
  let state: PipelineState = emptyPipelineState();
  const pipeline = new ProjectionPipelineFeed({ load: () => structuredClone(state), save: next => { state = structuredClone(next); } }, pumpRegistry);
  const pub = (id: string, slot: number): FixtureEvent => ({ ...event(id, slot, { type: "stage", stage: "published" }, "confirmed"), programId: pumpProgram, source: "pumpfun" });
  pipeline.run(new FixtureReplaySource([pub("p0", 1), pub("p1", 2)]), { sourceId: "synthetic-delist-feed", from: 1, to: 10 });
  let ticks = 0;
  const service = new MarketService({
    pipeline, commitment: "confirmed", tools, inputs, listings,
    clock: () => {
      ticks++;
      if (ticks === 1) listings.delist("p0", "administrative", actor, at);
      else if (ticks === 2) listings.delist("p1", "administrative", actor, at);
      return seconds + 5;
    },
  });
  listings.review({ projectId: "p0", origin }, actor, at);
  listings.review({ projectId: "p1", origin }, actor, at);
  assert.throws(() => service.search("", "recency", 1), /Market listing state changed during search/);
});

test("retry confirmation fails closed when managed workflow visibility turns false", () => {
  const repository = new InMemoryRepository<ListingRecord>(() => at);
  const listings = new ListingService(repository);
  listings.review({ projectId: "p0", origin }, actor, at);
  listings.review({ projectId: "p1", origin }, actor, at);
  const visible = new Set(["p0", "p1"]);
  let ticks = 0;
  const inputs = inputsFor(2);
  let state: PipelineState = emptyPipelineState();
  const pipeline = new ProjectionPipelineFeed({ load: () => structuredClone(state), save: next => { state = structuredClone(next); } }, pumpRegistry);
  const pub = (id: string, slot: number): FixtureEvent => ({ ...event(id, slot, { type: "stage", stage: "published" }, "confirmed"), programId: pumpProgram, source: "pumpfun" });
  pipeline.run(new FixtureReplaySource([pub("p0", 1), pub("p1", 2)]), { sourceId: "synthetic-wf-vis-feed", from: 1, to: 10 });
  const service = new MarketService({
    pipeline, commitment: "confirmed", tools, inputs, listings,
    workflow: { lookup: id => ({ managed: true, visible: visible.has(id), listing: listings.get(id) }) },
    clock: () => {
      ticks++;
      if (ticks === 1) visible.delete("p0");
      else if (ticks === 2) visible.delete("p1");
      return seconds + 5;
    },
  });
  assert.throws(() => service.search("", "recency", 1), /Market listing state changed during search/);
});

const observed = (projectId: string) => ({ projectId, origin });

test("revision is the checked frozen listing, and storeRevision moves with every stored revision", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-listing-revision-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "listings.synthetic.jsonl");
  for (const repository of [new InMemoryRepository<ListingRecord>(() => at), new FileRepository<ListingRecord>(path, () => at)]) {
    const listings = new ListingService(repository), outside = new ListingService(repository);
    assert.deepEqual([listings.revision("p0"), listings.storeRevision], [undefined, 0], "nothing is stored yet");
    outside.review(observed("p0"), actor, at);
    const first = listings.revision("p0")!;
    assert.equal(first, repository.stored("p0"), "the repository's own object, not a copy");
    assert.deepEqual(first.value, listings.get("p0")!.record);
    assert.throws(() => { (first.value as { status: ListingStatus }).status = "delisted"; }, TypeError);
    assert.equal(listings.storeRevision, 1);
    outside.review(observed("p1"), actor, at);
    assert.equal(listings.revision("p0"), first, "another listing does not change this one");
    assert.equal(listings.storeRevision, 2);
    outside.delist("p0", "administrative", actor, at);
    const second = listings.revision("p0")!;
    assert.deepEqual([second.version, second.value.status, first.value.status], [2, "delisted", "listed"]);
    assert.deepEqual([listings.storeRevision, listings.revision("unknown")], [3, undefined]);
  }
  const reopened = new ListingService(new FileRepository<ListingRecord>(path, () => at));
  assert.deepEqual([reopened.storeRevision, reopened.revision("p0")?.version, reopened.status("p0")], [3, 2, "delisted"]);
});

test("revision runs the full get once per stored revision, and never hands out a listing that get refuses", t => {
  const repository = new InMemoryRepository<ListingRecord>(() => at), listings = new ListingService(repository);
  listings.review(observed("p0"), actor, at);
  const reads = t.mock.method(ListingService.prototype, "get");
  // A mocked class method is still the class method, so these reads are the service's own.
  for (let i = 0; i < 3; i++) assert.ok(listings.revision("p0"));
  assert.equal(reads.mock.callCount(), 1);
  const { version, value } = repository.get("p0")!;
  repository.append({ ...value, delistReason: "administrative" }, version);
  for (let i = 0; i < 2; i++) assert.equal(listings.revision("p0"), undefined, "refused, not thrown");
  assert.equal(reads.mock.callCount(), 3, "a refusal is not remembered as a pass");
  assert.throws(() => listings.get("p0"), /Invalid listing admission history/);
  assert.equal(listings.storeRevision, 2);
  // A host that answers status itself has not checked the stored listing.
  const answering = new ListingService(repository);
  answering.status = () => "listed";
  repository.append({ ...value, id: "p1" }, 0);
  assert.equal(answering.revision("p1"), undefined);
  assert.equal(listings.revision("p1")!.value.id, "p1");
});

test("any other repository, or a replaced get, offers no revision and answers as before", () => {
  const plainRepository = () => {
    const repository = new InMemoryRepository<ListingRecord>(() => at);
    new ListingService(repository).review(observed("p0"), actor, at);
    return repository;
  };
  class Same extends InMemoryRepository<ListingRecord> {}
  const subclass = new Same(() => at);
  new ListingService(subclass).review(observed("p0"), actor, at);
  const replaced = plainRepository(), counting = plainRepository(), failing = plainRepository();
  const all = replaced.all.bind(replaced);
  replaced.all = () => all();
  Object.defineProperty(counting, "revision", { value: 1 });
  failing.stored = () => { throw new Error("synthetic stored failure"); };
  const others: Record<string, Repository<ListingRecord>> = { subclass, replaced, counting, failing,
    proxy: new Proxy(plainRepository(), {}), structural: copiesOnly(plainRepository()),
    claiming: { ...copiesOnly(plainRepository()), stored: plainRepository().stored, revision: 1 } };
  const reference = new ListingService(plainRepository());
  assert.ok(reference.revision("p0"));
  assert.equal(reference.storeRevision, 1);
  for (const [name, repository] of Object.entries(others)) {
    const listings = new ListingService(repository);
    for (let i = 0; i < 2; i++) {
      assert.deepEqual([listings.revision("p0"), listings.storeRevision], [undefined, undefined], name);
      assert.deepEqual([listings.status("p0"), listings.get("p0")], ["listed", reference.get("p0")], name);
    }
  }
  // The same when a host decides later, after a revision was handed out.
  const read = reference.get.bind(reference);
  reference.get = id => id === "p0" ? null : read(id);
  assert.deepEqual([reference.revision("p0"), reference.storeRevision, reference.status("p0")], [undefined, undefined, undefined]);
  Reflect.deleteProperty(reference, "get");
  assert.equal(reference.revision("p0")?.value.status, "listed");
});

test("seeded: while revision or storeRevision stays the same, so does every full get", () => {
  const pick = random(7), names = ["p0", "p1", "p2", "p3"];
  const repository = new InMemoryRepository<ListingRecord>(() => at), listings = new ListingService(repository);
  const writer = new ListingService(copiesOnly(repository));
  const held = new Map<string, { revision: VersionedRecord<ListingRecord>; detail: unknown }>();
  let store = { revision: listings.storeRevision!, details: names.map(id => writer.get(id)) };
  let changed = 0, reused = 0;
  for (let step = 0; step < 300; step++) {
    const id = names[pick(names.length)]!, action = pick(12), status = writer.get(id)?.record.status;
    if (action < 3 && status !== "delisted") writer.review(observed(id), actor, at);
    else if (action === 3 && status === "listed" && id !== "p0") writer.delist(id, "administrative", actor, at);
    const details = names.map(name => writer.get(name)), revision = listings.storeRevision!;
    assert.ok(revision >= store.revision, "the count never goes back");
    if (revision === store.revision) { assert.deepEqual(details, store.details); reused++; } else changed++;
    store = { revision, details };
    for (const [i, name] of names.entries()) {
      const now = listings.revision(name), before = held.get(name);
      assert.deepEqual(now?.value, details[i]?.record);
      if (now === undefined) continue;
      if (now === before?.revision) assert.deepEqual(details[i], before.detail);
      held.set(name, { revision: now, detail: details[i] });
    }
  }
  assert.ok(changed > 20 && reused > 20, `both cases happened: ${changed} and ${reused}`);
});

test("a stub listing service without revision still serves a marketplace", () => {
  const repository = new InMemoryRepository<ListingRecord>(() => at), { service, listings } = small(repository);
  const stub = { get: listings.get.bind(listings), status: listings.status.bind(listings),
    review: listings.review.bind(listings), delist: listings.delist.bind(listings) };
  assert.equal("revision" in stub || "storeRevision" in stub, false);
  const events = ["p0", "p1", "p2"].map((id, i) => event(id, i + 1, { type: "stage", stage: "published" }));
  const stubbed = new MarketService({ projection: projectEvents(new FixtureReplaySource(events), registry), discover,
    commitment: "confirmed", tools, listings: stub as unknown as ListingService, inputs: inputsFor(3) });
  for (const id of ["p0", "p1"]) stubbed.review(id, actor, at);
  assert.deepEqual(ids(stubbed), ["p0", "p1"]);
  assert.deepEqual(stubbed.project("p0"), service.project("p0"));
  stubbed.delist("p0", "administrative", actor, at);
  assert.deepEqual(ids(stubbed), ["p1"]);
});

test("a repeated revision read answers within 20 microseconds at p99 over 10,000 calls", t => {
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
  listings.review(observed("p0"), actor, at);
  const expected = listings.revision("p0");
  assert.ok(expected);
  for (let i = 0; i < 2_000; i++) listings.revision("p0");
  const times: bigint[] = [];
  for (let i = 0; i < 10_000; i++) {
    const start = process.hrtime.bigint();
    const found = listings.revision("p0");
    times.push(process.hrtime.bigint() - start);
    assert.equal(found, expected);
  }
  const p99 = times.sort((a, b) => a < b ? -1 : a > b ? 1 : 0)[9_899]!;
  t.diagnostic(`revision: p50 ${times[4_999]} ns, p99 ${p99} ns`);
  assert.ok(p99 < 20_000n, `p99 was ${p99} ns`);
});
