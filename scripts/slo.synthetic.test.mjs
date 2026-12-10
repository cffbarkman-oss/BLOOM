import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { renderOps, validatePolicy, checkArtifacts, requiredRunbookAlerts } from "./slo.mjs";

// Invented test vector, not a repository SLO or proposed owner decisions.
// Only tests supply these numeric bounds; the compiler has no defaults.
const policy = () => ({
  schemaVersion: 1, synthetic: true, policy: "reference-only",
  window: "30d", observationStep: "1m", missingWindow: "5m", alertFor: "5m",
  readApi: {
    job: "bark-read-api", routes: ["/health", "/trades", "/tokens/search"],
    availability: { metric: "bark_http_requests_total", objectiveBps: 9975, errorBudgetBps: 25 },
    latency: { metric: "bark_http_request_duration_seconds_bucket", countMetric: "bark_http_request_duration_seconds_count",
      thresholdSeconds: 0.5, objectiveBps: 9500, errorBudgetBps: 500 },
  },
  ingest: { metric: "bark_ingest_lag_slots", thresholdSlots: 77, objectiveBps: 9975, errorBudgetBps: 25 },
  freshness: {
    metric: "bark_view_freshness_age_seconds",
    views: [
      { view: "journal-events", thresholdSeconds: 55, objectiveBps: 9975, errorBudgetBps: 25 },
      { view: "indexer-cycle", thresholdSeconds: 89, objectiveBps: 9975, errorBudgetBps: 25 },
      { view: "projection-checkpoint", thresholdSeconds: 121, objectiveBps: 9975, errorBudgetBps: 25 },
    ],
  },
  drift: { job: "bark-program-drift", availabilityMetric: "bark_program_drift_reports_available",
    timestampMetric: "bark_program_drift_report_timestamp_seconds", statusMetric: "bark_program_drift_programs",
    maxAgeSeconds: 123, objectiveBps: 9975, errorBudgetBps: 25 },
  frontier: { job: "bark-frontier-status", availabilityMetric: "bark_frontier_status_register_valid",
    timestampMetric: "bark_frontier_status_observed_timestamp_seconds", statusMetric: "bark_frontier_status_prompts",
    maxAgeSeconds: 234, objectiveBps: 9975, errorBudgetBps: 25 },
  syntheticCheck: { job: "bark-synthetic-check", successMetric: "bark_synthetic_probe_success",
    durationMetric: "bark_synthetic_probe_duration_seconds", routes: ["/health", "/trades", "/tokens/search"],
    timestampMetric: "bark_synthetic_probe_observed_timestamp_seconds", maxAgeSeconds: 345 },
});
test("reference SLO maps every route, view and monitor to registered emitted series", () => {
  const p = policy();
  assert.equal(p.synthetic, true);
  validatePolicy(p);
  const output = renderOps(p);
  assert.ok(output.has("alerts.rules.yml"));
  assert.ok(output.has("dashboards/read-api.json"));
  assert.ok(output.has("dashboards/ingest.json"));
  assert.ok(output.has("dashboards/status.json"));
  assert.ok(output.has("dashboards/synthetic-check.json"));
  assert.equal(output.size, 5);
});

test("SLO validation refuses unknown metrics, unauthorized routes, invalid budgets and unregistered views", () => {
  assert.throws(() => validatePolicy(undefined));
  for (const mutate of [
    p => p.ingest.metric = "imaginary_metric",
    p => p.readApi.routes.push("/orders"),
    p => p.readApi.availability.errorBudgetBps = 0,
    p => p.readApi.latency.thresholdSeconds = 0.333,
    p => p.freshness.views.push({...p.freshness.views[0], view:"arbitrary"}),
    p => p.freshness.views.pop(),
    p => p.window = "1m) or vector(1)",
    p => p.synthetic = false,
    p => p.drift.statusMetric = p.frontier.statusMetric,
  ]) {
    const p = policy();
    mutate(p);
    assert.throws(() => validatePolicy(p));
  }
});

test("rules handle sparse successes, unknown samples, p95 buckets and separate synthetic lane", () => {
  const rendered = JSON.parse(renderOps(policy()).get("alerts.rules.yml"));
  const rules = rendered.groups.flatMap(g => g.rules);
  const byName = Object.fromEntries(rules.map(r => [r.alert, r]));
  assert.equal(Object.keys(byName).length, rules.length);
  assert.match(byName.BarkTradesAvailabilityBudget.expr, /or \(0 \*/);
  assert.match(byName.BarkTradesAvailabilityBudget.expr, /unless count\(count_over_time/);
  assert.match(byName.BarkTradesAvailabilityBudget.expr, /count_over_time.*< 2/);
  assert.match(byName.BarkTradesAvailabilityMissing.expr, /absent_over_time/);
  assert.match(byName.BarkTradesAvailabilityMissing.expr, /== 0/);
  assert.match(byName.BarkTradesLatencyHigh.expr, /histogram_quantile\(0\.95/);
  assert.match(byName.BarkTradesLatencyBudget.expr, /le="0.5"/);
  assert.match(byName.BarkIngestLagBudget.expr, /avg_over_time/);
  assert.match(byName.BarkJournalEventsFreshnessMissing.expr, /absent_over_time/);
  assert.match(byName.BarkProgramDriftFreshnessBudget.expr, /avg_over_time/);
  assert.match(byName.BarkFrontierStatusFreshnessBudget.expr, /avg_over_time/);
  assert.match(byName.BarkProgramDriftStale.expr, /time\(\) - bark_program_drift_report_timestamp_seconds/);
  assert.match(byName.BarkFrontierStatusUnavailable.expr, /synthetic="false"/);
  assert.match(byName.BarkSyntheticHealthFailed.expr, /synthetic="true"/);
  assert.ok(rules.filter(r => r.labels.scope === "reference").every(r => r.expr.includes('synthetic="true"')));
  assert.ok(rules.every(r => r.labels.synthetic === (r.labels.scope === "report-only" ? "false" : "true")));
  assert.ok(rules.every(r => r.annotations.runbook.endsWith("#" + r.alert.toLowerCase())));
});

test("generation is deterministic and drift rejects missing, changed or extra artifacts and missing runbook entry", () => {
  const root = mkdtempSync(join(tmpdir(), "slo.synthetic."));
  try {
    const files = renderOps(policy());
    assert.deepEqual(files, renderOps(policy()));
    mkdirSync(join(root, "dashboards"), { recursive: true });
    for (const [path, contents] of files) writeFileSync(join(root, path), contents);
    const runbook = readFileSync(new URL("../docs/runbooks/alerts.md", import.meta.url), "utf8");
    const rendered = JSON.parse(files.get("alerts.rules.yml"));
    assert.deepEqual(requiredRunbookAlerts(rendered, runbook), []);
    assert.deepEqual(checkArtifacts(root, files, runbook), []);
    writeFileSync(join(root, "alerts.rules.yml"), "{}");
    writeFileSync(join(root, "dashboards/extra.json"), "{}");
    rmSync(join(root, "dashboards/status.json"));
    const errors = checkArtifacts(root, files, runbook.replace("## BarkTradesLatencyHigh", "## Wrong"));
    assert.equal(errors.length, 4);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Scope guard: neither previously advertised command can read or write
// repository artifacts. This assertion uses an empty temporary directory.
test("SLO artifact CLI refuses both check and write until artifact scope is authorized", () => {
  const root = mkdtempSync(join(tmpdir(), "slo.synthetic.cli."));
  try {
    const script = fileURLToPath(new URL("./slo.mjs", import.meta.url));
    for (const arg of ["--check", "--write"]) {
      const run = spawnSync(process.execPath, [script, arg], { cwd: root, encoding: "utf8" });
      assert.equal(run.status, 2);
      assert.equal(run.stdout, "");
      assert.match(run.stderr, /SLO artifact CLI unavailable/);
      assert.deepEqual(readdirSync(root), []);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
