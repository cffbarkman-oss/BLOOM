import type { Intent, RecordedTrade, Window } from "../../src/measurement.js";

// V8 with one additional sell and a displaced buy at the exclusive end.
export const window: Window = {
  projectId: "fixture-project", chain: "synthetic", mint: "fixture-T", decimals: 0n,
  pool: "fixture-market", programId: "fixture-venue", phase: "direct", startSlot: 100n,
  endSlot: 110n, complete: true, topK: 2n,
};
function trade(slot: number, authority: string, units: bigint, side: "buy" | "sell" = "buy", transactionIndex = 0): RecordedTrade {
  return {
    phase: window.phase, evidenceStatus: "reconciled",
    projection: { synthetic: true, projectId: window.projectId, chain: window.chain, mint: window.mint,
      pool: window.pool, programId: window.programId, signature: "fixture-event-" + slot + "-" + transactionIndex,
      slot, index: 0, transactionIndex, commitment: "finalized",
      payload: { type: "trade", baseSize: units, quoteSize: units, side } },
    receipt: { authority, mint: window.mint, spendableUnits: side === "buy" ? units : 0n },
  };
}
export const trades = [trade(100, "A", 2n), trade(101, "A", 3n), trade(108, "B", 3n),
  trade(109, "C", 2n), trade(110, "D", 4n), trade(108, "A", 1n, "sell", 1)];

const earlyPlan = {
  synthetic: true, slot: 100n, publicFromSlot: 101n, nativeAdmission: false, observedLane: "rpc",
  scheduledFee: { mint: "fixture-Q", decimals: 0n, units: 3n },
  feeCeiling: { mint: "fixture-Q", decimals: 0n, units: 2n },
} as const;
const publicPlan = {
  ...earlyPlan, slot: 101n, nativeAdmission: true, observedLane: "exclusive-relay", scheduledFee: earlyPlan.feeCeiling,
} as const;
const partial = { outcome: "partial", submitted: true } as const;

export const intents: readonly Intent[] = [
  { id: "early", plan: earlyPlan, eligible: true, submitted: true, outcome: "full", attempts: 1n,
    paired: {
      "scheduled-opening": { outcome: "held", submitted: false },
      "native-fee-decay": { outcome: "nonexecution", submitted: false },
      "restricted-admission": { outcome: "denied", submitted: false },
      "exclusive-relay": { outcome: "unresolved", submitted: null },
    } },
  { id: "public", plan: publicPlan, eligible: true, submitted: true, outcome: "partial", attempts: 2n,
    paired: { "scheduled-opening": partial, "native-fee-decay": partial, "restricted-admission": partial, "exclusive-relay": partial } },
  { id: "failed", eligible: true, submitted: true, outcome: "failed", attempts: 1n, paired: {} },
  { id: "held", eligible: null, submitted: false, outcome: "held", attempts: 0n, paired: {} },
  { id: "denied", eligible: false, submitted: false, outcome: "denied", attempts: 0n, paired: {} },
];
