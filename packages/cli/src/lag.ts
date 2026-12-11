import { detectGaps, detectMetric, parseSeries, summarize, type Gap, type Summary } from "@bark/series";

const NL = String.fromCharCode(10);

/** Refuses to summarise a file that says it holds a different metric. */
export function lagMetricMismatch(text: string): string | null {
  const scan = detectMetric(text);
  if (scan.metric !== null && scan.metric !== "lag") {
    return "this file is a " + scan.metric + " series, not a lag series";
  }
  if (scan.seen.length > 1) {
    return "this file mixes metrics (" + scan.seen.join(", ") + ")";
  }
  return null;
}

/** One HTTP read of /health. Injected fetch so the read is testable without a server. */
export async function fetchHealth(options: {
  server: string;
  fetchImpl: (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
}): Promise<HealthReading> {
  const response = await options.fetchImpl(options.server + "/health");
  if (!response.ok) {
    throw new Error("health: HTTP " + response.status);
  }
  return parseHealth(await response.json());
}

export interface HealthReading {
  status: string;
  events: number | null;
  indexerRunning: boolean | null;
  /** null means the server has no indexer, or has not completed a batch yet - not "zero lag". */
  lagSeconds: number | null;
  batches: number | null;
}

function isEventCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isLagSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Read /health without inventing values.
 *
 * "No indexer" and "indexer with zero lag" are different states, and the endpoint already
 * distinguishes them with null. Parsing keeps that distinction instead of coercing null to 0.
 */
export function parseHealth(payload: unknown): HealthReading {
  if (typeof payload !== "object" || payload === null) {
    throw new Error("health: expected an object");
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.status !== "string") {
    throw new Error("health: no status field");
  }
  const indexer = record.indexer as Record<string, unknown> | null | undefined;
  const lag = indexer?.lagSeconds;
  const runs = indexer?.runs;
  return {
    status: record.status,
    events: isEventCount(record.events) ? record.events : null,
    indexerRunning: typeof indexer?.running === "boolean" ? (indexer.running as boolean) : null,
    lagSeconds: isLagSeconds(lag) ? lag : null,
    batches: isEventCount(runs) ? runs : null,
  };
}

export interface LagSample {
  at: string;
  lagSeconds: number;
  /** -1 is the legacy unavailable-event-count sentinel, not a count. */
  events: number;
}

/** One JSONL line, flat like every other series Bark records. */
export function lagLine(reading: HealthReading, at: string): string {
  return JSON.stringify({ at, metric: "lag", lagSeconds: isLagSeconds(reading.lagSeconds) ? reading.lagSeconds : -1, events: isEventCount(reading.events) ? reading.events : -1 });
}

export function parseLagSeries(text: string): { samples: LagSample[]; malformed: number } {
  const parsed = parseSeries(text, ["lagSeconds"], ["events"]);
  return {
    malformed: parsed.malformed,
    samples: parsed.samples
      .filter((sample) => sample.values.lagSeconds >= 0)
      .map((sample) => ({
        at: sample.at,
        lagSeconds: sample.values.lagSeconds as number,
        events: isEventCount(sample.values.events) ? sample.values.events : -1,
      })),
  };
}

export function renderLagReport(input: {
  summary: Summary | null;
  gaps: Gap[];
  malformed: number;
  path: string;
  expectedIntervalMs: number;
}): string {
  const lines: string[] = ["lag report " + input.path, ""];
  if (input.summary === null) {
    lines.push("  no usable samples (" + input.malformed + " malformed or null-lag line(s))");
    return lines.join(NL);
  }
  lines.push(
    "  samples   " + input.summary.samples + " over " + input.summary.spanSeconds + "s (expected every " + input.expectedIntervalMs / 1000 + "s)",
    "  median    " + input.summary.median.toFixed(2) + "s",
    "  mean      " + input.summary.mean.toFixed(2) + "s",
    "  range     " + input.summary.min.toFixed(2) + " .. " + input.summary.max.toFixed(2) + "s",
    "  malformed " + input.malformed + " line(s)",
  );
  if (input.gaps.length === 0) {
    lines.push("  gaps      none: no interval exceeded twice the expected sampling period");
  } else {
    lines.push("  gaps      " + input.gaps.length + " (nobody was watching):");
    for (const gap of input.gaps) {
      lines.push("              " + gap.afterAt + " -> " + gap.beforeAt + "  " + gap.gapSeconds + "s");
    }
  }
  return lines.join(NL);
}
