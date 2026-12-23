/**
 * Class C3 invariants (Wave 10) for Bark-only admission, the discovery and
 * pipeline row transforms, and the three marketplace age calculations.
 * Synthetic and offline only. Nothing here is cleared for mainnet or real funds.
 */
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import type { Evidence } from "@bark/evidence";
import {
  createProgramRegistry, discover, emptyPipelineState, FixtureReplaySource, observed, projectEvents,
  ProjectionPipelineFeed,
  type Commitment, type DiscoveryRow, type FixtureEvent, type PipelineResult, type PipelineState,
  type PipelineStore, type Projection,
} from "@bark/projection";
import type { EvidenceReference } from "@bark/project";
import {
  barkOnlyAdmission, discoveryRows, evidenceAge, marketAge, pipelineRows, projectionAge,
  type AdmissionDecision, type AdmissionSubject,
} from "../src/index.js";
import { MARKET_PRICE_CHANGE_WINDOW_SECONDS } from "../src/price-change.js";
import { synthetic as fixture, subject, tools } from "./fixtures/domain.synthetic.js";
import { event, events, registry } from "./fixtures/service.synthetic.js";

const seeds = (seed: number) => ({ seed, numRuns: 200 });
const COMMITMENTS = ["confirmed", "finalized"] as const;
const BASE_MS = Date.parse("2026-01-01T00:00:00.000Z");
const isoAt = (ms: number) => new Date(ms).toISOString();

function freezeDeep<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

/* ---------------------------------------------------------------- admission */

const PENDING: AdmissionDecision = { state: "pending", reason: "origin-not-established", evidenceReferences: [] };
const unrecognizedOrigin = { name: "TypeError", message: "Unrecognized launch origin" };

/** An observed origin carrying whatever the host handed over, well formed or not. */
const observedOrigin = (value: unknown, evidence: unknown) =>
  subject({ status: "observed", value, evidence } as unknown as AdmissionSubject["origin"]);

test("only an observed status is read, others stay pending", () => {
  for (const status of ["unknown", "unavailable", "stale", "Observed", "observed ", "", undefined]) {
    const origin = {
      status,
      get value(): never { throw new Error("origin value was read"); },
      get evidence(): never { throw new Error("origin evidence was read"); },
    } as unknown as AdmissionSubject["origin"];
    assert.deepEqual(barkOnlyAdmission.evaluate(subject(origin)), PENDING, String(status));
  }
});

test("near-miss and prototype-named origin values throw instead of admitting or refusing", () => {
  const nearMisses: readonly unknown[] = [
    "Bark-Launched", "BARK-LAUNCHED", "bark-launched ", " bark-launched", "bark_launched", "barklaunched",
    "bark-launched\u0000", "External", "external ", "", "__proto__", "constructor", "toString",
    ["bark-launched"], new String("bark-launched"), true, 0, null, undefined,
  ];
  for (const value of nearMisses) {
    assert.throws(() => barkOnlyAdmission.evaluate(observedOrigin(value, fixture.ref)), unrecognizedOrigin, String(value));
  }
});

test("defective evidence blocks both admission and refusal", () => {
  const good = fixture.ref;
  const defective: readonly unknown[] = [
    {}, { ...good, id: 7 }, { ...good, id: "\u00a0\u2003" }, { ...good, source: "" },
    { ...good, source: { trim: () => "origin" } }, { ...good, observedAt: Date.parse(good.observedAt) },
    { ...good, observedAt: "2026-01-01" }, { ...good, observedAt: "2026-01-01T00:00:00Z" },
    { ...good, observedAt: "2026-01-01T00:00:00.000000Z" }, { ...good, observedAt: "2026-01-01T00:00:00.000z" },
    { ...good, observedAt: " 2026-01-01T00:00:00.000Z" }, { ...good, observedAt: "yesterday" },
  ];
  for (const value of ["bark-launched", "external", "unrecognized"]) {
    for (const evidence of defective) {
      assert.throws(() => barkOnlyAdmission.evaluate(observedOrigin(value, evidence)),
        { name: "TypeError", message: "Invalid evidence reference" }, value + " " + JSON.stringify(evidence));
    }
    for (const absent of [undefined, null]) {
      assert.throws(() => barkOnlyAdmission.evaluate(observedOrigin(value, absent)), TypeError, value);
    }
  }
});

test("decisions keep only id, source and time, verbatim", () => {
  // Admission judges no freshness. Far-future times still pass.
  for (const observedAt of ["1969-12-31T23:59:59.999Z", "2026-01-01T00:00:00.000Z", "+275760-09-13T00:00:00.000Z"]) {
    const reference = { id: " padded-ref ", source: "\torigin feed ", observedAt };
    const handed = { ...reference, extraNote: "must not travel", score: 1 };
    for (const [value, state] of [["bark-launched", "admitted"], ["external", "refused"]] as const) {
      const decision = barkOnlyAdmission.evaluate(observedOrigin(value, handed));
      assert.equal(decision.state, state, observedAt);
      assert.deepEqual(decision.evidenceReferences, [reference]);
      assert.deepEqual(Object.keys(decision.evidenceReferences[0]!).sort(), ["id", "observedAt", "source"]);
      assert.notEqual(decision.evidenceReferences[0], handed);
    }
  }
});

test("decisions depend on origin evidence only, never on the project id, and repeat exactly", () => {
  const origins: readonly AdmissionSubject["origin"][] = [
    { status: "observed", value: "bark-launched", evidence: fixture.ref },
    { status: "observed", value: "external", evidence: fixture.ref },
    { status: "unknown" },
    { status: "unavailable", reason: "fixture source absent" },
  ];
  fc.assert(fc.property(fc.string(), fc.constantFrom(...origins), (projectId, origin) => {
    const input = freezeDeep(structuredClone({ projectId, origin }));
    const baseline = barkOnlyAdmission.evaluate({ projectId: "bark-launched", origin });
    const first = barkOnlyAdmission.evaluate(input);
    assert.deepEqual(first, baseline);
    (first.evidenceReferences as EvidenceReference[]).push(fixture.ref);
    assert.deepEqual(barkOnlyAdmission.evaluate(input), baseline, "results are detached from later calls");
  }), seeds(61601));
});

test("the default admission policy is frozen", () => {
  assert.equal(Object.isFrozen(barkOnlyAdmission), true);
  const writable = barkOnlyAdmission as unknown as Record<string, unknown>;
  assert.throws(() => { writable.evaluate = () => ({ state: "admitted" }); }, TypeError);
  assert.throws(() => { writable.override = true; }, TypeError);
  assert.equal(barkOnlyAdmission.evaluate(subject({ status: "unknown" })).state, "pending");
});

/* ------------------------------------------------- discovery and pipeline rows */

const seedProjection = projectEvents(new FixtureReplaySource(events), registry);
const seedPage = discover(seedProjection, { commitment: "confirmed", sort: "projectId" });
const template = seedPage.items[0]!;

function rowAt(id: string, commitment: Commitment = "confirmed",
  group: DiscoveryRow["interpretation"]["group"] = "new"): DiscoveryRow {
  return { ...structuredClone(template), id, commitment,
    interpretation: { ...structuredClone(template.interpretation), group },
    sortKeys: { ...template.sortKeys, projectId: id } };
}

/** A reader that serves the given pages in order and records each query. */
function pagedReader(pages: readonly { readonly items: readonly DiscoveryRow[]; readonly nextCursor?: string }[]) {
  const queries: Parameters<typeof discover>[1][] = [];
  const read: typeof discover = (_projection, query) => {
    queries.push({ ...query });
    const page = pages[queries.length - 1];
    assert.ok(page, "reader was called past its last page");
    return { ...seedPage, items: [...page.items], nextCursor: page.nextCursor };
  };
  return { read, queries };
}

test("discovery reads sorted pages of 200, forwarding cursors", () => {
  for (const commitment of COMMITMENTS) {
    const { read, queries } = pagedReader([
      { items: [rowAt("a", commitment)], nextCursor: "cursor-one" },
      { items: [rowAt("b", commitment)], nextCursor: "cursor-two" },
      { items: [rowAt("c", commitment)] },
    ]);
    assert.deepEqual(discoveryRows(seedProjection, read, commitment).map(row => row.id), ["a", "b", "c"]);
    assert.deepEqual(queries, [undefined, "cursor-one", "cursor-two"].map(cursor =>
      ({ commitment, limit: 200, cursor, sort: "projectId" })));
  }
  const empty = pagedReader([{ items: [] }]);
  assert.deepEqual(discoveryRows(seedProjection, empty.read, "confirmed"), []);
  assert.equal(empty.queries.length, 1);
});

test("discovery keeps reader order and every group, without sorting, filtering or touching the source", () => {
  const groups = ["graduated", "unknown", "near-graduation", "new"] as const;
  const source = ["p-9", "p-1", "p-5", "p-3"].map((id, i) => rowAt(id, "confirmed", groups[i]));
  const before = structuredClone(source);
  freezeDeep(source);
  const { read } = pagedReader([
    { items: source.slice(0, 3), nextCursor: "more" },
    { items: source.slice(3) },
  ]);
  const rows = discoveryRows(seedProjection, read, "confirmed");
  assert.deepEqual(rows, before);
  Object.assign(rows[0]!.sortKeys, { projectId: "changed" });
  Object.assign(rows[0]!.facts, { evidenceReferences: [] });
  assert.deepEqual(source, before);
});

test("discovery rejects a repeated cursor despite new rows", () => {
  // A third page ends the stream. Nothing can hang.
  const { read, queries } = pagedReader([
    { items: [rowAt("a")], nextCursor: "stuck" },
    { items: [rowAt("b")], nextCursor: "stuck" },
    { items: [rowAt("c")] },
  ]);
  assert.throws(() => discoveryRows(seedProjection, read, "confirmed"), /cursor did not advance/);
  assert.equal(queries.length, 2);
});

test("discovery returns nothing partial when a later page is inconsistent or the reader fails", () => {
  const laterPages: readonly (readonly DiscoveryRow[])[] = [
    [rowAt("c"), rowAt("a")],
    [rowAt("c"), rowAt("c")],
    [rowAt("c"), rowAt("d", "finalized")],
  ];
  for (const items of laterPages) {
    const { read } = pagedReader([{ items: [rowAt("a"), rowAt("b")], nextCursor: "next" }, { items }]);
    assert.throws(() => discoveryRows(seedProjection, read, "confirmed"), /Inconsistent discovery snapshot/);
  }
  let calls = 0;
  const failing: typeof discover = () => {
    if (++calls === 1) return { ...seedPage, items: [rowAt("a")], nextCursor: "next" };
    throw new RangeError("synthetic reader failure");
  };
  assert.throws(() => discoveryRows(seedProjection, failing, "confirmed"),
    { name: "RangeError", message: "synthetic reader failure" });
});

test("discovery refuses an unrecognized commitment before reading anything", () => {
  for (const commitment of ["processed", "Confirmed", "finalized ", "", undefined]) {
    const { read, queries } = pagedReader([{ items: [] }]);
    assert.throws(() => discoveryRows(seedProjection, read, commitment as Commitment),
      { name: "TypeError", message: "Explicit commitment required" });
    assert.equal(queries.length, 0, String(commitment));
  }
});

class MemoryStore implements PipelineStore {
  private state: PipelineState = emptyPipelineState();
  load(): PipelineState { return structuredClone(this.state); }
  save(state: PipelineState): void { this.state = structuredClone(state); }
}

test("discovery and pipeline rows agree over real projections", () => {
  const programs = createProgramRegistry();
  const programId = [...programs.values()].find(row => row.venue === "pumpfun")!.programId;
  // More than two pages, in descending id order.
  const records: FixtureEvent[] = Array.from({ length: 401 }, (_, i) => ({
    ...event("project-" + String(400 - i).padStart(3, "0"), i + 1, { type: "stage", stage: "published" },
      i % 2 === 0 ? "confirmed" : "finalized"),
    programId, source: "pumpfun",
  }));
  const feed = new ProjectionPipelineFeed(new MemoryStore(), programs);
  const result = feed.run(new FixtureReplaySource(records), { sourceId: "synthetic-paging", from: 1, to: 401 });
  for (const commitment of COMMITMENTS) {
    let reads = 0;
    const counted: typeof discover = (projection, query) => { reads++; return discover(projection, query); };
    const rows = discoveryRows(result.projection, counted, commitment);
    assert.equal(rows.length, 401, "a project seen in one track still has a row in the other");
    assert.equal(reads, 3);
    assert.deepEqual(rows.map(row => row.id),
      Array.from({ length: 401 }, (_, i) => "project-" + String(i).padStart(3, "0")));
    assert.deepEqual(pipelineRows(result, commitment), rows);
    assert.deepEqual(discoveryRows(result.projection, discover, commitment), rows);
    assert.deepEqual(pipelineRows(result, commitment), rows);
  }
});

const pipelineResult = (confirmed: readonly DiscoveryRow[], finalized: readonly DiscoveryRow[],
  synthetic: unknown = true) =>
  ({ synthetic, discovery: { confirmed, finalized } }) as unknown as PipelineResult;

test("pipeline rows require an explicitly synthetic feed, even when both partitions are empty", () => {
  for (const marker of [false, undefined, null, "true", 1]) {
    // Set the marker directly, so `undefined` stays undefined.
    const result = { ...pipelineResult([], []), synthetic: marker } as unknown as PipelineResult;
    for (const commitment of COMMITMENTS) {
      assert.throws(() => pipelineRows(result, commitment),
        { name: "TypeError", message: "Invalid projection feed" }, String(marker));
    }
  }
  assert.deepEqual(pipelineRows(pipelineResult([], []), "confirmed"), []);
});

test("pipeline partitions never fall back, promote or contaminate each other", () => {
  const finalOnly = pipelineResult([], [rowAt("a", "finalized")]);
  assert.deepEqual(pipelineRows(finalOnly, "confirmed"), []);
  assert.deepEqual(pipelineRows(finalOnly, "finalized").map(row => row.id), ["a"]);
  const confirmedOnly = pipelineResult([rowAt("b")], []);
  assert.deepEqual(pipelineRows(confirmedOnly, "finalized"), []);
  // A broken partition must not affect reads of the other one.
  const brokenOther = pipelineResult([rowAt("b")], [rowAt("x", "finalized"), rowAt("x", "finalized")]);
  assert.deepEqual(pipelineRows(brokenOther, "confirmed").map(row => row.id), ["b"]);
  assert.throws(() => pipelineRows(brokenOther, "finalized"), /Inconsistent discovery snapshot/);
});

test("pipeline rows keep order and reject strays (seed 61602)", () => {
  const ids = fc.uniqueArray(fc.integer({ min: 0, max: 999 }).map(n => "row-" + n), { minLength: 2, maxLength: 12 });
  fc.assert(fc.property(ids, fc.constantFrom(...COMMITMENTS), (names, commitment) => {
    const other = commitment === "confirmed" ? "finalized" : "confirmed";
    const selected = freezeDeep(names.map(id => rowAt(id, commitment)));
    const wrap = (rows: readonly DiscoveryRow[]) =>
      commitment === "confirmed" ? pipelineResult(rows, []) : pipelineResult([], rows);
    const rows = pipelineRows(wrap(selected), commitment);
    assert.notEqual(rows, selected);
    assert.deepEqual(rows, selected);
    Object.assign(rows[0]!, { id: "changed" });
    assert.equal(selected[0]!.id, names[0]);
    // The first row repeats at the far end.
    assert.throws(() => pipelineRows(wrap([...selected, selected[0]!]), commitment), /Inconsistent discovery/);
    assert.throws(() => pipelineRows(wrap([...selected, rowAt("stray", other)]), commitment), /Inconsistent discovery/);
  }), seeds(61602));
});

/* -------------------------------------------------------------------- ages */

/** One projected reference, with separate envelope and value times. */
function referenceAt(envelope: string, id = "synthetic-ref", inner = envelope) {
  return observed({ ...events[0]!, observedAt: envelope }, { id, source: "synthetic-feed", observedAt: inner });
}

/** A row whose only evidence references carry the given observation times. */
function rowWithTimes(...times: readonly string[]): DiscoveryRow {
  const evidenceReferences = times.map((observedAt, i) => referenceAt(observedAt, "synthetic-ref-" + i));
  return { ...structuredClone(template), facts: { ...structuredClone(template.facts), evidenceReferences } };
}

test("whole-second limits are exact to the millisecond (seed 61603)", () => {
  const limits = [0, 1, 30, ...Object.values(MARKET_PRICE_CHANGE_WINDOW_SECONDS)];
  fc.assert(fc.property(fc.integer({ min: 0, max: 100_000_000 }), fc.constantFrom(...limits), (offset, limit) => {
    const start = BASE_MS + offset;
    const row = rowWithTimes(isoAt(start));
    const atLimit = projectionAge(row, (start + limit * 1000) / 1000, limit);
    assert.equal(atLimit.ageSeconds, limit);
    assert.equal(atLimit.freshness, "fresh");
    const past = projectionAge(row, (start + limit * 1000 + 1) / 1000, limit);
    assert.equal(past.freshness, "stale");
    assert.ok(past.ageSeconds! > limit);
    if (limit > 0) {
      assert.equal(projectionAge(row, (start + limit * 1000 - 1) / 1000, limit).freshness, "fresh");
    }
  }), seeds(61603));
});

test("a sub-second limit can read stale at its own boundary, never fresh beyond it", () => {
  // Current behaviour: ages subtract floating-point Unix seconds. Integer
  // milliseconds would fix this. The drift only errs towards "stale".
  const observedAt = (BASE_MS + 100) / 1000;
  const exact = marketAge(observedAt, (BASE_MS + 200) / 1000, 0.1);
  assert.equal(exact.ageSeconds, 0.10000014305114746);
  assert.equal(exact.freshness, "stale");
  assert.equal(marketAge(observedAt, (BASE_MS + 199) / 1000, 0.1).freshness, "fresh");
  assert.equal(marketAge(observedAt, (BASE_MS + 201) / 1000, 0.1).freshness, "stale");
  // One millisecond either side is always exact, for any millisecond limit.
  fc.assert(fc.property(fc.integer({ min: 0, max: 100_000_000 }), fc.integer({ min: 1, max: 100_000 }),
    (offset, limitMs) => {
      const start = BASE_MS + offset, limit = limitMs / 1000;
      const freshness = (gapMs: number) => marketAge(start / 1000, (start + gapMs) / 1000, limit).freshness;
      assert.equal(freshness(limitMs - 1), "fresh");
      assert.equal(freshness(limitMs + 1), "stale");
    }), seeds(61604));
});

test("a future source time leaves the age unknown", () => {
  const observedAt = (BASE_MS + 1) / 1000, asOf = BASE_MS / 1000;
  for (const limit of [0, 1, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(marketAge(observedAt, asOf, limit),
      { observedAt, asOf, ageSeconds: null, freshness: "unknown", limitSeconds: limit });
  }
  // One skewed reference makes the whole projection age unknown, despite older usable ones.
  const skewed = rowWithTimes(isoAt(BASE_MS - 5_000), isoAt(BASE_MS + 1), isoAt(BASE_MS - 1_000));
  const age = projectionAge(skewed, asOf, 3_600);
  assert.equal(age.observedAt, observedAt);
  assert.equal(age.freshness, "unknown");
  assert.equal(age.ageSeconds, null);
});

test("epoch zero is a real time while absent or malformed inputs are never taken as missing", () => {
  assert.deepEqual(marketAge(0, 0, 0),
    { observedAt: 0, asOf: 0, ageSeconds: 0, freshness: "fresh", limitSeconds: 0 });
  assert.equal(marketAge(0, 1, 0).freshness, "stale");
  assert.equal(projectionAge(rowWithTimes("1970-01-01T00:00:00.000Z"), 5, 10).ageSeconds, 5);
  assert.deepEqual(projectionAge(rowWithTimes(), 5, 10),
    { observedAt: null, asOf: 5, ageSeconds: null, freshness: "unknown", limitSeconds: 10 });
  for (const value of [undefined, "5", true, {}] as unknown as number[]) {
    const invalid = { name: "TypeError", message: "Invalid marketplace observation time or limit" };
    assert.throws(() => marketAge(value, 10, 10), invalid, String(value));
    assert.throws(() => marketAge(1, value, 10), invalid, String(value));
    assert.throws(() => marketAge(1, 10, value), invalid, String(value));
  }
});

test("projection age reads only evidence references, failing closed", () => {
  const base = rowWithTimes(isoAt(BASE_MS), isoAt(BASE_MS - 60_000));
  const newer = isoAt(BASE_MS + 30_000);
  const row = freezeDeep({ ...base,
    facts: { ...base.facts, lastObservedActivity: observed(events[0]!, newer) },
    sortKeys: { ...base.sortKeys, lastObservedActivity: newer, stageObservedAt: newer, migrationTime: newer } });
  assert.deepEqual(projectionAge(row, (BASE_MS + 40_000) / 1000, 40),
    { observedAt: BASE_MS / 1000, asOf: BASE_MS / 1000 + 40, ageSeconds: 40, freshness: "fresh", limitSeconds: 40 });
  for (const defective of ["not-a-time", "", "1969-12-31T23:59:59.999Z"]) {
    assert.throws(() => projectionAge(rowWithTimes(isoAt(BASE_MS), defective, newer), null, null),
      { name: "TypeError", message: "Invalid projection observation time" }, defective);
  }
  // The observation envelope dates a reference, not the time carried inside its value.
  const split = { ...base, facts: { ...base.facts,
    evidenceReferences: [referenceAt(isoAt(BASE_MS), "synthetic-split", newer)] } };
  assert.equal(projectionAge(split, null, null).observedAt, BASE_MS / 1000);
  // Current behaviour: any parseable time passes here. Admission is stricter.
  assert.equal(projectionAge(rowWithTimes("2026-01-01"), null, null).observedAt, BASE_MS / 1000);
});

test("evidence age is unknown without an observed, timed fact and rejects malformed times", () => {
  const untimed = tools.evidence("fact", "synthetic.measurement", { state: "observed", value: 0 });
  assert.equal(untimed.state, "observed");
  assert.deepEqual(evidenceAge(untimed, 100, 10),
    { observedAt: null, asOf: 100, ageSeconds: null, freshness: "unknown", limitSeconds: 10 });
  const forged = (state: string, observedAt: unknown) =>
    ({ ...untimed, state, observedAt }) as unknown as Evidence<unknown>;
  for (const state of ["unknown", "unavailable", "stale", "Observed"]) {
    assert.equal(evidenceAge(forged(state, 90), 100, 10).observedAt, null, state);
  }
  assert.equal(evidenceAge(forged("observed", 90), 100, 10).freshness, "fresh");
  assert.equal(evidenceAge(forged("observed", 89), 100, 10).freshness, "stale");
  assert.equal(evidenceAge(forged("observed", 101), 100, 10).freshness, "unknown");
  assert.equal(evidenceAge(forged("observed", 0), 0, 0).ageSeconds, 0);
  for (const observedAt of [-1, NaN, Infinity, undefined, "90"]) {
    assert.throws(() => evidenceAge(forged("observed", observedAt), 100, 10), TypeError, String(observedAt));
  }
});
