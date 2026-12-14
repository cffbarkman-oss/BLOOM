import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseWorkflowYaml, validateWorkflowSchema } from "./ci-workflow-schema.mjs";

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
/** Replace every `from` inside one job's section of the automatic workflow. */
function inJob(source, job, from, to) {
  const start = source.indexOf("\n  " + job + ":\n");
  assert.ok(start >= 0, "job present: " + job);
  const next = source.slice(start + 1).search(/\n {2}[a-z]+:\n/);
  const end = next < 0 ? source.length : start + 1 + next;
  return source.slice(0, start) + source.slice(start, end).replaceAll(from, to) + source.slice(end);
}

// ci-05 conditions, as written in the workflow and pinned by the schema.
// Since the bark-recon import (#102) main is the single trunk; the old trunk
// branch name is no longer special (T3 t226/t229, 11 Dec 2026).
const OLD_TRUNK = "frontier/round3b-2026-12";
const READY = "full-ci";
const JOB_RUNS = "${{ github.event.action != 'labeled' || github.event.label.name == '" + READY + "' }}";
const PR_WORK = "env.BARK_CI_TRUNK == '1' || matrix.node == 22";
const TRUNK_ONLY = "env.BARK_CI_TRUNK == '1'";
const UPLOAD = "always() && (" + PR_WORK + ")";

/** A model of GitHub's expression rules for the forms ci.yml uses: single-quoted
 * strings, integers, true, false, null, dotted context paths with `.*.`
 * object filters, always(),
 * contains(), format(), parentheses, ==, !=, && and ||. && and || return an
 * operand; string comparison ignores case; other mixed types compare as
 * numbers; a missing property is null; a filter over a missing value is an
 * empty array. Anything else throws. It is this test's model of the documented
 * rules, not GitHub's evaluator. */
function evaluate(text, contexts) {
  const token = /\s*('(?:[^']|'')*'|\d+|[A-Za-z_]\w*(?:\.(?:[A-Za-z_]\w*|\*))*|==|!=|&&|\|\||[(),])/y;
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
      pull_request: { number, draft, labels: labels.map(name => ({ name, color: "ededed" })), base: { sha: BASE_SHA } },
    },
  };
}
// One event per row. `full`: all eight legs work (trunk mode); `light`: only
// build (22) and gates (22) work; `label-only`: every job skips, in a group of its own.
const RUNS = [
  { kind: "full", label: "push to main", github: { event_name: "push", head_ref: "", ref: "refs/heads/main", run_id: RUN_ID, event: { before: BEFORE_SHA } }, base: BEFORE_SHA, group: "ci-refs/heads/main" },
  { kind: "full", label: "manual dispatch", github: { event_name: "workflow_dispatch", head_ref: "", ref: "refs/heads/main", run_id: RUN_ID, event: { inputs: null } }, base: "origin/main", group: "ci-refs/heads/main" },
  { kind: "full", label: "full-ci added to a draft", github: pullRequest("labeled", 105, { draft: true, labels: ["in-progress", READY], label: READY }), base: BASE_SHA, group: "ci-105" },
  { kind: "full", label: "full-ci added out of draft", github: pullRequest("labeled", 109, { draft: false, labels: [READY], label: READY }), base: BASE_SHA, group: "ci-109" },
  { kind: "full", label: "push to a draft labelled full-ci", github: pullRequest("synchronize", 106, { draft: true, labels: [READY] }), base: BASE_SHA, group: "ci-106" },
  { kind: "full", label: "push to a pull request out of draft labelled full-ci", github: pullRequest("synchronize", 102, { draft: false, labels: ["in-progress", READY] }), base: BASE_SHA, group: "ci-102" },
  { kind: "full", label: "draft opened with full-ci", github: pullRequest("opened", 107, { draft: true, labels: [READY] }), base: BASE_SHA, group: "ci-107" },
  { kind: "light", label: "draft opened", github: pullRequest("opened", 111, { draft: true }), base: BASE_SHA, group: "ci-111" },
  { kind: "light", label: "pull request opened out of draft", github: pullRequest("opened", 101, { draft: false }), base: BASE_SHA, group: "ci-101" },
  { kind: "light", label: "push to a pull request out of draft", github: pullRequest("synchronize", 103, { draft: false, labels: ["in-progress"] }), base: BASE_SHA, group: "ci-103" },
  { kind: "light", label: "push to a draft labelled ready-to-merge", github: pullRequest("synchronize", 104, { draft: true, labels: ["ready-to-merge"] }), base: BASE_SHA, group: "ci-104" },
  { kind: "light", label: "push to a draft with other labels", github: pullRequest("synchronize", 112, { draft: true, labels: ["in-progress", "needs-attention"] }), base: BASE_SHA, group: "ci-112" },
  { kind: "light", label: "draft reopened", github: pullRequest("reopened", 113, { draft: true }), base: BASE_SHA, group: "ci-113" },
  { kind: "light", label: "draft from the old trunk branch", github: pullRequest("synchronize", 114, { draft: true, head: OLD_TRUNK }), base: BASE_SHA, group: "ci-114" },
  { kind: "light", label: "pull request out of draft from the old trunk branch", github: pullRequest("synchronize", 108, { draft: false, head: OLD_TRUNK }), base: BASE_SHA, group: "ci-108" },
  { kind: "light", label: "draft with a label that only starts like full-ci", github: pullRequest("synchronize", 115, { draft: true, labels: [READY + "-later"] }), base: BASE_SHA, group: "ci-115" },
  { kind: "label-only", label: "in-progress added to a draft", github: pullRequest("labeled", 121, { draft: true, labels: ["in-progress"], label: "in-progress" }), base: BASE_SHA, group: "ci-label-" + RUN_ID },
  { kind: "label-only", label: "needs-attention added out of draft", github: pullRequest("labeled", 122, { draft: false, labels: ["needs-attention"], label: "needs-attention" }), base: BASE_SHA, group: "ci-label-" + RUN_ID },
  { kind: "label-only", label: "ready-to-merge added to a draft", github: pullRequest("labeled", 123, { draft: true, labels: ["ready-to-merge"], label: "ready-to-merge" }), base: BASE_SHA, group: "ci-label-" + RUN_ID },
  { kind: "label-only", label: "on-hold added to a draft that has full-ci", github: pullRequest("labeled", 124, { draft: true, labels: [READY, "on-hold"], label: "on-hold" }), base: BASE_SHA, group: "ci-label-" + RUN_ID },
];

/** Which jobs start and which of the eight checks do work for one event, and what the work legs see. */
function layout(workflow, github) {
  // The workflow's env context (not the process environment), as GitHub builds it for each job.
  const workflowEnv = { BARK_CI_TRUNK: interpolate(workflow.env.BARK_CI_TRUNK, { github }) };
  const group = interpolate(workflow.concurrency.group, { github });
  const legs = {};
  const skippedJobs = [];
  for (const [name, job] of Object.entries(workflow.jobs)) {
    // A job-level `if:` sees `github` but not `matrix`; a false one skips the whole job.
    if (!evaluate(/^\$\{\{ (.+) \}\}$/.exec(job.if)[1], { github }).truthy) { skippedJobs.push(name); continue; }
    for (const node of job.strategy.matrix.node) {
      const contexts = { github, env: workflowEnv, matrix: { node } };
      const runs = job.steps.map(step => evaluate(step.if, contexts).truthy);
      // A leg does all of its steps or none: never a partial install, build or gate run.
      assert.ok(runs.every(value => value === runs[0]), name + " (" + node + ") runs only part of its steps");
      const check = job.steps.find(step => step.run === "npm run check");
      legs[name + " (" + node + ")"] = !runs[0] ? { work: false } : {
        work: true,
        ...(check ? Object.fromEntries(Object.entries(check.env).map(([key, value]) => [key, interpolate(value, contexts)])) : {}),
      };
    }
  }
  return { flag: workflowEnv.BARK_CI_TRUNK, group, skippedJobs, legs };
}

test("automatic CI has four independent jobs and both Node versions", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  assert.deepEqual(Object.keys(jobs).sort(), ["build", "gates", "system", "unit"]);
  for (const job of Object.values(jobs)) {
    assert.equal(job.needs, undefined);
    // The only job-level condition skips label-only runs; every other run starts
    // every leg, so all eight check names are reported (ci-05).
    assert.equal(job.if, JOB_RUNS);
    assert.deepEqual(job.strategy.matrix.node, [22, 24]);
    assert.equal(job.steps.find(step => step.uses === "actions/setup-node@v4").with.cache, "npm");
  }
});

test("five exact per-Node gate artifacts", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  const artifacts = jobs.gates.steps.filter(step => step.uses === "actions/upload-artifact@v4");
  assert.equal(artifacts.length, 5);
  assert.deepEqual(artifacts.map(step => step.with.path).sort(), [
    "dist/gate-summary.json", "dist/perf-budgets-report.synthetic.json", "dist/sbom.cdx.json",
    "docs/audit/OPEN.md", "docs/frontier/STATUS.md",
  ]);
  for (const step of artifacts) {
    // Upload after a failure too, but only on a leg that did the work (ci-05).
    assert.equal(step.if, UPLOAD);
    assert.ok(step.with.name.endsWith("-${{ matrix.node }}"));
  }
});

test("gates job has 60 minutes for a full keep-going run; other jobs keep 30 (owner, #69)", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  assert.equal(jobs.gates["timeout-minutes"], 60);
  for (const name of ["build", "unit", "system"]) assert.equal(jobs[name]["timeout-minutes"], 30);
  const source = automatic();
  const gatesAt = source.indexOf("  gates:");
  const withGates = minutes => source.slice(0, gatesAt) + source.slice(gatesAt).replace("timeout-minutes: 60", "timeout-minutes: " + minutes);
  for (const minutes of [30, 120]) assert.throws(() => validateWorkflowSchema("automatic", withGates(minutes)), /CI schema mismatch/);
  reject("automatic", source, "timeout-minutes: 30", "timeout-minutes: 60");
});

test("workflow comments cannot stand in for executable commands", () => {
  const source = automatic();
  const commentOut = block => block.split("\n").map(line => line && "      # " + line.trimStart()).join("\n");
  for (const command of ["npm test", "npm run check"]) {
    const block = stepBlock(source, command);
    reject("automatic", source, block, commentOut(block));
  }
});

test("workflow rejects dependencies, bypasses and missing runtime coverage", () => {
  const source = automatic();
  reject("automatic", source, "  unit:", "  unit:\n    needs: build");
  reject("automatic", source, "node: [22, 24]", "node: [22]");
  reject("automatic", source, "- run: npm run typecheck", "- run: npm run typecheck\n        continue-on-error: true");
  const system = stepBlock(source, "npm run test:system");
  reject("automatic", source, system, system.replace("if: " + TRUNK_ONLY, "if: false"));
});

test("every job is pinned to the exact netcup self-hosted runner labels", async t => {
  const labels = ["self-hosted", "linux", "x64", "netcup"];
  const pinned = "runs-on: [self-hosted, linux, x64, netcup]";
  for (const [kind, read, count] of [["automatic", automatic, 4], ["optional", optional, 4]]) {
    await t.test(kind + " workflow accepts the netcup labels on every job", () => {
      const source = read();
      assert.equal(source.split(pinned).length - 1, count);
      for (const job of Object.values(validateWorkflowSchema(kind, source).jobs)) assert.deepEqual(job["runs-on"], labels);
    });
    await t.test(kind + " workflow rejects any other runner on any single job", () => {
      const source = read();
      const offsets = [];
      for (let at = source.indexOf(pinned); at !== -1; at = source.indexOf(pinned, at + 1)) offsets.push(at);
      assert.equal(offsets.length, count);
      for (const replacement of [
        "runs-on: ubuntu-latest",
        "runs-on: [ubuntu-latest]",
        "runs-on: self-hosted",
        "runs-on: [self-hosted, linux, x64]",
        "runs-on: [self-hosted, linux, netcup]",
        "runs-on: [self-hosted, linux, x64, netcup, gpu]",
        "runs-on: [netcup, self-hosted, linux, x64]",
        "runs-on: [self-hosted, x64, linux, netcup]",
        "runs-on: [self-hosted, linux, x64, netcup, netcup]",
        "runs-on: [self-hosted, linux, arm64, netcup]",
        "runs-on: [self-hosted, linux, x64, other]",
        "runs-on: \"self-hosted\"",
        "runs-on:\n      - self-hosted\n      - linux\n      - x64\n      - netcup\n      - extra",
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

test("automatic CI cancels only an older run of the same PR", async t => {
  const groupValue = "${{ (github.event.action == 'labeled' && github.event.label.name != '" + READY + "') && format('ci-label-{0}', github.run_id) || format('ci-{0}', github.event.pull_request.number || github.ref) }}";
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
      "  group: " + groupValue.replace("format('ci-label-{0}', github.run_id)", "format('ci-{0}', github.event.pull_request.number)") + "\n",
      "  group: " + groupValue.replace("'labeled'", "'unlabeled'") + "\n",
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
    reject("automatic", source.replace(block, ""), "\njobs:\n  build:\n", "\njobs:\n  build:\n" + nested);
    reject("optional", optional(), "jobs:", block + "\njobs:");
  });
});

test("workflow rejects history, cache and lockfile-preflight drift", () => {
  const source = automatic();
  reject("automatic", source, "fetch-depth: 0", "fetch-depth: 1");
  reject("automatic", source, "persist-credentials: false", "persist-credentials: true");
  reject("automatic", source, "cache: npm", "cache: yarn");
  reject("automatic", source, "node scripts/lockfile-check.mjs", "npm install");
});

test("workflow rejects broad artifacts, changed retention and removed reports", () => {
  const source = automatic();
  reject("automatic", source, "path: dist/gate-summary.json", "path: dist/");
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
  for (const text of ["success()", "!cancelled()", "env.X === '1'", "env.X == '1' ||", "contains(github.ref)", "fromJSON('1')", "format('{1}', 1)", "format('{{0}}', 1)", "github.ref()", "(env.X == '1'"]) {
    assert.throws(() => evaluate(text, contexts), /unsupported|malformed/, text);
  }
});

test("ci-05 with t229: full runs work in all eight checks, pull requests without full-ci only in build (22) and gates (22), label-only runs skip every job (owner Q3, 9 Dec 2026; CPU plan B, 10 Dec 2026; T3 t226/t229, 11 Dec 2026)", () => {
  const workflow = validateWorkflowSchema("automatic", automatic());
  const names = ["build (22)", "build (24)", "unit (22)", "unit (24)", "system (22)", "system (24)", "gates (22)", "gates (24)"];
  for (const run of RUNS) {
    const { flag, group, skippedJobs, legs } = layout(workflow, run.github);
    assert.equal(group, run.group, run.label);
    if (run.kind === "label-only") {
      // No leg starts, so none of the eight check names is reported by this run.
      assert.deepEqual(skippedJobs, ["build", "unit", "system", "gates"], run.label);
      assert.deepEqual(legs, {}, run.label);
      assert.notEqual(group, "ci-" + run.github.event.pull_request.number, run.label);
      continue;
    }
    assert.deepEqual(skippedJobs, [], run.label);
    assert.deepEqual(Object.keys(legs).sort(), [...names].sort(), run.label);
    assert.equal(flag, run.kind === "full" ? "1" : "0", run.label);
    assert.deepEqual(names.filter(name => legs[name].work), run.kind === "full" ? names : ["build (22)", "gates (22)"], run.label);
  }
});

test("ci-05: perf is measured on trunk runs only; the commit-scope base follows the event", () => {
  const workflow = validateWorkflowSchema("automatic", automatic());
  for (const run of RUNS.filter(run => run.kind !== "label-only")) {
    const { legs } = layout(workflow, run.github);
    for (const leg of run.kind === "full" ? ["gates (22)", "gates (24)"] : ["gates (22)"]) {
      assert.deepEqual(legs[leg], {
        work: true, BARK_PERF_RUN: run.kind === "full" ? "1" : "0", BARK_COMMIT_SCOPE_BASE: run.base,
        BARK_SECRET_SCAN_EVENT: run.github.event_name, BARK_SECRET_SCAN_BEFORE: run.github.event_name === "push" ? BEFORE_SHA : "",
      }, run.label + ", " + leg);
    }
  }
});

test("ci-05: a workflow that drops a gate, drops Node 22 from pull requests or measures perf on the wrong runs is rejected", async t => {
  const source = automatic();
  const check = stepBlock(source, "npm run check");
  await t.test("a gate dropped from pull requests", () => {
    rejectChanged("automatic", source, source.replace(check, check.replace("if: " + PR_WORK, "if: " + TRUNK_ONLY)), "aggregate on trunk runs only");
    rejectChanged("automatic", source, inJob(source, "gates", "if: " + PR_WORK, "if: " + TRUNK_ONLY), "gates job on trunk runs only");
    rejectChanged("automatic", source, source.replace(check, ""), "aggregate removed");
    rejectChanged("automatic", source, source.replace(check, check.replace("- run: npm run check", "- run: npm run check -- --from map")), "aggregate starts late");
    rejectChanged("automatic", source, source.replace(check, check.replace("        if: ", "        continue-on-error: true\n        if: ")), "aggregate may fail");
    rejectChanged("automatic", source, inJob(source, "gates", "    if: " + JOB_RUNS + "\n", "    if: github.event_name != 'pull_request'\n"), "job-level skip");
    rejectChanged("automatic", source, inJob(source, "gates", "    if: " + JOB_RUNS + "\n", ""), "job-level condition removed");
    rejectChanged("automatic", source, inJob(source, "unit", "== '" + READY + "' }}", "!= '" + READY + "' }}"), "full-ci label skipped");
    rejectChanged("automatic", source, inJob(source, "system", "github.event.action != 'labeled' || ", ""), "only ready-to-merge runs");
    rejectChanged("automatic", source, source.slice(0, source.indexOf("\n  gates:\n") + 1), "gates job removed");
  });
  await t.test("Node 22 dropped from pull requests", () => {
    rejectChanged("automatic", source, source.replaceAll("matrix.node == 22", "matrix.node == 24"), "Node 24 instead of 22");
    for (const job of ["build", "gates"]) {
      rejectChanged("automatic", source, inJob(source, job, "if: " + PR_WORK, "if: " + TRUNK_ONLY), job + " on trunk runs only");
    }
    rejectChanged("automatic", source, source.replace("github.event_name != 'pull_request'", "github.event_name == 'pull_request'"), "run kind inverted");
    rejectChanged("automatic", source, source.replace("github.event_name != 'pull_request' || contains", "github.event_name != 'pull_request' && contains"), "label required on push and dispatch too");
    rejectChanged("automatic", source, source.replace("node: [22, 24]", "node: [24]"), "matrix without 22");
  });
  await t.test("Node 24 or a direct suite dropped from full runs", () => {
    for (const job of ["unit", "system"]) {
      rejectChanged("automatic", source, inJob(source, job, "if: " + TRUNK_ONLY, "if: " + TRUNK_ONLY + " && matrix.node == 22"), job + " (24) dropped from trunk runs");
    }
    rejectChanged("automatic", source, inJob(source, "build", "|| matrix.node == 22", "&& matrix.node == 22"), "build (24) dropped from trunk runs");
    // A step that loses its condition would run on a leg that skips its checkout and install.
    const unit = stepBlock(source, "npm test");
    rejectChanged("automatic", source, source.replace(unit, unit.replace("        if: " + TRUNK_ONLY + "\n", "")), "unconditional npm test");
  });
  await t.test("perf measured on the wrong runs", () => {
    for (const value of ['"1"', '"0"', "${{ github.event_name == 'pull_request' && '1' || '0' }}", "${{ env.BARK_CI_TRUNK == '0' }}"]) {
      rejectChanged("automatic", source, source.replace("BARK_PERF_RUN: ${{ env.BARK_CI_TRUNK }}", "BARK_PERF_RUN: " + value), "BARK_PERF_RUN " + value);
    }
    rejectChanged("automatic", source, source.replace("BARK_PERF_RUN:", "BARK_PERF_ENFORCE:"), "perf enforced");
    rejectChanged("automatic", source, source.replace("&& '1' || '0' }}", "&& '0' || '1' }}"), "flag values swapped");
    rejectChanged("automatic", source, source.replace("contains(github.event.pull_request.labels.*.name, '" + READY + "')", "contains(github.event.pull_request.labels.*.name, 'ready')"), "ready-to-merge label ignored");
    rejectChanged("automatic", source, source.replace("types: [opened, synchronize, reopened, labeled]", "types: [opened, synchronize, reopened, ready_for_review, labeled]"), "ready_for_review would add runs that change nothing");
    rejectChanged("automatic", source, source.replace("github.event_name != 'pull_request' || contains", "github.head_ref == '" + OLD_TRUNK + "' || contains"), "old trunk head instead of push and dispatch");
    rejectChanged("automatic", source, source.replace(/^ {2}BARK_CI_TRUNK: .*$/m, '  BARK_CI_TRUNK: "1"'), "every run a trunk run");
    rejectChanged("automatic", source, source.replace(/^ {2}BARK_CI_TRUNK: .*$/m, '  BARK_CI_TRUNK: "0"'), "no run a trunk run");
  });
});

test("ci-05: manual dispatch without inputs, no schedule, and a dispatch base for the commit-scope gate", () => {
  const source = automatic();
  const { on } = validateWorkflowSchema("automatic", source);
  assert.deepEqual(Object.keys(on).sort(), ["pull_request", "push", "workflow_dispatch"]);
  assert.deepEqual(on.push, { branches: ["main"] });
  assert.deepEqual(on.pull_request, { types: ["opened", "synchronize", "reopened", "labeled"] });
  // Without labeled, adding full-ci would start no full run.
  for (const type of ["labeled", "synchronize"]) {
    reject("automatic", source, "types: [opened, synchronize, reopened, labeled]", "types: [" + ["opened", "synchronize", "reopened", "labeled"].filter(entry => entry !== type).join(", ") + "]");
  }
  // unlabeled would start runs that change nothing; edited would rerun on every title change.
  reject("automatic", source, "reopened, labeled]", "reopened, labeled, unlabeled]");
  reject("automatic", source, "    types: [opened, synchronize, reopened, labeled]\n", "");
  // Scheduled runs are not needed: a nightly full run is a manual dispatch of main.
  reject("automatic", source, "  workflow_dispatch:\n", "  workflow_dispatch:\n  schedule:\n    - cron: 30 2 * * *\n");
  reject("automatic", source, "  workflow_dispatch:\n", "");
  reject("automatic", source, "  workflow_dispatch:\n", "  workflow_dispatch:\n    inputs:\n      perf:\n        type: boolean\n");
  reject("automatic", source, " || 'origin/main' }}", " }}");
});
