/** Development-only snapshot persistence checks; no provider, projection-derived
 * authorization or reconciliation. */
import assert from "node:assert/strict";
import { emptyPipelineState, createProgramRegistry, validatePipelineState, type PipelineState, type PipelineStore, type PipelineRecord } from "../src/pipeline.js";
import { fixture, PUMP } from "../test/fixtures/replay.synthetic.js";

export interface ProjectionRepositoryAdapter {
  open(): PipelineStore;
  /** Durable implementations must reopen the same isolated namespace. */
  reopen?(): PipelineStore;
}

/** The in-memory test implementation has the same validation and detached
 * replacement rules as FilePipelineStore. It makes no durability claim. */
export class MemoryPipelineRepository implements PipelineStore {
  private state = emptyPipelineState();
  load(): PipelineState { return structuredClone(this.state); }
  save(state: PipelineState): void {
    validatePipelineState(state);
    this.state = structuredClone(state);
  }
}

export function projectionRepositoryContract(adapter: ProjectionRepositoryAdapter): void {
  let store = adapter.open();
  assert.deepEqual(store.load(), emptyPipelineState());
  const sourceId = "synthetic-checkpoint-source";
  const trade = fixture("synthetic-trade-observation", 10, { type: "trade", baseSize: 10n ** 80n + 1n, quoteSize: 0n },
    { commitment: "finalized" });
  const quarantined = { ...fixture("synthetic-invalid-observation", 11, { type: "stage", stage: "published" }),
    payload: { synthetic: true, value: undefined, supplied: 9007199254740993n } };
  const records: PipelineRecord[] = [
    { sourceId, event: trade, status: "decoded" },
    { sourceId, event: { ...trade, commitment: "confirmed" }, status: "decoded" },
    { sourceId, event: quarantined, status: "quarantined", reason: "invalid-fixture-payload" },
  ];
  const initial: PipelineState = {
    version: 1,
    programs: [...createProgramRegistry().values()],
    windows: [{ sourceId, from: 10, to: 12, scope: "synthetic-fixture-snapshot" }],
    records,
    checkpoints: [],
  };
  // This mirrors the persisted pre-checkpoint state, which is legal on restart.
  const expected = structuredClone(initial);
  store.save(initial);
  assert.deepEqual(store.load(), expected);
  Reflect.set(trade.payload, "baseSize", 1n);
  Reflect.set(store.load().records[0].event, "programId", "synthetic-mutated");
  assert.deepEqual(store.load(), expected);
  store = adapter.reopen?.() ?? store;
  assert.deepEqual(store.load(), expected);

  const checkpoint = { sourceId, chain: trade.chain, programId: PUMP, lastFinalizedSlot: 10 };
  // A failed replacement must not erase the valid snapshot.
  assert.throws(() => store.save({ ...expected, checkpoints: [{ ...checkpoint, lastFinalizedSlot: 12 }] }),
    /Checkpoint lacks durable finalized event/);
  assert.throws(() => store.save({ ...expected, records: [...expected.records, expected.records[0]] }),
    /Duplicate or unexamined pipeline record/);
  assert.deepEqual(store.load(), expected);

  const checkpointed: PipelineState = { ...expected, checkpoints: [checkpoint] };
  store.save(checkpointed);
  store = adapter.reopen?.() ?? store;
  assert.deepEqual(store.load(), checkpointed);
  store.save(checkpointed);
  assert.deepEqual(store.load(), checkpointed);
  // save() is replacement, not an append-only record API. A valid stale
  // checkpoint (or absent checkpoint) must be preserved without stronger
  // production monotonicity guarantees invented for this port.
  store.save(expected);
  store = adapter.reopen?.() ?? store;
  assert.deepEqual(store.load(), expected);
}
