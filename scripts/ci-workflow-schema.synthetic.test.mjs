import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { NIGHTLY_CRON, TIERS_MARKER, classifyCommand, digestCommand, historyPreflight, mergeCommand, parseWorkflowYaml, prepareCommand, resultCommand, resultJobs, validateWorkflowSchema } from "./ci-workflow-schema.mjs";
import { shardNames } from "./gate-shards.mjs";

const automatic = () => readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const optional = () => readFileSync(new URL("../.github/workflows/ci-optional.yml", import.meta.url), "utf8");
function reject(kind, source, from, to) {
  rejectChanged(kind, source, source.replace(from, to));
}
function rejectChanged(kind, source, changed, label = "mutation") {
  assert.notEqual(changed, source, "mutation must change the workflow: " + label);
  assert.throws(() => validateWorkflowSchema(kind, changed), /CI schema mismatch|YAML line/, label);
}
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The complete text of a `- run:` step: its first line and every more-indented line after it. */
function stepBlock(source, command) {
  const match = new RegExp("^ {6}- run: " + escapeRegExp(command) + "\\n(?: {8,}\\S.*\\n)*", "m").exec(source);
  assert.ok(match, "step present: " + command);
  return match[0];
}
/** The complete text of a step that starts with a `name:` line. */
function namedStepBlock(source, name) {
  const match = new RegExp("^ {6}- name: " + escapeRegExp(name) + "\\n(?: {8,}\\S.*\\n)*", "m").exec(source);
  assert.ok(match, "step present: " + name);
  return match[0];
}
/** Replace every `from` inside one job's section of the automatic workflow. */
function inJob(source, job, from, to) {
  const start = source.indexOf("\n  " + job + ":\n");
  assert.ok(start >= 0, "job present: " + job);
  const next = source.slice(start + 1).search(/\n {2}[a-z-]+:\n/);
  const end = next < 0 ? source.length : start + 1 + next;
  return source.slice(0, start) + source.slice(start, end).replaceAll(from, to) + source.slice(end);
}

// ci-05 conditions, as written in the workflow and pinned by the schema.
// Since the bark-recon import (#102) main is the single trunk; the old trunk
// branch name is no longer special (T3 t226/t229, 11 Dec 2026).
const OLD_TRUNK = "frontier/round3b-2026-12";
const READY = "full-ci";
// ci-07 (T3 t296, 13 Dec 2026): every leg's step condition reads the tier the `changes` job reports.
const TIER = "needs.changes.outputs.tier";
const HEAVY_WORK = TIER + " == 'full' || (" + TIER + " == 'heavy' && matrix.node == 22)";
const FULL_ONLY = TIER + " == 'full'";
const NIGHTLY = TIER + " == 'full' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch')";
const LIGHT_ONLY = TIER + " == 'light'";
const UPLOAD = "always() && (" + HEAVY_WORK + ")";
const EIGHT = ["build (22)", "build (24)", "unit (22)", "unit (24)", "system (22)", "system (24)", "gates (22)", "gates (24)"];
const SETUP_RUNS = [historyPreflight, "node scripts/lockfile-check.mjs", "npm ci", "npm run build"];

/** A model of GitHub's expression rules for the forms ci.yml uses: single-quoted
 * strings, integers, true, false, null, dotted context paths with `.*.`
 * object filters, always(), cancelled() (never here: no run in this model is cancelled),
 * contains(), format(), fromJSON(), parentheses, !, ==, !=, && and ||. && and || return an
 * operand; string comparison ignores case; other mixed types compare as
 * numbers; a missing property is null; a filter over a missing value is an
 * empty array. Anything else throws. It is this test's model of the documented
 * rules, not GitHub's evaluator. */
function evaluate(text, contexts) {
  const token = /\s*('(?:[^']|'')*'|\d+|[A-Za-z_]\w*(?:\.(?:[A-Za-z_]\w*|\*))*|==|!=|!|&&|\|\||[(),])/y;
  const tokens = [];
  for (let at = 0; text.slice(at).trim() !== "";) {
    token.lastIndex = at;
    const match = token.exec(text);
    if (!match) throw new Error("unsupported expression: " + text);
    tokens.push(match[1]);
    at = token.lastIndex;
  }
  let pos = 0;
  const take = expected => {
    const next = tokens[pos++];
    if (next === undefined || (expected !== undefined && next !== expected)) throw new Error("malformed expression: " + text);
    return next;
  };
  const truthy = value => value !== false && value !== 0 && value !== "" && value !== null && !Number.isNaN(value);
  const number = value => value === null ? 0 : typeof value === "boolean" ? Number(value) : typeof value === "string" ? (value.trim() === "" ? 0 : Number(value)) : value;
  const equal = (a, b) => typeof a === "string" && typeof b === "string" ? a.toLowerCase() === b.toLowerCase() : number(a) === number(b);
  const resolve = (value, keys) => {
    if (keys.length === 0) return value;
    const [key, ...rest] = keys;
    if (key === "*") {
      const items = value === null || typeof value !== "object" ? [] : Array.isArray(value) ? value : Object.values(value);
      return items.map(item => resolve(item, rest)).filter(item => item !== null);
    }
    return resolve(value !== null && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, key) ? value[key] : null, rest);
  };
  const call = (name, args) => {
    if (name === "always" && args.length === 0) return true;
    if (name === "cancelled" && args.length === 0) return false;
    if (name === "fromJSON" && args.length === 1 && typeof args[0] === "string") return JSON.parse(args[0]);
    if (name === "contains" && args.length === 2) {
      const [within, item] = args;
      if (Array.isArray(within)) return within.some(entry => equal(entry, item));
      if (typeof within === "string" && typeof item === "string") return within.toLowerCase().includes(item.toLowerCase());
    }
    if (name === "format" && args.length >= 1 && typeof args[0] === "string" && !/\{\{|\}\}/.test(args[0])) {
      return args[0].replace(/\{(\d+)\}/g, (_, index) => {
        if (Number(index) >= args.length - 1) throw new Error("malformed expression: " + text);
        const value = args[Number(index) + 1];
        return value === null ? "" : String(value);
      });
    }
    throw new Error("unsupported expression: " + text);
  };
  function primary() {
    const next = take();
    if (next === "(") { const value = or(); take(")"); return value; }
    if (next === "!") return !truthy(primary());
    if (next.startsWith("'")) return next.slice(1, -1).replaceAll("''", "'");
    if (/^\d+$/.test(next)) return Number(next);
    if (next === "true" || next === "false") return next === "true";
    if (next === "null") return null;
    if (["==", "!=", "&&", "||", ")", ","].includes(next)) throw new Error("unsupported expression: " + text);
    if (tokens[pos] === "(") {
      if (next.includes(".")) throw new Error("unsupported expression: " + text);
      take("(");
      const args = [];
      if (tokens[pos] === ")") take(")");
      else for (;;) { args.push(or()); if (take() === ")") break; if (tokens[pos - 1] !== ",") throw new Error("malformed expression: " + text); }
      return call(next, args);
    }
    return resolve(contexts, next.split("."));
  }
  function comparison() {
    const left = primary();
    if (tokens[pos] !== "==" && tokens[pos] !== "!=") return left;
    const same = take() === "==";
    return equal(left, primary()) === same;
  }
  function and() {
    let value = comparison();
    while (tokens[pos] === "&&") { take(); const right = comparison(); value = truthy(value) ? right : value; }
    return value;
  }
  function or() {
    let value = and();
    while (tokens[pos] === "||") { take(); const right = and(); value = truthy(value) ? value : right; }
    return value;
  }
  const value = or();
  if (pos !== tokens.length) throw new Error("malformed expression: " + text);
  return { value, truthy: truthy(value) };
}
/** A whole-value `${{ ... }}` as GitHub writes it into an environment variable. */
function interpolate(text, contexts) {
  const match = /^\$\{\{ (.+) \}\}$/.exec(text);
  if (!match) return text;
  const { value } = evaluate(match[1], contexts);
  return value === null ? "" : String(value);
}

const BASE_SHA = "b".repeat(40);
const HEAD_SHA = "d".repeat(40);
const BEFORE_SHA = "c".repeat(40);
const RUN_ID = "48500000001";
const QUEUE_HEAD = "queue/ci-bloom-main-trunk-mode-2026-12-11";
/** A `pull_request` event: `action`, the pull request's draft state and labels
 * after the event, and for `labeled` the label just added. */
function pullRequest(action, number, { draft, labels = [], label, head = QUEUE_HEAD }) {
  return {
    event_name: "pull_request", head_ref: head, ref: "refs/pull/" + number + "/merge", run_id: RUN_ID,
    event: {
      action, ...(label ? { label: { name: label } } : {}),
      pull_request: { number, draft, labels: labels.map(name => ({ name, color: "ededed" })), base: { sha: BASE_SHA }, head: { sha: HEAD_SHA } },
    },
  };
}
// One event per row. `full`: BARK_CI_TRUNK=1, tier full; `pr`: the tier is what
// the classifier prints (each such row is checked for light and for heavy);
// `label-only`: every job skips, in a group of its own.
const RUNS = [
  { kind: "full", label: "push to main", github: { event_name: "push", head_ref: "", ref: "refs/heads/main", run_id: RUN_ID, event: { before: BEFORE_SHA } }, base: BEFORE_SHA, group: "ci-refs/heads/main" },
  { kind: "full", label: "manual dispatch", github: { event_name: "workflow_dispatch", head_ref: "", ref: "refs/heads/main", run_id: RUN_ID, event: { inputs: null } }, base: "origin/main", group: "ci-refs/heads/main" },
  { kind: "full", label: "nightly schedule", github: { event_name: "schedule", head_ref: "", ref: "refs/heads/main", run_id: RUN_ID, event: { schedule: NIGHTLY_CRON } }, base: "origin/main", group: "ci-refs/heads/main" },
  { kind: "full", label: "push to a draft labelled full-ci", github: pullRequest("synchronize", 106, { draft: true, labels: [READY] }), base: BASE_SHA, group: "ci-106" },
  { kind: "full", label: "push to a pull request out of draft labelled full-ci", github: pullRequest("synchronize", 102, { draft: false, labels: ["in-progress", READY] }), base: BASE_SHA, group: "ci-102" },
  { kind: "full", label: "draft opened with full-ci", github: pullRequest("opened", 107, { draft: true, labels: [READY] }), base: BASE_SHA, group: "ci-107" },
  { kind: "pr", label: "draft opened", github: pullRequest("opened", 111, { draft: true }), base: BASE_SHA, group: "ci-111" },
  { kind: "pr", label: "pull request opened out of draft", github: pullRequest("opened", 101, { draft: false }), base: BASE_SHA, group: "ci-101" },
  { kind: "pr", label: "push to a pull request out of draft", github: pullRequest("synchronize", 103, { draft: false, labels: ["in-progress"] }), base: BASE_SHA, group: "ci-103" },
  { kind: "pr", label: "push to a draft labelled ready-to-merge", github: pullRequest("synchronize", 104, { draft: true, labels: ["ready-to-merge"] }), base: BASE_SHA, group: "ci-104" },
  { kind: "pr", label: "push to a draft with other labels", github: pullRequest("synchronize", 112, { draft: true, labels: ["in-progress", "needs-attention"] }), base: BASE_SHA, group: "ci-112" },
  { kind: "pr", label: "draft reopened", github: pullRequest("reopened", 113, { draft: true }), base: BASE_SHA, group: "ci-113" },
  { kind: "pr", label: "draft from the old trunk branch", github: pullRequest("synchronize", 114, { draft: true, head: OLD_TRUNK }), base: BASE_SHA, group: "ci-114" },
  { kind: "pr", label: "pull request out of draft from the old trunk branch", github: pullRequest("synchronize", 108, { draft: false, head: OLD_TRUNK }), base: BASE_SHA, group: "ci-108" },
  { kind: "pr", label: "draft with a label that only starts like full-ci", github: pullRequest("synchronize", 115, { draft: true, labels: [READY + "-later"] }), base: BASE_SHA, group: "ci-115" },
];
const isSetup = step => step.uses === "actions/checkout@v4" || step.uses === "actions/setup-node@v4" || SETUP_RUNS.includes(step.run);
const wholeExpression = text => /^\$\{\{ (.+) \}\}$/.exec(text)[1];

/** Which jobs start, which checks do work and what they run for one event,
 * given the tier the classifier would print on a pull request. */
function layout(workflow, github, classified) {
  // The workflow's env context (not the process environment), as GitHub builds it for each job.
  const workflowEnv = { BARK_CI_TRUNK: interpolate(workflow.env.BARK_CI_TRUNK, { github }) };
  const group = interpolate(workflow.concurrency.group, { github });
  const classify = workflow.jobs.changes.steps.find(step => step.id === "classify");
  const steps = evaluate(classify.if, { github, env: workflowEnv }).truthy ? { classify: { outputs: { tier: classified } } } : {};
  const tier = interpolate(workflow.jobs.changes.outputs.tier, { github, env: workflowEnv, steps });
  const skippedJobs = [];
  const legs = {};
  for (const [name, job] of Object.entries(workflow.jobs)) {
    // A job-level `if:` sees `github` but not `matrix`; a false one skips the whole job.
    if (job.if !== undefined && !evaluate(wholeExpression(job.if), { github, needs: { changes: { outputs: { tier } } } }).truthy) { skippedJobs.push(name); continue; }
    const matrix = job.strategy?.matrix;
    const values = value => typeof value === "string" ? evaluate(wholeExpression(value), { github, needs: { changes: { outputs: { tier } } } }).value : value;
    const entries = matrix?.shard ? values(matrix.node).flatMap(node => values(matrix.shard).map(shard => ({ node, shard })))
      : matrix?.node ? matrix.node.map(node => ({ node })) : matrix?.check ? matrix.check.map(check => ({ check })) : [{}];
    for (const entry of entries) {
      const check = entry.shard !== undefined ? name + " (" + entry.node + ", " + entry.shard + ")" : entry.node !== undefined ? name + " (" + entry.node + ")" : entry.check ?? job.name;
      const contexts = { github, env: workflowEnv, matrix: entry, needs: { changes: { outputs: { tier } } } };
      const ran = job.steps.filter(step => step.if === undefined || evaluate(step.if, contexts).truthy);
      // A leg does all of its setup or none: never a partial checkout, install or build,
      // and no command runs without it.
      const setup = job.steps.filter(isSetup);
      if (setup.length > 0) {
        const setupRan = setup.filter(step => ran.includes(step)).length;
        assert.ok(setupRan === 0 || setupRan === setup.length, check + " runs only part of its setup");
        assert.ok(setupRan === setup.length || ran.every(isSetup), check + " runs a command without its setup");
      }
      const commands = ran.filter(step => step.run !== undefined && !isSetup(step));
      const aggregate = commands.find(step => step.run === "node scripts/gate-shards.mjs run ${{ matrix.shard }}" || step.run === "node scripts/check-all.mjs --tier light");
      legs[check] = {
        work: commands.length > 0,
        commands: commands.map(step => step.run),
        ...(aggregate ? { env: Object.fromEntries(Object.entries(aggregate.env).map(([key, value]) => [key, interpolate(String(value), contexts)])) } : {}),
      };
    }
  }
  return { flag: workflowEnv.BARK_CI_TRUNK, group, tier, skippedJobs, legs };
}
const isNightly = github => github.event_name === "schedule" || github.event_name === "workflow_dispatch";
/** The checks that do work for a tier (T3 t296). */
function working(tier, github) {
  if (tier === "light") return ["light"];
  if (tier === "heavy") return ["build (22)", "gates (22)"];
  return ["build (22)", "build (24)", "system (22)", "system (24)", "gates (22)", "gates (24)", ...(isNightly(github) ? ["unit (22)", "unit (24)"] : [])];
}
function* layouts(workflow) {
  for (const run of RUNS) {
    for (const classified of run.kind === "pr" ? ["light", "heavy"] : ["heavy"]) {
      yield { run, classified, label: run.label + (run.kind === "pr" ? " (" + classified + ")" : ""), ...layout(workflow, run.github, classified) };
    }
  }
}

/** The shard legs a tier starts: every shard of the plan, per Node version. */
const shardLegs = tier => (tier === "full" ? [22, 24] : tier === "heavy" ? [22] : [])
  .flatMap(node => shardNames(tier === "full").map(shard => "shards (" + node + ", " + shard + ")"));

test("automatic CI: changes, light, five matrix jobs and CI result; every leg needs the tier", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  assert.deepEqual(Object.keys(jobs), ["changes", "light", "build", "unit", "system", "shards", "gates", "ci-result"]);
  assert.equal(jobs.changes.needs, undefined);
  assert.equal(jobs.changes.name, "changes");
  const EXPECTED_JOB_IF = {
    light: "${{ " + LIGHT_ONLY + " }}",
    build: "${{ " + TIER + " == 'heavy' || " + FULL_ONLY + " }}",
    shards: "${{ " + TIER + " == 'heavy' || " + FULL_ONLY + " }}",
    gates: "${{ !cancelled() && (" + TIER + " == 'heavy' || " + FULL_ONLY + ") }}",
    unit: "${{ " + FULL_ONLY + " }}",
    system: "${{ " + FULL_ONLY + " }}",
  };
  for (const name of ["build", "unit", "system", "gates"]) {
    const job = jobs[name];
    assert.deepEqual(job.needs, name === "gates" ? ["changes", "build", "shards"] : "changes");
    assert.equal(job.if, EXPECTED_JOB_IF[name]);
    assert.deepEqual(job.strategy.matrix.node, [22, 24]);
    assert.equal(job.steps.find(step => step.uses === "actions/setup-node@v4").with.cache, name === "gates" ? undefined : "npm");
  }
  assert.equal(jobs.shards.needs, "changes");
  assert.equal(jobs.shards.if, EXPECTED_JOB_IF.shards);
  assert.equal(jobs.shards.strategy["fail-fast"], false);
  assert.equal(jobs.light.needs, "changes");
  assert.equal(jobs.light.if, EXPECTED_JOB_IF.light);
  assert.deepEqual(jobs["ci-result"].needs, ["changes", "light", "build", "unit", "system", "shards", "gates"]);
  assert.deepEqual(resultJobs, jobs["ci-result"].needs);
});

test("light and CI result take their names from a one-entry matrix, so a label-only run cannot report either name", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  for (const [id, check] of [["light", "light"], ["ci-result", "CI result"]]) {
    assert.equal(jobs[id].name, "${{ matrix.check }}");
    assert.deepEqual(jobs[id].strategy, { matrix: { check: [check] } });
  }
  const source = automatic();
  rejectChanged("automatic", source, inJob(source, "ci-result", "    name: ${{ matrix.check }}\n", "    name: CI result\n"), "plain CI result name");
  rejectChanged("automatic", source, inJob(source, "light", "        check: [light]\n", "        check: [light, light2]\n"), "second light leg");
  rejectChanged("automatic", source, inJob(source, "ci-result", "        check: [CI result]\n", "        check: [CI results]\n"), "renamed CI result");
});

test("changes job: the classifier on pull requests without full-ci, tier full otherwise", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  assert.deepEqual(jobs.changes.outputs, { tier: "${{ env.BARK_CI_TRUNK == '1' && 'full' || steps.classify.outputs.tier }}" });
  const classify = jobs.changes.steps.find(step => step.id === "classify");
  assert.equal(classify.run, classifyCommand);
  assert.equal(classify.run, "node scripts/ci-tier.mjs --base ${{ github.event.pull_request.base.sha }} --head ${{ github.event.pull_request.head.sha }} >> \"$GITHUB_OUTPUT\"");
  const source = automatic();
  rejectChanged("automatic", source, source.replace("--base ${{ github.event.pull_request.base.sha }}", "--base ${{ github.event.before }}"), "wrong base");
  rejectChanged("automatic", source, source.replace("&& 'full' || steps.classify.outputs.tier", "&& 'full' || 'light'"), "always light");
  rejectChanged("automatic", source, source.replace("&& 'full' || steps.classify.outputs.tier", "&& 'heavy' || steps.classify.outputs.tier"), "trunk runs heavy");
  rejectChanged("automatic", source, inJob(source, "changes", "if: env.BARK_CI_TRUNK != '1'\n        run:", "if: env.BARK_CI_TRUNK == '1'\n        run:"), "classifier on trunk runs");
});

test("CI result: runs after every job, also after a failure, and evaluates the tier", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  const job = jobs["ci-result"];
  assert.equal(job.if, "${{ always() }}");
  assert.deepEqual(job.steps.map(step => step.run ?? step.uses), ["actions/checkout@v4", "actions/setup-node@v4", resultCommand]);
  assert.equal(resultCommand, "node scripts/ci-tier.mjs --result tier=${{ needs.changes.outputs.tier }} changes=${{ needs.changes.result }} light=${{ needs.light.result }} build=${{ needs.build.result }} unit=${{ needs.unit.result }} system=${{ needs.system.result }} shards=${{ needs.shards.result }} gates=${{ needs.gates.result }}");
  const source = automatic();
  rejectChanged("automatic", source, inJob(source, "ci-result", "${{ always() }}", "${{ success() }}"), "skipped after a failure");
  rejectChanged("automatic", source, inJob(source, "ci-result", "needs: [changes, light, build, unit, system, shards, gates]", "needs: [changes, light, build, system, shards, gates]"), "unit not needed");
  rejectChanged("automatic", source, source.replace(" shards=${{ needs.shards.result }}", ""), "shards result not judged");
  rejectChanged("automatic", source, source.replace(" gates=${{ needs.gates.result }}", " gates=success"), "gates result hard-coded");
  rejectChanged("automatic", source, source.replace(resultCommand, resultCommand + " || true"), "result ignored");
  rejectChanged("automatic", source, inJob(source, "ci-result", "      - run: node scripts/ci-tier.mjs --result", "      - continue-on-error: true\n        run: node scripts/ci-tier.mjs --result"), "result may fail");
});

test("the two-tier marker line is required exactly once", () => {
  const source = automatic();
  assert.equal(source.split("\n").filter(line => line === TIERS_MARKER).length, 1);
  rejectChanged("automatic", source, source.replace(TIERS_MARKER + "\n", ""), "marker removed");
  rejectChanged("automatic", source, source.replace(TIERS_MARKER, "# bark-ci-tiers: v2"), "marker version");
  rejectChanged("automatic", source, source.replace(TIERS_MARKER, TIERS_MARKER + "\n" + TIERS_MARKER), "marker twice");
});

test("five exact per-Node reports, each from one shard, and one result per shard", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  const uploads = steps => steps.filter(step => step.uses === "actions/upload-artifact@v4");
  const reports = uploads(jobs.shards.steps);
  assert.deepEqual(reports.map(step => step.with.path), ["dist/gate-shard.json", "dist/perf-budgets-report.synthetic.json", "dist/sbom.cdx.json",
    "docs/frontier/STATUS.md", "docs/audit/OPEN.md"]);
  assert.equal(reports[0].if, "always()");
  assert.equal(reports[0].with.name, "gate-shard-node-${{ matrix.node }}-${{ matrix.shard }}");
  // One name per run and Node version, so exactly one shard may upload each report, after a failure too.
  for (const tier of ["heavy", "full"]) {
    for (const step of reports.slice(1)) {
      const shards = shardNames(tier === "full").filter(shard => evaluate(step.if, { needs: { changes: { outputs: { tier } } }, matrix: { shard } }).truthy);
      assert.equal(shards.length, 1, tier + " " + step.with.name);
      assert.match(step.if, /^always\(\) && /);
      assert.ok(step.with.name.endsWith("-${{ matrix.node }}"));
    }
  }
  const [summary, ...more] = uploads(jobs.gates.steps);
  assert.deepEqual([summary.with.name, summary.with.path, summary.if, more.length], ["gate-summary-node-${{ matrix.node }}", "dist/gate-summary.json", UPLOAD, 0]);
});

test("ci-30: the matrix is the shard plan, and the gates legs judge its results", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  for (const [tier, nodes] of [["heavy", [22]], ["full", [22, 24]]]) {
    const matrix = name => evaluate(wholeExpression(jobs.shards.strategy.matrix[name]), { needs: { changes: { outputs: { tier } } } }).value;
    assert.deepEqual(matrix("node"), nodes, tier);
    assert.deepEqual(matrix("shard"), shardNames(tier === "full"), tier);
  }
  const judge = jobs.gates.steps.at(-2);
  // The bark-queue runner finds the check step by this name and its log by the `failed:` line.
  assert.deepEqual([judge.name, judge.run, judge.env], ["Run npm run check", mergeCommand, { BARK_PERF_RUN: "${{ env.BARK_CI_TRUNK }}" }]);
  const source = automatic();
  rejectChanged("automatic", source, source.replaceAll('"unit-4", ', ""), "a unit part dropped");
  rejectChanged("automatic", source, source.replace(', "perf"]', "]"), "perf shard dropped");
  rejectChanged("automatic", source, source.replaceAll('"pool"', '"pool", "pool"'), "a shard twice");
  rejectChanged("automatic", source, source.replace("'[22, 24]' || '[22]'", "'[22]' || '[22]'"), "Node 24 shards dropped");
  rejectChanged("automatic", source, inJob(source, "gates", "!cancelled() && (", "success() && ("), "no verdict after a red shard");
  rejectChanged("automatic", source, inJob(source, "gates", "needs: [changes, build, shards]", "needs: changes"), "judged before the shards end");
  rejectChanged("automatic", source, inJob(source, "gates", "{gate-shard-node-${{ matrix.node }}-*", "{gate-shard-node-22-*"), "Node 24 judged on Node 22 results");
  rejectChanged("automatic", source, inJob(source, "gates", "- name: Run npm run check", "- name: Merge"), "step renamed");
  rejectChanged("automatic", source, inJob(source, "shards", "fail-fast: false", "fail-fast: true"), "the first red shard cancels the others");
  rejectChanged("automatic", source, inJob(source, "shards", "        if: always()\n", ""), "a red shard uploads no result");
});

test("ci-32: only the shards start from the cache, only a main push saves it, and build compiles from nothing", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  const caching = name => jobs[name].steps.filter(step => step.uses?.startsWith("actions/cache"));
  for (const name of ["changes", "light", "unit", "system", "gates", "ci-result"]) assert.deepEqual(caching(name), [], name);
  const [restore, ...restores] = caching("shards"), [save, ...saves] = caching("build");
  assert.deepEqual([restore.uses, save.uses, restores.length, saves.length], ["actions/cache/restore@v4", "actions/cache/save@v4", 0, 0]);
  assert.equal(save.if, "github.event_name == 'push' && matrix.node == 22");
  assert.deepEqual(save.with, { path: restore.with.path, key: restore.with.key });
  assert.equal(restore.with.key, restore.with["restore-keys"] + "${{ github.sha }}");
  const order = (name, commands) => assert.deepEqual(jobs[name].steps.map(step => step.run ?? step.uses).filter(value => commands.includes(value)), commands);
  order("shards", ["npm ci", "actions/cache/restore@v4", prepareCommand, "npm run build", "node scripts/gate-shards.mjs run ${{ matrix.shard }}"]);
  // The digest and the saved cache are the output of npm run build alone, before anything else can write there.
  order("build", ["npm run build", digestCommand, "actions/upload-artifact@v4", "actions/cache/save@v4", "npm run typecheck"]);
  const source = automatic();
  rejectChanged("automatic", source, inJob(source, "build", "if: github.event_name == 'push' && matrix.node == 22", "if: matrix.node == 22"), "a pull request saves the cache");
  rejectChanged("automatic", source, source.replace("      - run: node scripts/build-cache.mjs prepare\n", ""), "the restored tree is not prepared");
  rejectChanged("automatic", source, inJob(source, "shards", "      - run: node scripts/build-cache.mjs prepare\n      - run: npm run build\n", "      - run: node scripts/build-cache.mjs prepare\n"), "the cached output runs unbuilt");
  rejectChanged("automatic", source, source.replace("-*,build-digest-node-${{ matrix.node }}}", "-*}"), "no digest to compare");
  rejectChanged("automatic", source, source.replaceAll("'package-lock.json', ", ""), "the key ignores the compiler version");
  rejectChanged("automatic", source, inJob(source, "gates", "needs: [changes, build, shards]", "needs: [changes, shards]"), "judged before the digest exists");
});

test("the gates legs only read results, so they have 10 minutes; the shards keep the 30 of the other jobs (ci-30)", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  for (const name of ["light", "build", "unit", "system", "shards"]) assert.equal(jobs[name]["timeout-minutes"], 30);
  for (const name of ["changes", "gates", "ci-result"]) assert.equal(jobs[name]["timeout-minutes"], 10);
  const source = automatic();
  for (const [job, from] of [["shards", 30], ["gates", 10]]) {
    for (const minutes of [5, 60]) rejectChanged("automatic", source, inJob(source, job, "timeout-minutes: " + from, "timeout-minutes: " + minutes), job + " " + minutes);
  }
  reject("automatic", source, "timeout-minutes: 30", "timeout-minutes: 60");
});

test("workflow comments cannot stand in for executable commands", () => {
  const source = automatic();
  const commentOut = block => block.split("\n").map(line => line && "      # " + line.trimStart()).join("\n");
  for (const command of ["npm test", "node scripts/gate-shards.mjs run ${{ matrix.shard }}", "node scripts/check-all.mjs --tier light"]) {
    const block = stepBlock(source, command);
    reject("automatic", source, block, commentOut(block));
  }
});

test("workflow rejects dependencies, bypasses and missing runtime coverage", () => {
  const source = automatic();
  rejectChanged("automatic", source, inJob(source, "unit", "    needs: changes\n", "    needs: build\n"), "unit needs build");
  rejectChanged("automatic", source, inJob(source, "shards", "    needs: changes\n", ""), "shards without the tier");
  reject("automatic", source, "node: [22, 24]", "node: [22]");
  reject("automatic", source, "- run: npm run typecheck", "- run: npm run typecheck\n        continue-on-error: true");
  const system = stepBlock(source, "npm run test:system");
  reject("automatic", source, system, system.replace("if: " + NIGHTLY, "if: false"));
});

test("every job is pinned to the standard GitHub-hosted ubuntu-latest runner (Charlie t251u, 15 Dec 2026)", async t => {
  const label = "ubuntu-latest";
  const pinned = "runs-on: ubuntu-latest";
  for (const [kind, read, count] of [["automatic", automatic, 8], ["optional", optional, 4]]) {
    await t.test(kind + " workflow accepts ubuntu-latest on every job", () => {
      const source = read();
      assert.equal(source.split(pinned).length - 1, count);
      assert.doesNotMatch(source, /self-hosted|netcup/);
      for (const job of Object.values(validateWorkflowSchema(kind, source).jobs)) assert.equal(job["runs-on"], label);
    });
    await t.test(kind + " workflow rejects any other runner on any single job", () => {
      const source = read();
      const offsets = [];
      for (let at = source.indexOf(pinned); at !== -1; at = source.indexOf(pinned, at + 1)) offsets.push(at);
      assert.equal(offsets.length, count);
      for (const replacement of [
        "runs-on: [self-hosted, linux, x64, netcup]",
        "runs-on: [ubuntu-latest]",
        "runs-on: self-hosted",
        "runs-on: [self-hosted, linux, x64]",
        "runs-on: [self-hosted, ubuntu-latest]",
        "runs-on: ubuntu-24.04",
        "runs-on: ubuntu-22.04",
        "runs-on: ubuntu-latest-8-cores",
        "runs-on: ubuntu-latest-xl",
        "runs-on: ubuntu-24.04-arm",
        "runs-on: macos-latest",
        "runs-on: windows-latest",
        "runs-on: " + "$" + "{{ vars.RUNNER }}",
        "runs-on:\n      group: larger-runners",
        "runs-on:\n      - ubuntu-latest\n      - extra",
      ]) {
        for (const at of offsets) {
          const changed = source.slice(0, at) + replacement + source.slice(at + pinned.length);
          assert.throws(() => validateWorkflowSchema(kind, changed), /CI schema mismatch|YAML line/, replacement);
        }
      }
      // Removing the runner field from any one job also fails.
      for (const at of offsets) {
        const lineStart = source.lastIndexOf("\n", at) + 1;
        const changed = source.slice(0, lineStart) + source.slice(at + pinned.length + 1);
        assert.throws(() => validateWorkflowSchema(kind, changed), /CI schema mismatch|YAML line/);
      }
    });
  }
});

test("workflow rejects history, cache and lockfile-preflight drift", () => {
  const source = automatic();
  reject("automatic", source, "fetch-depth: 0", "fetch-depth: 1");
  reject("automatic", source, "persist-credentials: false", "persist-credentials: true");
  reject("automatic", source, "cache: npm", "cache: yarn");
  reject("automatic", source, "node scripts/lockfile-check.mjs", "npm install");
  // The light job keeps the same install path as the other legs.
  rejectChanged("automatic", source, inJob(source, "light", "      - run: node scripts/lockfile-check.mjs\n        if: " + LIGHT_ONLY + "\n", ""), "light without lockfile check");
  rejectChanged("automatic", source, inJob(source, "light", "node_modules/.bin/tsc -b packages/support", "npm run build"), "light builds everything");
});

test("automatic CI cancels only an older run of the same PR", async t => {
  const groupValue = "${{ format('ci-{0}', github.event.pull_request.number || github.ref) }}";
  const group = "  group: " + groupValue + "\n";
  const cancel = "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}\n";
  const block = "concurrency:\n" + group + cancel;
  await t.test("the exact block passes", () => {
    const source = automatic();
    assert.equal(source.split(block).length - 1, 1);
    assert.deepEqual(validateWorkflowSchema("automatic", source).concurrency, {
      group: groupValue,
      "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
    });
  });
  await t.test("a missing block fails", () => {
    reject("automatic", automatic(), block, "");
  });
  await t.test("an unconditional or reversed cancel fails", () => {
    const source = automatic();
    for (const replacement of [
      "  cancel-in-progress: true\n",
      "  cancel-in-progress: \"true\"\n",
      "  cancel-in-progress: false\n",
      "  cancel-in-progress: ${{ github.event_name != 'pull_request' }}\n",
      "  cancel-in-progress: ${{ github.event_name == 'push' }}\n",
      "  cancel-in-progress: ${{ true }}\n",
      "",
    ]) reject("automatic", source, cancel, replacement);
  });
  await t.test("a different group fails", () => {
    const source = automatic();
    for (const replacement of [
      "  group: ci-${{ github.event.pull_request.number || github.ref }}\n",
      "  group: ${{ format('ci-label-{0}', github.run_id) }}\n",
      "  group: ci-${{ github.ref }}\n",
      "  group: ci\n",
      "  group: ${{ github.event.pull_request.number || github.ref }}\n",
      "  group: ci-${{ github.ref || github.event.pull_request.number }}\n",
      "  group: ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}\n",
      "  group: ci-${{ github.event.pull_request.number || github.sha }}\n",
      "",
    ]) reject("automatic", source, group, replacement);
    reject("automatic", source, block, "concurrency: " + groupValue + "\n");
    reject("automatic", source, block, block + "  extra: true\n");
  });
  await t.test("the block cannot move into a job or onto the manual workflow", () => {
    const source = automatic();
    const nested = block.split("\n").map(line => line && "    " + line).join("\n");
    reject("automatic", source.replace(block, ""), "\njobs:\n  changes:\n", "\njobs:\n  changes:\n" + nested);
    reject("optional", optional(), "jobs:", block + "\njobs:");
  });
});

test("workflow rejects broad artifacts, changed retention and removed reports", () => {
  const source = automatic();
  reject("automatic", source, "path: dist/gate-summary.json", "path: dist/");
  reject("automatic", source, "path: dist/gate-shard.json", "path: dist/");
  reject("automatic", source, "retention-days: 7", "retention-days: 90");
  reject("automatic", source, "path: docs/audit/OPEN.md", "path: docs/");
  reject("automatic", source, "name: status-node-${{ matrix.node }}", "name: status");
});

test("workflow rejects unexpected permissions and extra network commands", () => {
  const source = automatic();
  reject("automatic", source, "contents: read", "contents: write");
  reject("automatic", source, "- run: npm run build", "- run: npm run build\n      - run: node scripts/program-drift.mjs");
});

test("manual workflow selects exactly one explicitly dispatched lane", () => {
  const { on, jobs } = validateWorkflowSchema("optional", optional());
  assert.deepEqual(Object.keys(on), ["workflow_dispatch"]);
  assert.deepEqual(Object.keys(jobs).sort(), ["capture", "drift", "localnet", "mutations"]);
  assert.deepEqual(on.workflow_dispatch.inputs.lane.options, ["localnet", "capture", "drift", "mutations"]);
  for (const [name, job] of Object.entries(jobs)) assert.equal(job.if, "${{ inputs.lane == '" + name + "' }}");
  const drift = jobs.drift.steps.find(step => step.run?.includes("program-drift.mjs"));
  assert.equal(drift.env.BARK_MAINNET_READ, "0");
  assert.equal(drift.env.BARK_DRIFT_MAINNET_READ, "0");
  assert.equal(drift.env.BARK_DRIFT_DEVNET_RPC_URL, "https://api.devnet.solana.com");
});

test("manual workflow rejects automatic triggers, input interpolation and unsafe opt-ins", () => {
  const source = optional();
  reject("optional", source, "on:", "on:\n  pull_request:");
  reject("optional", source, "node scripts/ci-optional.mjs capture", "node scripts/ci-optional.mjs capture ${{ inputs.signature }}");
  reject("optional", source, 'BARK_MAINNET_READ: "0"', 'BARK_MAINNET_READ: "1"');
  reject("optional", source, "path: dist/program-drift.json", "path: dist/");
});

test("gates-04b: the mutations lane is dispatch-only, has 60 minutes and sets only the exact opt-in (owner Q27 A, 11 Dec 2026)", () => {
  const source = optional();
  const { jobs } = validateWorkflowSchema("optional", source);
  assert.equal(jobs.mutations["timeout-minutes"], 60);
  for (const name of ["localnet", "capture", "drift"]) assert.equal(jobs[name]["timeout-minutes"], 10);
  const last = jobs.mutations.steps.at(-1);
  assert.deepEqual(last, { run: "node scripts/gate-mutations.mjs", env: { BARK_GATE_MUTATIONS: "1" } });
  assert.equal(jobs.mutations.steps.filter(step => step.run?.includes("gate-mutations")).length, 1);
  const lane = source.slice(source.indexOf("\n  mutations:\n"));
  const inLane = (from, to) => source.slice(0, source.length - lane.length) + lane.replace(from, to);
  // A shorter or longer limit, or the 10-minute default, fails.
  for (const minutes of [10, 30, 120]) rejectChanged("optional", source, inLane("timeout-minutes: 60", "timeout-minutes: " + minutes), "timeout " + minutes);
  // The opt-in is exact; no extra setting, argument, input or condition rides along.
  rejectChanged("optional", source, inLane('BARK_GATE_MUTATIONS: "1"', 'BARK_GATE_MUTATIONS: "true"'), "inexact opt-in");
  rejectChanged("optional", source, inLane('BARK_GATE_MUTATIONS: "1"', 'BARK_GATE_MUTATIONS: "1"\n          BARK_LOCALNET: "1"'), "extra opt-in");
  rejectChanged("optional", source, inLane("node scripts/gate-mutations.mjs", "node scripts/gate-mutations.mjs --gate counts"), "narrowed run");
  rejectChanged("optional", source, inLane("node scripts/gate-mutations.mjs", "node scripts/gate-mutations.mjs ${{ inputs.program }}"), "input interpolation");
  rejectChanged("optional", source, inLane("- run: node scripts/gate-mutations.mjs", "- run: node scripts/gate-mutations.mjs\n        continue-on-error: true"), "continue on error");
  rejectChanged("optional", source, inLane("- run: npm run build\n", ""), "unbuilt copy");
  rejectChanged("optional", source, inLane("    if: ${{ inputs.lane == 'mutations' }}", "    if: ${{ inputs.lane == 'drift' }}"), "wrong lane condition");
  // The lane cannot leave the choice list, and the workflow gains no automatic trigger for it.
  reject("optional", source, "options: [localnet, capture, drift, mutations]", "options: [localnet, capture, drift]");
  reject("optional", source, "on:\n  workflow_dispatch:", "on:\n  schedule:\n    - cron: '30 2 * * 0'\n  workflow_dispatch:");
  // Removing the whole lane fails too.
  rejectChanged("optional", source, source.slice(0, source.length - lane.length) + "\n", "lane removed");
});

test("YAML schema refuses duplicate keys, indentation drift and alias forms", () => {
  const source = automatic();
  reject("automatic", source, "contents: read", "contents: read\n  contents: read");
  reject("automatic", source, "    runs-on:", "     runs-on:");
  reject("automatic", source, "name: CI", "name: &label CI");
  reject("automatic", source, "name: CI", "name: *label");
  reject("automatic", source, "name: CI", "name: >\n  CI");
  reject("automatic", source, "name: CI", "---\nname: CI");
});

test("YAML schema resolves literal scalars, nested maps and list items", () => {
  assert.deepEqual(parseWorkflowYaml("on:\n  push:\n    branches: [main]\n  pull_request:\nsteps:\n  - run: npm ci\n  - uses: action@v4\n    with:\n      flag: false\n      count: 22\n      version: \"22\"\n"), {
    on: { push: { branches: ["main"] }, pull_request: null },
    steps: [{ run: "npm ci" }, { uses: "action@v4", with: { flag: false, count: 22, version: "22" } }],
  });
});

test("ci-05 expression model: operand-returning && and ||, case-insensitive strings, unknown forms throw", () => {
  const contexts = { github: { event_name: "push", head_ref: "" }, env: { X: "1" }, matrix: { node: 24 } };
  assert.equal(evaluate("(github.event_name != 'pull_request' || github.head_ref == 'x') && '1' || '0'", contexts).value, "1");
  assert.equal(evaluate("(github.event_name == 'pull_request' || github.head_ref == 'x') && '1' || '0'", contexts).value, "0");
  assert.equal(evaluate("github.event_name == 'PUSH'", contexts).value, true);
  assert.equal(evaluate("env.X == '1' || matrix.node == 22", { ...contexts, env: { X: "0" } }).truthy, false);
  assert.equal(evaluate("always() && (env.X == '1' || matrix.node == 22)", contexts).truthy, true);
  assert.equal(evaluate("github.event.pull_request.base.sha || github.event.before || 'origin/main'", contexts).value, "origin/main");
  const labelled = { github: { event: { pull_request: { draft: false, labels: [{ name: "In-Progress" }, { name: READY }] } } } };
  assert.deepEqual(evaluate("github.event.pull_request.labels.*.name", labelled).value, ["In-Progress", READY]);
  assert.equal(evaluate("contains(github.event.pull_request.labels.*.name, 'in-progress')", labelled).value, true);
  assert.equal(evaluate("contains(github.event.pull_request.labels.*.name, 'ready')", labelled).value, false);
  assert.equal(evaluate("contains(github.event.pull_request.labels.*.name, 'x')", contexts).value, false);
  assert.equal(evaluate("github.event.pull_request.draft == false", labelled).value, true);
  assert.equal(evaluate("github.event.pull_request.draft == true", labelled).value, false);
  assert.equal(evaluate("github.event.x == true", contexts).value, false);
  assert.equal(evaluate("format('ci-{0}-{1}', 7, github.event.x)", contexts).value, "ci-7-");
  for (const text of ["success()", "env.X === '1'", "env.X == '1' ||", "contains(github.ref)", "fromJSON(1)", "format('{1}', 1)", "format('{{0}}', 1)", "github.ref()", "(env.X == '1'"]) {
    assert.throws(() => evaluate(text, contexts), /unsupported|malformed/, text);
  }
});

test("ci-07: the tier decides which checks work; label-only runs skip every job (T3 t296, on owner Q3, CPU plan B, t226/t229, t247)", () => {
  const workflow = validateWorkflowSchema("automatic", automatic());
  let count = 0;
  for (const { run, classified, label, flag, group, tier, skippedJobs, legs } of layouts(workflow)) {
    count++;
    assert.equal(group, run.group, label);
    if (run.kind === "label-only") {
      // No job starts, so no real check name is reported by this run.
      assert.deepEqual(skippedJobs, Object.keys(workflow.jobs), label);
      assert.deepEqual(legs, {}, label);
      assert.notEqual(group, "ci-" + run.github.event.pull_request.number, label);
      continue;
    }
    const expectedSkipped = tier === "light" ? ["build", "unit", "system", "shards", "gates"] : tier === "heavy" ? ["light", "unit", "system"] : ["light"];
    assert.deepEqual(skippedJobs, expectedSkipped, label);
    assert.equal(flag, run.kind === "full" ? "1" : "0", label);
    assert.equal(tier, run.kind === "full" ? "full" : classified, label);
    assert.deepEqual(["light", ...EIGHT].filter(name => legs[name]?.work), working(tier, run.github).sort((a, b) => ["light", ...EIGHT].indexOf(a) - ["light", ...EIGHT].indexOf(b)), label);
    assert.deepEqual(Object.keys(legs).filter(name => name.startsWith("shards")), shardLegs(tier), label);
    for (const leg of shardLegs(tier)) assert.deepEqual(legs[leg].commands, [prepareCommand, "node scripts/gate-shards.mjs run ${{ matrix.shard }}"], label);
    assert.deepEqual(legs.changes.commands, run.kind === "full" ? [] : [classifyCommand], label);
    assert.deepEqual(legs["CI result"].commands, [resultCommand], label);
    if (tier === "full") {
      // e2e on every full run; the duplicate suites only on the schedule and a dispatch.
      for (const node of [22, 24]) {
        assert.deepEqual(legs["system (" + node + ")"].commands, isNightly(run.github) ? ["npm run test:system", "node scripts/e2e.mjs"] : ["node scripts/e2e.mjs"], label);
        assert.deepEqual(legs["unit (" + node + ")"].commands, isNightly(run.github) ? ["npm test"] : [], label);
        assert.deepEqual(legs["gates (" + node + ")"].commands, [mergeCommand], label);
      }
    }
    if (tier === "heavy") assert.deepEqual(legs["gates (22)"].commands, [mergeCommand], label);
    if (tier === "light") assert.deepEqual(legs.light.commands, ["node_modules/.bin/tsc -b packages/support", "node scripts/check-all.mjs --tier light"], label);
  }
  assert.equal(count, RUNS.length + RUNS.filter(run => run.kind === "pr").length);
});

test("ci-05/ci-07: perf is measured on full runs only; the commit-scope base follows the event; light passes the same variables", () => {
  const workflow = validateWorkflowSchema("automatic", automatic());
  for (const { run, label, tier, legs } of layouts(workflow)) {
    if (run.kind === "label-only") continue;
    const aggregates = tier === "light" ? ["light"] : shardLegs(tier);
    for (const leg of aggregates) {
      assert.deepEqual(legs[leg].env, {
        BARK_PERF_RUN: tier === "full" ? "1" : "0", BARK_COMMIT_SCOPE_BASE: run.base,
        BARK_SECRET_SCAN_EVENT: run.github.event_name, BARK_SECRET_SCAN_BEFORE: run.github.event_name === "push" ? BEFORE_SHA : "",
        ...(tier === "light" ? {} : { BARK_GATE_JOBS: "4" }),
      }, label + ", " + leg);
    }
  }
});

test("ci-07: a workflow that drops a gate, a Node version or a tier condition, or measures perf on the wrong runs is rejected", async t => {
  const source = automatic();
  const check = namedStepBlock(source, "Run npm run check");
  const shard = stepBlock(source, "node scripts/gate-shards.mjs run ${{ matrix.shard }}");
  await t.test("a gate dropped from heavy pull requests", () => {
    rejectChanged("automatic", source, source.replace(check, check.replace("if: " + HEAVY_WORK, "if: " + FULL_ONLY)), "aggregate on full runs only");
    rejectChanged("automatic", source, inJob(source, "gates", "if: " + HEAVY_WORK, "if: " + FULL_ONLY), "gates job on full runs only");
    rejectChanged("automatic", source, source.replace(check, ""), "aggregate removed");
    rejectChanged("automatic", source, source.replace(check, check.replace("run: " + mergeCommand, "run: npm run check -- --from map")), "aggregate starts late");
    rejectChanged("automatic", source, source.replace(shard, shard.replace("${{ matrix.shard }}", "pool")), "every shard runs the pool");
    rejectChanged("automatic", source, source.replace(shard, shard.replace("        env:", "        continue-on-error: true\n        env:")), "a shard may fail");
    rejectChanged("automatic", source, source.replace(check, check.replace("run: " + mergeCommand, "run: node scripts/check-all.mjs --tier light")), "light subset in gates");
    rejectChanged("automatic", source, source.replace(check, check.replace("        if: ", "        continue-on-error: true\n        if: ")), "aggregate may fail");
    const GATES_JOB_IF = "${{ !cancelled() && (" + TIER + " == 'heavy' || " + FULL_ONLY + ") }}";
    rejectChanged("automatic", source, inJob(source, "gates", "    if: " + GATES_JOB_IF + "\n", "    if: github.event_name != 'pull_request'\n"), "job-level skip");
    rejectChanged("automatic", source, inJob(source, "gates", "    if: " + GATES_JOB_IF + "\n", ""), "job-level condition removed");
    rejectChanged("automatic", source, inJob(source, "unit", FULL_ONLY, TIER + " != 'light'"), "unit on heavy runs");
    rejectChanged("automatic", source, inJob(source, "system", FULL_ONLY, TIER + " != 'light'"), "system on heavy runs");
    rejectChanged("automatic", source, source.slice(0, source.indexOf("\n  gates:\n") + 1) + source.slice(source.indexOf("\n  ci-result:\n") + 1), "gates job removed");
    rejectChanged("automatic", source, source.slice(0, source.indexOf("\n  shards:\n") + 1) + source.slice(source.indexOf("\n  gates:\n") + 1), "shards job removed");
    // A light tier that did heavy work, or heavy work keyed on light, is a different workflow.
    rejectChanged("automatic", source, source.replaceAll("== 'heavy' && matrix.node == 22", "!= 'full' && matrix.node == 22"), "light runs gates too");
    rejectChanged("automatic", source, source.replaceAll("        if: " + LIGHT_ONLY + "\n", "        if: " + TIER + " != 'full'\n"), "light job on heavy runs");
  });
  await t.test("Node 22 dropped from heavy pull requests", () => {
    rejectChanged("automatic", source, source.replaceAll("matrix.node == 22", "matrix.node == 24"), "Node 24 instead of 22");
    for (const job of ["build", "gates"]) {
      rejectChanged("automatic", source, inJob(source, job, "if: " + HEAVY_WORK, "if: " + FULL_ONLY), job + " on full runs only");
    }
    rejectChanged("automatic", source, source.replace("github.event_name != 'pull_request'", "github.event_name == 'pull_request'"), "run kind inverted");
    rejectChanged("automatic", source, source.replace("github.event_name != 'pull_request' || contains", "github.event_name != 'pull_request' && contains"), "label required on push and dispatch too");
    rejectChanged("automatic", source, source.replace("node: [22, 24]", "node: [24]"), "matrix without 22");
  });
  await t.test("Node 24, e2e or the nightly suites dropped from full runs", () => {
    rejectChanged("automatic", source, inJob(source, "system", "if: " + FULL_ONLY + "\n", "if: " + FULL_ONLY + " && matrix.node == 22\n"), "system (24) dropped");
    rejectChanged("automatic", source, inJob(source, "unit", "if: " + NIGHTLY, "if: " + NIGHTLY + " && matrix.node == 22"), "unit (24) dropped from nightly runs");
    rejectChanged("automatic", source, inJob(source, "unit", "github.event_name == 'schedule' || ", ""), "unit not on the schedule");
    rejectChanged("automatic", source, inJob(source, "build", "|| (" + TIER, "&& (" + TIER), "build (24) dropped from full runs");
    rejectChanged("automatic", source, withoutStep(source, "node scripts/e2e.mjs"), "e2e removed");
    rejectChanged("automatic", source, withoutStep(source, "npm test"), "nightly workspace suite removed");
    rejectChanged("automatic", source, withoutStep(source, "npm run test:system"), "nightly system suite removed");
    // A step that loses its condition would run on a leg that skips its checkout and install.
    const unit = stepBlock(source, "npm test");
    rejectChanged("automatic", source, source.replace(unit, unit.replace("        if: " + NIGHTLY + "\n", "")), "unconditional npm test");
  });
  await t.test("perf measured on the wrong runs", () => {
    for (const value of ['"1"', '"0"', "${{ github.event_name == 'pull_request' && '1' || '0' }}", "${{ env.BARK_CI_TRUNK == '0' }}"]) {
      rejectChanged("automatic", source, source.replace("BARK_PERF_RUN: ${{ env.BARK_CI_TRUNK }}", "BARK_PERF_RUN: " + value), "BARK_PERF_RUN " + value);
    }
    rejectChanged("automatic", source, source.replace("BARK_PERF_RUN:", "BARK_PERF_ENFORCE:"), "perf enforced");
    rejectChanged("automatic", source, source.replace("&& '1' || '0' }}", "&& '0' || '1' }}"), "flag values swapped");
    rejectChanged("automatic", source, source.replace("contains(github.event.pull_request.labels.*.name, '" + READY + "')", "contains(github.event.pull_request.labels.*.name, 'ready')"), "full-ci label ignored");
    rejectChanged("automatic", source, source.replace("types: [opened, synchronize, reopened]", "types: [opened, synchronize, reopened, ready_for_review]"), "ready_for_review would add runs that change nothing");
    rejectChanged("automatic", source, source.replace("github.event_name != 'pull_request' || contains", "github.head_ref == '" + OLD_TRUNK + "' || contains"), "old trunk head instead of push and dispatch");
    rejectChanged("automatic", source, source.replace(/^ {2}BARK_CI_TRUNK: .*$/m, '  BARK_CI_TRUNK: "1"'), "every run a trunk run");
    rejectChanged("automatic", source, source.replace(/^ {2}BARK_CI_TRUNK: .*$/m, '  BARK_CI_TRUNK: "0"'), "no run a trunk run");
    rejectChanged("automatic", source, source.replace(/^ {2}GIT_HTTP_LOW_SPEED_TIME: .*$/m, '  GIT_HTTP_LOW_SPEED_TIME: "0"'), "no stall guard on checkouts");
  });
});
/** The source without one whole `- run:` step (its line and every more-indented line). */
function withoutStep(source, command) {
  return source.replace(stepBlock(source, command), "");
}

test("ci-07: manual dispatch without inputs, one nightly schedule, and a dispatch base for the commit-scope gate", () => {
  const source = automatic();
  const { on } = validateWorkflowSchema("automatic", source);
  assert.deepEqual(Object.keys(on).sort(), ["pull_request", "push", "schedule", "workflow_dispatch"]);
  assert.deepEqual(on.push, { branches: ["main"] });
  assert.deepEqual(on.pull_request, { types: ["opened", "synchronize", "reopened"] });
  assert.deepEqual(on.schedule, [{ cron: "17 1 * * *" }]);
  for (const type of ["opened", "synchronize"]) {
    reject("automatic", source, "types: [opened, synchronize, reopened]", "types: [" + ["opened", "synchronize", "reopened"].filter(entry => entry !== type).join(", ") + "]");
  }
  reject("automatic", source, "reopened]", "reopened, labeled]");
  reject("automatic", source, "reopened]", "reopened, unlabeled]");
  reject("automatic", source, "    types: [opened, synchronize, reopened]\n", "");
  // Exactly one nightly run (T3 t296), at the pinned time.
  reject("automatic", source, "  schedule:\n    - cron: \"17 1 * * *\"\n", "");
  reject("automatic", source, "    - cron: \"17 1 * * *\"\n", "    - cron: \"17 1 * * *\"\n    - cron: \"17 13 * * *\"\n");
  reject("automatic", source, "\"17 1 * * *\"", "\"*/30 * * * *\"");
  reject("automatic", source, "  workflow_dispatch:\n", "");
  reject("automatic", source, "  workflow_dispatch:\n", "  workflow_dispatch:\n    inputs:\n      perf:\n        type: boolean\n");
  reject("automatic", source, " || 'origin/main' }}", " }}");
});

test("every workflow file under .github/workflows runs every job on ubuntu-latest, including the two the schema does not model (ci-20)", () => {
  const dir = new URL("../.github/workflows/", import.meta.url);
  const files = readdirSync(dir).filter(name => /\.ya?ml$/.test(name));
  for (const name of ["quality.yml", "bark-workflow-v2.yml", "ci.yml", "ci-optional.yml"]) assert.ok(files.includes(name), name);
  for (const name of files) {
    const source = readFileSync(new URL(name, dir), "utf8");
    assert.doesNotMatch(source, /self-hosted|netcup/i, name);
    const lines = source.split("\n").filter(line => /^\s+runs-on:/.test(line));
    assert.ok(lines.length > 0, name + " has no runs-on");
    for (const line of lines) assert.equal(line.trim(), "runs-on: ubuntu-latest", name);
  }
});
