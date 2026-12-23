import assert from "node:assert/strict";
import { test } from "node:test";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { ROUTES } from "@bark/api";
import { BENCH_CHILD_TIMEOUT_MS, BENCH_ROUTES, BENCH_SIZES, BENCH_SAMPLES, BENCH_WARMUPS, describeChildFailure, loadServerStack, percentile, seedEvent, seedLine, runSize, runSizeChild, writeSeed } from "./bench-api.mjs";

const BENCH_SCRIPT = fileURLToPath(new URL("./bench-api.mjs", import.meta.url));
const JOURNAL = "events.synthetic.jsonl";

/** Path of a size child's journal anywhere up to two folders below root, or undefined. */
function findJournal(root) {
  const below = dir => { try { return readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()); } catch { return []; } };
  for (const outer of below(root)) {
    const first = join(root, outer.name);
    if (existsSync(join(first, JOURNAL))) return join(first, JOURNAL);
    for (const inner of below(first)) if (existsSync(join(first, inner.name, JOURNAL))) return join(first, inner.name, JOURNAL);
  }
  return undefined;
}

/** Wait (sleeping, not spinning) until a size child has created its journal under root. */
async function waitForJournal(root, limitMs = 120_000) {
  for (const deadline = Date.now() + limitMs; Date.now() < deadline; await sleep(25)) {
    const path = findJournal(root);
    if (path !== undefined) return path;
  }
  assert.fail("size child created no journal within " + limitMs + " ms");
}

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

test("read API benchmark percentile refuses empty, sparse, non-finite and non-array samples", () => {
  const badSamples = { message: "Invalid percentile input: expected finite nonnegative samples" };
  const notArray = { message: "Invalid percentile input: expected a non-empty array of samples" };
  for (const values of [[], undefined, null, 5, "123", { length: 1, 0: 1 }, new Set([1])])
    assert.throws(() => percentile(values, 0.5), notArray);
  for (const bad of [NaN, Infinity, -Infinity, -1, -Number.MIN_VALUE, "1", 1n, null, undefined])
    for (const values of [[bad], [bad, 1, 2], [1, bad, 2], [1, 2, bad]])
      assert.throws(() => percentile(values, 0.5), badSamples, String(bad));
  // A hole is a missing sample. every() skips it, so p99 of this array was undefined.
  const sparse = [1, 2, 3];
  delete sparse[1];
  for (const fraction of [0, 0.5, 0.99, 1]) assert.throws(() => percentile(sparse, fraction), badSamples);
});

test("read API benchmark percentile accepts only fractions from 0 to 1", () => {
  const badFraction = { message: "Invalid percentile input: expected a fraction within 0 to 1" };
  for (const bad of [-Number.MIN_VALUE, -0.01, -1, 1 + Number.EPSILON, 1.01, 50, 99, NaN, Infinity, -Infinity,
    "0.5", 1n, null, undefined])
    assert.throws(() => percentile([1, 2, 3], bad), badFraction, String(bad));
  const values = [30, 10, 20];
  for (const lowest of [0, -0, Number.MIN_VALUE, 1 / 3]) assert.equal(percentile(values, lowest), 10);
  for (const highest of [1 - Number.EPSILON, 1]) assert.equal(percentile(values, highest), 30);
  for (const fraction of [0, 0.5, 1]) assert.equal(percentile([7], fraction), 7);
});

test("read API benchmark percentile sorts by value and leaves the caller's array alone", () => {
  // The default sort compares text and would put 10 and 100 before 9.
  const values = [100, 9, 10, 0.5, 9];
  const before = [...values];
  assert.deepEqual([0, 0.2, 0.4, 0.6, 0.8, 1].map(fraction => percentile(values, fraction)), [0.5, 0.5, 9, 9, 10, 100]);
  assert.deepEqual(values, before);
  // Any write to a frozen array throws, even one that is undone afterwards.
  assert.equal(percentile(Object.freeze([3, 1, 2]), 0.5), 2);
});

test("read API benchmark percentile takes the exact rank where the float product drifts", () => {
  // Samples 1..n make the result its own rank. The oracle is integer arithmetic on
  // percent points: ceil(points * n / 100). 0.07 * 100 is 7.000000000000001.
  const wrong = [];
  for (const n of [1, 2, 3, 7, 20, 99, 100, 101]) {
    const values = Array.from({ length: n }, (_, i) => n - i);
    for (let points = 0; points <= 100; points++) {
      const rank = Math.max(1, (points * n + (100 - points * n % 100) % 100) / 100);
      if (percentile(values, points / 100) !== rank) wrong.push([n, points]);
    }
  }
  assert.deepEqual(wrong, []);
  // The drift goes down too: the next double after 1/3, times 3, rounds to exactly 1,
  // yet one sample of three is a smaller share than that fraction.
  const aboveThird = 0.33333333333333337;
  assert.ok(aboveThird > 1 / 3 && 3 * aboveThird === 1);
  assert.deepEqual([1 / 3, aboveThird].map(fraction => percentile([1, 2, 3], fraction)), [1, 2]);
});

test("read API benchmark seed rows are deterministic, named synthetic and distinct", () => {
  const rows = Array.from({ length: 200 }, (_, i) => seedEvent(i));
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
  assert.ok(rows.every(row => row.synthetic === true && row.signature.startsWith("synthetic-") && row.payload.synthetic === true));
  assert.deepEqual(rows, Array.from({ length: 200 }, (_, i) => seedEvent(i)));
  assert.equal(rows.filter(row => row.kind === "launch").length, 100);
  assert.equal(rows.filter(row => row.kind === "trade").length, 100);
});

test("read API benchmark: the fast seed line equals the generic serialiser on every branch", () => {
  // 0..2047 covers launch and trade rows, every mint and trader residue, both sides,
  // blockTime steps and the 1024-row chunk edge; then each size's last row and its
  // neighbours, and a fixed stride across the whole 1M journal.
  const indexes = new Set(Array.from({ length: 2048 }, (_, i) => i));
  for (const edge of [99_999, 100_000, 100_001, 999_998, 999_999]) indexes.add(edge);
  for (let i = 0; i < 1_000_000; i += 9973) indexes.add(i);
  for (const i of indexes) assert.equal(seedLine(i), JSON.stringify(seedEvent(i)), "row " + i);
  assert.equal(JSON.parse(seedLine(100)).kind, "trade");
  assert.equal(JSON.parse(seedLine(99)).kind, "launch");
  // A changed event shape must show up here, not as a silently different journal.
  const drifted = { ...seedEvent(150), payload: { ...seedEvent(150).payload, price: 3 } };
  assert.notEqual(seedLine(150), JSON.stringify(drifted));
});

test("read API benchmark: the written journal is byte-identical across chunk flushes and refuses overwrites", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-api-perf-test-"));
  try {
    const expected = count => Array.from({ length: count }, (_, i) => JSON.stringify(seedEvent(i)) + "\n").join("");
    // 1000 is the smallest real size; 2049 flushes two full chunks and a one-row tail.
    for (const count of [0, 1, 1000, 1024, 2049]) {
      const path = join(dir, "events-" + count + ".synthetic.jsonl");
      writeSeed(path, count);
      assert.equal(readFileSync(path, "utf8"), expected(count), count + " rows");
    }
    const taken = join(dir, "taken.synthetic.jsonl");
    writeFileSync(taken, "kept\n");
    assert.throws(() => writeSeed(taken, 10), { code: "EEXIST" });
    assert.equal(readFileSync(taken, "utf8"), "kept\n");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("read API benchmark: seed rows refuse a bad index", () => {
  const refused = { message: "Invalid seed index: expected a nonnegative safe integer" };
  // The largest safe integer is out too: its slot (index + 1) would no longer be safe.
  for (const bad of [-1, -100, 0.5, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER, 2 ** 53, "5", 5n, null, undefined]) {
    assert.throws(() => seedEvent(bad), refused, "seedEvent " + String(bad));
    assert.throws(() => seedLine(bad), refused, "seedLine " + String(bad));
  }
  const last = Number.MAX_SAFE_INTEGER - 1;
  assert.equal(seedEvent(last).slot, Number.MAX_SAFE_INTEGER);
  assert.equal(seedLine(last), JSON.stringify(seedEvent(last)));
  assert.equal(seedLine(-0), seedLine(0));
});

test("read API benchmark: seed lines are fixed valid JSONL without clock, randomness or network", t => {
  // Written out in full: comparing seedLine with seedEvent alone misses a change to both.
  const launch = '{"synthetic":true,"id":"synthetic-event-0:bark:launch:0","kind":"launch","source":"bark","slot":1,' +
    '"transactionIndex":0,"index":0,"blockTime":1700000000,"signature":"synthetic-event-0","mint":"synthetic-mint-0",' +
    '"payload":{"synthetic":true,"creator":"synthetic-creator","label":"Synthetic launch"}}';
  const trade = '{"synthetic":true,"id":"synthetic-event-101:bark:trade:0","kind":"trade","source":"bark","slot":102,' +
    '"transactionIndex":0,"index":0,"blockTime":1700000010,"signature":"synthetic-event-101","mint":"synthetic-mint-1",' +
    '"payload":{"synthetic":true,"baseSize":"1","quoteSize":"2","price":2,"quoteMint":"synthetic-quote","quoteDecimals":6,' +
    '"trader":"synthetic-wallet-10","side":"sell"}}';
  const used = [];
  for (const [obj, name] of [[net.Server.prototype, "listen"], [net.Socket.prototype, "connect"], [globalThis, "fetch"],
    [Date, "now"], [Math, "random"]])
    t.mock.method(obj, name, () => { used.push(name); throw new Error("Seed rows use no " + name); });
  const dir = mkdtempSync(join(tmpdir(), "bark-api-perf-test-"));
  try {
    const journals = ["first", "second"].map(name => {
      const path = join(dir, name + ".synthetic.jsonl");
      writeSeed(path, 1030);
      return readFileSync(path, "utf8");
    });
    assert.equal(journals[1], journals[0]);
    const lines = journals[0].split("\n");
    assert.equal(lines.pop(), "", "the last row ends with a newline");
    assert.equal(lines.length, 1030);
    assert.deepEqual([lines[0], lines[101]], [launch, trade]);
    lines.forEach((line, i) => assert.deepEqual(JSON.parse(line), seedEvent(i)));
    assert.deepEqual(used, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("read API benchmark: a bad seed count is refused before the journal file exists", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-api-perf-test-"));
  try {
    const path = join(dir, "events.synthetic.jsonl");
    // Infinity comes after -1, because an unchecked Infinity fills the disk.
    for (const bad of [-1, -1000, 0.5, 1.5, NaN, -Infinity, 2 ** 53, Infinity, "10", 10n, null, undefined]) {
      assert.throws(() => writeSeed(path, bad), { message: "Invalid seed count: expected a nonnegative safe integer" }, String(bad));
      assert.deepEqual(readdirSync(dir), [], String(bad) + " left a file");
    }
    // The refused calls did not claim the path.
    writeSeed(path, 1);
    assert.equal(readFileSync(path, "utf8"), seedLine(0) + "\n");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("read API benchmark: only a measuring process loads the server stack", async () => {
  // Records every specifier that bench-api.mjs itself resolves while the gate and the
  // benchmark module are imported, as perf-budgets.mjs and the full-run parent do.
  // Its own node: imports are the control that the hook sees this module at all.
  const probe = [
    'import { registerHooks } from "node:module";',
    "const seen = [];",
    "registerHooks({ resolve(specifier, context, next) {",
    '  if (context.parentURL?.endsWith("/scripts/bench-api.mjs")) seen.push(specifier);',
    "  return next(specifier, context); } });",
    "await import(" + JSON.stringify(new URL("./perf-budgets.mjs", import.meta.url).href) + ");",
    "await import(" + JSON.stringify(new URL("./bench-api.mjs", import.meta.url).href) + ");",
    "console.log(JSON.stringify(seen));",
  ].join("\n");
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", probe],
    { encoding: "utf8", cwd: fileURLToPath(new URL(".", import.meta.url)), env: { BARK_FRONTIER_PROFILE: "test" } });
  assert.equal(child.status, 0, child.stderr);
  const seen = JSON.parse(child.stdout);
  assert.ok(seen.includes("node:child_process") && seen.includes("node:fs"), "the hook saw bench-api.mjs imports");
  assert.deepEqual(seen.filter(specifier => specifier.startsWith("@bark/")), []);
  // A measuring process gets the packages' own exports (runSize calls this first).
  const stack = await loadServerStack();
  const [auth, runner, server, telemetry] = await Promise.all(
    [import("@bark/auth"), import("@bark/runner"), import("@bark/server"), import("@bark/telemetry")]);
  assert.deepEqual(stack, { KeyStore: auth.KeyStore, issueKey: auth.issueKey, FileEventStore: runner.FileEventStore,
    createServer: server.createServer, createObservabilityMetrics: telemetry.createObservabilityMetrics });
  assert.ok(Object.values(stack).every(value => typeof value === "function"));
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

test("read API benchmark: a size child killed by a signal leaves no bark-api-perf folder", async () => {
  const root = mkdtempSync(join(tmpdir(), "bark-api-perf-test-"));
  let plain;
  const abort = new AbortController();
  try {
    // Control: a child spawned the old way (its own TMPDIR, no parent-owned folder)
    // and killed mid-seed never runs its finally, so its journal folder stays behind.
    const control = join(root, "control");
    mkdirSync(control);
    plain = spawn(process.execPath, [BENCH_SCRIPT, "--size", "1000000"],
      { stdio: "ignore", env: { BARK_FRONTIER_PROFILE: "test", TMPDIR: control } });
    const closed = new Promise(resolve => plain.on("close", (status, signal) => resolve({ status, signal })));
    await waitForJournal(control);
    plain.kill("SIGTERM");
    assert.deepEqual(await closed, { status: null, signal: "SIGTERM" });
    assert.match(readdirSync(control).join(","), /^bark-api-perf-/, "the unowned folder leaks");

    // Parent-owned: the same kill through runSizeChild leaves nothing under its root.
    const owned = join(root, "owned");
    mkdirSync(owned);
    const pending = runSizeChild(1_000_000, { tmpRoot: owned, signal: abort.signal });
    const journal = await waitForJournal(owned);
    assert.match(journal, /bark-api-perf-run-[^/]+\/bark-api-perf-[^/]+\/events\.synthetic\.jsonl$/);
    abort.abort();
    const child = await pending;
    assert.equal(child.status, null);
    assert.equal(child.signal, "SIGTERM");
    assert.equal(child.error?.code, "ABORT_ERR");
    assert.deepEqual(readdirSync(owned), []);
  } finally {
    // A failed wait must not leave either 1M-row seed child running.
    if (plain && plain.exitCode === null && plain.signalCode === null) plain.kill("SIGKILL");
    abort.abort();
    rmSync(root, { recursive: true, force: true });
  }
});

test("read API benchmark: a timed-out size child is a failure and leaves no bark-api-perf folder", async () => {
  const root = mkdtempSync(join(tmpdir(), "bark-api-perf-test-"));
  try {
    // The 1M size cannot finish in 2 s, so the timeout always fires; whether the
    // child got as far as its journal by then depends on host load.
    const child = await runSizeChild(1_000_000, { timeoutMs: 2000, tmpRoot: root });
    assert.equal(child.status, null);
    assert.equal(child.signal, "SIGTERM");
    assert.equal(child.error?.code, "ETIMEDOUT");
    assert.match(describeChildFailure(child, 2000), /^exit none, signal SIGTERM, error ETIMEDOUT, timed out after 2000 ms; stderr: /);
    assert.deepEqual(readdirSync(root), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("read API benchmark: a completed size child returns its report and removes its folder", async () => {
  const root = mkdtempSync(join(tmpdir(), "bark-api-perf-test-"));
  try {
    const child = await runSizeChild(1000, { tmpRoot: root });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0);
    const report = JSON.parse(child.stdout);
    assert.equal(report.sizes[0].events, 1000);
    assert.equal(report.sizes[0].synthetic, true);
    assert.deepEqual(readdirSync(root), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
