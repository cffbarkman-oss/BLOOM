import { createLogger, observabilityMetrics, type Logger, type ObservabilityMetrics, type PipelineHealth } from "@bark/telemetry";
import type { PipelineCheckpoint, PipelineOptions, PipelineResult } from "./pipeline.js";

/** Observed source tip for the run's sourceId and the named chain. This must be an
 * actual finalized tip observation from the host, NOT the requested fixture window
 * upper bound or the largest slot returned in a batch. No additional I/O is done. */
export interface ObservedPipelineTip {
  readonly chain: string;
  readonly slot: number;
}

export interface PipelineObserverOptions {
  readonly logger?: Logger;
  readonly metrics?: ObservabilityMetrics;
  /** Epoch milliseconds; injected for deterministic tests. */
  readonly now?: () => number;
}

export type PipelineStage = "source" | "decoded" | "quarantined" | "unknown-program" |
  "disabled-program" | "deduplicated" | "persisted" | "checkpointed" | "projected" | "failed";

/** Observability is not a participant in processing or durability acknowledgement. */
export function observePipeline(action: () => unknown): void {
  try { void Promise.resolve(action()).catch(() => undefined); } catch { /* fixed diagnostic boundary */ }
}

function observedLag(checkpoints: readonly PipelineCheckpoint[], sourceId: string, tip: ObservedPipelineTip | undefined): number | null {
  if (tip == null || typeof tip.chain !== "string" || tip.chain.length === 0 ||
      !Number.isSafeInteger(tip.slot) || tip.slot < 0) return null;
  let lag: number | null = null;
  for (const cp of checkpoints) {
    if (cp.sourceId !== sourceId || cp.chain !== tip.chain) continue;
    // A source observation behind a durable checkpoint is contradictory, not zero lag.
    if (cp.lastFinalizedSlot > tip.slot) return null;
    lag = Math.max(lag ?? 0, tip.slot - cp.lastFinalizedSlot);
  }
  return lag;
}

/** In-process observations for a local synthetic pipeline, not proof of complete
 * chain history. An absent run, source tip or timestamp remains unknown; a replay
 * does not invent a new checkpoint time. Hook this observer into server health via
 * its status() method. No private identifiers or diagnostic text leave the pipeline.
 *
 * "ok" describes only the last completed window of one source: every durable record in
 * that window was decoded. It does not say that all stored history decoded. Undecoded
 * records of other windows and sources stay in the read model and its coverage report. */
export class PipelineObserver {
  private readonly logger: Logger;
  private readonly metrics: ObservabilityMetrics;
  private readonly now: () => number;
  private health: PipelineHealth = {state: "unknown", lagSlots: null, lastCheckpointAt: null};

  constructor(options: PipelineObserverOptions = {}) {
    this.logger = options.logger ?? createLogger("projection");
    this.metrics = options.metrics ?? observabilityMetrics;
    this.now = options.now ?? Date.now;
  }

  status(): PipelineHealth { return {...this.health}; }

  started(): void {
    observePipeline(() => this.logger.log("info", "pipeline.start"));
  }

  stage(stage: PipelineStage, count: number, venue?: string): void {
    observePipeline(() => this.metrics.pipeline(stage, count, venue));
    observePipeline(() => this.logger.log(stage === "quarantined" && count > 0 ? "warn" : "info",
      stage === "quarantined" ? "pipeline.quarantine" : "pipeline.stage",
      {stage, count, ...(venue === undefined ? {} : {venue})}));
  }

  checkpointed(advanced: number, checkpointCount: number): void {
    // Record only acknowledged new/advanced checkpoints. Failed saves, no-op
    // replays, and reads after a process restart do not refresh this timestamp.
    if (advanced > 0) {
      this.health = {...this.health, lastCheckpointAt: null};
      observePipeline(() => {
        const at = this.now();
        if (Number.isSafeInteger(at) && at >= 0) this.health = {...this.health, lastCheckpointAt: at};
      });
    }
    observePipeline(() => this.metrics.pipeline("checkpointed", advanced));
    observePipeline(() => this.logger.log("info", "pipeline.checkpoint", {stage: "checkpointed", count: advanced, checkpointCount}));
  }

  completed(result: PipelineResult, options: PipelineOptions): void {
    // Judge every durable record of this run's window, not only the ones it added:
    // running a window again adds nothing, yet its quarantined records are still there.
    this.health = {
      ...this.health,
      state: result.records.some(row => row.status !== "decoded" && row.sourceId === options.sourceId &&
        options.from <= row.event.slot && row.event.slot <= options.to) ? "degraded" : "ok",
      lagSlots: null,
    };
    // The latest explicitly supplied source/chain tip against that source's
    // known checkpoint partitions (maximum observed distance); not whole-chain lag.
    observePipeline(() => {
      this.health.lagSlots = observedLag(result.checkpoints, options.sourceId, options.observedTip);
    });
    observePipeline(() => this.logger.log("info", "pipeline.end"));
  }

  failed(): void {
    this.health = {...this.health, state: "degraded", lagSlots: null};
    observePipeline(() => this.metrics.pipeline("failed", 1));
    observePipeline(() => this.logger.log("error", "pipeline.failure", {stage: "failed", count: 1}));
  }
}
