#!/usr/bin/env node
/**
 * Opt-in offline repeat runner. Build first, then:
 *   BARK_FLAKY=1 node scripts/flaky.mjs [--runs N] [--seed UINT32]
 * Use a normal Node shell without other live/localnet or long-suite opt-ins.
 *
 * Node's CLI sorts its file arguments, even if the caller has shuffled them.
 * Use its structured TestsStream API in a fresh process for every repetition
 * to preserve the shuffled scheduling order and the CLI's process isolation
 * and default file concurrency. No shell, runtime dependencies or live RPC.
 * Exit 1 on any ordinary test failure, infrastructure error, missing test or
 * changing outcome (including changes between TODO pass and TODO fail).
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { run } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(import.meta.url);
const MAX_RUNS = 100;
const UINT32_MAX = 0xffffffff;

// Expand the deliberately limited syntax used by npm test. Reject a changed
// command, empty glob, duplicate file or extra flags rather than silently
// exercising a different suite. This is not a shell interpreter.
export function unitFiles(root = process.cwd()) {
  const command = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts?.test;
  const prefix = "node --test --test-reporter=tap ";
  if (typeof command !== "string" || !command.startsWith(prefix)) {
    throw new Error("Unsupported npm test command; review the flaky runner's suite selection");
  }
  const paths = command.slice(prefix.length).trim().split(/\s+/);
  const files = paths.flatMap(path => {
    if (/^scripts\/(?:[\w-]+\/)*[\w.-]+\.test\.mjs$/.test(path)) {
      if (!statSync(join(root, path)).isFile()) throw new Error("Not a test file: " + path);
      return [path];
    }
    if (/^(?:packages|apps)\/[\w-]+\/dist\/test\/\*\.test\.js$/.test(path)) {
      const directory = path.slice(0, -"*.test.js".length);
      const matches = readdirSync(join(root, directory), { withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name.endsWith(".test.js"))
        .map(entry => directory + entry.name);
      if (!matches.length) throw new Error("No compiled tests match " + path + "; build first");
      return matches;
    }
    throw new Error("Unsupported npm test argument: " + path);
  });
  if (!files.length || new Set(files).size !== files.length) {
    throw new Error("Empty or duplicate unit test selection");
  }
  return files.sort();
}

function bounded(value, minimum, max, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > max) {
    throw new Error(label + " must be an integer between " + minimum + " and " + max);
  }
  return value;
}

// Canonical decimal text only: no sign, leading zero, exponent, hex or spaces.
function uint(text, minimum, max, label) {
  return bounded(/^(0|[1-9]\d*)$/.test(text) ? Number(text) : NaN, minimum, max, label);
}

export function parseArgs(args) {
  let runs = 3, seed;
  const seen = new Set();
  for (let i = 0; i < args.length; i += 2) {
    const option = args[i];
    if (option !== "--runs" && option !== "--seed") {
      throw new Error("Unknown option " + JSON.stringify(option) + "; expected --runs N or --seed UINT32");
    }
    if (seen.has(option)) throw new Error("Duplicate option " + option);
    seen.add(option);
    const value = args[i + 1];
    if (typeof value !== "string" || !value || value.startsWith("--")) {
      throw new Error("Missing value for " + option);
    }
    // One repetition has nothing to be compared with, so two is the minimum.
    if (option === "--runs") runs = uint(value, 2, MAX_RUNS, "--runs");
    else seed = uint(value, 0, UINT32_MAX, "--seed");
  }
  return { runs, seed };
}

// Mulberry32 (non-cryptographic): a repeatable Fisher-Yates shuffle.
// Distinct runs use one continuously advanced random stream. Refuse a seed the
// generator would coerce (undefined, 17.5 and -1 all alias another seed), since
// the reported seed must be the one that replays the order.
export function shuffledOrders(files, runs, seed) {
  bounded(runs, 1, MAX_RUNS, "runs");
  bounded(seed, 0, UINT32_MAX, "seed");
  if (!Array.isArray(files) || [...files].some(file => typeof file !== "string" || !file)) {
    throw new Error("Files must be an array of non-empty paths");
  }
  if ([...files].sort().some((file, i, sorted) => i > 0 && file === sorted[i - 1])) {
    throw new Error("Duplicate file in shuffle input");
  }
  let state = seed;
  function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = (t + Math.imul(t ^ t >>> 7, 61 | t)) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 0x100000000;
  }
  const orders = [];
  for (let n = 0; n < runs; ++n) {
    const order = [...files];
    for (let i = order.length - 1; i > 0; --i) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    // Keep adjacent repetitions different even for a two-file suite.
    if (order.length > 1 && orders.at(-1)?.every((file, i) => file === order[i])) {
      [order[0], order[1]] = [order[1], order[0]];
    }
    orders.push(order);
  }
  return orders;
}

const OUTCOMES = ["pass", "fail", "cancelled", "skip", "skip-fail", "todo-pass", "todo-fail"];

// A directive carries its reason, and t.skip("") or t.todo("") gives an empty
// one: test for presence, not truth. Node reports a test that skips itself and
// then throws as a failed skip and still exits 0; keep that apart from a clean
// skip so a change between the two is visible.
function outcome(type, data) {
  const marked = reason => reason !== undefined && reason !== false;
  if (marked(data.skip)) return type === "test:pass" ? "skip" : "skip-fail";
  if (marked(data.todo)) return type === "test:pass" ? "todo-pass" : "todo-fail";
  if (type === "test:pass") return "pass";
  if (["cancelledByParent", "testTimeoutFailure", "aborted"].includes(data.details?.error?.failureType)) {
    return "cancelled";
  }
  return "fail";
}

// The ordered start/pass/fail records are depth-first. Enqueue and completion
// events can arrive interleaved with other files; those aren't identities.
// Per-file summaries bind test names to the actual entry file, including when
// tests are declared in imported helpers. Ordinals distinguish duplicates at
// the same declaration site under the same parent without depending on the
// global testNumber (which changes with file order).
export async function collectOutcomes(events, files, root = process.cwd()) {
  const expected = new Set(files);
  const completed = new Set();
  const scheduled = [];
  const records = [];
  const problems = [];
  const stack = [];
  const occurrences = new Map();
  let pending = [];
  let summary;

  const rel = path => relative(root, resolve(root, path));
  const site = data => ({ name: data.name, source: rel(data.file), line: data.line, column: data.column });
  const fileWrapper = data => data.file && data.nesting === 0 && data.line === 1 &&
    data.column === 1 && (data.name === data.file || data.name === rel(data.file)) && expected.has(rel(data.file));
  function closeFile(file) {
    if (!expected.has(file) || completed.has(file)) {
      throw new Error("Unexpected or duplicate test file completion: " + file);
    }
    if (stack.length) throw new Error("Unclosed tests at file completion: " + file);
    completed.add(file);
    for (const record of pending) {
      records.push({ file, path: record.path, outcome: record.outcome });
    }
    pending = [];
    occurrences.clear();
  }
  for await (const { type, data } of events) {
    if (type === "test:dequeue" && fileWrapper(data)) {
      scheduled.push(rel(data.file));
    } else if (type === "test:summary") {
      if (data.file) closeFile(rel(data.file));
      else {
        if (summary) throw new Error("Duplicate global summary");
        summary = { success: data.success, counts: data.counts };
      }
    } else if (type === "test:start") {
      if (!data.file || typeof data.name !== "string" || !Number.isInteger(data.nesting) ||
          data.nesting !== stack.length) {
        throw new Error("Malformed test start or nesting");
      }
      const location = site(data);
      const parent = stack.map(entry => entry.site);
      const identity = JSON.stringify([...parent, location]);
      const ordinal = (occurrences.get(identity) ?? 0) + 1;
      occurrences.set(identity, ordinal);
      stack.push({ site: { ...location, ordinal } });
    } else if (type === "test:pass" || type === "test:fail") {
      if (!data.file || data.nesting !== stack.length - 1) throw new Error("Unmatched test outcome");
      const top = stack.at(-1)?.site;
      const location = site(data);
      if (!top || Object.entries(location).some(([key, value]) => top[key] !== value)) {
        throw new Error("Test outcome identity does not match its start");
      }
      const path = stack.map(entry => entry.site);
      stack.pop();
      // Files with no tests, import failures and child-process crashes are
      // emitted as a top-level file test without a per-file summary.
      if (fileWrapper(data)) {
        // A wrapper after a per-file summary can report an asynchronous error;
        // don't silently swallow it, or discard already reported tests.
        problems.push("File-level " + outcome(type, data) + " (empty or failed test process): " + location.source);
        records.push({ file: location.source, path, outcome: outcome(type, data) });
        if (!completed.has(location.source)) closeFile(location.source);
      } else {
        pending.push({ path, outcome: outcome(type, data) });
      }
    }
  }

  if (pending.length || stack.length) {
    problems.push("Incomplete test event stream: " + pending.length + " outcomes without a file completion, " +
      stack.length + " unfinished tests");
  }
  if (!summary || typeof summary.success !== "boolean" ||
      !Number.isInteger(summary.counts?.tests) || !Number.isInteger(summary.counts?.suites)) {
    problems.push("Missing or malformed global summary");
  } else if (summary.counts.tests + summary.counts.suites !== records.length) {
    problems.push("Test outcome count differs from global summary (including suites)");
  }
  if (JSON.stringify(scheduled) !== JSON.stringify(files)) {
    problems.push("Observed file scheduling order differs from shuffled input");
  }
  for (const file of expected) if (!completed.has(file)) problems.push("Missing file completion: " + file);
  return { records, problems, summary, scheduled };
}

function identity(record) {
  return JSON.stringify([record.file, record.path]);
}

// Every identity seen in any run is compared across all runs. An absent record
// is "missing"; a record without a known outcome is refused, not read as absent.
export function compareRuns(runs) {
  if (!Array.isArray(runs) || runs.length < 2) throw new Error("Comparison needs at least two runs");
  const identities = new Map();
  const indexed = runs.map(run => {
    const results = new Map();
    for (const record of run.records) {
      const id = identity(record);
      if (results.has(id)) throw new Error("Duplicate test identity: " + id);
      if (!OUTCOMES.includes(record.outcome)) throw new Error("Unknown test outcome for " + id);
      results.set(id, record.outcome);
      identities.set(id, record);
    }
    return results;
  });
  // Code-unit order: localeCompare varies with the host locale and can call two
  // different names equal. Map keys are unique, so no tie is possible.
  return [...identities.entries()].sort(([a], [b]) => a < b ? -1 : 1).flatMap(([id, record]) => {
    const outcomes = indexed.map(results => results.get(id) ?? "missing");
    return new Set(outcomes).size > 1 ? [{ file: record.file, path: record.path, outcomes }] : [];
  });
}

function classify(file) {
  return /^(packages\/frontier(?:-|\/)|apps\/|scripts\/frontier\/)/.test(file) ? "frontier/Astra" : "recon";
}

function label(record) {
  return "[" + classify(record.file) + "] " + record.file + " :: " + record.path.map(site =>
    JSON.stringify(site.name) + " (" + site.source + ":" + site.line + ":" + site.column + ", #" + site.ordinal + ")"
  ).join(" > ");
}

async function worker() {
  // The parent supplies the shuffled order, and the worker revalidates that
  // every selected file is present exactly once. No user-supplied test subset.
  const files = JSON.parse(readFileSync(0, "utf8"));
  const expected = unitFiles();
  if (!Array.isArray(files) || JSON.stringify([...files].sort()) !== JSON.stringify(expected)) {
    throw new Error("Worker selection differs from npm test");
  }
  const report = await collectOutcomes(run({
    files: files.map(file => resolve(file)), isolation: "process", concurrency: true,
  }), files);
  // No test stdout or assertion payloads are persisted or copied into the
  // detector's report; only test identity and outcome.
  process.stdout.write(JSON.stringify(report));
  if (report.problems.length || !report.summary?.success) process.exitCode = 1;
}

function repeat(runs, seed) {
  const files = unitFiles();
  const orders = shuffledOrders(files, runs, seed);
  const reports = [];
  console.log("flaky: " + files.length + " files; " + runs + " repetitions; seed " + seed);
  for (let i = 0; i < orders.length; ++i) {
    const order = orders[i];
    const digest = createHash("sha256").update(JSON.stringify(order)).digest("hex").slice(0, 12);
    console.log("run " + (i + 1) + "/" + runs + " (order " + digest + ")");
    const child = spawnSync(process.execPath, [SCRIPT, "--worker"], {
      input: JSON.stringify(order), encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
      timeout: 10 * 60 * 1000,
    });
    let report;
    try {
      if (child.error || child.signal || ![0, 1].includes(child.status)) throw new Error("Worker exit or timeout");
      report = JSON.parse(child.stdout);
      if (!Array.isArray(report?.records) || !Array.isArray(report?.problems)) throw new Error("Invalid worker report");
      if (child.status !== 0 && report.summary?.success && !report.problems.length) {
        report.problems.push("Unexpected nonzero worker exit");
      }
    } catch {
      report = { records: [], problems: ["Worker exited without a usable report (status " +
        child.status + ", signal " + child.signal + ", error code " + (child.error?.code ?? "none") + ")"] };
    }
    reports.push(report);
    if (report.summary) console.log("  " + JSON.stringify(report.summary.counts) +
      "; success=" + report.summary.success + "; scheduled " + report.scheduled?.length + "/" + files.length);
    for (const problem of report.problems) console.error("  " + problem);
    for (const record of report.records.filter(record => ["fail", "cancelled"].includes(record.outcome))) {
      console.error("  " + record.outcome + " " + label(record));
    }
  }
  const differences = compareRuns(reports);
  console.log("flaky: " + differences.length + " differing test identities");
  for (const record of differences) console.log("  " + label(record) + " :: " + record.outcomes.join(" -> "));
  if (differences.length || reports.some(report => report.problems.length || !report.summary?.success ||
    report.records.some(record => ["fail", "cancelled"].includes(record.outcome)))) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT) {
  try {
    if (process.env.BARK_FLAKY !== "1") {
      throw new Error("Flaky detector is opt-in; set BARK_FLAKY=1");
    }
    if (process.env.NODE_OPTIONS || process.env.NODE_TEST_CONTEXT) {
      throw new Error("Run from a normal Node process without NODE_OPTIONS or NODE_TEST_CONTEXT");
    }
    // Reject the presence of other opt-in names, even empty ones. This
    // requires no inspection of the values of dynamically named variables.
    const blockedFlags = Object.keys(process.env).filter(key => (
      /^(?:BARK_DRIFT_|BARK_FRONTIER_F\d|BARK_RPC_|BARK_DEVNET_)/.test(key) ||
      ["BARK_LOCALNET", "BARK_CAPTURE_ENABLED", "BARK_MAINNET_READ", "BARK_SYNTHETIC_CHECK", "BARK_SYNTHETIC_BASE_URL",
        "BARK_REFRESH_API_DOC_EXAMPLES", "BARK_SOAK", "BARK_SOAK_ENFORCE", "BARK_LONG_DURABILITY",
        "BARK_LONG_PROPERTIES", "BARK_PERF_RUN", "BARK_PERF_ENFORCE", "BARK_WALLET_TRACKING"].includes(key)
    ));
    if (process.env.BARK_FRONTIER_PROFILE && process.env.BARK_FRONTIER_PROFILE !== "test") blockedFlags.push("BARK_FRONTIER_PROFILE");
    if (blockedFlags.length) throw new Error("Unset other live/localnet or extended-run options: " + blockedFlags.join(", "));
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === "--worker") await worker();
    else {
      const { runs, seed } = parseArgs(args);
      repeat(runs, seed ?? randomBytes(4).readUInt32LE());
    }
  } catch (error) {
    console.error("flaky: " + error.message);
    process.exitCode = 1;
  }
}
