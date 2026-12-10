import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseWorkflowYaml, validateWorkflowSchema } from "./ci-workflow-schema.mjs";

const automatic = () => readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const optional = () => readFileSync(new URL("../.github/workflows/ci-optional.yml", import.meta.url), "utf8");
function reject(kind, source, from, to) {
  const changed = source.replace(from, to);
  assert.notEqual(changed, source, "mutation must change the workflow");
  assert.throws(() => validateWorkflowSchema(kind, changed), /CI schema mismatch|YAML line/);
}

test("automatic CI has four independent jobs and both Node versions", () => {
  const { jobs } = validateWorkflowSchema("automatic", automatic());
  assert.deepEqual(Object.keys(jobs).sort(), ["build", "gates", "system", "unit"]);
  for (const job of Object.values(jobs)) {
    assert.equal(job.needs, undefined);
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
    assert.equal(step.if, "always()");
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
  reject("automatic", automatic(), "- run: npm test", "# - run: npm test");
  reject("automatic", automatic(), "- run: npm run check", "# - run: npm run check");
});

test("workflow rejects dependencies, bypasses and missing runtime coverage", () => {
  const source = automatic();
  reject("automatic", source, "  unit:", "  unit:\n    needs: build");
  reject("automatic", source, "node: [22, 24]", "node: [22]");
  reject("automatic", source, "- run: npm run typecheck", "- run: npm run typecheck\n        continue-on-error: true");
  reject("automatic", source, "- run: npm run test:system", "- run: npm run test:system\n        if: false");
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
    reject("automatic", source, block + "\njobs:\n  build:\n", "\njobs:\n  build:\n" + nested);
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
