#!/usr/bin/env node
/** One synthetic, credential-free read check; no network unless the CLI is explicitly enabled.
 * Stable public GET routes, literal loopback origins, a bounded response and deadline, no
 * redirected requests, no bodies/URLs/errors in output. This is not production qualification.
 */
import { pathToFileURL } from "node:url";

export const SYNTHETIC_MINT = "synthetic-slo-probe";
export const DEFAULT_BASE_URL = "http://127.0.0.1:8080";
const MAX_BODY_BYTES = 64 * 1024;
const EMPTY_CHUNK_COST = 64;
const DEADLINE_MS = 3_000;
const EXPIRED = Symbol("expired");
const MAX_WALL_MS = 8_640_000_000_000_000; // JavaScript Date range.
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finiteCount = value => Number.isSafeInteger(value) && value >= 0;

function healthOutcome(body) {
  if (!["ok", "degraded", "unknown"].includes(body.status)) return "invalid-body";
  if (body.status !== "ok") return "health-not-ok";
  // HTTP 200 alone is liveness, not observed operational health.
  if (!record(body.components) || !record(body.components.store) ||
      body.components.store.state !== "ok") return "invalid-body";
  return "ok";
}

const routeSpecs = Object.freeze([
  { route: "/health", path: "/health", outcome: healthOutcome },
  { route: "/trades", path: "/trades?mint=" + SYNTHETIC_MINT + "&limit=1",
    outcome: body => body.stale === undefined && Array.isArray(body.items) && body.items.length <= 1 &&
      body.items.every(row => record(row) && row.synthetic === true && row.mint === SYNTHETIC_MINT && row.kind === "trade")
      ? "ok" : "invalid-body" },
  { route: "/tokens/search", path: "/tokens/search?q=" + SYNTHETIC_MINT + "&limit=1",
    outcome: body => body.query === SYNTHETIC_MINT && finiteCount(body.total) &&
      Array.isArray(body.results) && body.results.length <= 1 && body.results.length <= body.total &&
      // The current derived search DTO does not carry synthetic provenance for
      // nonempty results. Missing row provenance is unknown, not synthetic.
      body.results.every(row => record(row) && row.synthetic === true && row.mint === SYNTHETIC_MINT &&
        finiteCount(row.trades) && row.trades > 0 && Number.isFinite(row.lastTradeAt) && row.lastTradeAt >= 0)
      ? "ok" : "invalid-body" },
]);

export const SYNTHETIC_PROBE_ROUTES = Object.freeze(routeSpecs.map(spec => spec.route));
export const SYNTHETIC_METRICS = Object.freeze([
  "bark_synthetic_probe_success", "bark_synthetic_probe_duration_seconds", "bark_synthetic_probe_observed",
  "bark_synthetic_probe_observed_timestamp_seconds",
]);
const OUTCOMES = Object.freeze(["ok", "health-not-ok", "http-error", "invalid-body", "transport-error", "timeout"]);

/** Operational checks in this batch are only for synthetic/localnet services, not a remote
 * live API. Permit a configurable literal loopback origin without DNS, path, query, userinfo,
 * fragments, ambiguous numeric address spelling or implicit redirects.
 * The name localhost is accepted but returned as 127.0.0.1, where Bark servers listen: a
 * resolver or hosts file must not be able to point the probe at another machine.
 */
export function validateBaseUrl(value) {
  const invalid = () => new Error("Synthetic check requires a literal HTTP(S) loopback origin");
  if (typeof value !== "string" || value.trim() !== value ||
      !/^https?:\/\/(?:127\.0\.0\.1|\[::1\]|localhost)(?::[1-9]\d{0,4})?\/?$/.test(value))
    throw invalid();
  try { return new URL(value.replace("//localhost", "//127.0.0.1")).origin; }
  catch { throw invalid(); }
}

/** One time limit for a whole attempt. A transport or body that ignores the abort signal
 * must not hang the check. Callers therefore race every wait against `expired`. Unlike
 * AbortSignal.timeout, this timer keeps the process alive until it fires or is cleared.
 */
function startDeadline() {
  const controller = new AbortController();
  let expire;
  const expired = new Promise(resolve => { expire = resolve; });
  const timer = setTimeout(() => { controller.abort(); expire(EXPIRED); }, DEADLINE_MS);
  return { signal: controller.signal, expired, clear: () => clearTimeout(timer) };
}

function cancel(source) {
  // The caller does not need or decode the discarded response. Do not turn a
  // failed cancellation into output that might contain a raw transport error.
  try { void Promise.resolve(source?.cancel()).catch(() => {}); } catch { /* Nothing to report. */ }
}

async function boundedJson(response, expired) {
  if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json" ||
      response.headers.has("x-bark-history-stale") || !response.body) {
    cancel(response.body);
    return null;
  }
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_BODY_BYTES)) {
    cancel(response.body);
    return null;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let raw = "";
  try {
    for (;;) {
      const next = await Promise.race([expired, reader.read()]);
      if (next === EXPIRED) return null;
      const { done, value } = next;
      if (done) break;
      // Empty chunks count towards the cap too: an endless run of them would starve the timer.
      bytes += value.byteLength || EMPTY_CHUNK_COST;
      if (bytes > MAX_BODY_BYTES) return null;
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    const body = JSON.parse(raw);
    return record(body) ? body : null;
  } catch {
    return null;
  } finally {
    // On an oversize, invalid or expired body, stop consuming immediately.
    cancel(reader);
    reader.releaseLock();
  }
}

function clockReading(now) {
  try { const value = now(); return Number.isFinite(value) && value >= 0 ? value : null; }
  catch { return null; }
}

function wallReading(wallNow) {
  try {
    const value = wallNow();
    return Number.isSafeInteger(value) && value > 0 && value <= MAX_WALL_MS ? value / 1_000 : null;
  } catch { return null; }
}

async function probe(baseUrl, spec, fetchImpl, now, wallNow) {
  const start = clockReading(now);
  const { signal, expired, clear } = startDeadline();
  const requested = new URL(spec.path, baseUrl).href;
  let outcome;
  try {
    const pending = Promise.resolve(fetchImpl(new URL(requested), {
      method: "GET", redirect: "error", credentials: "omit", cache: "no-store", signal,
      headers: { accept: "application/json", "x-bark-synthetic": "true" },
    }));
    const response = await Promise.race([expired, pending]);
    if (response === EXPIRED) {
      // A transport that ignored the abort may still answer: discard it unread.
      void pending.then(late => cancel(late?.body)).catch(() => {});
      outcome = "timeout";
    } else if (response.status !== 200 || response.redirected || (response.url && response.url !== requested)) {
      // Any other final URL means a followed redirect, even without the redirected flag.
      cancel(response.body);
      outcome = "http-error";
    } else {
      const body = await boundedJson(response, expired);
      outcome = body === null ? "invalid-body" : spec.outcome(body);
    }
  } catch {
    outcome = "transport-error";
  } finally {
    clear();
  }
  if (signal.aborted) outcome = "timeout";
  const end = clockReading(now);
  const elapsedSeconds = start !== null && end !== null && end >= start ? (end - start) / 1_000 : null;
  return { synthetic: true, route: spec.route, outcome, elapsedSeconds, observedAtSeconds: wallReading(wallNow) };
}

/** No implicit network transport: the caller supplies an explicitly chosen fetch
 * implementation. Tests always inject an offline transport and deterministic clock.
 * An empty sentinel read establishes only response-contract liveness, never data
 * completeness, freshness, finality or product correctness.
 */
export async function runSyntheticCheck({ baseUrl = DEFAULT_BASE_URL, fetchImpl,
  now = () => performance.now(), wallNow = () => Date.now() } = {}) {
  const origin = validateBaseUrl(baseUrl);
  if (typeof fetchImpl !== "function" || typeof now !== "function" || typeof wallNow !== "function")
    throw new Error("Synthetic check requires a transport and clocks");
  const probes = [];
  for (const spec of routeSpecs) probes.push(await probe(origin, spec, fetchImpl, now, wallNow));
  return { synthetic: true, probes };
}

/** Copy the known fields, reading each one once, or return null. The exposition uses only
 * this copy, so an accessor cannot pass the checks with one value and then print another,
 * such as a response body.
 */
function checkedProbes(report) {
  try {
    const { synthetic, probes: rows } = report;
    if (synthetic !== true || !Array.isArray(rows) || rows.length !== SYNTHETIC_PROBE_ROUTES.length) return null;
    const probes = SYNTHETIC_PROBE_ROUTES.map((_, i) => {
      const { synthetic, route, outcome, elapsedSeconds, observedAtSeconds } = rows[i];
      return { synthetic, route, outcome, elapsedSeconds, observedAtSeconds };
    });
    return probes.every((probe, i) =>
      probe.synthetic === true && probe.route === SYNTHETIC_PROBE_ROUTES[i] && OUTCOMES.includes(probe.outcome) &&
      (probe.elapsedSeconds === null || (Number.isFinite(probe.elapsedSeconds) && probe.elapsedSeconds >= 0)) &&
      (probe.observedAtSeconds === null || (Number.isFinite(probe.observedAtSeconds) &&
        probe.observedAtSeconds > 0 && probe.observedAtSeconds <= MAX_WALL_MS / 1_000))) ? probes : null;
  } catch { return null; } // An accessor's error text may be private.
}

/** One-shot Prometheus text sample; observed failure is 0, absent execution
 * produces no samples at all. Unknown duration never becomes a measured zero.
 * Each family's rows are contiguous, and label values are closed and bounded.
 */
export function syntheticExposition(report) {
  const probes = checkedProbes(report);
  if (probes === null) throw new Error("Invalid synthetic probe report");
  const families = [
    [SYNTHETIC_METRICS[0], "Synthetic public read probe accepted a valid response (1) or failed (0).",
      probe => probe.outcome === "ok" ? 1 : 0],
    [SYNTHETIC_METRICS[1], "Synthetic probe elapsed seconds for an observed attempt.", probe => probe.elapsedSeconds],
    [SYNTHETIC_METRICS[2], "Synthetic read probe was attempted.", () => 1],
    [SYNTHETIC_METRICS[3], "Synthetic probe attempt completion Unix time in seconds; absent if wall clock unavailable.",
      probe => probe.observedAtSeconds],
  ];
  const lines = [];
  for (const [name, help, value] of families) {
    lines.push("# HELP " + name + " " + help, "# TYPE " + name + " gauge");
    for (const probe of probes) {
      const observed = value(probe);
      if (observed !== null) lines.push(name + '{route="' + probe.route + '",synthetic="true"} ' + observed);
    }
  }
  return lines.join("\n") + "\n";
}

async function main() {
  if (process.env.BARK_SYNTHETIC_CHECK !== "1" || process.argv.length !== 2) {
    process.stderr.write("Synthetic check requires BARK_SYNTHETIC_CHECK=1 and no arguments.\n");
    process.exitCode = 2;
    return;
  }
  let report;
  try {
    report = await runSyntheticCheck({
      baseUrl: process.env.BARK_SYNTHETIC_BASE_URL ?? DEFAULT_BASE_URL, fetchImpl: globalThis.fetch,
    });
    process.stdout.write(syntheticExposition(report));
  } catch {
    process.stderr.write("Invalid synthetic check configuration or unavailable check.\n");
    process.exitCode = 2;
    return;
  }
  for (const probe of report.probes) {
    if (probe.outcome !== "ok") {
      process.stderr.write("Synthetic check failed: " + probe.route + " " + probe.outcome + "\n");
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
