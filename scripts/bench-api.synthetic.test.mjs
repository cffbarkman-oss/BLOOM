import assert from "node:assert/strict";
import { test } from "node:test";
import net from "node:net";
import { spawnSync } from "node:child_process";
import { ROUTES } from "@bark/api";
import { BENCH_CHILD_TIMEOUT_MS, BENCH_ROUTES, BENCH_SIZES, BENCH_SAMPLES, BENCH_WARMUPS, describeChildFailure, percentile, seedEvent, runSize } from "./bench-api.mjs";

test("read API benchmark: complete size inventory and sample counts", () => {
  assert.deepEqual(BENCH_SIZES, [1000, 100_000, 1_000_000]);
  assert.ok(BENCH_WARMUPS >= 1);
  for (const size of BENCH_SIZES) assert.ok(BENCH_SAMPLES[size] >= 20);
  assert.equal(new Set(BENCH_ROUTES).size, BENCH_ROUTES.length);
  const eventRoutes = ROUTES.filter(route => route.method === "GET" &&
    (route.path.startsWith("/tokens/") || ["/health", "/trades", "/launches", "/wallets/:address"].includes(route.path)));
  assert.deepEqual([...BENCH_ROUTES].sort(), eventRoutes.map(route => route.path).sort());
});

test("read API benchmark uses nearest-rank noninterpolated percentiles", () => {
  assert.equal(percentile([5, 1, 4, 2, 3], 0.5), 3);
  assert.equal(percentile([5, 1, 4, 2, 3], 0.95), 5);
  assert.equal(percentile(Array.from({ length: 100 }, (_, i) => i + 1), 0.99), 99);
  assert.throws(() => percentile([], 0.99));
});

test("read API benchmark seed rows are deterministic, named synthetic and distinct", () => {
  const rows = Array.from({ length: 200 }, (_, i) => seedEvent(i));
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
  assert.ok(rows.every(row => row.synthetic === true && row.signature.startsWith("synthetic-") && row.payload.synthetic === true));
  assert.deepEqual(rows, Array.from({ length: 200 }, (_, i) => seedEvent(i)));
  assert.equal(rows.filter(row => row.kind === "launch").length, 100);
  assert.equal(rows.filter(row => row.kind === "trade").length, 100);
});

test("read API benchmark traverses every measured handler with synthetic records and no socket", async t => {
  const attempts = [];
  for (const [obj, name] of [[net.Server.prototype, "listen"], [net.Socket.prototype, "connect"], [globalThis, "fetch"]])
    t.mock.method(obj, name, () => { attempts.push(name); throw new Error("No networking"); });
  // Deliberately no assertions on machine timing: workload integrity is deterministic, speed is not.
  const report = await runSize(1000, { samples: 2, warmups: 1 });
  assert.equal(report.events, 1000);
  assert.equal(report.synthetic, true);
  assert.ok(report.peakRssBytes > 0);
  assert.deepEqual(report.routes.map(row => row.route), BENCH_ROUTES);
  for (const row of report.routes) {
    assert.equal(row.synthetic, true);
    assert.equal(row.samples, 2);
    assert.ok(row.p50Ms >= 0 && row.p50Ms <= row.p95Ms && row.p95Ms <= row.p99Ms);
  }
  assert.deepEqual(attempts, []);
});

test("read API benchmark: size child timeout has headroom over 600 s and stays inside the 60-minute gates job", () => {
  assert.ok(Number.isSafeInteger(BENCH_CHILD_TIMEOUT_MS));
  assert.ok(BENCH_CHILD_TIMEOUT_MS > 600_000);
  // The gates job also runs every other gate (about 30 minutes) and the two smaller sizes.
  assert.ok(BENCH_CHILD_TIMEOUT_MS <= 15 * 60_000);
});

test("read API benchmark: a timed-out child is described with its code, signal and limit", () => {
  const child = spawnSync(process.execPath, ["-e", "process.stderr.write('slow start\\n'); setTimeout(() => {}, 60_000)"],
    { encoding: "utf8", timeout: 300, env: {} });
  assert.equal(child.error?.code, "ETIMEDOUT");
  const line = describeChildFailure(child, 300);
  assert.match(line, /^exit none, signal SIGTERM, error ETIMEDOUT, timed out after 300 ms; stderr: /);
  assert.ok(!line.includes("\n"));
});

test("read API benchmark: a failing child's exit status and stderr tail reach the message on one line", () => {
  const child = spawnSync(process.execPath, ["-e",
    "for (let i = 0; i < 30; i++) console.error('line ' + i); console.error('Synthetic response aborted'); process.exit(3)"],
    { encoding: "utf8", env: {} });
  const line = describeChildFailure(child, BENCH_CHILD_TIMEOUT_MS);
  assert.match(line, /^exit 3, signal none, error none; stderr: /);
  assert.ok(line.endsWith("line 29 | Synthetic response aborted"));
  assert.ok(!line.includes("line 10 |"), "only the stderr tail is kept");
  assert.ok(!line.includes("timed out"));
  assert.ok(!line.includes("\n"));
  assert.match(describeChildFailure({ status: 1, signal: null, stderr: "" }), /stderr: \(empty\)$/);
  assert.match(describeChildFailure({ status: null, signal: null, error: Object.assign(new Error("x"), { code: "ENOBUFS" }), stderr: "x".repeat(5000) }),
    /^exit none, signal none, error ENOBUFS; stderr: x{2000}$/);
});
