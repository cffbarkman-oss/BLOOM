/**
 * Health diagnostics over the outcomes of one failover reader: a health word for the reads, one row
 * per configured endpoint, a deterministic endpoint ranking, failure kinds and answer latency.
 *
 * Pure and synchronous: no network, no file system, no clock and no environment. Timings are whole
 * milliseconds the caller measured on its own clock. This module reads no clock.
 *
 * Every count comes from `summarizeFailoverObservations` and covers only records that kept the
 * redaction contract. A host in the result is a bare host, never a URL, path or query string. A
 * record that broke the contract is not counted and makes the health `unverified`.
 *
 * Missing evidence never reads as healthy. No reads is `no data`. An observed read without a clean
 * answer record is `unverified`. An endpoint without a clean record is `unobserved` with a null error
 * rate. Latency without a timed answer is null, never zero.
 */

import type { FailoverFailureKind, FailoverRead } from "./failover.js";
import { summarizeFailoverObservations, type FailoverEndpointSummary, type FailoverSummary } from "./failover-summary.js";

/**
 * - `healthy`: answered and never failed.
 * - `degraded`: answered and failed.
 * - `failing`: failed and never answered.
 * - `unobserved`: no clean record, so nothing is known either way.
 */
export type RpcEndpointHealth = "healthy" | "degraded" | "failing" | "unobserved";

/**
 * Health of the summarized reads, decided in this order:
 * - `no data`: there are no reads.
 * - `outage`: every read was unavailable. The summary checks read statuses, so a broken record
 *   never hides an outage.
 * - `unverified`: a record broke the redaction contract, or an observed read has no answer record;
 *   counts may be incomplete.
 * - `degraded`: a read was not observed, or some endpoint failed.
 * - `healthy`: every read was observed and no endpoint failed.
 */
export type RpcFailoverHealth = "no data" | "healthy" | "degraded" | "outage" | "unverified";

/** One configured endpoint position. Counts are the summary's clean records. */
export interface RpcEndpointDiagnostics {
  /** Position of the endpoint in the configured list. */
  endpoint: number;
  /** Bare host from the clean records; null when unobserved or when its records disagree. */
  host: string | null;
  health: RpcEndpointHealth;
  attempts: number;
  answers: number;
  failures: number;
  /**
   * `failures / attempts` in basis points, rounded up. It is 0 only with no failure and 10000
   * only with no answer. Any other rate stays from 1 to 9999. Null when unobserved.
   */
  errorRateBps: number | null;
}

/** Clean failures of one kind across every endpoint. */
export interface RpcFailureCount {
  kind: FailoverFailureKind;
  count: number;
}

/**
 * Time to an accepted answer, over the observed reads that carry a timing. Percentiles use the
 * nearest rank `ceil(p * count / 100)` of the sorted timings, so each value is a measured one.
 * The caller times whole reads, so a flagged record never removes a timing.
 */
export interface RpcAnswerLatency {
  count: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

export interface RpcFailoverDiagnosticsOptions {
  /** The number of endpoints the reader was configured with, from 1 to 1024. */
  endpointCount: number;
  /**
   * Caller-measured whole milliseconds per read, in the order of `reads`. Null marks a read that was
   * not timed. Only observed reads count toward latency: an unavailable read has no answer time.
   */
  elapsedMs?: readonly (number | null)[];
}

export interface RpcFailoverDiagnostics {
  health: RpcFailoverHealth;
  /** Observed reads that carry a clean failure record: failover recovered them. */
  recovered: number;
  /** One row per configured endpoint position, in configured order. */
  endpoints: RpcEndpointDiagnostics[];
  /**
   * Endpoint positions, best first. Sorted by health (`healthy`, `degraded`, `unobserved`, `failing`),
   * then by the exact error rate, more answers and the configured position. A total order, so equal
   * input always gives the same ranking. An unobserved endpoint has no evidence either way, so it
   * ranks below every endpoint that answered and above every endpoint that only failed.
   */
  ranking: number[];
  /** Clean failure kinds that occurred, most frequent first, then in the summary's kind order. */
  errors: RpcFailureCount[];
  /** Null when no observed read carries a timing. */
  latency: RpcAnswerLatency | null;
  /** The summary every count above comes from: hedges, newest slots and flagged record positions. */
  summary: FailoverSummary;
}

const MAX_ENDPOINTS = 1024;
const FULL_BPS = 10_000;

const HEALTH_ORDER: Record<RpcEndpointHealth, number> = { healthy: 0, degraded: 1, unobserved: 2, failing: 3 };

const isWhole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Sign of `a/b - c/d` for whole numbers with `b, d > 0`. Whole parts are compared first, then the
 * remainders, inverted, as in a continued fraction. Cross-multiplying could pass 2^53 and round;
 * this stays exact for every safe integer, since `Math.floor` of a safe quotient is exact.
 */
function compareFractions(a: number, b: number, c: number, d: number): number {
  let sign = 1;
  for (;;) {
    const leftWhole = Math.floor(a / b);
    const rightWhole = Math.floor(c / d);
    if (leftWhole !== rightWhole) return leftWhole < rightWhole ? -sign : sign;
    const leftRest = a - leftWhole * b;
    const rightRest = c - rightWhole * d;
    if (leftRest === 0 || rightRest === 0) return leftRest === rightRest ? 0 : leftRest === 0 ? -sign : sign;
    // leftRest/b < rightRest/d exactly when b/leftRest > d/rightRest: compare the inverses, sign flipped.
    [a, b, c, d] = [b, leftRest, d, rightRest];
    sign = -sign;
  }
}

/** Rounded up, so any failure gives at least 1; kept below 10000 while some attempt answered. */
function errorRateBps(failures: number, attempts: number): number {
  if (failures === 0) return 0;
  if (failures === attempts) return FULL_BPS;
  const scaled = failures * FULL_BPS;
  const whole = Math.floor(scaled / attempts);
  const ceiling = scaled - whole * attempts === 0 ? whole : whole + 1;
  return Math.min(ceiling, FULL_BPS - 1);
}

function endpointHealth(answers: number, failures: number): RpcEndpointHealth {
  if (answers > 0) return failures > 0 ? "degraded" : "healthy";
  return failures > 0 ? "failing" : "unobserved";
}

function compareEndpoints(left: RpcEndpointDiagnostics, right: RpcEndpointDiagnostics): number {
  const byHealth = HEALTH_ORDER[left.health] - HEALTH_ORDER[right.health];
  if (byHealth !== 0) return byHealth;
  if (left.attempts > 0 && right.attempts > 0) {
    const byRate = compareFractions(left.failures, left.attempts, right.failures, right.attempts);
    if (byRate !== 0) return byRate;
  }
  return right.answers - left.answers || left.endpoint - right.endpoint;
}

/** Nearest-rank percentile p, a whole number from 1 to 100, of ascending timings. */
function nearestRank(sorted: readonly number[], p: number): number {
  const rank = Math.floor((p * sorted.length + 99) / 100);
  return sorted[rank - 1]!;
}

/** Checks the options before any work. Messages name at most a position, never a value. */
function checkOptions(options: unknown, readCount: number): { endpointCount: number; elapsedMs: readonly (number | null)[] | null } {
  if (!isPlainObject(options)) throw new TypeError("options must be an object");
  const { endpointCount, elapsedMs } = options;
  if (!isWhole(endpointCount) || endpointCount < 1 || endpointCount > MAX_ENDPOINTS) {
    throw new RangeError("endpointCount must be a whole number from 1 to " + MAX_ENDPOINTS);
  }
  if (elapsedMs === undefined) return { endpointCount, elapsedMs: null };
  if (!Array.isArray(elapsedMs)) throw new TypeError("elapsedMs must be an array");
  if (elapsedMs.length !== readCount) throw new RangeError("elapsedMs must hold one entry per read");
  const timings: Array<number | null> = [];
  for (let at = 0; at < readCount; at += 1) {
    const value: unknown = elapsedMs[at];
    if (value !== null && !isWhole(value)) throw new RangeError("elapsedMs " + at + " must be null or whole milliseconds");
    timings.push(value);
  }
  return { endpointCount, elapsedMs: timings };
}

/**
 * Build health diagnostics from failover read outcomes, normally every read one reader returned.
 *
 * Fails closed, before any result exists: a `TypeError` when `options` is not an object or a
 * supplied `elapsedMs` is not an array, and a `RangeError` for an `endpointCount` that is not a
 * whole number from 1 to 1024, an `elapsedMs` of another length than `reads`, a timing that is
 * neither null nor whole milliseconds, or a clean record at a position not below `endpointCount`.
 * Reads that are not failover outcomes throw the summary's `TypeError`. No message repeats a value.
 */
export function buildRpcFailoverDiagnostics(reads: readonly FailoverRead[], options: RpcFailoverDiagnosticsOptions): RpcFailoverDiagnostics {
  const summary = summarizeFailoverObservations(reads);
  const { endpointCount, elapsedMs } = checkOptions(options, summary.reads);

  const counted = Object.create(null) as Record<string, FailoverEndpointSummary>;
  for (const row of summary.endpoints) {
    if (row.endpoint >= endpointCount) {
      throw new RangeError("endpoint position " + row.endpoint + " is not below endpointCount");
    }
    counted[String(row.endpoint)] = row;
  }
  const endpoints: RpcEndpointDiagnostics[] = [];
  for (let endpoint = 0; endpoint < endpointCount; endpoint += 1) {
    const row = counted[String(endpoint)];
    const attempts = row?.attempts ?? 0;
    const answers = row?.answers ?? 0;
    const failures = row?.failures ?? 0;
    endpoints.push({
      endpoint,
      host: row?.host ?? null,
      health: endpointHealth(answers, failures),
      attempts,
      answers,
      failures,
      errorRateBps: attempts === 0 ? null : errorRateBps(failures, attempts),
    });
  }
  const ranking = [...endpoints].sort(compareEndpoints).map(({ endpoint }) => endpoint);

  const kinds = Object.keys(summary.failureKinds) as FailoverFailureKind[];
  const errors = kinds
    .map((kind) => ({ kind, count: summary.failureKinds[kind] }))
    .filter(({ count }) => count > 0)
    .sort((left, right) => right.count - left.count);
  const failed = errors.reduce((total, { count }) => total + count, 0);

  let recovered = 0;
  let unanswered = 0;
  const answerTimes: number[] = [];
  for (let at = 0; at < summary.reads; at += 1) {
    // One read through the same contract check, so a flagged record is no evidence here either.
    const single = summarizeFailoverObservations([reads[at]!]);
    if (single.observed === 0) continue;
    if (single.endpoints.some((row) => row.failures > 0)) recovered += 1;
    if (!single.endpoints.some((row) => row.answers > 0)) unanswered += 1;
    const elapsed = elapsedMs?.[at] ?? null;
    if (elapsed !== null) answerTimes.push(elapsed);
  }
  answerTimes.sort((left, right) => left - right);
  const latency = answerTimes.length === 0 ? null : {
    count: answerTimes.length,
    minMs: answerTimes[0]!,
    p50Ms: nearestRank(answerTimes, 50),
    p95Ms: nearestRank(answerTimes, 95),
    maxMs: answerTimes[answerTimes.length - 1]!,
  };

  let health: RpcFailoverHealth;
  if (summary.reads === 0) health = "no data";
  else if (summary.unavailable === summary.reads) health = "outage";
  else if (!summary.redactionClean || unanswered > 0) health = "unverified";
  else if (summary.observed < summary.reads || failed > 0) health = "degraded";
  else health = "healthy";

  return { health, recovered, endpoints, ranking, errors, latency, summary };
}
