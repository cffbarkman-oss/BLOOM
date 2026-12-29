// w40-10: incremental discovery projection, whole-hex instruction data and discovery coverage.
// All inputs are synthetic and offline. `projectEvents` over the full snapshot is the oracle for every update.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import fc from "fast-check";
import type { EventEnvelope } from "@bark/stream";
import { createObservabilityMetrics } from "@bark/telemetry";
import {
  createProgramRegistry, createVenueRegistry, decodePipelineEvent, decodeVenueInstruction, discover, DISCOVERY_SORTS,
  emptyPipelineState, IncrementalDiscoveryProjection, parseProgramRegistry, PipelineObserver, projectEvents,
  ProjectionPipelineFeed, readPipeline, runPipeline, summarizeDiscoveryCoverage, summarizePipelineDiscoveryCoverage,
  validatePipelineState, VenueInstructionHexError,
  type Commitment, type DiscoveryRow, type EventSource, type FixtureEvent, type FixturePayload, type InstructionPayload,
  type PipelineRecord, type PipelineResult, type PipelineState, type PipelineStore, type Projection, type ProjectionRebuildReason, type ProjectionUpdate,
  type StreamCoverage, type VenueDefinition, type VenueInstructionInput, type VenueRegistry,
} from "../src/index.js";
import { summarizeProjectionCoverage } from "../src/coverage-diagnostics.js";
import {
  DBC_PROGRAM, fixture, key, launchLabCurve, LAUNCHLAB, meteoraEvents, PUMP, PUMP_CURVE, PUMP_POOL, PUMP_SWAP, pumpCurve,
  pumpEvents, time,
} from "./fixtures/replay.synthetic.js";

const COMMITMENTS: readonly Commitment[] = ["confirmed", "finalized"];
const source = (events: readonly FixtureEvent[]): EventSource => ({synthetic: true, read: () => events});
type Overrides = Partial<Omit<FixtureEvent, "payload">>;
const of = (name: string, overrides: Overrides = {}): Overrides =>
  ({projectId: "project-" + name, mint: "synthetic-mint-" + name, ...overrides});
const stage = (signature: string, slot: number, overrides: Overrides = {}) =>
  fixture(signature, slot, {type: "stage", stage: "curve-trading"}, overrides);
const trade = (signature: string, slot: number, overrides: Overrides = {}) =>
  fixture(signature, slot, {type: "trade", baseSize: 9_007_199_254_740_993n, quoteSize: 3n, side: "buy"}, overrides);
const curveAt = (signature: string, slot: number, address: string, overrides: Overrides = {}) =>
  fixture(signature, slot, {...pumpCurve(), address} as FixturePayload, overrides);

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
function assertDeepFrozen(value: unknown, path: string): void {
  if (typeof value !== "object" || value === null) return;
  assert.ok(Object.isFrozen(value), path + " is not frozen");
  for (const [name, child] of Object.entries(value)) assertDeepFrozen(child, path + "." + name);
}
/** Same facts, same map order and the same discovery pages as a full rebuild. */
function assertSameAsFull(actual: Projection, events: readonly FixtureEvent[], registry?: VenueRegistry, label = ""): void {
  const expected = projectEvents(source(events), registry);
  assert.deepEqual(actual, expected, label);
  assert.deepEqual([...actual.projects.keys()], [...expected.projects.keys()], label + " project order");
  for (const commitment of COMMITMENTS) {
    for (const {key: sort} of DISCOVERY_SORTS) {
      const query = {commitment, sort, limit: 2} as const;
      const page = discover(actual, query);
      assert.deepEqual(page, discover(expected, query), label + " page");
      assert.deepEqual(discover(actual, {...query, cursor: page.nextCursor}), discover(expected, {...query, cursor: page.nextCursor}), label);
    }
  }
}
const outcome = ({mode, rebuildReason, reprojected}: ProjectionUpdate) => ({mode, rebuildReason, reprojected});
const incremental = (...reprojected: string[]) => ({mode: "incremental", rebuildReason: null, reprojected});
const full = (rebuildReason: ProjectionRebuildReason, ...reprojected: string[]) => ({mode: "full", rebuildReason, reprojected});
const messageOf = (run: () => unknown): string => {
  try { run(); } catch (error) { return (error as Error).name + ": " + (error as Error).message; }
  return assert.fail("expected a refusal");
};

// ---------------------------------------------------------------------------
// Incremental projection
// ---------------------------------------------------------------------------

test("an update folds only the projects of new events and shares every other project", () => {
  const decoded: string[] = [];
  const pump = createVenueRegistry().get(PUMP)!;
  const registry = createVenueRegistry([{...pump, accounts: {curve: (event, payload) => {
    decoded.push(event.projectId);
    return pump.accounts.curve!(event, payload);
  }}}]);
  const names = ["a", "b", "c", "d"];
  const events = names.map((name, at) => curveAt("curve-" + name, 10 + at, key(100 + at), of(name)));
  const projector = new IncrementalDiscoveryProjection(registry);
  const first = projector.update(source(events));
  assert.deepEqual(outcome(first), full("first-projection", "project-a", "project-b", "project-c", "project-d"));
  assert.deepEqual(decoded.splice(0), ["project-a", "project-b", "project-c", "project-d"]);

  events.push(trade("trade-c", 20, of("c")), stage("stage-a", 21, of("a", {commitment: "finalized"})));
  const second = projector.update(source(events));
  assert.deepEqual(outcome(second), incremental("project-a", "project-c"));
  assert.deepEqual(decoded.splice(0).sort(), ["project-a", "project-c"], "untouched accounts are not decoded again");
  for (const name of ["b", "d"]) {
    assert.equal(second.projection.projects.get("project-" + name), first.projection.projects.get("project-" + name), name);
  }
  // The stream grew for everyone, so the coverage of an untouched row has to move with it.
  const untouched = discover(second.projection, {commitment: "confirmed", sort: "projectId"}).items[1]!;
  assert.equal(untouched.id, "project-b");
  assert.deepEqual(untouched.streamCoverage?.window, {from: 10, to: 20});
  assert.equal(untouched.streamCoverage?.missingSlots, 6);
  assertSameAsFull(second.projection, events, registry);

  decoded.length = 0;
  const third = projector.update(source(events));
  assert.deepEqual(outcome(third), incremental());
  assert.deepEqual(decoded, []);
  assert.deepEqual(third.projection, second.projection);
});

/** Curves, pools, links, holders, trades and stages of five projects on two chains, some at both commitments. */
const universe: readonly FixtureEvent[] = (() => {
  const devnet = {chain: "solana-devnet", source: "raydium", programId: LAUNCHLAB, mint: key(41), projectId: "project-lab"} as const;
  const base: FixtureEvent[] = [
    ...pumpEvents, ...meteoraEvents,
    fixture("lab-curve", 103, launchLabCurve(), devnet), trade("lab-trade", 107, devnet), stage("lab-stage", 90, devnet),
    fixture("holders", 109, {type: "holders", snapshotReference: "synthetic-top", totalSupply: "10",
      accounts: [{address: key(91), amount: "7"}]}, of("h")),
    trade("unsupported", 104, of("u", {programId: key(77)})),
    trade("position-late", 108, of("h", {transactionIndex: 9})), trade("position-early", 108, of("h", {transactionIndex: 2})),
  ];
  const finalized = base.filter((_, at) => at % 3 !== 1).map(event => ({...event, commitment: "finalized" as const}));
  // The same occurrence under its legacy ID.
  const legacy = [base[3]!, base[17]!].map(event => ({...event, id: event.signature + ":" + event.index}));
  return [...base, ...finalized, ...legacy];
})();

/** The first copy of each occurrence, found from its parts alone. The later copies do not count. */
function firstCopies(events: readonly FixtureEvent[]): ReadonlyMap<string, FixtureEvent> {
  const first = new Map<string, FixtureEvent>();
  for (const event of events) {
    const name = [event.chain, event.commitment, event.signature, event.source, event.kind, event.index].join(" ");
    if (!first.has(name)) first.set(name, event);
  }
  return first;
}

test("random growth in any delivery order equals a full rebuild at every step", () => {
  let grown = 0, displaced = 0;
  fc.assert(fc.property(
    fc.shuffledSubarray(universe.map((_, at) => at), {minLength: 8}),
    fc.array(fc.record({take: fc.integer({min: 0, max: 7}), at: fc.double({min: 0, max: 1, noNaN: true}), repeat: fc.boolean()}),
      {minLength: 2, maxLength: 7}),
    (order, steps) => {
      const waiting = order.map(at => universe[at]!);
      const projector = new IncrementalDiscoveryProjection();
      let snapshot: FixtureEvent[] = [];
      for (const [number, {take, at, repeat}] of steps.entries()) {
        const arriving = waiting.splice(0, take);
        // A repeat reports a known event again, but was observed later.
        if (repeat && snapshot.length > 0) arriving.push({...snapshot[snapshot.length >> 1]!, observedAt: time(1_900_000_000 + number)});
        const before = firstCopies(snapshot), place = Math.floor(at * snapshot.length);
        snapshot = [...snapshot.slice(0, place), ...arriving, ...snapshot.slice(place)];
        const update = projector.update(source(snapshot));
        assertSameAsFull(update.projection, snapshot);
        if (number === 0) { assert.equal(update.rebuildReason, "first-projection"); continue; }
        const now = firstCopies(snapshot);
        if ([...before].every(([name, event]) => now.get(name) === event)) {
          grown++;
          const gained = [...now].filter(([name]) => !before.has(name)).map(([, event]) => event.projectId);
          assert.deepEqual(outcome(update), incremental(...new Set(gained.sort())));
        } else {
          displaced++;
          assert.equal(update.mode, "full");
          assert.equal(update.rebuildReason, "unknown-change");
        }
      }
    },
  ), {seed: 20261229, numRuns: 60});
  assert.ok(grown > 60 && displaced > 5, `both outcomes occur: ${grown} grown, ${displaced} displaced`);
});

test("a reorganisation, a removal and an unknown change each rebuild everything, then growth is incremental again", () => {
  const base = [
    curveAt("curve", 10, PUMP_CURVE, of("a")), trade("moved", 12, of("a", {transactionIndex: 4})),
    trade("plain", 13, of("b")), trade("last", 15, of("b")),
  ];
  const replace = (at: number, change: Partial<FixtureEvent>) => base.map((event, i) => i === at ? {...event, ...change} : event);
  const cases: readonly (readonly [string, ProjectionRebuildReason, readonly FixtureEvent[]])[] = [
    ["another slot", "reorganisation", replace(1, {slot: 14})],
    ["another block time", "reorganisation", replace(1, {blockTime: base[1]!.blockTime + 1})],
    ["another position in the block", "reorganisation", replace(1, {transactionIndex: 5})],
    ["one event moved and one gone", "reorganisation", replace(1, {slot: 14}).slice(0, 3)],
    ["the last event gone", "removal", base.slice(0, 3)],
    ["the first event gone", "removal", base.slice(1)],
    ["a fork: one event gone, another in its slot", "removal", [...base.slice(0, 3), trade("fork", 15, of("b"))]],
    ["everything gone", "removal", []],
    ["other facts", "unknown-change", replace(2, {payload: {type: "trade", baseSize: 9_007_199_254_740_992n, quoteSize: 3n, side: "buy"}})],
    ["another observation time", "unknown-change", replace(2, {observedAt: time(1_900_000_000)})],
    ["a position that became known", "unknown-change", replace(2, {transactionIndex: 0})],
    ["a position that is no longer reported", "unknown-change", base.map(event => {
      const {transactionIndex: _dropped, ...rest} = event;
      return rest;
    })],
    ["another delivery order", "unknown-change", [base[1]!, base[0]!, base[2]!, base[3]!]],
    ["a new first copy of a known event", "unknown-change", [{...base[2]!, observedAt: time(1_900_000_000)}, ...base]],
  ];
  for (const [label, reason, changed] of cases) {
    const projector = new IncrementalDiscoveryProjection();
    projector.update(source(base));
    const rebuilt = projector.update(source(changed));
    assert.deepEqual(outcome(rebuilt), full(reason, ...new Set(changed.map(event => event.projectId).sort())), label);
    assertSameAsFull(rebuilt.projection, changed, undefined, label);
    const next = [...changed, trade("next", 30, of("c"))];
    const after = projector.update(source(next));
    assert.deepEqual(outcome(after), incremental("project-c"), label);
    assertSameAsFull(after.projection, next, undefined, label);
  }
});

test("a later repeat folds nothing, and losing only that repeat is an unknown change", () => {
  const event = trade("once", 10, of("a"));
  const repeat = {...event, observedAt: time(1_900_000_000)};
  const projector = new IncrementalDiscoveryProjection();
  projector.update(source([event]));
  assert.deepEqual(outcome(projector.update(source([event, repeat, repeat]))), incremental());
  assertSameAsFull(projector.update(source([event, repeat, repeat])).projection, [event]);
  assert.deepEqual(outcome(projector.update(source([event, repeat]))), full("unknown-change", "project-a"));
});

test("a refused snapshot throws what the full rebuild throws and leaves the last accepted one in place", () => {
  const base = [curveAt("curve-a", 10, key(100), of("a")), stage("stage-b", 20, of("b"))];
  const refused: readonly (readonly [string, readonly FixtureEvent[]])[] = [
    ["another curve for one project", [...base, curveAt("curve-again", 11, key(101), of("a"))]],
    ["another mint for one project", [...base, trade("other-mint", 12, of("a", {mint: "synthetic-mint-x"}))]],
    ["a mint of another project, later", [...base, trade("claims", 30, {...of("c"), mint: "synthetic-mint-b"})]],
    ["a mint of another project, earlier", [...base, trade("claims", 5, {...of("c"), mint: "synthetic-mint-b"})]],
    ["one mint in two new projects", [...base, trade("x", 31, of("x")), trade("y", 30, {...of("y"), mint: "synthetic-mint-x"})]],
    ["a payload that is not valid", [...base, {...trade("bad", 31, of("b")), payload: null} as unknown as FixtureEvent]],
    ["two bad events, delivered out of slot order", [...base, curveAt("late", 40, key(102), of("a")),
      curveAt("early", 30, key(103), of("a"))]],
    ["a hole in the list", Object.assign([...base], {length: 3})],
    ["an account that does not decode", [...base, fixture("short", 31,
      {type: "account", accountKind: "curve", address: key(100), dataHex: "00"}, of("a"))]],
    ["not a list", {length: 0} as unknown as FixtureEvent[]],
  ];
  const projector = new IncrementalDiscoveryProjection();
  const accepted = projector.update(source(base));
  for (const [label, events] of refused) {
    assert.equal(messageOf(() => projector.update(source(events))), messageOf(() => projectEvents(source(events))), label);
    const same = projector.update(source(base));
    assert.deepEqual(outcome(same), incremental(), label);
    assert.deepEqual(same.projection, accepted.projection, label);
  }
  assert.throws(() => projector.update({synthetic: false, read: () => base} as unknown as EventSource), /Only synthetic fixture replay/);
});

test("results are frozen or detached, so edits by the caller reach no other update", () => {
  const registry = new Map(createVenueRegistry());
  const projector = new IncrementalDiscoveryProjection(registry);
  const events = structuredClone(universe) as FixtureEvent[];
  const first = projector.update(source(events));
  for (const [id, project] of first.projection.projects) assertDeepFrozen(project, id);
  for (const stream of first.projection.streamCoverage) assertDeepFrozen(stream, "coverage");
  // The caller owns this map and this list. The kept ones are others.
  (first.projection.projects as Map<string, unknown>).clear();
  (first.projection.streamCoverage as StreamCoverage[]).length = 0;
  registry.clear();
  assertSameAsFull(projector.update(source(events)).projection, events);
  // Editing an event that was already read is a changed event, not a silent edit of the kept one.
  // The first edit is to an event that was added later, the second to one from a full rebuild.
  events.push(trade("added", 200, of("added")));
  assert.deepEqual(outcome(projector.update(source(events))), incremental("project-added"));
  for (const at of [events.length - 1, 3]) {
    Object.assign(events[at]!, {observedAt: time(1_900_000_000)});
    const edited = projector.update(source(events));
    assert.equal(edited.rebuildReason, "unknown-change", "event " + at);
    assertSameAsFull(edited.projection, events);
  }

  const input = deepFreeze(structuredClone(universe));
  assertSameAsFull(new IncrementalDiscoveryProjection().update(source(input)).projection, input);
});

test("a decoder's own object is copied, and output that cannot be shared is rebuilt every time", () => {
  const venue = (fields: Record<string, unknown>): VenueRegistry => createVenueRegistry([{programId: "synthetic-venue",
    name: "synthetic", role: "curve", accounts: {curve: () => shared(fields)}}]);
  const shared = (fields: Record<string, unknown>) =>
    ({kind: "curve", value: {venue: "other", fields}}) as ReturnType<NonNullable<VenueDefinition["accounts"]["curve"]>>;
  const at = (signature: string, slot: number, name: string) => curveAt(signature, slot, "synthetic-" + name, of(name, {programId: "synthetic-venue"}));
  const events = [at("one", 1, "a")], more = [...events, at("two", 2, "b")];

  const constant = JSON.parse('{"label":"kept by the decoder","nested":{"unit":1},"__proto__":7}') as Record<string, unknown>;
  const plain = new IncrementalDiscoveryProjection(venue(constant));
  plain.update(source(events));
  const grown = plain.update(source(more));
  assert.deepEqual(outcome(grown), incremental("project-b"));
  assertSameAsFull(grown.projection, more, venue(constant));
  assert.equal(Object.isFrozen(constant) || Object.isFrozen(constant.nested), false);

  const loop: Record<string, unknown> = {};
  loop.self = loop;
  for (const [label, value] of [["map", new Map([["a", 1]])], ["bytes", Uint8Array.of(1, 2)], ["date", new Date(0)],
    ["function", () => 1], ["cycle", loop]] as const) {
    const registry = venue({value});
    const projector = new IncrementalDiscoveryProjection(registry);
    assert.deepEqual(outcome(projector.update(source(events))), full("first-projection", "project-a"), label);
    const again = projector.update(source(more));
    assert.deepEqual(outcome(again), full("unknown-change", "project-a", "project-b"), label);
    assert.deepEqual(again.projection, projectEvents(source(more), registry), label);
  }
});

// ---------------------------------------------------------------------------
// The pipeline feed reads through the incremental projection
// ---------------------------------------------------------------------------

class MemoryStore implements PipelineStore {
  state = emptyPipelineState();
  failNextSave = false;
  load(): PipelineState { return structuredClone(this.state); }
  save(state: PipelineState): void {
    validatePipelineState(state);
    if (this.failNextSave) { this.failNextSave = false; throw new Error("simulated interrupted persistence"); }
    this.state = structuredClone(state);
  }
}
const programs = createProgramRegistry();
const pipelineSource = (events: readonly EventEnvelope[]): EventSource<EventEnvelope, true> => ({synthetic: true, read: () => events});
const window = (sourceId: string) => ({sourceId, from: 1, to: 1_000});
/** No log lines: this file runs the pipeline many hundred times. */
const quiet = () => new PipelineObserver({logger: {log() { /* discarded */ }}, metrics: createObservabilityMetrics()});
const feedOf = (store: PipelineStore) => new ProjectionPipelineFeed(store, programs, quiet());

test("a feed run decodes no account of an untouched project again", (t: TestContext) => {
  const curves = ["a", "b"].map((name, at) => {
    const payload = pumpCurve() as Extract<FixturePayload, {type: "account"}>;
    const bytes = Buffer.from(payload.dataHex, "hex");
    bytes.writeBigUInt64LE(BigInt(1_000 + at), 40); // Another supply makes the data of each project recognizable.
    return fixture("curve-" + name, 10 + at, {...payload, address: key(100 + at), dataHex: bytes.toString("hex")},
      of(name, {commitment: "finalized"}));
  });
  const feed = feedOf(new MemoryStore());
  const {projects} = feed.run(pipelineSource(curves), window("one")).projection;
  assert.deepEqual([...projects.values()].map(({finalized}) => finalized.curveState.status), ["observed", "observed"], "control");
  const read: unknown[] = [];
  const from = Buffer.from;
  t.mock.method(Buffer, "from", function (this: unknown, ...args: unknown[]) {
    read.push(args[0]);
    return Reflect.apply(from, Buffer, args) as Buffer;
  });
  const result = feed.run(pipelineSource([trade("trade-b", 20, of("b", {commitment: "finalized"}))]), window("one"));
  t.mock.restoreAll();
  const count = (at: number) => read.filter(value => value === (curves[at]!.payload as {dataHex: string}).dataHex).length;
  assert.equal(count(0), 0, "project a gained nothing");
  assert.equal(count(1), 1, "project b is folded once for the whole run");
  assert.equal(result.projection.projects.get("project-b")?.finalized.tradeHistory.status, "observed");
  assert.equal(result.projection.projects.size, 2);
});

test("feed results equal a plain pipeline over random batches of three sources with conflicts", () => {
  const conflicting = [curveAt("clash", 50, key(104), {commitment: "finalized"}),
    trade("steals-mint", 60, {...of("thief"), mint: pumpEvents[0]!.mint, commitment: "finalized"})];
  const pool = [...universe, ...conflicting];
  let quarantined = 0;
  fc.assert(fc.property(
    fc.array(fc.tuple(fc.constantFrom("one", "two", "three"), fc.subarray(pool, {maxLength: 9})), {minLength: 2, maxLength: 5}),
    batches => {
      const [feedStore, plainStore] = [new MemoryStore(), new MemoryStore()];
      const feed = feedOf(feedStore);
      for (const [sourceId, events] of batches) {
        const result = feed.run(pipelineSource(events), window(sourceId));
        assert.deepEqual(result, runPipeline(pipelineSource(events), plainStore, programs, {...window(sourceId), telemetry: quiet()}));
        assert.deepEqual(feed.replay(), readPipeline(plainStore, programs));
        assert.deepEqual(feedStore.state, plainStore.state);
        quarantined += result.records.filter(row => row.status === "quarantined" && row.reason === "projection-conflict").length;
      }
    },
  ), {seed: 40_10, numRuns: 40});
  assert.ok(quarantined > 0, "the batches contain identity conflicts");
});

test("a feed never shows events that were not saved, and follows a store that loses records", () => {
  const store = new MemoryStore();
  const feed = feedOf(store);
  const saved = [trade("saved", 10, of("a", {commitment: "finalized"}))];
  const before = feed.run(pipelineSource(saved), window("one"));
  const backup = store.load();
  store.failNextSave = true;
  const lost = [trade("lost", 11, of("b", {commitment: "finalized"}))];
  assert.throws(() => feed.run(pipelineSource(lost), window("one")), /interrupted persistence/);
  assert.deepEqual(feed.replay(), before);
  assert.deepEqual([...feed.run(pipelineSource(lost), window("one")).projection.projects.keys()], ["project-a", "project-b"]);
  store.state = backup; // Restored from an older copy.
  assert.deepEqual(feed.replay(), before);
  let first: unknown;
  feed.subscribe(result => { first ??= result; });
  assert.deepEqual(first, before);
});

// ---------------------------------------------------------------------------
// Whole hexadecimal instruction data
// ---------------------------------------------------------------------------

const migrationRows = JSON.parse(readFileSync(new URL("../../../bags/test/fixtures/migration-initialization.synthetic.json",
  import.meta.url), "utf8")) as {readonly synthetic: true; readonly cases: readonly {readonly name: string; readonly programId: string;
    readonly slot: number; readonly signature: string; readonly dataHex: string; readonly accounts: readonly string[];
    readonly expected: {readonly poolId: string; readonly baseMint: string}}[]};
assert.equal(migrationRows.synthetic, true);
const migration = migrationRows.cases.find(row => row.name === "migration_damm_v2")!;
assert.equal(migration.programId, DBC_PROGRAM);
const instructionOf = (dataHex: unknown) => ({type: "venue-instruction", dataHex, accounts: migration.accounts}) as InstructionPayload;
const migrationEvent = fixture(migration.signature, migration.slot, instructionOf(migration.dataHex), {
  source: "meteora", programId: DBC_PROGRAM, kind: "graduation", mint: migration.expected.baseMint, pool: migration.expected.poolId,
});
const meteoraVenue = createVenueRegistry().get(DBC_PROGRAM)!;

test("instruction data that is not whole hex text throws a typed error before the decoder runs", () => {
  const whole = migration.dataHex;
  assert.equal(decodeVenueInstruction(migrationEvent, instructionOf(whole), meteoraVenue).status, "decoded", "control");
  const trap: VenueDefinition = {...meteoraVenue, decodeInstruction: () => assert.fail("decoder consulted")};
  const bad: readonly (readonly [string, unknown, VenueInstructionHexError["code"]])[] = [
    // Each of the first eight begins with the whole instruction, so its prefix alone would decode.
    ["one digit more", whole + "0", "odd-length"], ["a letter that is no digit", whole + "zz", "not-hex"],
    ["a trailing space", whole + " ", "not-hex"], ["a trailing line break", whole + "\n", "not-hex"],
    ["two trailing spaces", whole + "  ", "not-hex"], ["a zero character", whole + "\0\0", "not-hex"],
    ["full-width digits", whole + "\uff10\uff11", "not-hex"], ["digits after a break", whole + "\n00", "not-hex"],
    ["one digit fewer", whole.slice(0, -1), "odd-length"], ["a single digit", "a", "odd-length"],
    ["a prefix", "0x" + whole, "not-hex"], ["a leading space", " " + whole, "not-hex"],
    ["a space inside", whole.slice(0, 16) + " " + whole.slice(16), "not-hex"], ["only spaces", "  ", "not-hex"],
    ["nothing", undefined, "not-text"], ["null", null, "not-text"], ["a number", 1234, "not-text"],
    ["bytes", Buffer.from(whole, "hex"), "not-text"], ["a list of digits", [..."00"], "not-text"],
    ["a text object", Object(whole), "not-text"],
  ];
  for (const [label, dataHex, code] of bad) {
    assert.throws(() => decodeVenueInstruction(migrationEvent, instructionOf(dataHex), trap), (error: unknown) => {
      assert.ok(error instanceof VenueInstructionHexError, label);
      assert.equal(error.name, "VenueInstructionHexError", label);
      assert.equal(error.code, code, label);
      assert.ok(error.message.endsWith(migrationEvent.id), label);
      assert.equal(error.message.includes(whole.slice(0, 16)), false, label + " keeps the data out of the message");
      return true;
    }, label);
  }
});

test("whole hex in any case still decodes byte for byte, read once, and empty data stays unsupported", () => {
  const seen: VenueInstructionInput[] = [];
  const spy: VenueDefinition = {...meteoraVenue, decodeInstruction: input => {
    seen.push(input);
    return meteoraVenue.decodeInstruction!(input);
  }};
  const expected = decodeVenueInstruction(migrationEvent, instructionOf(migration.dataHex), meteoraVenue);
  assert.deepEqual(decodeVenueInstruction(migrationEvent, instructionOf(migration.dataHex.toUpperCase()), spy), expected);
  assert.deepEqual([...seen[0]!.data], [...Buffer.from(migration.dataHex, "hex")]);
  let reads = 0;
  const changing = {...instructionOf(""), get dataHex() { return reads++ === 0 ? migration.dataHex : "zz"; }};
  assert.deepEqual(decodeVenueInstruction(migrationEvent, changing, spy), expected);
  assert.equal(reads, 1);
  assert.equal(decodeVenueInstruction(migrationEvent, instructionOf(""), spy).status, "unsupported");
  assert.equal(seen.at(-1)!.data.length, 0);
});

test("an unadmitted program or source is refused without reading the data, and the pipeline outcome is unchanged", () => {
  const unread = {type: "venue-instruction", accounts: [], get dataHex(): string { return assert.fail("data was read"); }} as const;
  assert.equal(decodeVenueInstruction(migrationEvent, unread, undefined).status, "unsupported");
  assert.equal(decodeVenueInstruction({...migrationEvent, source: "raydium"}, unread, meteoraVenue).status, "unsupported");
  const broken = {...migrationEvent, payload: instructionOf(migration.dataHex + "zz")};
  assert.deepEqual(decodePipelineEvent("hex", broken, programs),
    {sourceId: "hex", event: broken, status: "quarantined", reason: "invalid-fixture-payload"});
  assert.throws(() => projectEvents(source([broken])), /^Error: Invalid fixture payload for /);
});

// ---------------------------------------------------------------------------
// Coverage of discovery results
// ---------------------------------------------------------------------------

const rowsOf = (events: readonly FixtureEvent[], commitment: Commitment = "confirmed"): readonly DiscoveryRow[] =>
  discover(projectEvents(source(events)), {commitment, sort: "projectId", limit: 200}).items;
const brief = (rows: readonly DiscoveryRow[], requested?: {from: number; to: number}) => {
  const summary = summarizeDiscoveryCoverage(rows, {window: requested});
  return [summary.coverage, ...summary.rows.map(row => [row.id, row.coverage, row.missingSlots, ...row.limits])];
};

test("coverage of a result is complete, partial or unknown, and always says why it is not complete", () => {
  const span = [stage("s10", 10, of("a")), trade("s11", 11, of("a")), stage("s12", 12, of("b"))];
  const gap = [...span, trade("s15", 15, of("a"))];
  assert.deepEqual(brief(rowsOf(span), {from: 10, to: 12}), ["complete", ["project-a", "complete", 0], ["project-b", "complete", 0]]);
  assert.deepEqual(brief(rowsOf(gap), {from: 11, to: 12}), ["complete", ["project-a", "complete", 0], ["project-b", "complete", 0]]);
  for (const [requested, missing] of [[{from: 10, to: 15}, 2], [{from: 10, to: 16}, 3], [{from: 8, to: 12}, 2],
    [{from: 14, to: 15}, 1], [{from: 0, to: Number.MAX_SAFE_INTEGER - 1}, Number.MAX_SAFE_INTEGER - 4]] as const) {
    assert.deepEqual(brief(rowsOf(gap), requested), ["partial", ["project-a", "partial", missing, "missing-slots"],
      ["project-b", "partial", missing, "missing-slots"]], JSON.stringify(requested));
  }
  // The stream exists, but nothing was seen inside the requested window: before, between or after.
  for (const requested of [{from: 1, to: 9}, {from: 13, to: 14}, {from: 16, to: 20}]) {
    const slots = requested.to - requested.from + 1;
    assert.deepEqual(brief(rowsOf(gap), requested), ["unknown", ["project-a", "unknown", slots, "not-observed"],
      ["project-b", "unknown", slots, "not-observed"]]);
  }
  // A stream without gaps proves nothing about the slots around it. Alone it is never complete.
  assert.deepEqual(brief(rowsOf(span)), ["partial", ["project-a", "partial", 0, "no-requested-window"],
    ["project-b", "partial", 0, "no-requested-window"]]);
  // Only confirmed observations exist. They say nothing about the finalized track.
  assert.deepEqual(brief(rowsOf(span, "finalized"), {from: 10, to: 12}), ["unknown",
    ["project-a", "unknown", null, "not-observed", "stage-not-observed"], ["project-b", "unknown", null, "not-observed", "stage-not-observed"]]);
  assert.deepEqual(brief([], {from: 10, to: 12}), ["unknown"]);
});

test("unread events, an unknown stage or a second chain keep a result partial", () => {
  const events = [
    stage("a", 10, of("a")), stage("b", 10, of("b")), trade("b-unread", 11, of("b", {programId: key(77)})),
    trade("c", 11, of("c")), stage("d", 10, of("d", {chain: "solana-devnet"})),
  ];
  const summary = summarizeDiscoveryCoverage(rowsOf(events), {window: {from: 10, to: 11}});
  assert.deepEqual(summary.rows.map(({id, coverage, limits}) => [id, coverage, limits]), [
    ["project-a", "complete", []], ["project-b", "partial", ["unsupported-events"]],
    ["project-c", "partial", ["stage-not-observed"]], ["project-d", "partial", ["missing-slots"]],
  ]);
  assert.equal(summary.synthetic, true);
  assert.equal(summary.coverage, "partial");
  assert.deepEqual(summary.requestedWindow, {from: 10, to: 11});
  assert.deepEqual(summary.projects, {complete: 1, partial: 3, unknown: 0});
  // Complete slots do not turn unknown facts into known ones.
  assert.deepEqual(summary.facts.stage, {observed: 3, unknown: 1, unavailable: 0});
  assert.deepEqual(summary.facts.tokenId, {observed: 4, unknown: 0, unavailable: 0});
  assert.deepEqual(summary.facts.holderSnapshot, {observed: 0, unknown: 4, unavailable: 0});
  assert.deepEqual(summary.facts.lastObservedActivity, {observed: 1, unknown: 3, unavailable: 0});
  const mixed = [...rowsOf(events).slice(0, 1), ...rowsOf([stage("z", 90, of("z"))])];
  assert.equal(summarizeDiscoveryCoverage(mixed, {window: {from: 10, to: 11}}).coverage, "partial", "complete plus unknown");
});

test("missing slots match a slot by slot count and the existing coverage diagnostics", () => {
  const states = new Set<string>();
  fc.assert(fc.property(
    fc.uniqueArray(fc.integer({min: 0, max: 14}), {minLength: 1, maxLength: 12}), fc.integer({min: 0, max: 14}), fc.integer({min: 0, max: 6}),
    (slots, from, length) => {
      const events = slots.map(slot => stage("slot-" + slot, slot, of("a")));
      const rows = deepFreeze(rowsOf(events)), requested = {from, to: from + length};
      const wanted = Array.from({length: length + 1}, (_, at) => from + at);
      const missing = wanted.filter(slot => !slots.includes(slot)).length;
      const state = missing === 0 ? "complete" : missing === wanted.length ? "unknown" : "partial";
      const summary = summarizeDiscoveryCoverage(rows, {window: requested});
      assert.equal(summary.rows[0]!.missingSlots, missing);
      assert.equal(summary.coverage, state);
      states.add(state);
      assert.equal(summarizeDiscoveryCoverage(rows).rows[0]!.missingSlots, summarizeProjectionCoverage(events).missingSlots);
    },
  ), {seed: 40_10_3, numRuns: 150});
  assert.deepEqual([...states].sort(), ["complete", "partial", "unknown"]);
});

test("incremental and rebuilt results share one coverage summary, and each stream is measured once", () => {
  const projector = new IncrementalDiscoveryProjection();
  projector.update(source(universe.slice(0, 20)));
  const {projection, mode} = projector.update(source(universe));
  assert.equal(mode, "incremental");
  for (const commitment of COMMITMENTS) {
    const rows: readonly DiscoveryRow[] = discover(projection, {commitment, sort: "projectId"}).items;
    assert.deepEqual(summarizeDiscoveryCoverage(rows, {window: {from: 100, to: 109}}),
      summarizeDiscoveryCoverage(rowsOf(universe, commitment), {window: {from: 100, to: 109}}));
  }
  const [row] = rowsOf([stage("one", 10, of("a")), trade("two", 12, of("a"))]);
  let reads = 0;
  const stream = {...row!.streamCoverage!, get gaps() { reads++; return row!.streamCoverage!.gaps; }};
  const many = Array.from({length: 50}, (_, at) => ({...row!, id: "project-" + at, streamCoverage: stream}));
  assert.equal(summarizeDiscoveryCoverage(many, {window: {from: 10, to: 12}}).projects.partial, 50);
  assert.equal(reads, 1);
});

const swapDisabled = parseProgramRegistry([...programs.values()].map(entry =>
  entry.programId === PUMP_SWAP ? {...entry, enabled: false} : entry));
const resultOf = (events: readonly FixtureEvent[]): PipelineResult =>
  runPipeline(pipelineSource(events), new MemoryStore(), swapDisabled, {...window("one"), telemetry: quiet()});
/** One event for each way in which the pipeline drops an event unread. */
const unreadWays: readonly (readonly [string, PipelineRecord["status"], (name: string, overrides?: Overrides) => FixtureEvent])[] = [
  ["an account that does not decode", "quarantined", (name, overrides) => fixture("bad-account-" + name, 10,
    {type: "account", accountKind: "curve", address: key(100), dataHex: "00"}, of(name, overrides))],
  ["an identity conflict", "quarantined", (name, overrides) =>
    trade("bad-mint-" + name, 10, {...of(name), mint: "synthetic-mint-kept", ...overrides})],
  ["an unknown program", "unknown-program", (name, overrides) => trade("bad-program-" + name, 10, of(name, {programId: key(77), ...overrides}))],
  ["a disabled program", "disabled-program", (name, overrides) =>
    trade("off-program-" + name, 10, of(name, {programId: PUMP_SWAP, source: "pumpswap", ...overrides}))],
];

test("a pipeline summary is not complete when a project event was dropped unread", () => {
  const requested = {window: {from: 10, to: 10}};
  const read = [stage("kept", 10, of("kept")), stage("a", 10, of("a"))];
  const control = summarizePipelineDiscoveryCoverage(resultOf(read), "confirmed", requested);
  assert.deepEqual([control.coverage, control.projects, control.projectsWithoutRow], ["complete", {complete: 2, partial: 0, unknown: 0}, []]);
  assert.deepEqual(control, {...summarizeDiscoveryCoverage(resultOf(read).discovery.confirmed, requested), projectsWithoutRow: []});

  for (const [label, status, unread] of unreadWays) {
    const result = resultOf([...read, unread("a")]);
    assert.deepEqual(result.records.filter(row => row.status !== "decoded").map(row => [row.status, row.event.projectId]),
      [[status, "project-a"]], label + " control");
    const before = structuredClone(result);
    const summary = summarizePipelineDiscoveryCoverage(deepFreeze(result), "confirmed", requested);
    assert.equal(summary.coverage, "partial", label);
    assert.deepEqual(summary.rows.map(({id, coverage, limits}) => [id, coverage, limits]),
      [["project-a", "partial", ["unsupported-events"]], ["project-kept", "complete", []]], label);
    assert.deepEqual(summary.projects, {complete: 1, partial: 1, unknown: 0}, label);
    assert.deepEqual(summary.projectsWithoutRow, [], label);
    assert.deepEqual(result, before, label + " leaves its input alone");
    assert.deepEqual(summarizePipelineDiscoveryCoverage(before, "confirmed", requested), summary, label + " detached copy");
  }
});

test("a project whose events were all dropped has no row and still keeps the pipeline summary partial", () => {
  const requested = {window: {from: 10, to: 10}};
  for (const [label, status, unread] of unreadWays) {
    // Project z comes first in the replay, but last by ID.
    const result = resultOf([stage("kept", 10, of("kept")), unread("z", {slot: 9}), unread("x")]);
    assert.equal(result.records.filter(row => row.status === status).length, 2, label + " control");
    const summary = summarizePipelineDiscoveryCoverage(result, "confirmed", requested);
    assert.deepEqual(summary.rows.map(({id, coverage}) => [id, coverage]), [["project-kept", "complete"]], label);
    assert.deepEqual(summary.projectsWithoutRow, ["project-x", "project-z"], label);
    assert.equal(summary.coverage, "partial", label);
  }
  // With nothing read at all, or nothing in the window, the result is unknown.
  const [, , unknownProgram] = unreadWays[2]!;
  const nothing = summarizePipelineDiscoveryCoverage(resultOf([unknownProgram("z")]), "confirmed", requested);
  assert.deepEqual([nothing.coverage, nothing.rows, nothing.projectsWithoutRow], ["unknown", [], ["project-z"]]);
  const elsewhere = summarizePipelineDiscoveryCoverage(resultOf([stage("kept", 20, of("kept")), unknownProgram("z")]), "confirmed", requested);
  assert.deepEqual([elsewhere.coverage, elsewhere.projectsWithoutRow], ["unknown", ["project-z"]]);
});

test("unread events count at any slot of their own commitment, beside the other limits", () => {
  const both = (event: FixtureEvent) => COMMITMENTS.map(commitment => ({...event, commitment}));
  const [, , unread] = unreadWays[2]!;
  const events = [...both(stage("a", 10, of("a"))), ...both(trade("b", 12, of("b"))),
    unread("a", {commitment: "finalized", slot: 40}), unread("b", {commitment: "finalized"}), unread("c", {commitment: "finalized"})];
  const result = resultOf(events);
  const seen = (commitment: Commitment, requested?: {from: number; to: number}) => {
    const {coverage, rows, projectsWithoutRow} = summarizePipelineDiscoveryCoverage(result, commitment, {window: requested});
    return [coverage, ...rows.map(row => [row.id, ...row.limits]), projectsWithoutRow];
  };
  assert.deepEqual(seen("confirmed", {from: 10, to: 10}), ["partial", ["project-a"], ["project-b", "stage-not-observed"], []]);
  assert.deepEqual(seen("finalized", {from: 10, to: 10}), ["partial", ["project-a", "unsupported-events"],
    ["project-b", "unsupported-events", "stage-not-observed"], ["project-c"]]);
  assert.deepEqual(seen("finalized", {from: 10, to: 12}), ["partial", ["project-a", "missing-slots", "unsupported-events"],
    ["project-b", "missing-slots", "unsupported-events", "stage-not-observed"], ["project-c"]]);
  assert.deepEqual(seen("finalized"), ["partial", ["project-a", "no-requested-window", "unsupported-events"],
    ["project-b", "no-requested-window", "unsupported-events", "stage-not-observed"], ["project-c"]]);

  const unlabelled = {...result, synthetic: undefined} as unknown as PipelineResult;
  assert.throws(() => summarizePipelineDiscoveryCoverage(unlabelled, "confirmed"), /synthetic/);
  assert.throws(() => summarizePipelineDiscoveryCoverage(result, "processed" as Commitment), /Explicit commitment required/);
  assert.throws(() => summarizePipelineDiscoveryCoverage(result, "confirmed", {window: {from: 2, to: 1}}), RangeError);
});

test("a coverage summary refuses an invalid window and any row without synthetic provenance", () => {
  const rows = rowsOf([stage("one", 10, of("a"))]);
  for (const requested of [{from: 2, to: 1}, {from: -1, to: 1}, {from: 0.5, to: 1}, {from: 0, to: Number.NaN},
    {from: 0, to: Number.MAX_SAFE_INTEGER + 1}, {from: "0", to: 1} as unknown as {from: number; to: number}]) {
    assert.throws(() => summarizeDiscoveryCoverage(rows, {window: requested}), RangeError, JSON.stringify(requested));
    assert.throws(() => summarizeDiscoveryCoverage([], {window: requested}), RangeError, "without rows");
  }
  const unlabelled = {...rows[0]!, synthetic: undefined} as unknown as DiscoveryRow;
  assert.throws(() => summarizeDiscoveryCoverage([unlabelled]), /synthetic/);
});
