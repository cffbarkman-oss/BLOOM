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

const parseTime = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : Number.NaN);

/**
 * Parse JSONL into samples.
 *
 * Each line must carry an ISO timestamp under `at` and every key in `fields` must be a finite
 * number. Order is not trusted: the result is sorted by time, because a concatenated file is not
 * necessarily an ordered one.
 */
export function parseSeries(text: string, fields: string[]): ParsedSeries {
  const samples: Sample[] = [];
  let malformed = 0;
  for (const line of text.split(String.fromCharCode(10))) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const record = JSON.parse(trimmed) as Record<string, unknown>;
      const at = record["at"];
      if (!Number.isFinite(parseTime(at))) {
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
      samples.push({ at: at as string, values });
    } catch {
      malformed += 1;
    }
  }
  samples.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { samples, malformed };
}

export interface Summary {
  samples: number;
  mean: number;
  min: number;
  max: number;
  median: number;
  spanSeconds: number;
}

const round = (value: number, digits = 1): number => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

/** Median and range, because a mean cannot show whether anything moved. */
export function summarize(samples: Sample[], field: string): Summary | null {
  if (samples.length === 0) return null;
  const values = samples.map((sample) => sample.values[field] ?? Number.NaN).filter((value) => Number.isFinite(value));
  if (values.length === 0) return null;
  values.sort((a, b) => a - b);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 === 0
    ? ((values[mid - 1] as number) + (values[mid] as number)) / 2
    : (values[mid] as number);
  const first = Date.parse(samples[0]?.at ?? "");
  const last = Date.parse(samples[samples.length - 1]?.at ?? "");
  return {
    samples: values.length,
    mean: round(mean),
    min: round(values[0] as number),
    max: round(values[values.length - 1] as number),
    median: round(median),
    spanSeconds: Number.isFinite(first) && Number.isFinite(last) ? Math.round((last - first) / 1000) : 0,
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
 * those periods is worse than one that lists them.
 */
export function detectGaps(samples: Sample[], expectedIntervalMs: number): Gap[] {
  const gaps: Gap[] = [];
  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1] as Sample;
    const current = samples[index] as Sample;
    const deltaMs = Date.parse(current.at) - Date.parse(previous.at);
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
  /** Reads that threw. Not samples: a failed read is a gap in coverage, not a zero. */
  failures: number;
  /** Reads that returned null, meaning the metric was not available (no indexer, no batch yet). */
  unmeasured: number;
}

export interface SampleOptions {
  intervalMs: number;
  durationMs: number;
  /** Returns the metric, or null when it cannot be measured. Throwing counts as a failure. */
  read: (at: Date) => Promise<number | null>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onPoint?: (point: SampledPoint) => void;
}

/**
 * Sample a metric for a bounded duration.
 *
 * The loop is shared because the interesting behaviour is not the timing - it is what happens when
 * a read fails or a metric is unavailable. Both must be counted separately and neither may become
 * a zero, or a series quietly reports health it never observed.
 */
export async function sampleFor(options: SampleOptions): Promise<SampleRun> {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const points: SampledPoint[] = [];
  let failures = 0;
  let unmeasured = 0;
  const started = now();

  for (;;) {
    const at = new Date(now());
    try {
      const value = await options.read(at);
      if (value === null) {
        unmeasured += 1;
      } else {
        const point = { at: at.toISOString(), value };
        points.push(point);
        options.onPoint?.(point);
      }
    } catch {
      failures += 1;
    }
    const elapsed = now() - started;
    if (elapsed + options.intervalMs > options.durationMs) break;
    await sleep(options.intervalMs);
  }
  return { points, failures, unmeasured };
}

