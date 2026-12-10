/** Deterministic reference SLO compiler: explicit synthetic inputs only.
 * No repository policy, collector, network, output writer or production activation. */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ROUTES } from "@bark/api";
import { createObservabilityMetrics, FRESHNESS_VIEWS, OBSERVABILITY_METRICS, renderOperationalHealthMetrics } from "@bark/telemetry";
import { STATUS_METRIC_NAMES } from "./ops-status-metrics.mjs";
import { SYNTHETIC_METRICS } from "./synthetic-check.mjs";

const requiredRoutes = ["/health", "/trades", "/tokens/search"];
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const requireValue = (ok, reason) => { if (!ok) throw new Error("SLO policy: " + reason); };
const keys = (o, list) => requireValue(o && typeof o === "object" && !Array.isArray(o) &&
  equal(Object.keys(o).sort(), [...list].sort()), "unexpected or missing policy fields");
const exact = (value, expected, reason) => requireValue(value === expected, reason);
const positive = (value, reason) => requireValue(Number.isSafeInteger(value) && value > 0, reason);
const duration = (value, reason) => requireValue(typeof value === "string" && /^[1-9][0-9]{0,2}[mhd]$/.test(value), reason);
const budget = o => requireValue(Number.isInteger(o.objectiveBps) && o.objectiveBps > 0 &&
  o.objectiveBps < 10000 && o.errorBudgetBps === 10000 - o.objectiveBps, "budget must equal 10000 minus objective basis points");
const routeSet = values => {
  requireValue(equal(values, requiredRoutes), "reference route inventory changed");
  for (const path of values) requireValue(ROUTES.some(r => r.path === path && r.method === "GET" && r.auth === "none"),
    "route is not a registered public GET");
};

function metricNames(registry) {
  return new Set(Array.isArray(registry) ? registry.map(row => typeof row === "string" ? row : row.name) : Object.values(registry).flatMap(row =>
    typeof row === "string" ? [row] : [row.name]));
}

export function validatePolicy(p) {
  keys(p, ["schemaVersion", "synthetic", "policy", "window", "observationStep", "missingWindow", "alertFor",
    "readApi", "ingest", "freshness", "drift", "frontier", "syntheticCheck"]);
  exact(p.schemaVersion, 1, "unknown schema");
  exact(p.synthetic, true, "reference policy must be explicitly synthetic");
  exact(p.policy, "reference-only", "production policy not authorized");
  for (const field of ["window", "observationStep", "missingWindow", "alertFor"]) duration(p[field], field);
  // Fixed reference windows maintain the documented evaluation/scrape contract.
  exact(p.window, "30d", "budget window must be 30d");
  exact(p.observationStep, "1m", "observation step must be 1m");
  exact(p.missingWindow, "5m", "missing window must be 5m");
  exact(p.alertFor, "5m", "alert duration must be 5m");
  const api = p.readApi;
  keys(api, ["job", "routes", "availability", "latency"]);
  exact(api.job, "bark-read-api", "read API job");
  routeSet(api.routes);
  const a = api.availability, l = api.latency;
  keys(a, ["metric", "objectiveBps", "errorBudgetBps"]);
  keys(l, ["metric", "countMetric", "thresholdSeconds", "objectiveBps", "errorBudgetBps"]);
  exact(a.metric, "bark_http_requests_total", "availability metric");
  exact(l.metric, "bark_http_request_duration_seconds_bucket", "latency histogram metric");
  exact(l.countMetric, "bark_http_request_duration_seconds_count", "latency histogram count");
  budget(a); budget(l);
  exact(l.objectiveBps, 9500, "p95 objective");
  const sample = createObservabilityMetrics();
  sample.request("/trades", 200, 123);
  const lines = sample.exposition().split("\n");
  const emitted = new Set(lines.filter(line => !line.startsWith("#") && line.length).map(line => line.split(/[ {]/)[0]));
  for (const name of [a.metric, l.metric, l.countMetric]) requireValue(emitted.has(name), "HTTP metric is not emitted: " + name);
  requireValue(lines.some(line => line.startsWith(l.metric + "{") && line.includes('le="' + l.thresholdSeconds + '"')) &&
    Number.isFinite(l.thresholdSeconds) && l.thresholdSeconds > 0, "latency threshold must be an emitted finite bucket boundary");
  const telemetry = metricNames(OBSERVABILITY_METRICS);
  for (const name of [a.metric, l.metric, l.countMetric]) requireValue(telemetry.has(name), "unregistered HTTP metric");
  const healthSample = renderOperationalHealthMetrics({ ingestLagSlots: 17, viewAgeSeconds: Object.fromEntries(FRESHNESS_VIEWS.map(view => [view, 31])) });
  keys(p.ingest, ["metric", "thresholdSlots", "objectiveBps", "errorBudgetBps"]);
  exact(p.ingest.metric, "bark_ingest_lag_slots", "ingest lag metric");
  requireValue(telemetry.has(p.ingest.metric) && healthSample.includes(p.ingest.metric + " 17\n"), "unregistered or unemitted ingest metric");
  positive(p.ingest.thresholdSlots, "lag threshold"); budget(p.ingest);
  keys(p.freshness, ["metric", "views"]);
  exact(p.freshness.metric, "bark_view_freshness_age_seconds", "freshness metric");
  requireValue(telemetry.has(p.freshness.metric), "unregistered freshness metric");
  requireValue(equal(p.freshness.views.map(row => row.view).sort(), [...FRESHNESS_VIEWS].sort()), "freshness view coverage");
  for (const row of p.freshness.views) {
    keys(row, ["view", "thresholdSeconds", "objectiveBps", "errorBudgetBps"]);
    positive(row.thresholdSeconds, "freshness threshold"); budget(row);
    requireValue(healthSample.includes(p.freshness.metric + '{view="' + row.view + '"} 31\n'), "view does not emit registered freshness sample");
  }
  const statuses = metricNames(STATUS_METRIC_NAMES);
  for (const [row, job, available, timestamp, metric] of [
    [p.drift, "bark-program-drift", "bark_program_drift_reports_available", "bark_program_drift_report_timestamp_seconds", "bark_program_drift_programs"],
    [p.frontier, "bark-frontier-status", "bark_frontier_status_register_valid", "bark_frontier_status_observed_timestamp_seconds", "bark_frontier_status_prompts"],
  ]) {
    keys(row, ["job", "availabilityMetric", "timestampMetric", "statusMetric", "maxAgeSeconds", "objectiveBps", "errorBudgetBps"]);
    exact(row.job, job, "monitor job");
    exact(row.availabilityMetric, available, "monitor availability metric");
    exact(row.timestampMetric, timestamp, "monitor timestamp metric");
    exact(row.statusMetric, metric, "monitor status metric");
    positive(row.maxAgeSeconds, "monitor max age"); budget(row);
    for (const name of [available, timestamp, metric]) requireValue(statuses.has(name), "unregistered status metric: " + name);
  }
  keys(p.syntheticCheck, ["job", "successMetric", "durationMetric", "routes", "timestampMetric", "maxAgeSeconds"]);
  exact(p.syntheticCheck.job, "bark-synthetic-check", "synthetic check job");
  routeSet(p.syntheticCheck.routes);
  exact(p.syntheticCheck.successMetric, "bark_synthetic_probe_success", "probe success metric");
  exact(p.syntheticCheck.durationMetric, "bark_synthetic_probe_duration_seconds", "probe duration metric");
  exact(p.syntheticCheck.timestampMetric, "bark_synthetic_probe_observed_timestamp_seconds", "probe timestamp metric");
  positive(p.syntheticCheck.maxAgeSeconds, "probe max age");
  const synthetic = metricNames(SYNTHETIC_METRICS);
  for (const name of [p.syntheticCheck.successMetric, p.syntheticCheck.durationMetric, p.syntheticCheck.timestampMetric]) requireValue(synthetic.has(name), "unregistered synthetic metric: " + name);
}

const routeName = route => ({"/health": "Health", "/trades": "Trades", "/tokens/search": "TokenSearch"})[route];
const titleName = view => view.split("-").map(s => s[0].toUpperCase() + s.slice(1)).join("");
const decimal = bps => String(bps / 10000);
const pretty = value => JSON.stringify(value, null, 2) + "\n";
const select = (metric, job, lane, labels = []) => metric + "{" + [
  'job=' + JSON.stringify(job), 'synthetic=' + JSON.stringify(lane), ...labels,
].join(",") + "}";
const eq = (label, value) => label + "=" + JSON.stringify(value);
const panel = (id, title, expr, unit, description) => ({ id, title, expr, unit, description });
const budgetRemaining = (ratio, objective) => "((" + ratio + ") - " + decimal(objective.objectiveBps) + ") / " + decimal(objective.errorBudgetBps);
const absent = (query, window) => "absent_over_time(" + query + "[" + window + "])";
// A single scrape of an encountered counter is not a delta, so do not
// silently sum only the classes with sufficient samples. A never-encountered
// success class can contribute zero only against an observed denominator.
const sampleCount = (query, range) => "count_over_time(" + query + "[" + range + "])";
const countWindow = (query, range) => "(sum(increase(" + query + "[" + range + "])) unless count(" + sampleCount(query, range) + " < 2))";
const goodRatio = (good, total, query, range) => "((" + good + " or (0 * (" + total +
  " unless count(" + sampleCount(query, range) + ")))) / (" + total + " > 0))";

export function renderOps(p) {
  validatePolicy(p);
  const groups = [];
  const dashboards = new Map();
  const start = (name, title, scope) => {
    const rules = [], panels = [];
    groups.push({ name, interval: p.observationStep, rules });
    dashboards.set("dashboards/" + name + ".json", { schemaVersion: 1, synthetic: true,
      title, scope, budgetWindow: p.window, panels });
    return {
      alert(alert, expr, summary, severity = "warning") {
        rules.push({ alert, expr, for: p.alertFor, labels: { severity, scope, synthetic: scope === "report-only" ? "false" : "true" },
          annotations: { summary, runbook: "docs/runbooks/alerts.md#" + alert.toLowerCase() } });
      },
      panel(...args) { panels.push(panel(...args)); },
    };
  };
  const api = start("read-api", "Reference read API", "reference");
  const a = p.readApi.availability, l = p.readApi.latency;
  const job = p.readApi.job, lane = "true";
  for (const route of p.readApi.routes) {
    const label = eq("route", route), prefix = "Bark" + routeName(route);
    const req = select(a.metric, job, lane, [label]);
    const good = select(a.metric, job, lane, [label, eq("status_class", "2xx")]);
    const total30 = countWindow(req, p.window), totalShort = countWindow(req, p.missingWindow);
    const avail = goodRatio(countWindow(good, p.window), total30, good, p.window);
    api.alert(prefix + "AvailabilityLow", goodRatio(countWindow(good, p.missingWindow), totalShort, good, p.missingWindow) + " < " + decimal(a.objectiveBps), route + " recent observed 2xx fraction below SLO");
    api.alert(prefix + "AvailabilityBudget", avail + " < " + decimal(a.objectiveBps), route + " observed 2xx fraction below SLO");
    api.alert(prefix + "AvailabilityMissing", absent(req, p.missingWindow) + " or (" + totalShort + " == 0) or absent(" + totalShort + ")",
      route + " request observations absent or no measured requests");
    api.panel(prefix + "Availability", route + " observed 2xx ratio", avail, "ratio", "Only observed terminal requests; all non-2xx classes are misses.");
    api.panel(prefix + "AvailabilityBudget", route + " availability budget remaining", budgetRemaining(avail, a), "ratio", "1 = unused observed budget; negative = over budget; missing evidence is not compliance.");
    const bucket = select(l.metric, job, lane, [label]);
    const within = select(l.metric, job, lane, [label, eq("le", String(l.thresholdSeconds))]);
    const count = select(l.countMetric, job, lane, [label]);
    const totalDuration = countWindow(count, p.window);
    // Bucket and count are emitted together. Do not invent a bucket if it is absent.
    const ratio = "(" + countWindow(within, p.window) + " / (" + totalDuration + " > 0))";
    const p95 = "histogram_quantile(0.95, sum by (le) (rate(" + bucket + "[" + p.missingWindow + "])))";
    api.alert(prefix + "LatencyHigh", p95 + " > " + l.thresholdSeconds, route + " observed p95 duration exceeds threshold");
    api.alert(prefix + "LatencyBudget", ratio + " < " + decimal(l.objectiveBps), route + " observed latency budget exhausted");
    const recentDuration = countWindow(count, p.missingWindow);
    api.alert(prefix + "LatencyMissing", absent(within, p.missingWindow) + " or absent(" + recentDuration + ") or (" + recentDuration + " == 0) or (" + p95 + " != " + p95 + ")",
      route + " duration evidence unavailable");
    api.panel(prefix + "P95", route + " estimated p95", p95, "seconds", "Histogram interpolation; no traffic is unknown, not zero latency.");
    api.panel(prefix + "LatencyBudget", route + " latency budget remaining", budgetRemaining(ratio, l), "ratio", "Exact cumulative bucket fraction among observed durations; 5% misses budget.");
  }
  const ingest = start("ingest", "Reference ingest and view freshness", "reference");
  function gaugeSlo(metric, labels, threshold, objective, prefix, meaning, unit) {
    const q = select(metric, job, lane, labels);
    // One observation per evaluation minute. Use a conservative maximum if
    // an operator misconfigures more than one instance in this reference job.
    const value = "max(" + q + ")";
    const ratio = "avg_over_time((" + value + " <= bool " + threshold + ")[" + p.window + ":" + p.observationStep + "])";
    ingest.alert(prefix + "High", value + " > " + threshold, meaning + " exceeds threshold");
    ingest.alert(prefix + "Budget", ratio + " < " + decimal(objective.objectiveBps), meaning + " observed budget exhausted");
    ingest.alert(prefix + "Missing", absent(q, p.missingWindow), meaning + " evidence unavailable");
    ingest.panel(prefix, meaning, value, unit, "Absent observation is unknown.");
    ingest.panel(prefix + "Budget", meaning + " budget remaining", budgetRemaining(ratio, objective), "ratio",
      "Observed evaluation minutes only; missing observations cannot establish SLO compliance.");
  }
  gaugeSlo(p.ingest.metric, [], p.ingest.thresholdSlots, p.ingest, "BarkIngestLag", "Observed tip-to-checkpoint lag", "slots");
  for (const view of p.freshness.views) gaugeSlo(p.freshness.metric, [eq("view", view.view)], view.thresholdSeconds,
    view, "Bark" + titleName(view.view) + "Freshness", view.view + " age", "seconds");

  const status = start("status", "Drift and frontier report observations", "report-only");
  // These are actual read-only report/status observations, not evidence of
  // qualification. Synthetic reports are excluded from the observation lane.
  for (const [row, prefix, title] of [
    [p.drift, "BarkProgramDrift", "Devnet drift report"],
    [p.frontier, "BarkFrontierStatus", "Frontier register"],
  ]) {
    const availability = select(row.availabilityMetric, row.job, "false");
    const timestamp = select(row.timestampMetric, row.job, "false");
    const age = "time() - " + timestamp;
    status.alert(prefix + "Unavailable", "(" + availability + " != 1) or " + absent(availability, p.missingWindow) + " or " + absent(timestamp, p.missingWindow),
      title + " missing, invalid or unavailable");
    status.alert(prefix + "Stale", "(" + age + " > " + row.maxAgeSeconds + ") or (" + age + " < 0)",
      title + " timestamp stale or contradictory");
    // Availability 0 is an observed miss, even without a timestamp. A
    // missing availability sample is unknown; no fallback to a passing value.
    const fresh = "((" + age + " <= bool " + row.maxAgeSeconds + ") * (" + age + " >= bool 0))";
    const good = "((" + availability + " == bool 1) * " + fresh + ") or (0 * (" + availability + " != 1))";
    const statusRatio = "avg_over_time((min(" + good + "))[" + p.window + ":" + p.observationStep + "])";
    status.alert(prefix + "FreshnessBudget", statusRatio + " < " + decimal(row.objectiveBps),
      title + " observed fresh-report budget exhausted");
    status.panel(prefix + "FreshnessBudget", title + " observation budget remaining", budgetRemaining(statusRatio, row), "ratio",
      "Observed minutes with available, non-stale report; missing observations are unknown, not qualification.");
    status.panel(prefix + "Availability", title + " availability", availability, "boolean", "1 = available observation, not qualified; 0 = explicitly unavailable.");
    status.panel(prefix + "Age", title + " observation age", age, "seconds", "No refresh from repeating stale exporter output.");
    status.panel(prefix + "States", title + " disposition counts", select(row.statusMetric, row.job, "false"), "count", "Reported dispositions, never gate approval.");
  }
  const drift = p.drift;
  status.alert("BarkProgramDriftDetected", select(drift.statusMetric, drift.job, "false", ['status=~"upgraded|authority-changed|idl-mismatch"']) + " > 0", "Observed deployment pin discrepancy");
  status.alert("BarkProgramDriftEvidenceMissing", select(drift.statusMetric, drift.job, "false", [eq("status", "unavailable")]) + " > 0", "One or more devnet deployment observations unavailable");
  const frontier = p.frontier;
  status.alert("BarkFrontierStatusPending", select(frontier.statusMetric, frontier.job, "false", ['result=~"pass-with-limitations|stop|blocked|decision-needed|skipped|unknown"']) + " > 0", "Register contains non-pass dispositions; review open work");

  const synthetic = start("synthetic-check", "Synthetic read route checks", "synthetic");
  for (const route of p.syntheticCheck.routes) {
    const prefix = "BarkSynthetic" + routeName(route);
    const s = select(p.syntheticCheck.successMetric, p.syntheticCheck.job, "true", [eq("route", route)]);
    const d = select(p.syntheticCheck.durationMetric, p.syntheticCheck.job, "true", [eq("route", route)]);
    synthetic.alert(prefix + "Failed", s + " != 1", route + " explicitly failed synthetic check");
    const t = select(p.syntheticCheck.timestampMetric, p.syntheticCheck.job, "true", [eq("route", route)]);
    synthetic.alert(prefix + "Missing", absent(s, p.missingWindow) + " or " + absent(t, p.missingWindow) +
      " or (time() - " + t + " > " + p.syntheticCheck.maxAgeSeconds + ") or (time() - " + t + " < 0)",
      route + " synthetic observation missing, stale or contradictory");
    synthetic.panel(prefix + "Success", route + " synthetic result", s, "boolean", "Synthetic only, never qualification.");
    synthetic.panel(prefix + "Duration", route + " synthetic duration", d, "seconds", "Synthetic only; missing duration is unknown.");
  }
  // JSON is also YAML 1.2 (and accepted by Prometheus's YAML parser). This
  // avoids a YAML serialization dependency and keeps expressions unambiguous.
  const files = new Map([["alerts.rules.yml", pretty({ groups })]]);
  for (const [path, body] of dashboards) files.set(path, pretty(body));
  return files;
}

export function requiredRunbookAlerts(ruleFile, text) {
  const expected = ruleFile.groups.flatMap(g => g.rules.map(r => r.alert));
  const headings = [...text.matchAll(/^## (Bark\w+)$/gm)].map(m => m[1]);
  return [...expected.filter(name => headings.filter(h => h === name).length !== 1).map(name => "missing/duplicate runbook entry: " + name),
    ...headings.filter(name => !expected.includes(name)).map(name => "unregistered runbook entry: " + name)];
}

/** Compare an explicitly supplied artifact directory (used only in the
 * temporary synthetic test). No implicit repository paths. */
export function checkArtifacts(root, files, runbook) {
  const issues = requiredRunbookAlerts(JSON.parse(files.get("alerts.rules.yml")), runbook);
  for (const [path, expected] of files) {
    let current;
    try { current = readFileSync(join(root, path), "utf8"); } catch { /* Missing is drift. */ }
    if (current !== expected) issues.push("missing or stale " + path);
  }
  const dir = join(root, "dashboards");
  try {
    for (const name of readdirSync(dir)) if (!files.has("dashboards/" + name)) issues.push("unregistered dashboard: " + name);
  } catch { /* Missing expected files already diagnosed. */ }
  return issues;
}

// No repository write or check CLI while the policy and generated artifacts
// await an authorized scope. Direct invocation must not silently pass.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.error("SLO artifact CLI unavailable; use the offline synthetic compiler tests.");
  process.exitCode = 2;
}
