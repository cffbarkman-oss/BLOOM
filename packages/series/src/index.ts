/**
 * @bark/series - sampled metrics, and the honesty rules that go with them.
 *
 * The first consumer was the venue-vs-chain spread, but nothing here knows what a basis point is.
 * It parses lines that carry a timestamp and numbers, summarises the numbers, and reports the gaps
 * between timestamps. A spread, a latency measurement and an indexer lag series all fit.
 */

export interface Sample {
  at: string;
  values: Record<string, number>;
}

export interface ParsedSeries {
  samples: Sample[];
  /** Lines that could not be read as a sample. Counted, because skipping them silently is a lie. */
  malformed: number;
}

/** A zone-free legacy timestamp must be corrected at its source, not interpreted in local time. */
function parseTime(value: unknown): number {
  if (typeof value !== "string") return Number.NaN;
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (match === null || match[0] !== value) return Number.NaN;
  const date = new Date(match[1] + "T00:00:00Z");
  // Date.parse can normalize an impossible calendar day instead of rejecting it.
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== match[1]) return Number.NaN;
  return Date.parse(value);
}

/** NaN fails every comparison, so unusable timing is refused here instead of acting like a limit. */
function requirePositiveMs(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(name + " must be a finite number of milliseconds greater than zero");
  }
}

/**
 * Parse JSONL into samples.
 *
 * Each line must carry an ISO timestamp with an explicit zone under `at` and every key in
 * `fields` must be a finite number. Optional finite fields are kept when available, never
 * invented. Order is not trusted: the result is sorted by time, because a concatenated file
 * is not necessarily an ordered one. Samples at the same instant keep their file order.
 */
export function parseSeries(text: string, fields: string[]): ParsedSeries;
export function parseSeries(text: string, fields: string[], optionalFields: string[]): ParsedSeries;
export function parseSeries(text: string, fields: string[], optionalFields: string[] = []): ParsedSeries {
  const samples: Sample[] = [];
  // Epoch ms of samples[i]: each timestamp is parsed once, never again while sorting.
  const times: number[] = [];
  let ordered = true;
  let malformed = 0;
  for (const line of text.split(String.fromCharCode(10))) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const record = JSON.parse(trimmed) as Record<string, unknown>;
      const at = record["at"];
      const time = parseTime(at);
      if (!Number.isFinite(time)) {
        malformed += 1;
        continue;
      }
      const values: Record<string, number> = {};
      let usable = true;
      for (const field of fields) {
        const value = record[field];
        if (typeof value !== "number" || !Number.isFinite(value)) {
          usable = false;
          break;
        }
        values[field] = value;
      }
      if (!usable) {
        malformed += 1;
        continue;
      }
      for (const field of optionalFields) {
        const value = record[field];
        if (typeof value === "number" && Number.isFinite(value)) values[field] = value;
      }
      if (times.length > 0 && time < times[times.length - 1]!) ordered = false;
      samples.push({ at: at as string, values });
      times.push(time);
    } catch {
      malformed += 1;
    }
  }
  if (ordered) return { samples, malformed };
  const order = times.map((_, index) => index).sort((a, b) => times[a]! - times[b]!);
  return { samples: order.map((index) => samples[index]!), malformed };
}

export interface Summary {
  samples: number;
  mean: number;
  min: number;
  max: number;
  median: number;
  /** Earliest to latest measured sample. Samples without a finite value do not extend it. */
  spanSeconds: number;
}

const round = (value: number): number => {
  // Integers need no decimal rounding; at this magnitude a double has no finer tenth
  // precision. Multiplying either by ten can lose precision or overflow.
  if (Number.isInteger(value) || Math.abs(value) >= 2 ** 49) return value;
  return Math.round(value * 10) / 10;
};

function finiteMean(values: number[]): number {
  const sum = values.reduce((total, value) => total + value, 0);
  if (Number.isFinite(sum)) return sum / values.length;
  // If the sum overflows, accumulate in units of the largest magnitude instead.
  // The scaled total cannot overflow and the mean stays inside the observed range.
  const scale = Math.max(Math.abs(values[0]!), Math.abs(values[values.length - 1]!));
  const normalized = values.reduce((total, value) => total + value / scale, 0) / values.length;
  return Math.max(-1, Math.min(1, normalized)) * scale;
}

function midpoint(a: number, b: number): number {
  const sum = a + b;
  return Number.isFinite(sum) ? sum / 2 : a / 2 + b / 2;
}

/**
 * Median and range, because a mean cannot show whether anything moved.
 *
 * Input order does not matter. Null when nothing was measured, or when any timestamp is invalid.
 */
export function summarize(samples: Sample[], field: string): Summary | null {
  const values: number[] = [];
  let earliest = Number.POSITIVE_INFINITY;
  let latest = Number.NEGATIVE_INFINITY;
  for (const sample of samples) {
    const time = parseTime(sample.at);
    if (!Number.isFinite(time)) return null;
    const value = sample.values[field] ?? Number.NaN;
    if (!Number.isFinite(value)) continue;
    values.push(value);
    earliest = Math.min(earliest, time);
    latest = Math.max(latest, time);
  }
  if (values.length === 0) return null;
  values.sort((a, b) => a - b);
  const mean = finiteMean(values);
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 === 0
    ? midpoint(values[mid - 1] as number, values[mid] as number)
    : (values[mid] as number);
  return {
    samples: values.length,
    mean: round(mean),
    min: round(values[0] as number),
    max: round(values[values.length - 1] as number),
    median: round(median),
    spanSeconds: Math.round((latest - earliest) / 1000),
  };
}

export interface Gap {
  afterAt: string;
  beforeAt: string;
  gapSeconds: number;
}

/**
 * Samples further apart than twice the expected interval.
 *
 * A gap is not missing data - it is a period when nobody was watching - and a history that hides
 * those periods is worse than one that lists them. An unusable interval throws a RangeError,
 * because an empty list would claim that somebody was watching the whole time.
 */
export function detectGaps(samples: Sample[], expectedIntervalMs: number): Gap[] {
  requirePositiveMs("expectedIntervalMs", expectedIntervalMs);
  const gaps: Gap[] = [];
  const times = samples.map((sample) => parseTime(sample.at));
  if (times.some((time) => !Number.isFinite(time))) {
    throw new RangeError("gap detection requires valid ISO timestamps with an explicit zone");
  }
  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1] as Sample;
    const current = samples[index] as Sample;
    const deltaMs = times[index]! - times[index - 1]!;
    if (deltaMs > expectedIntervalMs * 2) {
      gaps.push({ afterAt: previous.at, beforeAt: current.at, gapSeconds: Math.round(deltaMs / 1000) });
    }
  }
  return gaps;
}

export interface MetricScan {
  /** The metric every line agrees on, or null when the file has none or several. */
  metric: string | null;
  /** Metrics seen, in encounter order, so a note can say what was found. */
  seen: string[];
  /** Lines that carried no metric field at all (older files, hand edits). */
  unlabelled: number;
}

/**
 * Which metric a series file claims to be.
 *
 * A lag file and a spread file have the same shape, so shape is not identity. Reading the label
 * before summarising is what stops the confidently-rendered wrong report.
 */
export function detectMetric(text: string): MetricScan {
  const seen: string[] = [];
  let unlabelled = 0;
  for (const line of text.split(String.fromCharCode(10))) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const record = JSON.parse(trimmed) as Record<string, unknown>;
      const metric = record["metric"];
      if (typeof metric !== "string" || metric.length === 0) {
        unlabelled += 1;
        continue;
      }
      if (!seen.includes(metric)) seen.push(metric);
    } catch {
      // malformed lines are counted elsewhere; this pass only reads labels
    }
  }
  return { metric: seen.length === 1 ? (seen[0] as string) : null, seen, unlabelled };
}


export interface SampledPoint {
  at: string;
  value: number;
}

export interface SampleRun {
  points: SampledPoint[];
  /** Reads or sample sinks that threw. Failed attempts are not acknowledged points or zeros. */
  failures: number;
  /** Reads that gave no finite number: null (no indexer, no batch yet), NaN or an infinity. */
  unmeasured: number;
  /** Completed reads (including failures/unavailable results) that finished after the read-start window. */
  lateReads: number;
}

export interface SampleOptions {
  /** Finite and greater than zero, or the run is rejected with a RangeError before any read. */
  intervalMs: number;
  /** Finite and greater than zero, or the run is rejected with a RangeError before any read. */
  durationMs: number;
  /** Returns the metric, or null when it cannot be measured. Throwing counts as a failure.
   * The reader owns its provider timeout/cancellation. A started read is awaited to completion. */
  read: (at: Date) => Promise<number | null>;
  /** Wall clock for timestamps. Legacy injected clocks also drive elapsed time unless overridden. */
  now?: () => number;
  /** Monotonic clock for the read-start budget; defaults to performance.now(). */
  elapsedNow?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onPoint?: (point: SampledPoint) => void;
}

/**
 * Start metric reads for a bounded duration (inclusive of the exact end). A started read
 * may finish after the budget (counted in lateReads), but no new read starts afterwards.
 *
 * The loop is shared because the interesting behaviour is not the timing - it is what happens when
 * a read fails or a metric is unavailable. Both must be counted separately and neither may become
 * a zero, or a series quietly reports health it never observed. NaN and the infinities are not
 * measurements, so they count as unmeasured and never reach the points or the sink.
 */
export async function sampleFor(options: SampleOptions): Promise<SampleRun> {
  requirePositiveMs("intervalMs", options.intervalMs);
  requirePositiveMs("durationMs", options.durationMs);
  const now = options.now ?? (() => Date.now());
  const elapsedNow = options.elapsedNow ?? options.now ?? (() => performance.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const points: SampledPoint[] = [];
  let failures = 0;
  let unmeasured = 0;
  let lateReads = 0;
  const started = elapsedNow();

  for (let readStart = started; readStart - started <= options.durationMs; readStart = elapsedNow()) {
    const at = new Date(now());
    if (elapsedNow() - started > options.durationMs) break;
    try {
      let value: number | null;
      try {
        value = await options.read(at);
      } finally {
        // Count completion time before running the sink, independently of the read outcome.
        if (elapsedNow() - started > options.durationMs) lateReads += 1;
      }
      if (value === null || !Number.isFinite(value)) {
        unmeasured += 1;
      } else {
        const point = { at: at.toISOString(), value };
        options.onPoint?.(point);
        points.push(point);
      }
    } catch {
      failures += 1;
    }
    const elapsed = elapsedNow() - started;
    if (elapsed + options.intervalMs > options.durationMs) break;
    await sleep(options.intervalMs);
  }
  return { points, failures, unmeasured, lateReads };
}

export {
  resampleCoverageRefusal,
  summarizeResampleCoverage,
  type ObservedRange,
  type ResampleCoverageRefusal,
  type ResampleCoverageRefusalReason,
  type ResampleCoverageSummary,
} from "./coverage-summary.js";

export {
  estimateHyperliquidFunding,
  HYPERLIQUID_FUNDING_MAX_HOURS,
  HyperliquidFundingError,
  hyperliquidFundingPayer,
  readHyperliquidFundingTrends,
  type HyperliquidCurrentFunding,
  type HyperliquidFundingBucket,
  type HyperliquidFundingCost,
  type HyperliquidFundingEstimate,
  type HyperliquidFundingHour,
  type HyperliquidFundingOptions,
  type HyperliquidFundingPosition,
  type HyperliquidFundingProblem,
  type HyperliquidFundingReader,
  type HyperliquidFundingReading,
  type HyperliquidFundingReply,
  type HyperliquidFundingRequest,
  type HyperliquidFundingSpan,
  type HyperliquidFundingTrends,
} from "./hl-funding-trends.js";

export {
  createHyperliquidCandleHistory,
  HYPERLIQUID_CANDLE_INTERVALS,
  HYPERLIQUID_CANDLE_MAX_BARS,
  type HyperliquidCandleConnection,
  type HyperliquidCandleHistory,
  type HyperliquidCandleInterval,
  type HyperliquidCandleOptions,
  type HyperliquidCandleProblem,
  type HyperliquidCandleReader,
  type HyperliquidCandleReading,
  type HyperliquidCandleRequest,
  type HyperliquidCandleSlot,
  type HyperliquidCandleStatus,
  type HyperliquidCandleSubscription,
  type HyperliquidCandleView,
} from "./hl-live-candle-history.js";

export {
  TOKEN_VOLUME_WINDOWS,
  tokenVolumeWindows,
  type TokenVolumeEvidence,
  type TokenVolumeFigures,
  type TokenVolumeInput,
  type TokenVolumeRollback,
  type TokenVolumeStatus,
  type TokenVolumeTrade,
  type TokenVolumeUpdate,
  type TokenVolumeView,
  type TokenVolumeWindow,
  type TokenVolumeWindowName,
} from "./token-volume-windows.js";
