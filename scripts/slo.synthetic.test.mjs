import assert from "node:assert/strict";
import { test } from "node:test";
import fs, { readFileSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import net from "node:net";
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

const refused = (mutate, reason, label) => {
  const p = policy();
  mutate(p);
  assert.throws(() => validatePolicy(p), reason, "validate: " + label);
  assert.throws(() => renderOps(p), reason, "render: " + label);
};
/** Every object in the policy, with a function that finds it in another copy of the policy. */
const sections = (value, name = "policy", find = p => p) => value && typeof value === "object"
  ? [...(Array.isArray(value) ? [] : [{ name, find, fields: Object.keys(value) }]),
    ...Object.keys(value).flatMap(key => sections(value[key], name + "." + key, p => find(p)[key]))]
  : [];

test("every policy field is required and unknown fields are refused", () => {
  const all = sections(policy());
  assert.equal(all.length, 12);
  for (const { name, find, fields } of all) {
    for (const field of fields) {
      refused(p => { delete find(p)[field]; }, /^Error: SLO policy: missing policy field: /, name + " without " + field);
      for (const value of [undefined, null, {}, [], ""]) {
        refused(p => { find(p)[field] = value; }, /^Error: SLO policy: /, name + "." + field + " replaced");
      }
    }
    refused(p => { find(p).extra = 1; }, /^Error: SLO policy: unexpected policy field: .*\.extra$/, name + " with an extra field");
  }
  for (const [value, reason] of [
    ...[undefined, null, 1, "policy", [], [policy()]].map(value => [value, /policy must be an object$/]),
    [new Map(Object.entries(policy())), /missing policy field: policy\.schemaVersion$/],
    ...[() => policy(), new Proxy(policy(), {}), { ...policy(), extra() {} }].map(value => [value, /policy is not plain data$/]),
    [Object.create(policy()), /missing policy field: policy\.schemaVersion$/],
  ]) for (const use of [validatePolicy, renderOps]) assert.throws(() => use(value), reason);
});

const objectives = [
  ["availability", p => p.readApi.availability], ["latency", p => p.readApi.latency], ["ingest", p => p.ingest],
  ...[0, 1, 2].map(i => ["view " + i, p => p.freshness.views[i]]), ["drift", p => p.drift], ["frontier", p => p.frontier],
];

test("objectives outside the open interval, fractions, percentages and unbalanced budgets are refused everywhere", () => {
  for (const [name, find] of objectives) {
    // The budget always balances here: only the objective is wrong.
    for (const bps of [0, -0, -1, 10000, 10001, 0.9975, 99.75, 9975.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER]) {
      refused(p => { Object.assign(find(p), { objectiveBps: bps, errorBudgetBps: 10000 - bps }); }, /budget must equal 10000/, name + " " + bps);
    }
    for (const bps of ["9975", 9975n, true, [9975]]) refused(p => { find(p).objectiveBps = bps; }, /budget must equal 10000/, name + " " + typeof bps);
    for (const delta of [-1, 1, 0.5, NaN]) refused(p => { find(p).errorBudgetBps += delta; }, /budget must equal 10000/, name + " budget");
    refused(p => { find(p).errorBudgetBps = String(find(p).errorBudgetBps); }, /budget must equal 10000/, name + " text budget");
  }
});

test("the narrowest valid objectives render as exact decimals", () => {
  for (const [bps, objective, remaining] of [[1, "0.0001", "0.9999"], [3333, "0.3333", "0.6667"], [9999, "0.9999", "0.0001"]]) {
    const p = policy();
    // Latency stays at its fixed p95 objective.
    for (const [name, find] of objectives) if (name !== "latency") Object.assign(find(p), { objectiveBps: bps, errorBudgetBps: 10000 - bps });
    const files = renderOps(p);
    const rules = JSON.parse(files.get("alerts.rules.yml")).groups.flatMap(g => g.rules);
    for (const alert of ["BarkHealthAvailabilityBudget", "BarkIngestLagBudget", "BarkProgramDriftFreshnessBudget"]) {
      assert.ok(rules.find(r => r.alert === alert).expr.endsWith(" < " + objective), alert);
    }
    const panel = JSON.parse(files.get("dashboards/ingest.json")).panels.find(row => row.id === "BarkIngestLagBudget");
    assert.ok(panel.expr.endsWith(" - " + objective + ") / " + remaining));
  }
});

test("windows, thresholds and age limits must be positive and inside the budget window", () => {
  for (const field of ["window", "observationStep", "missingWindow", "alertFor"]) {
    for (const value of ["0m", "-5m", "00m", "1.5m", "5", "5s", "5M", " 5m", "5m\n", "1000d", 5, 0, -5, ["5m"], "7d"]) {
      refused(p => { p[field] = value; }, /^Error: SLO policy: /, field + " " + JSON.stringify(value));
    }
  }
  const invalid = [0, -0, -1, 1.5, NaN, Infinity, "60", 60n, 2 ** 53];
  const ages = [
    ...[0, 1, 2].map(i => [p => p.freshness.views[i], "thresholdSeconds", /freshness threshold/]),
    [p => p.drift, "maxAgeSeconds", /monitor max age/], [p => p.frontier, "maxAgeSeconds", /monitor max age/],
    [p => p.syntheticCheck, "maxAgeSeconds", /probe max age/],
  ];
  for (const [find, field, reason] of [...ages, [p => p.ingest, "thresholdSlots", /lag threshold/]]) {
    for (const value of invalid) refused(p => { find(p)[field] = value; }, reason, field + " " + String(value));
  }
  const window = 30 * 24 * 60 * 60;
  for (const [find, field, reason] of ages) {
    // The last value is a clock reading in milliseconds, not seconds.
    for (const value of [window, window + 1, 1_766_480_000_000]) refused(p => { find(p)[field] = value; }, reason, field + " " + value);
    for (const value of [1, window - 1]) {
      const p = policy();
      find(p)[field] = value;
      validatePolicy(p);
      assert.ok(renderOps(p).get("alerts.rules.yml").includes(" > " + value), field + " " + value + " reaches a rule");
    }
  }
  for (const value of [0, -0.5, NaN, Infinity, "0.5", 0.333]) {
    refused(p => { p.readApi.latency.thresholdSeconds = value; }, /latency threshold/, "bucket " + String(value));
  }
});

test("duplicate, missing and unregistered views, routes and monitors are refused", () => {
  for (const [mutate, reason] of [
    [p => { p.freshness.views.push({ ...p.freshness.views[0] }); }, /duplicate freshness view: journal-events$/],
    [p => { p.freshness.views[1] = { ...p.freshness.views[2], thresholdSeconds: 9 }; }, /duplicate freshness view: projection-checkpoint$/],
    [p => { p.freshness.views.splice(1, 1); }, /missing freshness view: indexer-cycle$/],
    [p => { p.freshness.views = []; }, /missing freshness view: journal-events$/],
    [p => { delete p.freshness.views[1]; }, /freshness\.views\[\] must be an object$/],
    [p => { p.freshness.views = { ...p.freshness.views }; }, /freshness\.views must be a list$/],
    [p => { p.freshness.views[0].view = "Journal-Events"; }, /unregistered freshness view$/],
    [p => { p.freshness.views[0].view = ["journal-events"]; }, /unregistered freshness view$/],
    [p => { p.readApi.routes[2] = "/trades"; }, /reference route inventory changed$/],
    [p => { p.syntheticCheck.routes.push("/health"); }, /reference route inventory changed$/],
    [p => { p.syntheticCheck.routes.reverse(); }, /reference route inventory changed$/],
    [p => { p.frontier = { ...p.drift }; }, /monitor job$/],
  ]) refused(mutate, reason, String(reason));
});

/** Same data with every object's keys inserted in the order given by `sort`. */
const reordered = (value, sort) => Array.isArray(value) ? value.map(row => reordered(row, sort))
  : value && typeof value === "object" ? Object.fromEntries(sort(Object.keys(value)).map(key => [key, reordered(value[key], sort)])) : value;

test("output bytes and file order ignore key order and view order, and the input stays untouched", () => {
  const expected = [...renderOps(policy())];
  const orders = [keys => keys.sort(), keys => keys.sort().reverse(), keys => [...keys.slice(3), ...keys.slice(0, 3)]];
  const views = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const sort of orders) for (const order of views) {
    const p = reordered(policy(), sort);
    p.freshness.views = order.map(i => p.freshness.views[i]);
    const before = JSON.stringify(p);
    // Arrays of [path, bytes] pairs also compare the file order.
    assert.deepEqual([...renderOps(p)], expected);
    assert.equal(JSON.stringify(p), before);
    assert.deepEqual(validatePolicy(p), policy());
  }
  const freeze = value => { if (value && typeof value === "object") Object.values(value).forEach(freeze); return Object.freeze(value); };
  assert.deepEqual([...renderOps(freeze(policy()))], expected);
});

test("a view registry that grows into a repeated alert name stops the compiler", async () => {
  // Alert names drop the dashes and case of a view name, so two registered
  // views can collide. Load a second compiler against such a registry.
  let patched = 0;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const found = next(specifier, context);
      return context.parentURL?.endsWith("?grown") && found.url.startsWith("file:") ? { ...found, url: found.url + "?grown" } : found;
    },
    load(url, context, next) {
      const loaded = next(url, context);
      if (!url.endsWith("/observability.js?grown")) return loaded;
      const source = String(loaded.source).replace('"projection-checkpoint"]', () => { patched++; return '"projection-checkpoint", "projection-Checkpoint"]'; });
      return { ...loaded, source };
    },
  });
  try {
    const grown = await import("./slo.mjs?grown");
    assert.equal(patched, 1);
    const p = policy();
    assert.throws(() => grown.validatePolicy(p), /missing freshness view: projection-Checkpoint$/);
    p.freshness.views.push({ ...p.freshness.views[2], view: "projection-Checkpoint" });
    assert.equal(grown.validatePolicy(p).freshness.views.length, 4);
    assert.throws(() => grown.renderOps(p), /^Error: SLO policy: duplicate alert name: BarkProjectionCheckpointFreshnessHigh; /);
  } finally { hooks.deregister(); }
});

test("a policy value that changes between reads never reaches a rule", () => {
  for (let honest = 0; honest < 6; honest++) {
    const p = policy();
    let reads = 0;
    Object.defineProperty(p.ingest, "thresholdSlots", { enumerable: true, get: () => reads++ < honest ? 77 : "0) or vector(1" });
    if (honest === 0) assert.throws(() => renderOps(p), /lag threshold/);
    else assert.equal(renderOps(p).get("alerts.rules.yml").includes("vector(1"), false);
    assert.equal(reads, 1);
  }
});

const link = alert => ({ alert, annotations: { runbook: "docs/runbooks/alerts.md#" + alert.toLowerCase() } });
const ruleFile = (...alerts) => ({ groups: [{ name: "one", rules: alerts.map(link) }] });
const entry = (name, body = "What to do.") => "## " + name + "\n\n" + body + "\n\n";

test("a declared alert needs exactly one visible, filled runbook section", () => {
  const good = entry("BarkAlpha") + entry("BarkBeta");
  const rules = ruleFile("BarkAlpha", "BarkBeta");
  for (const [label, text, issues] of [
    ["complete", good, []],
    ["windows line endings", good.replaceAll("\n", "\r\n"), []],
    ["subsections and a command block as content", "## BarkAlpha\n### Steps\n```sh\n## a comment\n```\n" + entry("BarkBeta"), []],
    ["inline code is not a fence", "```x``` text\n" + good, []],
    ["absent", entry("BarkBeta"), ["missing runbook entry: BarkAlpha"]],
    ["wrong level", good.replace("## BarkAlpha", "### BarkAlpha"), ["missing runbook entry: BarkAlpha"]],
    ["wrong case", good.replace("## BarkAlpha", "## Barkalpha"), ["missing runbook entry: BarkAlpha", "unregistered runbook entry: Barkalpha"]],
    ["longer name", good.replace("## BarkAlpha", "## BarkAlphaOld"), ["missing runbook entry: BarkAlpha", "unregistered runbook entry: BarkAlphaOld"]],
    ["only mentioned in prose", good.replace("## BarkAlpha", "See ## BarkAlpha"), ["missing runbook entry: BarkAlpha"]],
    ["inside a backtick fence", "```md\n" + entry("BarkAlpha") + "```\n" + entry("BarkBeta"), ["missing runbook entry: BarkAlpha"]],
    ["fence not closed by a shorter one", "~~~~\n~~~\n" + entry("BarkAlpha") + "~~~~\n" + entry("BarkBeta"), ["missing runbook entry: BarkAlpha"]],
    ["fence not closed by the other marker", "~~~\n```\n" + entry("BarkAlpha") + "~~~\n" + entry("BarkBeta"), ["missing runbook entry: BarkAlpha"]],
    ["fence not closed by an info string", "```\n```sh\n" + entry("BarkAlpha") + "```\n" + entry("BarkBeta"), ["missing runbook entry: BarkAlpha"]],
    ["fence closed by a longer one", "```\n`````  \n" + good, []],
    ["after an unclosed fence", entry("BarkAlpha") + "```\n" + entry("BarkBeta"), ["missing runbook entry: BarkBeta"]],
    ["commented out", "<!--\n" + entry("BarkAlpha") + "-->\n" + entry("BarkBeta"), ["missing runbook entry: BarkAlpha"]],
    ["twice", good + entry("BarkAlpha"), ["duplicate runbook entry: BarkAlpha"]],
    ["same anchor at another level", "# barkalpha\n" + good, ["duplicate runbook entry: BarkAlpha"]],
    ["heading only", "## BarkAlpha\n\n" + entry("BarkBeta"), ["empty runbook entry: BarkAlpha"]],
    ["heading with a comment only", entry("BarkAlpha", "<!-- later -->") + entry("BarkBeta"), ["empty runbook entry: BarkAlpha"]],
    ["heading only at the end", entry("BarkAlpha") + "## BarkBeta", ["empty runbook entry: BarkBeta"]],
    ["extra", good + entry("BarkGamma"), ["unregistered runbook entry: BarkGamma"]],
    ["empty runbook", "", ["missing runbook entry: BarkAlpha", "missing runbook entry: BarkBeta"]],
    ["no runbook", undefined, ["missing runbook entry: BarkAlpha", "missing runbook entry: BarkBeta"]],
  ]) assert.deepEqual(requiredRunbookAlerts(rules, text), issues, label);
});

test("a rule file that hides, repeats or mislinks an alert is an issue, never full coverage", () => {
  const text = entry("BarkAlpha");
  assert.deepEqual(requiredRunbookAlerts(ruleFile("BarkAlpha"), text), []);
  for (const empty of [undefined, null, {}, [], "", { groups: null }, { groups: [] }, { groups: {} }]) {
    assert.deepEqual(requiredRunbookAlerts(empty, ""), ["rule file declares no alerts"]);
  }
  const alpha = link("BarkAlpha");
  for (const [groups, issues] of [
    [[{ name: "one", rules: [alpha, alpha] }], ["duplicate alert name: BarkAlpha"]],
    [[{ name: "one", rules: [alpha] }, { name: "two", rules: [link("BarkALPHA")] }], ["duplicate alert name: BarkALPHA"]],
    [[{ name: "one", rules: [alpha] }, { name: "one", rules: [link("BarkBeta")] }], ["duplicate rule group: one", "missing runbook entry: BarkBeta"]],
    [[{ name: "one", rules: [alpha] }, { name: "two", rules: [] }], ["rule group declares no alerts: two"]],
    [[{ name: "one", rules: [alpha] }, null], ["rule group without a name", "rule group declares no alerts: (unnamed)"]],
    [[{ name: "one", rules: [alpha, { record: "bark:ratio" }, link("Other"), null] }], Array(3).fill("rule without a Bark alert name in group: one")],
    [[{ name: "one", rules: [{ ...alpha, annotations: link("BarkBeta").annotations }] }], ["alert does not link its runbook entry: BarkAlpha"]],
    [[{ name: "one", rules: [{ alert: "BarkAlpha" }] }], ["alert does not link its runbook entry: BarkAlpha"]],
  ]) assert.deepEqual(requiredRunbookAlerts({ groups }, text), issues);
});

const withArtifacts = run => {
  const root = mkdtempSync(join(tmpdir(), "slo.synthetic.artifacts."));
  try {
    const files = renderOps(policy());
    mkdirSync(join(root, "dashboards"));
    for (const [path, contents] of files) writeFileSync(join(root, path), contents);
    const runbook = readFileSync(new URL("../docs/runbooks/alerts.md", import.meta.url), "utf8");
    assert.deepEqual(checkArtifacts(root, files, runbook), []);
    run({ root, files, runbook });
  } finally { rmSync(root, { recursive: true, force: true }); }
};

test("each missing, stale, unreadable or extra artifact is named and blocks a clean result", () => withArtifacts(({ root, files, runbook }) => {
  for (const [path, contents] of files) {
    const target = join(root, path);
    for (const drift of [contents + " ", contents.slice(0, -1), "\ufeff" + contents, contents.replace("Bark", "bark"), ""]) {
      writeFileSync(target, drift);
      assert.deepEqual(checkArtifacts(root, files, runbook), ["stale " + path]);
    }
    rmSync(target);
    assert.deepEqual(checkArtifacts(root, files, runbook), ["missing " + path]);
    mkdirSync(target);
    assert.deepEqual(checkArtifacts(root, files, runbook), ["unreadable " + path]);
    rmSync(target, { recursive: true });
    writeFileSync(target, contents);
  }
  for (const [path, issue] of [
    ["old.rules.yml", "unregistered rule file: old.rules.yml"], ["old.rules.yaml", "unregistered rule file: old.rules.yaml"],
    ["dashboards/old.json", "unregistered dashboard: old.json"], ["dashboards/notes", "unregistered dashboard: notes"],
  ]) {
    writeFileSync(join(root, path), "{}");
    assert.deepEqual(checkArtifacts(root, files, runbook), [issue]);
    rmSync(join(root, path));
  }
  // Other files beside the rules, such as a future policy, are not artifacts.
  writeFileSync(join(root, "README.md"), "");
  assert.deepEqual(checkArtifacts(root, files, runbook), []);
  for (const alert of ["BarkHealthAvailabilityLow", "BarkFrontierStatusPending", "BarkSyntheticTokenSearchMissing"]) {
    assert.deepEqual(checkArtifacts(root, files, runbook.replace("## " + alert + "\n", "")), ["missing runbook entry: " + alert]);
  }
}));

test("an incomplete expected set or an unlistable directory is never clean", t => withArtifacts(({ root, files, runbook }) => {
  const without = path => new Map([...files].filter(([name]) => name !== path));
  assert.deepEqual(checkArtifacts(root, without("alerts.rules.yml"), runbook), ["rule file declares no alerts", "unregistered rule file: alerts.rules.yml"]);
  assert.deepEqual(checkArtifacts(root, new Map([...files, ["alerts.rules.yml", "{"]]), runbook), ["rule file declares no alerts", "stale alerts.rules.yml"]);
  rmSync(join(root, "dashboards/status.json"));
  assert.deepEqual(checkArtifacts(root, without("dashboards/status.json"), runbook), ["no expected dashboard for rule group: status"]);
  assert.deepEqual(checkArtifacts(root, new Map([...files, ["dashboards/status.json", undefined]]), runbook), ["missing dashboards/status.json"]);
  writeFileSync(join(root, "dashboards/status.json"), files.get("dashboards/status.json"));
  const real = fs.readdirSync;
  t.mock.method(fs, "readdirSync", (dir, ...rest) => {
    if (dir === join(root, "dashboards")) throw Object.assign(new Error("denied"), { code: "EACCES" });
    return real(dir, ...rest);
  });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(checkArtifacts(root, files, runbook), ["cannot list artifacts for: dashboard"]);
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.deepEqual(checkArtifacts(root, files, runbook), []);
}));

test("compiling and checking perform no filesystem write and open no connection", t => withArtifacts(({ root, files, runbook }) => {
  const blocked = [];
  const block = name => () => { blocked.push(name); throw new Error("blocked " + name); };
  const writers = Object.keys(fs).filter(name => typeof fs[name] === "function" &&
    /^(?:append|chmod|chown|copy|cp|createWrite|fchmod|fchown|fsync|ftruncate|futimes|lchmod|lchown|link|lutimes|mkd|open|rename|rm|symlink|truncate|unlink|utimes|write)/.test(name));
  for (const name of ["writeFileSync", "appendFileSync", "mkdirSync", "openSync", "renameSync", "rmSync"]) assert.ok(writers.includes(name), name);
  for (const name of writers) t.mock.method(fs, name, block(name));
  t.mock.method(net.Socket.prototype, "connect", block("connect"));
  t.mock.method(globalThis, "fetch", block("fetch"));
  syncBuiltinESMExports();
  try {
    // The imported binding is replaced too, so any compiler write would land here.
    assert.throws(() => writeFileSync(join(root, "probe"), ""), /blocked writeFileSync/);
    assert.throws(() => net.connect(9, "127.0.0.1"), /blocked connect/);
    assert.deepEqual(blocked.splice(0), ["writeFileSync", "connect"]);
    validatePolicy(policy());
    assert.deepEqual([...renderOps(policy())], [...files]);
    assert.deepEqual(checkArtifacts(root, files, runbook), []);
    assert.notDeepEqual(checkArtifacts(join(root, "absent"), files, ""), []);
    assert.deepEqual(blocked, []);
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
}));
