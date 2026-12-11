import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { buildStatus } from "./frontier-status.mjs";
import { runDrift } from "./program-drift.mjs";
import { driftMetrics, frontierMetrics, STATUS_METRIC_NAMES } from "./ops-status-metrics.mjs";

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
const report = () => runDrift({
  manifest, env: { BARK_DRIFT_ENABLED: "1", BARK_DRIFT_DEVNET_RPC_URL: "https://api.devnet.solana.com/" },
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
