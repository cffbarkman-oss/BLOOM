/**
 * Lag and throughput for an event stream.
 *
 * A market-data feed is judged by two numbers a provider will not publish: how many events per second it
 * delivers, and how old each event already was when it arrived. This computes both from arrival samples,
 * with the definition written down because "lag" otherwise means three different things.
 *
 * lag = receivedAt - eventTime. Negative lag means the two clocks disagree or the event was stamped ahead
 * of the wall clock; those samples are counted separately rather than folded into a percentile.
 */

export interface ArrivalSample {
  /** Timestamp carried by the event itself, ms. */
  eventTimeMs: number;
  /** Local receive time, ms. */
  receivedAtMs: number;
}

export interface StreamBenchmark {
  count: number;
  durationMs: number;
  eventsPerSecond: number;
  /** Median lag, ms. Null means no sample with non-negative lag: nothing was measured. A real 0 stays 0. */
  lagP50Ms: number | null;
  /** 95th percentile lag, ms. Null means no sample with non-negative lag. */
  lagP95Ms: number | null;
  /** Largest lag, ms. Null means no sample with non-negative lag. */
  lagMaxMs: number | null;
  /** Samples whose lag was negative. */
  clockSkewCount: number;
  /** Largest gap between consecutive receipts, ms. */
  maxGapMs: number;
}

/** Nearest-rank percentile of an ascending list, or null when the list is empty. */
function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] as number;
}

/**
 * Checks every sample before any metric is computed and returns a copy of the checked values.
 * Without this, a NaN timestamp flows through silently: NaN fails both `lag < 0` and `lag >= 0`, so it
 * drops out of every count, or the duration becomes NaN. A hole in a sparse array would crash the sort.
 * Each element and timestamp is read once. A getter or proxy therefore cannot pass the check with one
 * value and feed the metrics another.
 */
function checkedSamples(samples: unknown): ArrivalSample[] {
  if (!Array.isArray(samples)) throw new TypeError("samples must be an array of arrival samples");
  const length = samples.length;
  if (length === 0) throw new Error("a benchmark needs at least one sample");
  const checked: ArrivalSample[] = [];
  for (let position = 0; position < length; position += 1) {
    if (!(position in samples)) throw new TypeError("sample " + position + " is missing (sparse array)");
    const sample: unknown = samples[position];
    if (typeof sample !== "object" || sample === null) throw new TypeError("sample " + position + " must be an object");
    const { eventTimeMs, receivedAtMs } = sample as Record<string, unknown>;
    if (typeof eventTimeMs !== "number" || !Number.isFinite(eventTimeMs)) {
      throw new RangeError("sample " + position + ": eventTimeMs must be a finite number");
    }
    if (typeof receivedAtMs !== "number" || !Number.isFinite(receivedAtMs)) {
      throw new RangeError("sample " + position + ": receivedAtMs must be a finite number");
    }
    checked.push({ eventTimeMs, receivedAtMs });
  }
  return checked;
}

/**
 * Summarises arrival samples. Throws TypeError when `samples` is not an array, is sparse or holds a
 * non-object, Error when it is empty, and RangeError when a timestamp is not a finite number. The
 * caller's array and its samples are never modified. When every sample is skewed, the three lag figures
 * are null, so a broken clock cannot read as a feed with no delay.
 */
export function summarizeStream(samples: ArrivalSample[]): StreamBenchmark {
  const ordered = checkedSamples(samples).sort((a, b) => a.receivedAtMs - b.receivedAtMs);
  const first = ordered[0]!.receivedAtMs;
  const last = ordered[ordered.length - 1]!.receivedAtMs;
  const durationMs = last - first;
  const lags = ordered.map((sample) => sample.receivedAtMs - sample.eventTimeMs);
  const clockSkewCount = lags.filter((lag) => lag < 0).length;
  const nonNegative = lags.filter((lag) => lag >= 0).sort((a, b) => a - b);
  let maxGapMs = 0;
  for (let index = 1; index < ordered.length; index += 1) {
    maxGapMs = Math.max(maxGapMs, (ordered[index]!.receivedAtMs) - (ordered[index - 1]!.receivedAtMs));
  }
  return {
    count: ordered.length,
    durationMs,
    eventsPerSecond: durationMs === 0 ? 0 : ((ordered.length - 1) / durationMs) * 1_000,
    lagP50Ms: percentile(nonNegative, 50),
    lagP95Ms: percentile(nonNegative, 95),
    lagMaxMs: nonNegative.length === 0 ? null : (nonNegative[nonNegative.length - 1] as number),
    clockSkewCount,
    maxGapMs,
  };
}

export class ThroughputMeter {
  private readonly samples: ArrivalSample[] = [];

  record(eventTimeMs: number, receivedAtMs: number): void {
    if (!Number.isFinite(eventTimeMs) || !Number.isFinite(receivedAtMs)) throw new Error("timestamps must be finite");
    this.samples.push({ eventTimeMs, receivedAtMs });
  }

  get size(): number {
    return this.samples.length;
  }

  summary(): StreamBenchmark {
    return summarizeStream(this.samples);
  }
}
