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
/** One plain-data copy, so every check and the renderer see the same values.
 * An accessor runs once here; functions, symbols and proxies are refused. */
const plainCopy = input => {
  try { return structuredClone(input); } catch { return requireValue(false, "policy is not plain data"); }
};
const keys = (o, list, section) => {
  requireValue(o && typeof o === "object" && !Array.isArray(o), section + " must be an object");
  for (const name of list) requireValue(Object.hasOwn(o, name), "missing policy field: " + section + "." + name);
  for (const name of Object.keys(o)) requireValue(list.includes(name), "unexpected policy field: " + section + "." + name);
};
const exact = (value, expected, reason) => requireValue(value === expected, reason);
const positive = (value, reason) => requireValue(Number.isSafeInteger(value) && value > 0, reason);
// An age limit as long as the budget window would hide a full window of stale
// evidence. This also refuses a millisecond value in a seconds field.
const budgetWindowSeconds = 30 * 86_400; // The fixed 30d window below.
const ageLimit = (value, reason) => {
  positive(value, reason);
  requireValue(value < budgetWindowSeconds, reason + " must be shorter than the budget window");
};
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

/** Refuses anything but a complete reference policy. Returns the checked plain
 * copy with freshness views in registry order; the input is never modified. */
export function validatePolicy(input) {
  const p = plainCopy(input);
  keys(p, ["schemaVersion", "synthetic", "policy", "window", "observationStep", "missingWindow", "alertFor",
    "readApi", "ingest", "freshness", "drift", "frontier", "syntheticCheck"], "policy");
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
  keys(api, ["job", "routes", "availability", "latency"], "readApi");
  exact(api.job, "bark-read-api", "read API job");
  routeSet(api.routes);
  const a = api.availability, l = api.latency;
  keys(a, ["metric", "objectiveBps", "errorBudgetBps"], "readApi.availability");
  keys(l, ["metric", "countMetric", "thresholdSeconds", "objectiveBps", "errorBudgetBps"], "readApi.latency");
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
  keys(p.ingest, ["metric", "thresholdSlots", "objectiveBps", "errorBudgetBps"], "ingest");
  exact(p.ingest.metric, "bark_ingest_lag_slots", "ingest lag metric");
  requireValue(telemetry.has(p.ingest.metric) && healthSample.includes(p.ingest.metric + " 17\n"), "unregistered or unemitted ingest metric");
  positive(p.ingest.thresholdSlots, "lag threshold"); budget(p.ingest);
  keys(p.freshness, ["metric", "views"], "freshness");
  exact(p.freshness.metric, "bark_view_freshness_age_seconds", "freshness metric");
  requireValue(telemetry.has(p.freshness.metric), "unregistered freshness metric");
  const views = p.freshness.views;
  requireValue(Array.isArray(views), "freshness.views must be a list");
  for (const row of views) {
    keys(row, ["view", "thresholdSeconds", "objectiveBps", "errorBudgetBps"], "freshness.views[]");
    requireValue(FRESHNESS_VIEWS.includes(row.view), "unregistered freshness view");
    requireValue(views.filter(other => other?.view === row.view).length === 1, "duplicate freshness view: " + row.view);
    ageLimit(row.thresholdSeconds, "freshness threshold"); budget(row);
    requireValue(healthSample.includes(p.freshness.metric + '{view="' + row.view + '"} 31\n'), "view does not emit registered freshness sample");
  }
  for (const view of FRESHNESS_VIEWS) requireValue(views.some(row => row.view === view), "missing freshness view: " + view);
  // The list is keyed by view name, so its input order carries no meaning.
  p.freshness.views = FRESHNESS_VIEWS.map(view => views.find(row => row.view === view));
  const statuses = metricNames(STATUS_METRIC_NAMES);
  for (const [section, row, job, available, timestamp, metric] of [
    ["drift", p.drift, "bark-program-drift", "bark_program_drift_reports_available", "bark_program_drift_report_timestamp_seconds", "bark_program_drift_programs"],
    ["frontier", p.frontier, "bark-frontier-status", "bark_frontier_status_register_valid", "bark_frontier_status_observed_timestamp_seconds", "bark_frontier_status_prompts"],
  ]) {
    keys(row, ["job", "availabilityMetric", "timestampMetric", "statusMetric", "maxAgeSeconds", "objectiveBps", "errorBudgetBps"], section);
    exact(row.job, job, "monitor job");
    exact(row.availabilityMetric, available, "monitor availability metric");
    exact(row.timestampMetric, timestamp, "monitor timestamp metric");
    exact(row.statusMetric, metric, "monitor status metric");
    ageLimit(row.maxAgeSeconds, "monitor max age"); budget(row);
    for (const name of [available, timestamp, metric]) requireValue(statuses.has(name), "unregistered status metric: " + name);
  }
  keys(p.syntheticCheck, ["job", "successMetric", "durationMetric", "routes", "timestampMetric", "maxAgeSeconds"], "syntheticCheck");
  exact(p.syntheticCheck.job, "bark-synthetic-check", "synthetic check job");
  routeSet(p.syntheticCheck.routes);
  exact(p.syntheticCheck.successMetric, "bark_synthetic_probe_success", "probe success metric");
  exact(p.syntheticCheck.durationMetric, "bark_synthetic_probe_duration_seconds", "probe duration metric");
  exact(p.syntheticCheck.timestampMetric, "bark_synthetic_probe_observed_timestamp_seconds", "probe timestamp metric");
  ageLimit(p.syntheticCheck.maxAgeSeconds, "probe max age");
  const synthetic = metricNames(SYNTHETIC_METRICS);
  for (const name of [p.syntheticCheck.successMetric, p.syntheticCheck.durationMetric, p.syntheticCheck.timestampMetric]) requireValue(synthetic.has(name), "unregistered synthetic metric: " + name);
  return p;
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

const anchor = name => name.toLowerCase();
const runbookLink = alert => "docs/runbooks/alerts.md#" + anchor(alert);

/** The alert names, group names and defects of one rule file.
 * Every defect is reported, so a caller can never mistake it for coverage.
 * Runbook anchors ignore case, so two names that differ only in case collide. */
function declaredAlerts(ruleFile) {
  const names = [], groups = [], issues = [];
  for (const group of Array.isArray(ruleFile?.groups) ? ruleFile.groups : []) {
    const label = typeof group?.name === "string" && group.name ? group.name : "(unnamed)";
    if (label === "(unnamed)") issues.push("rule group without a name");
    else if (groups.includes(label)) issues.push("duplicate rule group: " + label);
    else groups.push(label);
    const rules = Array.isArray(group?.rules) ? group.rules : [];
    if (!rules.length) issues.push("rule group declares no alerts: " + label);
    for (const rule of rules) {
      const name = rule?.alert;
      if (typeof name !== "string" || !/^Bark\w+$/.test(name)) { issues.push("rule without a Bark alert name in group: " + label); continue; }
      if (names.some(other => anchor(other) === anchor(name))) { issues.push("duplicate alert name: " + name); continue; }
      names.push(name);
      if (rule.annotations?.runbook !== runbookLink(name)) issues.push("alert does not link its runbook entry: " + name);
    }
  }
  if (!names.length) issues.push("rule file declares no alerts");
  return { names, groups, issues };
}

export function renderOps(input) {
  const p = validatePolicy(input);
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
          annotations: { summary, runbook: runbookLink(alert) } });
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
  const { issues } = declaredAlerts({ groups });
  requireValue(!issues.length, issues.join("; "));
  // JSON is also YAML 1.2 (and accepted by Prometheus's YAML parser). This
  // avoids a YAML serialization dependency and keeps expressions unambiguous.
  const files = new Map([["alerts.rules.yml", pretty({ groups })]]);
  for (const [path, body] of dashboards) files.set(path, pretty(body));
  return files;
}

/** Column-zero ATX headings. An entry is filled when text follows it before the
 * next heading of level one or two. Fenced blocks and HTML comments render no heading, so an
 * entry inside one does not count as runbook coverage. */
function runbookSections(text) {
  const sections = [];
  let owner, fence = "", comment = false;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (comment) { comment = !line.includes("-->"); continue; }
    const marker = /^ {0,3}(`{3,}(?!.*`)|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = "";
      else if (owner && line.trim()) owner.filled = true;
      continue;
    }
    if (marker) { fence = marker[1]; continue; }
    if (/^ {0,3}<!--/.test(line)) { comment = !line.includes("-->"); continue; }
    const heading = /^(#{1,6}) (.*)$/.exec(line);
    if (heading) {
      const section = { level: heading[1].length, title: heading[2].trim(), filled: false };
      sections.push(section);
      if (section.level <= 2) owner = section;
    } else if (owner && line.trim()) owner.filled = true;
  }
  return sections;
}

/** Lists every declared alert that lacks exactly one usable runbook entry.
 * An unreadable rule file or runbook is an issue, never an empty result. */
export function requiredRunbookAlerts(ruleFile, text) {
  const { names, issues } = declaredAlerts(ruleFile);
  if (!names.length) return issues;
  const sections = runbookSections(typeof text === "string" ? text : "");
  for (const name of names) {
    // A second heading with the same anchor, at any level, can capture the link.
    const matches = sections.filter(section => anchor(section.title) === anchor(name));
    if (!matches.some(section => section.level === 2 && section.title === name)) issues.push("missing runbook entry: " + name);
    else if (matches.length !== 1) issues.push("duplicate runbook entry: " + name);
    else if (!matches[0].filled) issues.push("empty runbook entry: " + name);
  }
  for (const { level, title } of sections) if (level === 2 && /^Bark\w+$/.test(title) && !names.includes(title)) {
    issues.push("unregistered runbook entry: " + title);
  }
  return issues;
}

/** Compare an explicitly supplied artifact directory (used only in the
 * temporary synthetic test). No implicit repository paths. The expected set
 * must itself be complete: the alert rules plus one dashboard per rule group. */
export function checkArtifacts(root, files, runbook) {
  let ruleFile;
  try { ruleFile = JSON.parse(files.get("alerts.rules.yml")); } catch { /* Reported as a rule file without alerts. */ }
  const issues = requiredRunbookAlerts(ruleFile, runbook);
  for (const group of declaredAlerts(ruleFile).groups) {
    if (!files.has("dashboards/" + group + ".json")) issues.push("no expected dashboard for rule group: " + group);
  }
  for (const [path, expected] of files) {
    let current;
    try { current = readFileSync(join(root, path), "utf8"); } catch (error) {
      issues.push((error?.code === "ENOENT" ? "missing " : "unreadable ") + path);
      continue;
    }
    if (current !== expected) issues.push("stale " + path);
  }
  // A directory that cannot be listed could hide an extra artifact.
  const unregistered = (dir, prefix, relevant, what) => {
    try {
      for (const name of readdirSync(dir).sort()) if (relevant(name) && !files.has(prefix + name)) issues.push("unregistered " + what + ": " + name);
    } catch { issues.push("cannot list artifacts for: " + what); }
  };
  unregistered(root, "", name => /\.rules\.ya?ml$/.test(name), "rule file");
  unregistered(join(root, "dashboards"), "dashboards/", () => true, "dashboard");
  return issues;
}

// No repository write or check CLI while the policy and generated artifacts
// await an authorized scope. Direct invocation must not silently pass.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.error("SLO artifact CLI unavailable; use the offline synthetic compiler tests.");
  process.exitCode = 2;
}
