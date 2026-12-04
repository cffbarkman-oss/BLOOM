import assert from "node:assert/strict";
import type { EventEnvelope } from "@bark/stream";
import {
  createProgramRegistry, FilePipelineStore, runPipeline, type EventSource, type PipelineStore,
} from "../../src/index.js";
import { PUMP_SWAP, fixture, key, pumpCurve } from "./replay.synthetic.js";

const sourceId = "synthetic-crash-boundaries";
const finalized = { commitment: "finalized" as const };
const first = fixture("boundary-prefix", 10, pumpCurve(), finalized);
const later = fixture("boundary-distant", 20, { type: "trade", baseSize: 9_007_199_254_740_993n, quoteSize: 17n }, finalized);
export const bridge = {
  "synthetic": true,
  events: [
    fixture("boundary-late-trade", 11, { type: "trade", baseSize: 9_007_199_254_740_994n, quoteSize: 21n }, finalized),
    fixture("boundary-bad-account", 12, { type: "account", accountKind: "curve", address: "synthetic-curve", dataHex: "00" }, { ...finalized, projectId: "quarantine-only" }),
    { ...fixture("boundary-bad-payload", 12, { type: "stage", stage: "published" }, { ...finalized, projectId: "quarantine-only" }), payload: null },
    fixture("boundary-bad-trade", 12, { type: "pump-trade", dataHex: "00" }, { ...finalized, projectId: "quarantine-only" }),
    fixture("boundary-bad-holders", 12, { type: "holders", snapshotReference: "synthetic-invalid-holders", accounts: [{ address: key(56), amount: "not-base-units" }] }, { ...finalized, projectId: "quarantine-only" }),
    fixture("boundary-other-chain", 13, { type: "stage", stage: "published" }, { ...finalized, chain: "solana-devnet", projectId: "other-chain", mint: key(54) }),
    fixture("boundary-other-program", 13, { type: "trade", baseSize: 7n, quoteSize: 9n }, { ...finalized, source: "pumpswap", programId: PUMP_SWAP, projectId: "other-program", mint: key(55) }),
    fixture("boundary-confirmed", 13, { type: "stage", stage: "published" }, { commitment: "confirmed" }),
  ],
} as const;

const input = (events: readonly EventEnvelope[]): EventSource<EventEnvelope, true> => ({ synthetic: true, read: () => structuredClone(events) });
export function durablePrefix(dir: string) {
  return runPipeline(input([first]), new FilePipelineStore(dir), createProgramRegistry(), { sourceId, from: 10, to: 10 });
}
export function laterWindow(dir: string) {
  return runPipeline(input([later]), new FilePipelineStore(dir), createProgramRegistry(), { sourceId, from: 14, to: 20 });
}
function applyBridge(store: PipelineStore) {
  const events = [...bridge.events].reverse();
  return runPipeline(input([...events, ...events]), store, createProgramRegistry(), { sourceId, from: 11, to: 13 });
}
export const replayBridge = (dir: string) => applyBridge(new FilePipelineStore(dir));
export const boundaryPoints = ["before-record-save", "after-record-save", "before-checkpoint-save", "after-checkpoint-save", "before-result-read"] as const;
export type CrashPoint = typeof boundaryPoints[number];
export const crashExitCode = 79;

/** Called only in a fresh test subprocess. Terminate without returning to pipeline
 * code, immediately before/after durable store calls or before reading the result. */
export function crashDuringBridge(dir: string, point: CrashPoint): never {
  assert.ok(boundaryPoints.includes(point));
  globalThis.fetch = () => { throw new Error("Synthetic recovery must remain offline"); };
  const disk = new FilePipelineStore(dir);
  let reads = 0, saves = 0;
  const stop = (at: CrashPoint) => { if (at === point) process.exit(crashExitCode); };
  applyBridge({
    load() {
      if (++reads === 2) stop("before-result-read");
      return disk.load();
    },
    save(state) {
      const firstSave = ++saves === 1;
      stop(firstSave ? "before-record-save" : "before-checkpoint-save");
      disk.save(state);
      stop(firstSave ? "after-record-save" : "after-checkpoint-save");
    },
  });
  throw new Error("Requested checkpoint interruption was not reached");
}
