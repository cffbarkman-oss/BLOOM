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
const TRUNK = "frontier/round3b-2026-12";
const PR_WORK = "env.BARK_CI_TRUNK == '1' || matrix.node == 22";
const TRUNK_ONLY = "env.BARK_CI_TRUNK == '1'";
const UPLOAD = "always() && (" + PR_WORK + ")";

/** A model of GitHub's expression rules for the forms ci.yml uses: single-quoted
 * strings, integers, dotted context paths, always(), parentheses, ==, !=, && and
 * ||. && and || return an operand; string comparison ignores case; other mixed
 * types compare as numbers; a missing property is null. Anything else throws.
 * It is this test's model of the documented rules, not GitHub's evaluator. */
function evaluate(text, contexts) {
  const token = /\s*('(?:[^']|'')*'|\d+|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*(?:\(\))?|==|!=|&&|\|\||[()])/y;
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
  function primary() {
    const next = take();
    if (next === "(") { const value = or(); take(")"); return value; }
    if (next.startsWith("'")) return next.slice(1, -1).replaceAll("''", "'");
    if (/^\d+$/.test(next)) return Number(next);
    if (next === "always()") return true;
    if (next.endsWith("()") || ["==", "!=", "&&", "||", ")"].includes(next)) throw new Error("unsupported expression: " + text);
    return next.split(".").reduce((value, key) => value !== null && typeof value === "object" && Object.hasOwn(value, key) ? value[key] : null, contexts);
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
// One event per row: the trunk-run kinds and pull requests that are not trunk runs.
const RUNS = [
  { kind: "trunk", label: "push to main", github: { event_name: "push", head_ref: "", event: { before: BEFORE_SHA } }, base: BEFORE_SHA },
  { kind: "trunk", label: "manual dispatch", github: { event_name: "workflow_dispatch", head_ref: "", event: { inputs: null } }, base: "origin/main" },
  { kind: "trunk", label: "pull request #10, head " + TRUNK, github: { event_name: "pull_request", head_ref: TRUNK, event: { pull_request: { number: 10, base: { sha: BASE_SHA } } } }, base: BASE_SHA },
  { kind: "pr", label: "queue pull request into the trunk", github: { event_name: "pull_request", head_ref: "queue/ci-05-pr-node22-perf-trunk-2026-12-09", event: { pull_request: { number: 77, base: { sha: BASE_SHA } } } }, base: BASE_SHA },
  { kind: "pr", label: "pull request from a branch that only starts like the trunk", github: { event_name: "pull_request", head_ref: TRUNK + "-fix", event: { pull_request: { number: 78, base: { sha: BASE_SHA } } } }, base: BASE_SHA },
  { kind: "pr", label: "pull request from main", github: { event_name: "pull_request", head_ref: "main", event: { pull_request: { number: 79, base: { sha: BASE_SHA } } } }, base: BASE_SHA },
];

/** Which of the eight checks do work for one event, and what the work legs see. */
function layout(workflow, github) {
  // The workflow's env context (not the process environment), as GitHub builds it for each job.
  const workflowEnv = { BARK_CI_TRUNK: interpolate(workflow.env.BARK_CI_TRUNK, { github }) };
  const legs = {};
  for (const [name, job] of Object.entries(workflow.jobs)) {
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
  return { flag: workflowEnv.BARK_CI_TRUNK, legs };
}

test("automatic CI has four independent jobs and both Node versions", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  assert.deepEqual(Object.keys(jobs).sort(), ["build", "gates", "system", "unit"]);
  for (const job of Object.values(jobs)) {
    assert.equal(job.needs, undefined);
    // No job-level condition: every leg starts, so all eight check names are reported (ci-05).
    assert.equal(job.if, undefined);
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
  for (const [kind, read, count] of [["automatic", automatic, 4], ["optional", optional, 3]]) {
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
  const block = "concurrency:\n  group: ci-${{ github.event.pull_request.number || github.ref }}\n  cancel-in-progress: ${{ github.event_name == 'pull_request' }}\n";
  const group = "  group: ci-${{ github.event.pull_request.number || github.ref }}\n";
  const cancel = "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}\n";
  await t.test("the exact block passes", () => {
    const source = automatic();
    assert.equal(source.split(block).length - 1, 1);
    assert.deepEqual(validateWorkflowSchema("automatic", source).concurrency, {
      group: "ci-${{ github.event.pull_request.number || github.ref }}",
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
      "  group: ci-${{ github.ref }}\n",
      "  group: ci\n",
      "  group: ${{ github.event.pull_request.number || github.ref }}\n",
      "  group: ci-${{ github.ref || github.event.pull_request.number }}\n",
      "  group: ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}\n",
      "  group: ci-${{ github.event.pull_request.number || github.sha }}\n",
      "",
    ]) reject("automatic", source, group, replacement);
    reject("automatic", source, block, "concurrency: ci-${{ github.event.pull_request.number || github.ref }}\n");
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
  assert.deepEqual(Object.keys(jobs).sort(), ["capture", "drift", "localnet"]);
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
  for (const text of ["success()", "!cancelled()", "env.X === '1'", "env.X == '1' ||", "contains(github.ref, 'x')", "(env.X == '1'"]) {
    assert.throws(() => evaluate(text, contexts), /unsupported|malformed/, text);
  }
});

test("ci-05: trunk runs work in all eight checks; other pull requests only in build (22) and gates (22) (owner Q3, 9 Dec 2026; CPU plan B, 10 Dec 2026)", () => {
  const workflow = validateWorkflowSchema("automatic", automatic());
  const names = ["build (22)", "build (24)", "unit (22)", "unit (24)", "system (22)", "system (24)", "gates (22)", "gates (24)"];
  for (const run of RUNS) {
    const { flag, legs } = layout(workflow, run.github);
    assert.deepEqual(Object.keys(legs).sort(), [...names].sort(), run.label);
    assert.equal(flag, run.kind === "trunk" ? "1" : "0", run.label);
    assert.deepEqual(names.filter(name => legs[name].work), run.kind === "trunk" ? names : ["build (22)", "gates (22)"], run.label);
  }
});

test("ci-05: perf is measured on trunk runs only; the commit-scope base follows the event", () => {
  const workflow = validateWorkflowSchema("automatic", automatic());
  for (const run of RUNS) {
    const { legs } = layout(workflow, run.github);
    for (const leg of run.kind === "trunk" ? ["gates (22)", "gates (24)"] : ["gates (22)"]) {
      assert.deepEqual(legs[leg], {
        work: true, BARK_PERF_RUN: run.kind === "trunk" ? "1" : "0", BARK_COMMIT_SCOPE_BASE: run.base,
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
    rejectChanged("automatic", source, source.replace("  gates:\n", "  gates:\n    if: github.event_name != 'pull_request'\n"), "job-level skip");
    rejectChanged("automatic", source, source.slice(0, source.indexOf("\n  gates:\n") + 1), "gates job removed");
  });
  await t.test("Node 22 dropped from pull requests", () => {
    rejectChanged("automatic", source, source.replaceAll("matrix.node == 22", "matrix.node == 24"), "Node 24 instead of 22");
    for (const job of ["build", "gates"]) {
      rejectChanged("automatic", source, inJob(source, job, "if: " + PR_WORK, "if: " + TRUNK_ONLY), job + " on trunk runs only");
    }
    rejectChanged("automatic", source, source.replace("github.event_name != 'pull_request'", "github.event_name == 'pull_request'"), "run kind inverted");
    rejectChanged("automatic", source, source.replace("node: [22, 24]", "node: [24]"), "matrix without 22");
  });
  await t.test("Node 24 or a direct suite dropped from trunk runs", () => {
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
    rejectChanged("automatic", source, source.replace("github.head_ref == '" + TRUNK + "'", "github.head_ref == 'main'"), "trunk pull request not a trunk run");
    rejectChanged("automatic", source, source.replace(/^ {2}BARK_CI_TRUNK: .*$/m, '  BARK_CI_TRUNK: "1"'), "every run a trunk run");
    rejectChanged("automatic", source, source.replace(/^ {2}BARK_CI_TRUNK: .*$/m, '  BARK_CI_TRUNK: "0"'), "no run a trunk run");
  });
});

test("ci-05: manual dispatch without inputs, no schedule, and a dispatch base for the commit-scope gate", () => {
  const source = automatic();
  const { on } = validateWorkflowSchema("automatic", source);
  assert.deepEqual(Object.keys(on).sort(), ["pull_request", "push", "workflow_dispatch"]);
  // Scheduled runs use the default branch (main, the old trunk), so they would test the wrong code.
  reject("automatic", source, "  workflow_dispatch:\n", "  workflow_dispatch:\n  schedule:\n    - cron: 30 2 * * *\n");
  reject("automatic", source, "  workflow_dispatch:\n", "");
  reject("automatic", source, "  workflow_dispatch:\n", "  workflow_dispatch:\n    inputs:\n      perf:\n        type: boolean\n");
  reject("automatic", source, " || 'origin/main' }}", " }}");
});
