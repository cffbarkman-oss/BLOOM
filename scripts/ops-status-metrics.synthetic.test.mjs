import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { runInNewContext } from "node:vm";
import { buildStatus, updateStatus } from "./frontier-status.mjs";
import { runDrift } from "./program-drift.mjs";
import { collectFrontier, driftMetrics, frontierMetrics, STATUS_METRIC_NAMES } from "./ops-status-metrics.mjs";

const driftFixture = JSON.parse(readFileSync(new URL("./program-drift.synthetic.json", import.meta.url), "utf8"));
const frontierFixture = JSON.parse(readFileSync(new URL("./frontier-status.synthetic.json", import.meta.url), "utf8"));
const nowMs = Date.parse("2026-12-05T05:06:07.000Z");
// Test-only report freshness boundary; not a default or approved policy.
const freshnessFixture = Object.freeze({ synthetic: true, maxAgeSeconds: 900 });
const manifest = {
  schemaVersion: 1, synthetic: true,
  programs: [{
    cluster: "devnet", name: "Synthetic Program", programId: driftFixture.programId,
    decoderModules: ["packages/pumpfun/src/decode-transaction.ts"], provenance: ["synthetic"],
    idlAccountKind: "anchor", addressBasis: "documented-devnet",
    expected: {
      executableSha256: driftFixture.executableSha256, deployedSlot: driftFixture.slot,
      upgradeAuthority: driftFixture.upgradeAuthority, idlVersion: driftFixture.idlVersion,
      idlSha256: driftFixture.idlSha256, sourceIdlSha256: driftFixture.sourceIdlSha256,
    },
  }],
};
const report = (inventory = manifest) => runDrift({
  manifest: inventory, env: { BARK_DRIFT_ENABLED: "1", BARK_DRIFT_DEVNET_RPC_URL: "https://api.devnet.solana.com/" },
  now: () => new Date(nowMs),
  fetchImpl: async (_url, options) => {
    const request = JSON.parse(options.body);
    assert.equal(request.method, "getAccountInfo");
    return Response.json({ jsonrpc: "2.0", id: request.id, result: driftFixture.accounts[request.params[0]] });
  },
});
const status = () => buildStatus({
  history: frontierFixture.records.map(fields => fields.join("\0") + "\0").join(""),
  handoffs: frontierFixture.handoffs, assumptions: frontierFixture.assumptions,
});
const sample = (output, name, expected, extra = "") => {
  assert.ok(output.includes(`${name}{synthetic="true"${extra}} ${expected}\n`), `missing ${name}${extra} = ${expected}`);
};
const noSamples = (output, name) => assert.doesNotMatch(output, new RegExp("^" + name + "\\{", "m"));

test("synthetic drift report emits bounded metric names and actual comparison counts", async () => {
  const observed = await report();
  assert.equal(observed.synthetic, true);
  assert.equal(observed.rows[0].synthetic, true);
  assert.equal(observed.rows[0].status, "unchanged");
  const output = driftMetrics(observed, { manifest, nowMs: nowMs + 10_000, maxAgeSeconds: freshnessFixture.maxAgeSeconds });
  sample(output, "bark_program_drift_reports_available", 1);
  sample(output, "bark_program_drift_report_age_seconds", 10);
  sample(output, "bark_program_drift_report_timestamp_seconds", nowMs / 1_000);
  sample(output, "bark_program_drift_programs", 1, ',status="unchanged"');
  sample(output, "bark_program_drift_programs", 0, ',status="unavailable"');
  for (const line of output.split("\n").filter(line => line.startsWith("bark_"))) {
    assert.ok(STATUS_METRIC_NAMES.includes(line.split("{")[0]));
    assert.ok(line.includes('synthetic="true"'));
  }
  assert.ok(!output.includes(driftFixture.programId));
});

test("disabled, stale, future, truncated and inconsistent drift reports never emit passing counts", async () => {
  const source = await report();
  const cases = [
    { ...source, enabled: false }, { ...source, stopped: true },
    { ...source, generatedAt: "not a date" },
    { ...source, generatedAt: new Date(nowMs + 1).toISOString() },
    { ...source, generatedAt: new Date(nowMs - 901_000).toISOString() },
    { ...source, rows: [] }, { ...source, rows: [source.rows[0], source.rows[0]] },
    { ...source, rows: [{ ...source.rows[0], cluster: "mainnet-beta" }] },
    { ...source, rows: [{ ...source.rows[0], synthetic: false }] },
    { ...source, rows: [{ ...source.rows[0], observed: { ...source.rows[0].observed, executableSha256: null } }] },
  ];
  for (const candidate of cases) {
    const output = driftMetrics(candidate, { manifest, nowMs, maxAgeSeconds: freshnessFixture.maxAgeSeconds });
    sample(output, "bark_program_drift_reports_available", 0);
    noSamples(output, "bark_program_drift_programs");
  }
});

test("missing and invalid freshness limits never imply drift availability", async () => {
  const source = await report();
  const options = { manifest, nowMs: nowMs + 10_000, synthetic: true };
  for (const limit of [undefined, null, 0, -1, 0.5, "900", Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    const output = driftMetrics(source, { ...options, maxAgeSeconds: limit });
    sample(output, "bark_program_drift_reports_available", 0);
    sample(output, "bark_program_drift_report_age_seconds", 10);
    sample(output, "bark_program_drift_report_timestamp_seconds", nowMs / 1_000);
    noSamples(output, "bark_program_drift_programs");
  }
  const atLimit = driftMetrics(source, { ...options, maxAgeSeconds: freshnessFixture.maxAgeSeconds, nowMs: nowMs + 900_000 });
  sample(atLimit, "bark_program_drift_reports_available", 1);
  sample(atLimit, "bark_program_drift_programs", 1, ',status="unchanged"');
  const pastLimit = driftMetrics(source, { ...options, maxAgeSeconds: freshnessFixture.maxAgeSeconds, nowMs: nowMs + 900_001 });
  sample(pastLimit, "bark_program_drift_reports_available", 0);
  noSamples(pastLimit, "bark_program_drift_programs");
});

test("a reported unavailable observation stays visible rather than counted unchanged", async () => {
  const source = await report();
  const row = source.rows[0];
  row.observed.executableSha256 = null;
  row.reasons = ["executable-unavailable"];
  row.status = "unavailable";
  row.pinsMatch = false;
  const output = driftMetrics(source, { manifest, nowMs, maxAgeSeconds: freshnessFixture.maxAgeSeconds });
  sample(output, "bark_program_drift_reports_available", 1);
  sample(output, "bark_program_drift_programs", 1, ',status="unavailable"');
  sample(output, "bark_program_drift_programs", 0, ',status="unchanged"');
});

test("the drift exporter preserves all three comparison-change results", async () => {
  const source = await report();
  for (const [field, replacement, change] of [
    ["deployedSlot", driftFixture.slot - 1, "upgraded"],
    ["upgradeAuthority", "immutable", "authority-changed"],
    ["idlVersion", "0.0.0", "idl-mismatch"],
  ]) {
    const candidate = structuredClone(source);
    const row = candidate.rows[0];
    row.observed[field] = replacement;
    row.status = change;
    row.pinsMatch = false;
    const output = driftMetrics(candidate, { manifest, nowMs, maxAgeSeconds: freshnessFixture.maxAgeSeconds });
    sample(output, "bark_program_drift_reports_available", 1);
    sample(output, "bark_program_drift_programs", 1, `,status="${change}"`);
    sample(output, "bark_program_drift_programs", 0, ',status="unchanged"');
  }
});

test("frontier status reports latest dispositions, not a release readiness claim", () => {
  const output = frontierMetrics({ ...status(), synthetic: true, nowMs });
  sample(output, "bark_frontier_status_register_valid", 1);
  sample(output, "bark_frontier_status_observed_timestamp_seconds", nowMs / 1_000);
  for (const result of ["pass", "pass-with-limitations", "stop", "blocked", "decision-needed"]) {
    sample(output, "bark_frontier_status_prompts", 1, `,result="${result}"`);
  }
  sample(output, "bark_frontier_status_prompts", 0, ',result="skipped"');
  assert.ok(!output.includes("astra-A01"));
});

test("frontier missing, stale, malformed, empty or pending register has no prompt counts", () => {
  const current = status();
  for (const candidate of [
    { markdown: null, problems: [] },
    { ...current, problems: ["stale"] },
    { ...current, markdown: "" },
    { ...current, markdown: current.markdown.replace("## Latest prompt evidence", "## Unknown") },
    { ...current, markdown: current.markdown.replaceAll(/^\| \[astra-.*$/gm, "") },
    { ...current, markdown: current.markdown.replace("`" + frontierFixture.records[0][0] + "`", "pending runner commit") },
  ]) {
    const output = frontierMetrics({ ...candidate, synthetic: true, nowMs });
    sample(output, "bark_frontier_status_register_valid", 0);
    noSamples(output, "bark_frontier_status_prompts");
    noSamples(output, "bark_frontier_status_observed_timestamp_seconds");
  }
});

test("CLI refuses ambiguous local report contents without echoing paths or payloads", () => {
  const directory = mkdtempSync(join(tmpdir(), "bark-ops-status-"));
  try {
    const path = join(directory, "invalid.synthetic.json");
    const value = '{"synthetic":true,"synthetic":false,"private":"invented unprintable report text"}';
    writeFileSync(path, value);
    const run = spawnSync(process.execPath, [fileURLToPath(new URL("./ops-status-metrics.mjs", import.meta.url)), "drift", path],
      { encoding: "utf8" });
    assert.equal(run.status, 0);
    sample(run.stdout, "bark_program_drift_reports_available", 0);
    noSamples(run.stdout, "bark_program_drift_programs");
    noSamples(run.stdout, "bark_program_drift_report_age_seconds");
    assert.equal(run.stderr, "");
    assert.ok(!run.stdout.includes(path));
    assert.ok(!run.stdout.includes("invented unprintable report text"));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("CLI accepts explicit manual report windows but fails closed without a valid limit", async () => {
  const directory = mkdtempSync(join(tmpdir(), "bark-ops-status-"));
  try {
    const path = join(directory, "report.synthetic.json");
    const observed = await report();
    // CLI uses the real pin inventory, so this synthetic report never qualifies.
    // A fresh timestamp demonstrates that unavailable counts are not due to an
    // unreadable input rather than the absent/invalid freshness configuration.
    const timestamp = new Date().toISOString();
    writeFileSync(path, JSON.stringify({ ...observed, generatedAt: timestamp }));
    const script = fileURLToPath(new URL("./ops-status-metrics.mjs", import.meta.url));
    for (const args of [[], ...["0", "-1", "1.5", "1e3", "9007199254740992", "900"].map(value => ["--max-age-seconds", value])]) {
      const run = spawnSync(process.execPath, [script, "drift", path, ...args], { encoding: "utf8" });
      assert.equal(run.status, 0);
      assert.equal(run.stderr, "");
      sample(run.stdout, "bark_program_drift_reports_available", 0);
      sample(run.stdout, "bark_program_drift_report_timestamp_seconds", Date.parse(timestamp) / 1_000);
      noSamples(run.stdout, "bark_program_drift_programs");
    }
    const badUsage = spawnSync(process.execPath, [script, "drift", path, "--max-age-seconds"], { encoding: "utf8" });
    assert.equal(badUsage.status, 2);
    assert.equal(badUsage.stdout, "");
    assert.match(badUsage.stderr, /usage:/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

// Written out here, not imported: the exporter must match this vocabulary.
const VOCABULARY = {
  bark_program_drift_programs: ["status", ["unchanged", "upgraded", "authority-changed", "idl-mismatch", "unavailable"]],
  bark_frontier_status_prompts: ["result", ["pass", "pass-with-limitations", "stop", "blocked", "decision-needed", "skipped", "unknown"]],
};
const PRIVATE_URL = "https://rpc.example.invalid/private";
const INJECTION = 'leak"} 1\nbark_injected{synthetic="false';
const HOSTILE = [NaN, Infinity, -Infinity, -1, 0.5, 1e21, "", null, undefined, [], {}, true, false,
  driftFixture.programId, PRIVATE_URL, INJECTION];
const comments = output => output.split("\n").filter(line => line.startsWith("#"));
const staticComments = { drift: comments(driftMetrics(undefined)), frontier: comments(frontierMetrics()) };

/** Reads an exposition strictly and returns its samples in emitted order.
 * Comments must be the fixed ones. Names and labels must be declared.
 * Values must be plain finite decimals, so free text has nowhere to hide. */
function samplesOf(output, family) {
  assert.ok(output.endsWith("\n") && !output.endsWith("\n\n"));
  assert.deepEqual(comments(output), staticComments[family]);
  const samples = {};
  let metric;
  for (const line of output.slice(0, -1).split("\n")) {
    if (line.startsWith("# ")) { metric = line.split(" ")[2]; continue; }
    const match = /^([a-z_]+)\{synthetic="(?:true|false)"(?:,([a-z]+)="([a-z-]+)")?\} (?:0|[1-9]\d*)(?:\.\d+)?$/.exec(line);
    assert.ok(match, "malformed sample line");
    assert.equal(match[1], metric);
    assert.ok(STATUS_METRIC_NAMES.includes(match[1]));
    assert.equal(match[2], VOCABULARY[metric]?.[0]);
    if (match[2]) assert.ok(VOCABULARY[metric][1].includes(match[3]));
    const key = match[1] + (match[3] ? ":" + match[3] : "");
    assert.ok(!Object.hasOwn(samples, key), "duplicate sample");
    samples[key] = Number(line.slice(line.lastIndexOf(" ") + 1));
  }
  return samples;
}
const driftSamples = output => samplesOf(output, "drift");
const frontierSamples = output => samplesOf(output, "frontier");
const DRIFT_DOWN = { bark_program_drift_reports_available: 0 };
const FRONTIER_DOWN = { bark_frontier_status_register_valid: 0 };
const window900 = { manifest, nowMs, maxAgeSeconds: freshnessFixture.maxAgeSeconds };

/** Key lists of every scalar in a JSON document. */
function leafPaths(value, path = []) {
  if (value === null || typeof value !== "object") return [path];
  return Object.keys(value).flatMap(key => leafPaths(value[key], [...path, key]));
}
const parentOf = (document, path) => path.slice(0, -1).reduce((node, key) => node[key], document);

test("invalid collection clocks publish only the unhealthy gauge", async () => {
  const observed = await report();
  const current = status();
  const lastInstant = 8_640_000_000_000_000;
  for (const clock of [NaN, Infinity, -Infinity, -1, 0.5, null, "0", 10n, new Date(nowMs), lastInstant + 1, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(driftSamples(driftMetrics(observed, { ...window900, nowMs: clock })), DRIFT_DOWN);
    assert.deepEqual(frontierSamples(frontierMetrics({ ...current, nowMs: clock })), FRONTIER_DOWN);
  }
  const last = frontierSamples(frontierMetrics({ ...current, nowMs: lastInstant }));
  assert.equal(last.bark_frontier_status_register_valid, 1);
  assert.equal(last.bark_frontier_status_observed_timestamp_seconds, lastInstant / 1_000);
});

test("negative, future and malformed report timestamps are never published", async () => {
  const observed = await report();
  for (const generatedAt of [undefined, null, NaN, Infinity, nowMs, "", "NaN", "2026-12-05", "2026-12-05T05:06:07Z",
    "2026-13-05T05:06:07.000Z", "1969-12-31T23:59:59.999Z", "-000001-01-01T00:00:00.000Z",
    "+275760-09-13T00:00:00.000Z", new Date(nowMs + 1).toISOString(), new Date(nowMs), PRIVATE_URL, INJECTION]) {
    assert.deepEqual(driftSamples(driftMetrics({ ...observed, generatedAt }, window900)), DRIFT_DOWN);
  }
  // A stale report keeps its real age visible next to the unhealthy gauge.
  assert.deepEqual(driftSamples(driftMetrics(observed, { ...window900, nowMs: nowMs + 900_001 })), {
    ...DRIFT_DOWN, bark_program_drift_report_age_seconds: 900.001, bark_program_drift_report_timestamp_seconds: nowMs / 1_000,
  });
});

test("missing reports and unusable options stay unhealthy without throwing", async () => {
  for (const value of [undefined, null, 0, NaN, "", "report", [], {}, () => {}, Symbol("report")]) {
    assert.deepEqual(driftSamples(driftMetrics(value, window900)), DRIFT_DOWN);
  }
  const observed = await report();
  const failing = { get manifest() { throw new Error(PRIVATE_URL); }, get markdown() { throw new Error(PRIVATE_URL); } };
  for (const options of [null, 0, "options", [], () => {}, failing]) {
    for (const [output, read, metric] of [
      [driftMetrics(observed, options), driftSamples, "bark_program_drift_reports_available"],
      [frontierMetrics(options), frontierSamples, "bark_frontier_status_register_valid"],
    ]) {
      assert.equal(read(output)[metric], 0);
      assert.doesNotMatch(output, /synthetic="false"/);
    }
  }
});

test("a malformed provenance flag never reaches the real lane", async () => {
  const observed = await report();
  for (const flag of ["true", "false", 0, 1, null, {}]) {
    for (const output of [
      driftMetrics({ ...observed, synthetic: false }, { ...window900, manifest: { ...manifest, synthetic: undefined }, synthetic: flag }),
      driftMetrics({ ...observed, synthetic: false }, { ...window900, manifest: { ...manifest, synthetic: flag } }),
      frontierMetrics({ ...status(), nowMs, synthetic: flag }),
    ]) assert.doesNotMatch(output, /synthetic="false"/);
    // The report's own flag must be a boolean, or the report is unavailable.
    assert.deepEqual(driftSamples(driftMetrics({ ...observed, synthetic: flag }, window900)), DRIFT_DOWN);
  }
  assert.match(driftMetrics(undefined, { synthetic: false }), /synthetic="false"\} 0\n/);
  assert.match(frontierMetrics({ ...status(), nowMs, synthetic: false }), /register_valid\{synthetic="false"\} 1\n/);
});

test("hostile values in any report field never leak or invent counts", async () => {
  const observed = await report();
  const paths = [...leafPaths(observed), ["rows"], ["rows", "0"], ["rows", "0", "reasons"], ["rows", "0", "observed"], ["rows", "0", "expected"]];
  assert.ok(paths.length > 25);
  const surviving = new Set();
  for (const path of paths) {
    for (const value of HOSTILE) {
      const candidate = structuredClone(observed);
      const parent = parentOf(candidate, path);
      if (isDeepStrictEqual(parent[path.at(-1)], value)) continue;
      parent[path.at(-1)] = value;
      const samples = driftSamples(driftMetrics(candidate, window900));
      const counts = Object.entries(samples).filter(([key]) => key.startsWith("bark_program_drift_programs:"));
      if (samples.bark_program_drift_reports_available === 1) {
        assert.equal(counts.reduce((sum, [, count]) => sum + count, 0), 1);
        surviving.add(path.join("."));
      } else assert.deepEqual(counts, []);
    }
  }
  // These three are checked for shape only. None is ever emitted.
  assert.deepEqual([...surviving].sort(), [
    "rows.0.observed.idlAccountAddress", "rows.0.observed.idlAddressMatches", "rows.0.observed.programDataAddress",
  ]);
  // Extra evidence is ignored and never copied to the output.
  const annotated = { ...observed, evidence: PRIVATE_URL, rows: [{ ...observed.rows[0], wallet: driftFixture.programId, error: INJECTION }] };
  assert.equal(driftMetrics(annotated, window900), driftMetrics(observed, window900));
});

test("a report that changes between reads cannot inject a label", async () => {
  const observed = await report();
  const clean = driftMetrics(observed, window900);
  assert.equal(driftSamples(clean)["bark_program_drift_programs:unchanged"], 1);
  for (const path of leafPaths(observed)) {
    for (let honestReads = 0; honestReads < 8; honestReads++) {
      const candidate = structuredClone(observed);
      const parent = parentOf(candidate, path);
      const honest = parent[path.at(-1)];
      let reads = 0;
      Object.defineProperty(parent, path.at(-1), { enumerable: true, get: () => reads++ < honestReads ? honest : INJECTION });
      const output = driftMetrics(candidate, window900);
      driftSamples(output);
      if (honestReads > 0) assert.equal(output, clean);
      assert.ok(reads <= 1, "a report field was read twice");
    }
  }
});

test("hostile register rows and generator problems never leak or count", () => {
  const current = status();
  const clean = frontierMetrics({ ...current, nowMs });
  const row = current.markdown.split("\n").find(line => line.startsWith("| [astra-A01]"));
  const cells = row.slice(2, -2).split(" | ");
  assert.equal(cells.length, 9);
  // Prompt, result and commit are read. The others are ignored.
  for (const [index, strict] of [[0, true], [1, true], [2, false], [3, true], [4, false], [8, false]]) {
    for (const value of [driftFixture.programId, PRIVATE_URL, "leak&quot;} 1", "NaN"]) {
      const changed = "| " + cells.with(index, value).join(" | ") + " |";
      const output = frontierMetrics({ markdown: current.markdown.replace(row, changed), problems: [], nowMs });
      if (strict) assert.deepEqual(frontierSamples(output), FRONTIER_DOWN);
      else assert.equal(output, clean);
    }
  }
  for (const problems of [undefined, null, "", {}, [PRIVATE_URL], [""], [undefined], [INJECTION, driftFixture.programId]]) {
    assert.deepEqual(frontierSamples(frontierMetrics({ ...current, problems, nowMs })), FRONTIER_DOWN);
  }
  for (const markdown of [
    current.markdown.replace(row, row + "\n" + row),
    current.markdown + "\n## Skip runs\nsecond table",
    current.markdown + "\n## Latest prompt evidence\nsecond table",
  ]) assert.deepEqual(frontierSamples(frontierMetrics({ markdown, problems: [], nowMs })), FRONTIER_DOWN);
});

test("an escaped Gate cell is matched in bounded time", () => {
  const current = status();
  const gate = "\\\\".repeat(50_000);
  const withCommit = commit => current.markdown.replace(/^(\| \[astra-A01\][^|]*\| pass \| )G6 \| `[a-f0-9]+`/m, (_, start) => start + gate + " | " + commit);
  const pending = withCommit("pending runner commit");
  assert.ok(pending.includes(gate));
  // The timeout only stops an exponential match. A linear one needs milliseconds.
  const bounded = markdown => runInNewContext("run()", { run: () => frontierMetrics({ markdown, problems: [], nowMs }) }, { timeout: 20_000 });
  assert.deepEqual(frontierSamples(bounded(pending)), FRONTIER_DOWN);
  assert.equal(frontierSamples(bounded(withCommit("`" + "a".repeat(40) + "`"))).bark_frontier_status_register_valid, 1);
});

test("exposition bytes do not depend on input order or repetition", async () => {
  const [program] = manifest.programs;
  const inventory = {
    ...manifest,
    programs: [program, { ...program, name: "Second Synthetic Program", programId: "1".repeat(32) }],
    unavailableDevnet: [{ ...program, cluster: undefined, name: "Unbound Synthetic Program", programId: driftFixture.upgradeAuthority, reason: "synthetic" }],
  };
  delete inventory.unavailableDevnet[0].cluster;
  const observed = await report(inventory);
  const options = { ...window900, manifest: inventory };
  const first = driftMetrics(observed, options);
  const reversedKeys = value => value === null || typeof value !== "object" ? value
    : Array.isArray(value) ? value.map(reversedKeys)
      : Object.fromEntries(Object.entries(value).reverse().map(([key, child]) => [key, reversedKeys(child)]));
  assert.equal(driftMetrics(observed, options), first);
  assert.equal(driftMetrics({ ...observed, rows: observed.rows.toReversed() }, options), first);
  assert.equal(driftMetrics(reversedKeys(observed), options), first);
  assert.equal(driftMetrics(observed, { ...options, manifest: { ...inventory, programs: inventory.programs.toReversed() } }), first);
  assert.deepEqual(Object.entries(driftSamples(first)), [
    ["bark_program_drift_reports_available", 1],
    ["bark_program_drift_report_age_seconds", 0],
    ["bark_program_drift_report_timestamp_seconds", nowMs / 1_000],
    ...VOCABULARY.bark_program_drift_programs[1].map(name => ["bark_program_drift_programs:" + name, { unchanged: 1, unavailable: 2 }[name] ?? 0]),
  ]);

  const current = status();
  const register = frontierMetrics({ ...current, nowMs });
  const rows = current.markdown.match(/^\| \[astra-.*$/gm);
  assert.equal(rows.length, 5);
  assert.equal(frontierMetrics({ ...current, nowMs }), register);
  assert.equal(frontierMetrics({ ...current, markdown: current.markdown.replace(rows.join("\n"), rows.toReversed().join("\n")), nowMs }), register);
  assert.deepEqual(Object.keys(frontierSamples(register)), [
    "bark_frontier_status_register_valid", "bark_frontier_status_observed_timestamp_seconds",
    ...VOCABULARY.bark_frontier_status_prompts[1].map(name => "bark_frontier_status_prompts:" + name),
  ]);
});

test("the gauge writer refuses undeclared names, labels and numbers", async () => {
  const { statusGauge } = await import("./ops-status-metrics.mjs");
  const refused = { name: "Error", message: "status gauge refused" };
  const plain = "bark_program_drift_reports_available";
  for (const name of ["bark_unknown", "constructor", "__proto__", "", INJECTION, driftFixture.programId, undefined, null, [plain]]) {
    assert.throws(() => statusGauge(name, true, 1), refused);
    assert.throws(() => statusGauge(name, true, null), refused);
  }
  for (const lane of ["true", 1, null, undefined, INJECTION]) assert.throws(() => statusGauge(plain, lane, 1), refused);
  for (const value of [NaN, Infinity, -Infinity, -1, "1", 1n, undefined, true, {}, [1], new Map([["pass", 1]])]) {
    assert.throws(() => statusGauge(plain, true, value), refused);
  }
  assert.deepEqual(statusGauge(plain, false, 0.001).at(-1), plain + '{synthetic="false"} 0.001');
  assert.deepEqual(statusGauge(plain, true, -0).at(-1), plain + '{synthetic="true"} 0');
  for (const [metric, [label, names]] of Object.entries(VOCABULARY)) {
    const counts = new Map(names.toReversed().map((name, index) => [name, index]));
    assert.deepEqual(statusGauge(metric, true, counts).slice(2),
      names.map(name => `${metric}{synthetic="true",${label}="${name}"} ${counts.get(name)}`));
    assert.equal(statusGauge(metric, true, null).length, 2);
    const without = new Map([...counts].slice(1));
    for (const value of [1, {}, new Map(), without, new Map([...counts, [INJECTION, 1]]), new Map([...without, [driftFixture.programId, 1]]),
      ...[NaN, Infinity, -1, 0.5, "1"].map(count => new Map([...counts, [names[0], count]]))]) {
      assert.throws(() => statusGauge(metric, true, value), refused);
    }
  }
});

test("the register collector validates real files and hides every failure", () => {
  const root = mkdtempSync(join(tmpdir(), "bark-ops-status-"));
  try {
    assert.deepEqual(frontierSamples(collectFrontier({ root, nowMs })), FRONTIER_DOWN);
    mkdirSync(join(root, "docs/handoff"), { recursive: true });
    mkdirSync(join(root, "docs/frontier"));
    writeFileSync(join(root, "docs/handoff/astra-A01-example.md"), frontierFixture.handoffs[0].text);
    const git = (...args) => assert.equal(spawnSync("git", args, { cwd: root }).status, 0);
    const commit = (...args) => git("-c", "user.name=synthetic", "-c", "user.email=synthetic@example.invalid",
      "-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", ...args);
    git("init", "-q");
    git("add", "-A");
    commit("-m", "astra-A01(example): synthetic", "-m", "Prompt: astra-A01\nGate: G6\nResult: pass");
    // A register that was never generated is missing, not empty.
    assert.deepEqual(frontierSamples(collectFrontier({ root, nowMs })), FRONTIER_DOWN);
    // The commit that adds a handoff leaves its row pending, so no counts.
    updateStatus({ root, write: true });
    assert.deepEqual(frontierSamples(collectFrontier({ root, nowMs })), FRONTIER_DOWN);
    commit("--allow-empty", "-m", "synthetic follow-up");
    updateStatus({ root, write: true });
    const path = join(root, "docs/frontier/STATUS.md");
    const markdown = readFileSync(path, "utf8");
    const healthy = frontierSamples(collectFrontier({ root, nowMs }));
    assert.equal(healthy.bark_frontier_status_register_valid, 1);
    assert.equal(healthy.bark_frontier_status_observed_timestamp_seconds, nowMs / 1_000);
    assert.equal(healthy["bark_frontier_status_prompts:pass"], 1);
    assert.deepEqual(frontierSamples(collectFrontier({ root, nowMs: NaN })), FRONTIER_DOWN);
    assert.doesNotMatch(collectFrontier(null), /synthetic="false"/);
    // An edited register is stale even if every row reads well.
    writeFileSync(path, markdown + PRIVATE_URL + "\n");
    assert.deepEqual(frontierSamples(collectFrontier({ root, nowMs })), FRONTIER_DOWN);
    writeFileSync(path, markdown);
    renameSync(path, join(root, "register.md"));
    symlinkSync(join(root, "register.md"), path);
    assert.deepEqual(frontierSamples(collectFrontier({ root, nowMs })), FRONTIER_DOWN);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("CLI hides the path and reason of an unreadable report", () => {
  const directory = mkdtempSync(join(tmpdir(), "bark-ops-status-"));
  try {
    const link = join(directory, "link.synthetic.json");
    symlinkSync(fileURLToPath(new URL("./program-drift.synthetic.json", import.meta.url)), link);
    for (const path of [join(directory, driftFixture.programId + ".synthetic.json"), link]) {
      const run = spawnSync(process.execPath, [fileURLToPath(new URL("./ops-status-metrics.mjs", import.meta.url)), "drift", path, "--max-age-seconds", "900"], { encoding: "utf8" });
      assert.equal(run.status, 0);
      assert.equal(run.stderr, "");
      assert.deepEqual(driftSamples(run.stdout), DRIFT_DOWN);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
