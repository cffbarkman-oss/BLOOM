#!/usr/bin/env node
/** Offline, synthetic-only sequential load against the real @bark/server handlers.
 * No sockets, provider configuration or effect ports. Each full-run size uses a separate
 * process so its resourceUsage high-water mark does not include larger/smaller stores.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { cpus, platform, arch, release, totalmem, tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getHeapStatistics } from "node:v8";

export const BENCH_SIZES = Object.freeze([1_000, 100_000, 1_000_000]);
export const BENCH_SAMPLES = Object.freeze({ 1000: 100, 100000: 100, 1000000: 20 });
export const BENCH_WARMUPS = 3;
/** Wall-clock limit for one full-run size child. The 1M size needs about 270-350 s
 * on an idle-enough host and peaks near 4 GB resident; under CI memory throttling
 * (both Node matrix jobs share one memory.high limit) it ran past the old 600 s and
 * was killed. 900 s keeps headroom while the gates job stays inside its 60 minutes.
 * A timeout is still a failure, never a pass. */
export const BENCH_CHILD_TIMEOUT_MS = 900_000;
const CHILD_MAX_BUFFER = 1024 * 1024;
const FAILURE_STDERR_LINES = 20;
const FAILURE_STDERR_CHARS = 2000;
const MINTS = 100;
const MINT = "synthetic-mint-0";
const TRADER = "synthetic-wallet-0";
const START_SECONDS = 1_700_000_000;
const logger = Object.freeze({ log() {} });

/** Fictional launch+trade distribution, 100 mints, 91 traders. Prices/amounts are
 * recorded constants (no quote, fee, fill or settlement computation). Slot order
 * and time are independent of the wall clock and size; all prefixes are identical.
 * A row index is a nonnegative safe integer whose slot (i + 1) is one too. Any other
 * value would still format, for example -1 as slot 0 and "5" as slot "51".
 */
export function seedEvent(i) {
  if (!Number.isSafeInteger(i) || i < 0 || i >= Number.MAX_SAFE_INTEGER)
    throw new Error("Invalid seed index: expected a nonnegative safe integer");
  const mint = "synthetic-mint-" + i % MINTS;
  const kind = i < MINTS ? "launch" : "trade";
  const signature = "synthetic-event-" + i;
  return {
    synthetic: true, id: signature + ":bark:" + kind + ":0", kind, source: "bark",
    slot: i + 1, transactionIndex: 0, index: 0,
    blockTime: START_SECONDS + Math.floor(i / 10), signature, mint,
    payload: kind === "launch"
      ? { synthetic: true, creator: "synthetic-creator", label: "Synthetic launch" }
      : { synthetic: true, baseSize: "1", quoteSize: "2", price: 2,
          quoteMint: "synthetic-quote", quoteDecimals: 6,
          trader: "synthetic-wallet-" + i % 91, side: i % 2 === 0 ? "buy" : "sell" },
  };
}

/** The journal line of seedEvent(i), byte for byte JSON.stringify(seedEvent(i)), built
 * without an object and a generic serialiser: about 9x faster, which takes about 3 s
 * of setup (outside every timed window) off the 1M size (ci-23). Every variable part
 * is a safe integer (formatted by `+` exactly as JSON formats it) or a fixed ASCII
 * literal with nothing to escape. The synthetic tests pin the equality on every
 * branch, and the 1,000-row journal file against the generic serialiser. It refuses
 * the same indexes as seedEvent. */
export function seedLine(i) {
  if (!Number.isSafeInteger(i) || i < 0 || i >= Number.MAX_SAFE_INTEGER)
    throw new Error("Invalid seed index: expected a nonnegative safe integer");
  const kind = i < MINTS ? "launch" : "trade";
  const signature = "synthetic-event-" + i;
  return '{"synthetic":true,"id":"' + signature + ":bark:" + kind + ':0","kind":"' + kind +
    '","source":"bark","slot":' + (i + 1) + ',"transactionIndex":0,"index":0,"blockTime":' +
    (START_SECONDS + Math.floor(i / 10)) + ',"signature":"' + signature + '","mint":"synthetic-mint-' + i % MINTS +
    '","payload":' + (kind === "launch"
    ? '{"synthetic":true,"creator":"synthetic-creator","label":"Synthetic launch"}}'
    : '{"synthetic":true,"baseSize":"1","quoteSize":"2","price":2,"quoteMint":"synthetic-quote","quoteDecimals":6,' +
      '"trader":"synthetic-wallet-' + i % 91 + '","side":"' + (i % 2 === 0 ? "buy" : "sell") + '"}}');
}

/** Write rows 0..count-1 to a new file; 0 rows is an empty journal. A bad count is
 * refused before the file exists: -1 and NaN used to leave an empty journal, 1.5
 * wrote two rows, and Infinity never stopped writing. */
export function writeSeed(path, count) {
  if (!Number.isSafeInteger(count) || count < 0)
    throw new Error("Invalid seed count: expected a nonnegative safe integer");
  // Write bounded chunks, not one million retained strings, then reopen via the
  // ordinary file-backed store to exercise its actual in-memory read indexes.
  const fd = openSync(path, "wx", 0o600);
  try {
    let chunk = "";
    for (let i = 0; i < count; i++) {
      chunk += seedLine(i) + "\n";
      if ((i + 1) % 1024 === 0) { writeFileSync(fd, chunk); chunk = ""; }
    }
    if (chunk.length > 0) writeFileSync(fd, chunk);
  } finally { closeSync(fd); }
}

/** Nearest-rank percentile of nonnegative finite samples, in any order: the smallest
 * sample whose share of the set (rank / n) is at least `fraction`, a number in [0, 1].
 * 0 is the minimum and 1 the maximum. The caller's array is only read. */
export function percentile(values, fraction) {
  if (!Array.isArray(values) || values.length === 0)
    throw new Error("Invalid percentile input: expected a non-empty array of samples");
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1)
    throw new Error("Invalid percentile input: expected a fraction within 0 to 1");
  // Check the copy, where a hole has become undefined. every() on the caller's sparse
  // array would skip it.
  const sorted = [...values];
  if (!sorted.every(value => Number.isFinite(value) && value >= 0))
    throw new Error("Invalid percentile input: expected finite nonnegative samples");
  sorted.sort((a, b) => a - b);
  // n * fraction can round across an integer (100 * 0.07 is 7.000000000000001), which
  // moves the rank by one. Comparing rank / n with the fraction settles it.
  const n = sorted.length;
  let rank = Math.max(1, Math.ceil(n * fraction));
  if (rank > 1 && (rank - 1) / n >= fraction) rank--;
  else if (rank / n < fraction) rank++;
  return sorted[rank - 1];
}

// These are event-backed legacy read routes. Other routes use separately injected
// repositories; treating their small fixed fixture as million-event load would
// misrepresent their scaling. No transaction or provider routes are benchmarked.
const routeSpecs = [
  { route: "/health", url: "/health", verify: (body, count) => body.events === count && body.history?.finality === "unverified" },
  { route: "/trades", url: "/trades?mint=" + MINT + "&limit=50", verify: body => body.items?.length > 0 &&
    body.items.every(row => row.synthetic === true && row.mint === MINT && row.kind === "trade") },
  { route: "/tokens/:mint/candles", url: "/tokens/" + MINT + "/candles?interval=1m&limit=50",
    verify: body => body.mint === MINT && body.candles?.length > 0 },
  { route: "/launches", url: "/launches?limit=50", verify: body => body.total === MINTS &&
    body.launches?.length === 50 && body.launches.every(row => row.mint.startsWith("synthetic-mint-") && row.trades > 0) },
  { route: "/tokens/search", url: "/tokens/search?q=synthetic-mint&limit=20", verify: body => body.total === MINTS &&
    body.results?.length === 20 && body.results.every(row => row.mint.startsWith("synthetic-mint-") && row.trades > 0) },
  { route: "/tokens/:mint/metrics", url: "/tokens/" + MINT + "/metrics", verify: (body, count) =>
    body.mint === MINT && body.trades === Math.ceil(count / MINTS) - 1 },
  { route: "/tokens/:mint/markers", url: "/tokens/" + MINT + "/markers?limit=50", verify: body =>
    body.mint === MINT && body.markers?.length === 1 && body.markers[0].label === "Synthetic launch" },
  { route: "/tokens/:mint/chart.svg", url: "/tokens/" + MINT + "/chart.svg?limit=50",
    mime: "image/svg+xml", verify: body => body.includes("<svg") },
  { route: "/tokens/:mint", url: "/tokens/" + MINT + "?limit=50", verify: body =>
    body.page?.identity?.mint === MINT && body.page.candles?.length > 0 },
  { route: "/tokens/:mint/page", url: "/tokens/" + MINT + "/page?limit=50", mime: "text/html",
    verify: body => /^<!doctype html>/i.test(body) && body.includes(MINT) && body.includes("<svg") },
  { route: "/wallets/:address", url: "/wallets/" + TRADER, authenticated: true, verify: body =>
    body.wallet === TRADER && body.fills > 0 && Array.isArray(body.positions) && body.labels === null },
];
export const BENCH_ROUTES = Object.freeze(routeSpecs.map(spec => spec.route));

/** The @bark server stack, imported on first use (ci-23). Only a size child (or a
 * diagnostic single-size run) serves requests. perf-budgets.mjs and the full-run
 * parent need only the constants and runSizeChild, and no longer load the whole
 * server module graph (about 0.6 s each on netcup). Imported one by one, in the
 * order the former static imports evaluated. */
export async function loadServerStack() {
  const { KeyStore, issueKey } = await import("@bark/auth");
  const { FileEventStore } = await import("@bark/runner");
  const { createServer } = await import("@bark/server");
  const { createObservabilityMetrics } = await import("@bark/telemetry");
  return { KeyStore, issueKey, FileEventStore, createServer, createObservabilityMetrics };
}

function registration() {
  return {
    synthetic: true,
    identity: { mint: MINT, chain: "solana", symbol: "SYN", name: "Synthetic", decimals: 6 },
    // Fixed fictional registration fields, not economic results or estimates.
    cost: { platformFeeBps: 0, priorityLamports: 0n, rentLamports: 0n, totalLamports: 0n },
    concentration: { holders: 1, top10Bps: 0, hhi: 0 },
    flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 },
    launch: { targetLamports: 1n, raisedLamports: 0n, reservedReleasedBps: 0 },
    authenticity: { verified: false, warnings: ["Synthetic registration; not qualified evidence"] },
  };
}

/** Only the HTTP transport is substituted: emit the server's actual request listener
 * and collect status, headers and serialized body. Completion includes handlers'
 * finish/close hooks. The synthetic envelope labels even responses whose wire
 * schema does not contain a synthetic field (the real DTO stays untouched).
 */
function invoke(server, url, authorization) {
  return new Promise((resolve, reject) => {
    const req = Object.assign(Readable.from([]), {
      method: "GET", url, headers: { "x-bark-synthetic": "true", ...(authorization ? { authorization } : {}) },
    });
    const headers = { "x-bark-synthetic": "true" };
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200, headersSent: false,
      setHeader(name, value) { headers[name.toLowerCase()] = String(value); return res; },
      writeHead(code, message, values) {
        this.statusCode = code;
        for (const [name, value] of Object.entries(typeof message === "string" ? values ?? {} : message ?? {}))
          this.setHeader(name, value);
        this.headersSent = true;
        return res;
      },
      end(body) {
        if (!this.headersSent) this.writeHead(this.statusCode);
        this.emit("finish");
        this.emit("close");
        resolve({ synthetic: true, status: this.statusCode, headers, body });
      },
      destroy() { this.emit("close"); reject(new Error("Synthetic response aborted")); },
    });
    try {
      if (!server.emit("request", req, res)) reject(new Error("No request listener"));
    } catch (error) { reject(error); }
  });
}

function verifyResponse(spec, result, count) {
  // Do not accept a quick error, missing record, rate-limited path, or empty
  // result as an improvement to a real data workload. Never print a body.
  assert.equal(result.status, 200, spec.route + " did not return 200");
  assert.equal(result.synthetic, true);
  assert.equal(result.headers["x-bark-synthetic"], "true");
  assert.equal(result.headers["content-type"]?.split(";")[0], spec.mime ?? "application/json");
  assert.equal(typeof result.body, "string");
  const body = spec.mime === undefined ? JSON.parse(result.body) : result.body;
  assert.ok(spec.verify(body, count), spec.route + " did not return measured synthetic data");
}

export async function runSize(count, { samples = BENCH_SAMPLES[count], warmups = BENCH_WARMUPS,
  route, profile } = {}) {
  assert.ok(BENCH_SIZES.includes(count));
  assert.ok(Number.isSafeInteger(samples) && samples >= 1 && samples <= 1000);
  assert.ok(Number.isSafeInteger(warmups) && warmups >= 0 && warmups <= 100);
  assert.ok(route === undefined || BENCH_ROUTES.includes(route));
  assert.ok(profile === undefined || route !== undefined, "Profile one named route");
  // Load the server stack only where it is measured. Before any timed or reported
  // window, so seedMs, storeOpenMs, the timings and peak RSS see the same modules.
  const { KeyStore, issueKey, FileEventStore, createServer, createObservabilityMetrics } = await loadServerStack();
  const dir = mkdtempSync(join(tmpdir(), "bark-api-perf-"));
  try {
    const path = join(dir, "events.synthetic.jsonl");
    const setupStart = performance.now();
    writeSeed(path, count);
    const seedMs = performance.now() - setupStart;
    const openStart = performance.now();
    const observability = createObservabilityMetrics();
    const store = new FileEventStore(path, { logger, metrics: observability });
    const storeOpenMs = performance.now() - openStart;
    assert.equal(store.healthObservation().events, count, "Unexpected loaded event count");
    // Generate a disposable read-only API credential in memory for the legacy
    // wallet read handler. It is not a wallet/signing key and is never stored,
    // printed, forwarded or accepted outside this unbound synthetic server.
    let now = START_SECONDS + Math.floor(count / 10) + 120;
    const issued = issueKey({ scopes: ["read"], label: "synthetic read benchmark", now });
    const keys = new KeyStore([issued.record]);
    const server = createServer({
      store, keys, logger, observability, pages: new Map([[MINT, registration()]]), now: () => now,
    });
    assert.equal(server.listening, false);
    const routes = [];
    for (const spec of routeSpecs.filter(spec => route === undefined || spec.route === route)) {
      const execute = async () => {
        // One fresh quota window per request using the injected clock. Real quota
        // handling remains installed; no request is timed waiting for a window.
        now += 60;
        const started = performance.now();
        const response = await invoke(server, spec.url, spec.authenticated ? "Bearer " + issued.key : undefined);
        const elapsed = performance.now() - started;
        verifyResponse(spec, response, count);
        return elapsed;
      };
      for (let i = 0; i < warmups; i++) await execute();
      const times = [];
      let session;
      try {
        if (profile !== undefined) {
          session = new Session();
          session.connect();
          await session.post("Profiler.enable");
          await session.post("Profiler.start");
        }
        for (let i = 0; i < samples; i++) times.push(await execute());
        if (session) {
          const capture = await session.post("Profiler.stop");
          writeFileSync(profile, JSON.stringify(capture.profile));
        }
      } finally { session?.disconnect(); }
      routes.push({ synthetic: true, route: spec.route, samples,
        p50Ms: percentile(times, 0.5), p95Ms: percentile(times, 0.95), p99Ms: percentile(times, 0.99) });
    }
    return { synthetic: true, events: count, warmups, seedMs, storeOpenMs,
      // Node exposes process maximum resident set size in KiB, including native
      // and transient setup allocations; unlike an event-loop sampler, it also
      // observes synchronous spikes during the actual handler execution.
      peakRssBytes: process.resourceUsage().maxRSS * 1024, routes };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function machine() {
  return { node: process.version, platform: platform(), arch: arch(), release: release(),
    cpu: cpus()[0]?.model ?? "unknown", logicalCpus: cpus().length, totalMemoryBytes: totalmem(),
    heapLimitBytes: getHeapStatistics().heap_size_limit };
}

/** One line naming why a child process failed: exit status, signal, spawn error code
 * (ETIMEDOUT for a timeout) and the tail of its stderr, so a gate message shows the
 * cause instead of only "exit 1". Newlines are folded to keep it one log line. */
export function describeChildFailure(child, timeoutMs) {
  const code = child.error?.code ?? child.error?.message;
  const parts = ["exit " + (child.status ?? "none"), "signal " + (child.signal ?? "none"), "error " + (code ?? "none")];
  if (code === "ETIMEDOUT" && timeoutMs !== undefined) parts.push("timed out after " + timeoutMs + " ms");
  const lines = String(child.stderr ?? "").split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 0);
  const tail = lines.slice(-FAILURE_STDERR_LINES).join(" | ").slice(-FAILURE_STDERR_CHARS);
  return parts.join(", ") + "; stderr: " + (tail.length > 0 ? tail : "(empty)");
}

/** Run one full-run size in its own Node process; the parent owns the temp folder.
 * A child killed by its timeout (SIGTERM), a cancelled job or SIGKILL never runs its
 * own `finally`, and its journal (about 370 MB at 1M) would stay in a RAM-backed
 * /tmp. So the parent creates a private `bark-api-perf-run-*` folder, points the
 * child's TMPDIR at it (the child's own `bark-api-perf-*` folder lands inside), and
 * removes it once the child has exited, whatever its status, signal or timeout.
 * Resolves to a spawnSync-shaped result: { pid, status, signal, error, stdout, stderr };
 * a timeout sets error.code ETIMEDOUT as spawnSync does. `signal` (an AbortSignal)
 * and `tmpRoot` exist for tests; the benchmark passes neither. */
export function runSizeChild(size, { timeoutMs = BENCH_CHILD_TIMEOUT_MS, tmpRoot = tmpdir(), signal } = {}) {
  assert.ok(BENCH_SIZES.includes(size));
  assert.ok(Number.isSafeInteger(timeoutMs) && timeoutMs >= 1);
  const runDir = mkdtempSync(join(tmpRoot, "bark-api-perf-run-"));
  let child;
  const finished = new Promise(resolve => {
    const result = { pid: undefined, status: null, signal: null, error: undefined, stdout: "", stderr: "" };
    const fail = (code, message) => {
      result.error ??= Object.assign(new Error("Synthetic benchmark child " + message), { code });
      child.kill("SIGTERM");
    };
    child = spawn(process.execPath, ["--max-old-space-size=4096", fileURLToPath(import.meta.url), "--size", String(size)], {
      stdio: ["ignore", "pipe", "pipe"], signal,
      // Do not read or forward the user's environment: all inputs are from this
      // deterministic synthetic seed; the child needs no provider config. TMPDIR
      // only places the child's temp folder inside the parent-owned one.
      env: { BARK_FRONTIER_PROFILE: "test", TMPDIR: runDir },
    });
    result.pid = child.pid;
    const timer = setTimeout(() => fail("ETIMEDOUT", "ETIMEDOUT"), timeoutMs);
    for (const name of ["stdout", "stderr"]) {
      const stream = child[name].setEncoding("utf8");
      stream.on("readable", () => {
        for (let text = stream.read(); text !== null; text = stream.read()) result[name] += text;
        if (result[name].length > CHILD_MAX_BUFFER) fail("ENOBUFS", name + " maxBuffer exceeded");
      });
    }
    child.on("error", error => { result.error ??= error; });
    child.on("close", (status, exitSignal) => {
      clearTimeout(timer);
      result.status = status;
      result.signal = exitSignal;
      resolve(result);
    });
  });
  return finished.finally(() => rmSync(runDir, { recursive: true, force: true }));
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i], raw = argv[i + 1];
    const name = flag.slice(2);
    if (!["--output", "--size", "--samples", "--route", "--profile"].includes(flag) ||
        raw === undefined || raw.length === 0 || Object.hasOwn(options, name))
      throw new Error("Usage: node scripts/bench-api.mjs [--output FILE] [--size 1000|100000|1000000 [--samples N] [--route PATH [--profile FILE]]]");
    if (flag === "--size" || flag === "--samples") {
      if (!/^[1-9][0-9]*$/.test(raw)) throw new Error("Expected a positive integer");
      options[name] = Number(raw);
    } else options[name] = raw;
  }
  if (options.size !== undefined && !BENCH_SIZES.includes(options.size)) throw new Error("Unknown benchmark size");
  if (options.size === undefined && (options.samples !== undefined || options.route !== undefined || options.profile !== undefined))
    throw new Error("Size required for diagnostic overrides");
  if (options.profile !== undefined && options.route === undefined) throw new Error("Profile requires a single named route");
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const startedAt = new Date().toISOString();
  let sizes;
  let host = machine();
  if (options.size !== undefined) {
    sizes = [await runSize(options.size, options)];
  } else {
    sizes = [];
    for (const size of BENCH_SIZES) {
      const child = await runSizeChild(size);
      if (child.status !== 0 || child.error)
        throw new Error("Synthetic benchmark size " + size + " failed: " + describeChildFailure(child, BENCH_CHILD_TIMEOUT_MS));
      const report = JSON.parse(child.stdout);
      sizes.push(report.sizes[0]);
      host = report.machine;
    }
  }
  const report = { schemaVersion: 1, synthetic: true, startedAt, machine: host, sizes };
  const json = JSON.stringify(report, null, 2) + "\n";
  if (options.output === undefined) process.stdout.write(json);
  else writeFileSync(options.output, json);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
