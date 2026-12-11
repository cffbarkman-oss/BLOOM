import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeCursor, encodeCursor, MAX_CURSOR_LENGTH } from "@bark/api";
import {
  assertFixtureMetadata, createProgramRegistry, discover, emptyPipelineState,
  FixtureProjectIdError, FixtureReplaySource, prepareReplay, projectEvents, readPipeline, runPipeline,
  validatePipelineState, type PipelineState, type PipelineStore,
} from "../src/index.js";
import { fixture, pumpEvents } from "./fixtures/replay.synthetic.js";

// The deployed scope names are part of the cursor contract. The R1 scope has
// the largest overhead; the pure-list and launchpad scopes must also round trip.
const launchpad = "/launchpad/discovery";
const r1 = "/v1/views/r1/discovery";
const cursorScopes = [undefined, launchpad, r1] as const;

const base = pumpEvents[0]!;
const invalidProjectId = (error: unknown) => error instanceof FixtureProjectIdError &&
  error.code === "unrepresentable-project-id";

function boundaryId(unit: string): string {
  // Account for version, scope and JSON escaping in the encoded byte budget;
  // fill any remainder with a one-byte character to reach the exact bound.
  const budget = MAX_CURSOR_LENGTH * 3 / 4 - Buffer.byteLength(JSON.stringify([1, r1, ""]));
  const unitBytes = Buffer.byteLength(JSON.stringify(unit)) - 2;
  return unit.repeat(Math.floor(budget / unitBytes)) + "a".repeat(budget % unitBytes);
}

test("F13-RECON-002 replay requires discovery-representable project identifiers", () => {
  assert.equal(base.synthetic, true);
  assert.doesNotThrow(() => encodeCursor(base.projectId));
  assert.doesNotThrow(() => assertFixtureMetadata(base));
  const projectId = "a".repeat(MAX_CURSOR_LENGTH);
  assert.throws(() => encodeCursor(projectId), RangeError);
  const invalid = { ...base, projectId };
  assert.throws(() => assertFixtureMetadata(invalid), invalidProjectId);
  for (const malformed of ["", " \t", "\ud800"]) {
    const invalid = { ...base, projectId: malformed };
    assert.throws(() => assertFixtureMetadata(invalid), (error: unknown) => error instanceof FixtureProjectIdError &&
      error.code === "invalid-project-id");
  }
});

test("F13-RECON-002 exact wire-length bounds include HTTP scopes, UTF-8 and JSON escaping", () => {
  for (const unit of ["a", "é", "🐾", '"', "\\", "\u0000"]) {
    const projectId = boundaryId(unit);
    const offset = encodeCursor(projectId, r1);
    assert.equal(offset.length, MAX_CURSOR_LENGTH);
    for (const scope of cursorScopes) {
      assert.equal(decodeCursor(encodeCursor(projectId, scope), scope), projectId);
    }
    const valid = { ...base, projectId };
    assert.doesNotThrow(() => assertFixtureMetadata(valid));
    // A single additional byte crosses the R1 bound while still fitting the
    // shorter, pure list scope. Replay must enforce both transport scopes.
    const longer = projectId + "a";
    assert.doesNotThrow(() => encodeCursor(longer));
    assert.doesNotThrow(() => encodeCursor(longer, launchpad));
    assert.throws(() => encodeCursor(longer, r1), RangeError);
    const invalid = { ...valid, projectId: longer };
    assert.throws(() => assertFixtureMetadata(invalid), invalidProjectId);
  }
});

test("F13-RECON-002 invalid identities are refused on replay, pipeline intake and stored-state rebuild", () => {
  const projectId = boundaryId("a") + "a";
  const valid = fixture("synthetic-direct", 100, { type: "stage", stage: "published" });
  const invalid = { ...valid, projectId };
  const source = { synthetic: true as const, read: () => [invalid] };
  assert.throws(() => new FixtureReplaySource([invalid]), invalidProjectId);
  assert.throws(() => FixtureReplaySource.fromStores({ snapshot: () => [invalid] }), invalidProjectId);
  assert.throws(() => prepareReplay([invalid]), invalidProjectId);
  assert.throws(() => projectEvents(source), invalidProjectId);

  let state: PipelineState = emptyPipelineState();
  let saves = 0;
  const store: PipelineStore = {
    load: () => structuredClone(state),
    save: next => { saves++; state = structuredClone(next); },
  };
  const registry = createProgramRegistry();
  const options = { sourceId: "synthetic-cursor-test", from: 100, to: 100 };
  assert.throws(() => runPipeline(source, store, registry, options), invalidProjectId);
  assert.equal(saves, 0);
  assert.deepEqual(state, emptyPipelineState());
  runPipeline(new FixtureReplaySource([valid]), store, registry, options);
  const oldSnapshot = structuredClone(state);
  for (const row of oldSnapshot.records) Object.assign(row.event, { projectId });
  assert.throws(() => validatePipelineState(oldSnapshot), invalidProjectId);
  state = oldSnapshot;
  assert.throws(() => readPipeline(store, registry), invalidProjectId);
});

test("F13-RECON-002 admitted boundary project survives direct and paged pipeline rebuild", () => {
  const projectId = boundaryId("a");
  const ids = [...Array.from({length: 199}, (_, i) => "0" + String(i).padStart(3, "0")), projectId, "z"];
  const events = ids.map((id, i) => fixture("synthetic-boundary-" + i, 100, {type: "stage", stage: "published"},
    {projectId: id, mint: "synthetic-mint-" + i, commitment: "finalized"}));
  const source = new FixtureReplaySource(events);
  const projection = projectEvents(source);
  assert.equal(projection.projects.get(projectId)?.id, projectId);
  const first = discover(projection, { commitment: "finalized", sort: "projectId", limit: 200 });
  assert.ok(first.nextCursor);
  assert.equal(decodeCursor(first.nextCursor), projectId);
  const second = discover(projection, { commitment: "finalized", sort: "projectId", limit: 200, cursor: first.nextCursor });
  assert.deepEqual([...first.items, ...second.items].map(row => row.id), ids);
  assert.equal(second.nextCursor, undefined);

  let state = emptyPipelineState();
  const store: PipelineStore = { load: () => structuredClone(state), save: next => { state = structuredClone(next); } };
  const registry = createProgramRegistry();
  const result = runPipeline(source, store, registry, { sourceId: "synthetic-cursor-boundary", from: 100, to: 100 });
  assert.deepEqual(result.discovery.finalized.map(row => row.id), ids);
  assert.deepEqual(readPipeline(store, registry), result);
});
