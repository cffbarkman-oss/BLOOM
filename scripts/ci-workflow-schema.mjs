/** Offline, deliberately narrow YAML parser and policy schema for the two CI files.
 *
 * Not a general YAML implementation: reject syntax outside the repository's
 * block-map / block-sequence / scalar / flat-flow-sequence subset. In particular,
 * anchors, aliases, tags, merge keys, multiline scalars, duplicate keys and
 * multiple documents cannot silently change how a workflow is interpreted.
 * Validate the actual parsed nesting (not strings in comments or other steps).
 */
import { isDeepStrictEqual } from "node:util";
import { shardNames } from "./gate-shards.mjs";

const mapEntry = /^([a-zA-Z0-9_-]+):(?: +(.*))?$/u;

export function parseWorkflowYaml(source) {
  function invalid(line, reason) { throw new Error("YAML line " + line + ": " + reason); }
  const tokens = [];
  for (const [index, raw] of source.replaceAll("\r\n", "\n").split("\n").entries()) {
    const line = index + 1;
    if (/[\t\r\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/u.test(raw)) invalid(line, "unsupported whitespace");
    const text = raw.trimEnd().trimStart();
    if (!text || text.startsWith("#")) continue;
    const indent = raw.match(/^ */u)[0].length;
    if (indent % 2 !== 0 || indent > 40 || /^\s/u.test(raw.slice(indent))) invalid(line, "unsupported indentation");
    // Expand a compact sequence mapping ("- run: ...") into its logical
    // sequence item, preserving indentation of subsequent mapping fields.
    if (text.startsWith("- ") || text === "-") {
      tokens.push({ line, indent, text: "-" });
      if (text.length > 1) tokens.push({ line, indent: indent + 2, text: text.slice(2) });
    } else tokens.push({ line, indent, text });
  }
  if (tokens.length === 0) invalid(1, "empty document");
  let pos = 0;
  function scalar(text, line, allowArray = true) {
    if (text.startsWith('"')) {
      // Use only JSON-compatible quoted strings; reject YAML-only escapes.
      try {
        const value = JSON.parse(text);
        if (typeof value === "string") return value;
      } catch { /* diagnosed below */ }
      invalid(line, "unsupported quoted scalar");
    }
    if (text.startsWith("'")) {
      if (!/^'(?:[^']|'')*'$/u.test(text)) invalid(line, "invalid quoted scalar");
      return text.slice(1, -1).replaceAll("''", "'");
    }
    if (text.startsWith("[")) {
      if (!allowArray || !/^\[[^\[\]{}'"\r\n]+\]$/u.test(text)) invalid(line, "unsupported flow sequence");
      return text.slice(1, -1).split(",").map(item => scalar(item.trim(), line, false));
    }
    if (!text || /^[!&*%@`{}|>?,\[\]-]/u.test(text) || /:\s|:$|\s#/u.test(text)) invalid(line, "unsupported plain scalar");
    if (text === "true") return true;
    if (text === "false") return false;
    if (text === "null") return null;
    if (/^(?:0|[1-9]\d*)$/u.test(text)) {
      const value = Number(text);
      if (!Number.isSafeInteger(value)) invalid(line, "integer outside supported range");
      return value;
    }
    // Unknown strings are rejected by the exact workflow schema. No implicit
    // numeric/boolean coercion is accepted in place of a pinned string field.
    return text;
  }
  function block(indent) {
    if (tokens[pos]?.indent !== indent) invalid(tokens[pos]?.line ?? 1, "unexpected indentation");
    if (tokens[pos].text === "-") {
      const result = [];
      while (tokens[pos]?.indent === indent) {
        const token = tokens[pos++];
        if (token.text !== "-" || tokens[pos]?.indent !== indent + 2) invalid(token.line, "invalid sequence item");
        result.push(block(indent + 2));
      }
      return result;
    }
    const result = {};
    if (!mapEntry.test(tokens[pos].text)) {
      const token = tokens[pos++];
      return scalar(token.text, token.line);
    }
    while (tokens[pos]?.indent === indent) {
      const token = tokens[pos++];
      const entry = mapEntry.exec(token.text);
      if (!entry) invalid(token.line, "invalid mapping item");
      const [, key, value] = entry;
      if (["__proto__", "constructor", "prototype"].includes(key) || Object.hasOwn(result, key)) invalid(token.line, "invalid or duplicate mapping key");
      if (value !== undefined && value !== "") result[key] = scalar(value, token.line);
      else result[key] = tokens[pos]?.indent === indent + 2 ? block(indent + 2) : null;
      if (tokens[pos]?.indent > indent) invalid(tokens[pos].line, "unexpected indentation");
    }
    return result;
  }
  const parsed = block(0);
  if (pos !== tokens.length) invalid(tokens[pos].line, "unexpected trailing content");
  return parsed;
}

/** Owner-approved runner move (15 Dec 2026, Charlie t251u): BLOOM is public, so
 * every CI job runs on the standard GitHub-hosted runner, which is free and
 * unlimited for a public repository. This replaces the netcup self-hosted move
 * of 7 Dec 2026. Pin the exact scalar: a job that goes back to a self-hosted
 * runner (a public repository must not run pull request code on the server), a
 * larger or billed runner, a label array or another image fails the gate.
 */
const runnerLabel = "ubuntu-latest";

/** ci-bloom-main-trunk-mode (T3 t229, 11 Dec 2026): `main` is the single trunk
 * since the bark-recon import (#102). A `labeled` event matters only when it
 * adds `ready-to-merge` to a draft pull request (the run mode changes); any
 * other `labeled` run is a label-only run: it gets a group of its own and every
 * job skips at the job level. */
const trunkBranch = "main";
const readyLabel = "full-ci";
// Zero-Waste (22 Dec 2026): labeled removed from pull_request.types.

/** ci-03 (9 Dec 2026): a newer commit on a PR cancels that PR's older automatic
 * run; a push to main (or, since ci-05, a manual dispatch) is never cancelled
 * in progress. A label-only run (above) is in a group of its own, so it never
 * cancels, or waits behind, the pull request's real run. Pin the exact group and
 * the event-conditional cancel: any other group, an unconditional
 * `cancel-in-progress: true`, or a missing block fails the gate.
 */
const supersededRunConcurrency = () => ({
  group: "${{ format('ci-{0}', github.event.pull_request.number || github.ref) }}",
  "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
});

export const historyPreflight = `test "$(git rev-parse --is-shallow-repository)" = false && git rev-parse --verify 'refs/remotes/origin/main^{commit}'`;

/** ci-05 (owner pick Q3, 9 Dec 2026 late; CPU plan B, 10 Dec 2026), narrowed by
 * T3 t226/t229 (11 Dec 2026) and t247 (12 Dec 2026), and split into tiers by
 * ci-07 (T3 t296, 13 Dec 2026). `BARK_CI_TRUNK` is 1 on a full run: a push to
 * main, the nightly schedule, a manual dispatch, or a pull request labelled
 * `full-ci`. The `changes` job then reports tier `full`; on any other pull
 * request it reports what scripts/ci-tier.mjs prints for the PR's base and head,
 * `light` (only light-eligible Markdown changed) or `heavy` (anything else, and
 * every doubt). Each step of a leg carries its tier condition, because a
 * job-level `if:` cannot read `matrix` and a skipped matrix job does not report
 * the expanded check names:
 * - build, shards and gates work on Node 22 when the tier is heavy or full, on Node 24
 *   only when it is full (shards with the advisory perf measurement on full runs);
 * - system does its setup and the e2e script on full runs, and `npm run
 *   test:system` only on the schedule and on a dispatch;
 * - unit works only on the schedule and on a dispatch (the shards already run
 *   `npm test` and `npm run test:system` on every heavy and full run);
 * - light works only on the light tier and runs `check-all.mjs --tier light`.
 * `CI result` needs every job and fails unless the jobs its tier needs succeeded.
 * The job-level `if:` only skips label-only runs. Pin every condition: a leg
 * without its condition, a gate that stops running on heavy pull requests, a
 * dropped Node version, a lost suite or perf measured on the wrong runs fails.
 */
const trunkRunFlag = "${{ (github.event_name != 'pull_request' || contains(github.event.pull_request.labels.*.name, '" + readyLabel + "')) && '1' || '0' }}";
const notTrunkRun = "env.BARK_CI_TRUNK != '1'";
const tier = "needs.changes.outputs.tier";
const onLight = tier + " == 'light'";
const onFull = tier + " == 'full'";
const onHeavyOrFull = tier + " == 'full' || (" + tier + " == 'heavy' && matrix.node == 22)";
const onNightly = tier + " == 'full' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch')";
/** The marker the bark-queue runner reads to know a run uses the two tiers. */
export const TIERS_MARKER = "# bark-ci-tiers: v1";
export const NIGHTLY_CRON = "17 1 * * *";
const tierOutput = "${{ env.BARK_CI_TRUNK == '1' && 'full' || steps.classify.outputs.tier }}";
export const classifyCommand = "node scripts/ci-tier.mjs --base ${{ github.event.pull_request.base.sha }} --head ${{ github.event.pull_request.head.sha }} >> \"$GITHUB_OUTPUT\"";
export const resultJobs = Object.freeze(["changes", "light", "build", "unit", "system", "shards", "gates"]);
export const resultCommand = "node scripts/ci-tier.mjs --result tier=${{ needs.changes.outputs.tier }} " +
  resultJobs.map(job => job + "=${{ needs." + job + ".result }}").join(" ");
const resultRuns = "${{ always() }}";
/** A manual dispatch or the schedule has neither a PR base nor a push `before`.
 * An empty value would fail the commit-scope gate, so those runs compare with
 * main, as a local run does. */
const commitScopeBase = "${{ github.event.pull_request.base.sha || github.event.before || 'origin/main' }}";
const secretScanBefore = "${{ github.event_name == 'push' && github.event.before || '' }}";
const gateEnv = () => ({ BARK_PERF_RUN: "${{ env.BARK_CI_TRUNK }}", BARK_COMMIT_SCOPE_BASE: commitScopeBase,
  BARK_SECRET_SCAN_EVENT: "${{ github.event_name }}", BARK_SECRET_SCAN_BEFORE: secretScanBefore });

/** `when` is the step condition of an automatic job; dispatch lanes have none. */
const run = (command, env, when) => ({ run: command, ...(when ? { if: when } : {}), ...(env ? { env } : {}) });
const checkout = (ref, when) => ({ uses: "actions/checkout@v4", ...(when ? { if: when } : {}), with: { ref, "fetch-depth": 0, "persist-credentials": false } });

function setup(version, when, build = true) {
  const on = when ? { if: when } : {};
  return [
    checkout("refs/heads/main", when),
    checkout("${{ github.sha }}", when),
    run(historyPreflight, undefined, when),
    { uses: "actions/setup-node@v4", ...on, with: { "node-version": version, cache: "npm" } },
    run("node scripts/lockfile-check.mjs", undefined, when),
    run("npm ci", undefined, when),
    ...(build ? [run("npm run build", undefined, when)] : []),
  ];
}

/** An automatic report uploads after a failure too, but only on a leg that did
 * the work. A dispatch lane's upload fails when its file is missing. */
function upload(name, path, when) {
  return {
    uses: "actions/upload-artifact@v4",
    ...(when ? { if: "always() && (" + when + ")" } : {}),
    with: { name, path, "if-no-files-found": when ? "warn" : "error", "retention-days": 7 },
  };
}

const jobRunsTier = cond => "${{ " + cond + " }}";
const jobRunsLight = jobRunsTier(onLight);
const jobRunsHeavyOrFull = jobRunsTier(tier + " == 'heavy' || " + onFull);
const jobRunsFull = jobRunsTier(onFull);

function automaticJob(when, steps, timeout = 30, jobIf = jobRunsHeavyOrFull) {
  return {
    needs: "changes",
    if: jobIf,
    "runs-on": runnerLabel,
    "timeout-minutes": timeout,
    strategy: { "fail-fast": false, matrix: { node: [22, 24] } },
    steps: [...setup("${{ matrix.node }}", when), ...steps],
  };
}

/** ci-30 (Charlie, 25 Dec 2026): the gates run on parallel `shards` machines and the `gates` legs judge them.
 * The matrix lists are exactly the plan of scripts/gate-shards.mjs: a shard that joins or leaves the plan without
 * the workflow fails here, and `merge` fails a run whose shards differ from the plan. The matrix comes from the
 * tier, so the shards need no step conditions: a heavy run starts no Node 24 shard and no perf shard.
 * `gates` runs after a red shard (`!cancelled()`), to print every failure and the `failed:` line in one place. It
 * keeps the check names `gates (22)` and `gates (24)` and the step name `Run npm run check`, which the bark-queue
 * runner reads. The keep-going 60 minutes of ci-04 (owner, #69) were for one machine that ran every gate: a shard
 * has the 30 minutes of the other jobs, and `gates` only reads files. */
const byTier = (full, heavy) => "${{ fromJSON(" + onFull + " && '" + full + "' || '" + heavy + "') }}";
const shardList = perf => "[" + shardNames(perf).map(name => JSON.stringify(name)).join(", ") + "]";
const mergeStepName = "Run npm run check";
export const shardCommand = "node scripts/gate-shards.mjs run ${{ matrix.shard }}";
export const mergeCommand = "node scripts/gate-shards.mjs merge dist/gate-shards";
/** ci-32: the compiler output of main, for the shards only. `build`, `unit` and `system` compile from nothing. The key
 * holds every file that decides how `tsc -b` compiles apart from the sources, whose content hashes are in the cached
 * state. Only a push to main saves it: a cache that a pull request saves is never visible to main or to another pull
 * request, and this one saves none. `build` publishes the digest that the `gates` legs compare with each shard's. */
const buildCacheKey = "tsc-build-v1-${{ runner.os }}-${{ hashFiles('package-lock.json', 'package.json', 'tsconfig.json', 'tsconfig.base.json', 'packages/*/tsconfig.json', 'packages/*/package.json', 'apps/web/tsconfig.json', 'apps/web/package.json', 'docs/oracles/staged/tsconfig.json', 'docs/oracles/staged/package.json') }}-";
const buildCache = { path: "packages/*/dist\napps/web/dist\ndocs/oracles/staged/dist", key: buildCacheKey + "${{ github.sha }}" };
const savesBuildCache = "github.event_name == 'push' && matrix.node == 22";
export const prepareCommand = "node scripts/build-cache.mjs prepare";
export const digestCommand = "node scripts/build-cache.mjs digest";
const shardUpload = (name, path, when) => ({ ...upload(name, path, "x"), if: when === undefined ? "always()" : "always() && " + when });

function shardsJob() {
  return {
    needs: "changes",
    if: jobRunsHeavyOrFull,
    "runs-on": runnerLabel,
    "timeout-minutes": 30,
    strategy: { "fail-fast": false, matrix: { node: byTier("[22, 24]", "[22]"), shard: byTier(shardList(true), shardList(false)) } },
    steps: [
      ...setup("${{ matrix.node }}", undefined, false),
      { uses: "actions/cache/restore@v4", with: { ...buildCache, "restore-keys": buildCacheKey } },
      run(prepareCommand),
      run("npm run build"),
      run(shardCommand, { ...gateEnv(), BARK_GATE_JOBS: 4 }),
      shardUpload("gate-shard-node-${{ matrix.node }}-${{ matrix.shard }}", "dist/gate-shard.json"),
      shardUpload("perf-budgets-node-${{ matrix.node }}", "dist/perf-budgets-report.synthetic.json", "matrix.shard == (" + onFull + " && 'perf' || 'cli')"),
      shardUpload("sbom-node-${{ matrix.node }}", "dist/sbom.cdx.json", "matrix.shard == 'cli'"),
      shardUpload("status-node-${{ matrix.node }}", "docs/frontier/STATUS.md", "matrix.shard == 'audit'"),
      shardUpload("open-node-${{ matrix.node }}", "docs/audit/OPEN.md", "matrix.shard == 'audit'"),
    ],
  };
}

function gatesJob() {
  const on = { if: onHeavyOrFull };
  return {
    needs: ["changes", "build", "shards"],
    if: "${{ !cancelled() && (" + tier + " == 'heavy' || " + onFull + ") }}",
    "runs-on": runnerLabel,
    "timeout-minutes": 10,
    strategy: { "fail-fast": false, matrix: { node: [22, 24] } },
    steps: [
      { uses: "actions/checkout@v4", ...on, with: { ref: "${{ github.sha }}", "persist-credentials": false } },
      { uses: "actions/setup-node@v4", ...on, with: { "node-version": "${{ matrix.node }}" } },
      { uses: "actions/download-artifact@v4", ...on, with: { pattern: "{gate-shard-node-${{ matrix.node }}-*,build-digest-node-${{ matrix.node }}}", path: "dist/gate-shards" } },
      { name: mergeStepName, ...run(mergeCommand, { BARK_PERF_RUN: "${{ env.BARK_CI_TRUNK }}" }, onHeavyOrFull) },
      upload("gate-summary-node-${{ matrix.node }}", "dist/gate-summary.json", onHeavyOrFull),
    ],
  };
}

/** `light` and `CI result` take their check name from a one-entry matrix, so a
 * label-only run, which skips them at the job level before the matrix expands,
 * cannot report a skipped (successful) check under either real name. */
const namedByMatrix = check => ({ name: "${{ matrix.check }}", strategy: { matrix: { check: [check] } } });

function expectedAutomatic() {
  return {
    name: "CI",
    on: {
      push: { branches: [trunkBranch] },
      pull_request: { types: ["opened", "synchronize", "reopened"] },
      workflow_dispatch: null,
      schedule: [{ cron: NIGHTLY_CRON }],
    },
    permissions: { contents: "read" },
    concurrency: supersededRunConcurrency(),
    env: { BARK_CI_TRUNK: trunkRunFlag, GIT_HTTP_LOW_SPEED_LIMIT: "1000", GIT_HTTP_LOW_SPEED_TIME: "20" },
    jobs: {
      changes: {
        name: "changes",
        "runs-on": runnerLabel,
        "timeout-minutes": 10,
        outputs: { tier: tierOutput },
        steps: [
          checkout("refs/heads/main", notTrunkRun),
          checkout("${{ github.sha }}", notTrunkRun),
          { uses: "actions/setup-node@v4", if: notTrunkRun, with: { "node-version": 22 } },
          { id: "classify", ...run(classifyCommand, undefined, notTrunkRun) },
        ],
      },
      light: {
        ...namedByMatrix("light"),
        needs: "changes",
        if: jobRunsLight,
        "runs-on": runnerLabel,
        "timeout-minutes": 30,
        steps: [
          ...setup(22, onLight, false),
          run("node_modules/.bin/tsc -b packages/support", undefined, onLight),
          run("node scripts/check-all.mjs --tier light", gateEnv(), onLight),
        ],
      },
      build: automaticJob(onHeavyOrFull, [
        run(digestCommand, undefined, onHeavyOrFull),
        upload("build-digest-node-${{ matrix.node }}", "dist/build-digest.json", onHeavyOrFull),
        { uses: "actions/cache/save@v4", if: savesBuildCache, with: buildCache },
        run("npm run typecheck", undefined, onHeavyOrFull),
      ]),
      unit: automaticJob(onNightly, [run("npm test", undefined, onNightly)], 30, jobRunsFull),
      system: automaticJob(onFull, [run("npm run test:system", undefined, onNightly), run("node scripts/e2e.mjs", undefined, onFull)], 30, jobRunsFull),
      shards: shardsJob(),
      gates: gatesJob(),
      "ci-result": {
        ...namedByMatrix("CI result"),
        needs: [...resultJobs],
        if: resultRuns,
        "runs-on": runnerLabel,
        "timeout-minutes": 10,
        steps: [
          { uses: "actions/checkout@v4", with: { ref: "${{ github.sha }}", "persist-credentials": false } },
          { uses: "actions/setup-node@v4", with: { "node-version": 22 } },
          run(resultCommand),
        ],
      },
    },
  };
}

/** gates-04b-dispatch-lane (owner Q27 A, 11 Dec 2026): the `mutations` lane runs
 * the full gate mutation suite, which took 27 to 31 minutes on netcup, so it
 * gets 60 minutes; the other dispatch lanes keep 10. It is dispatch-only like
 * every lane here and never a required check. Its one step sets the exact
 * opt-in and passes no other setting, input or argument. */
function optionalJob(lane, steps, timeout = 10) {
  return {
    if: "${{ inputs.lane == '" + lane + "' }}",
    "runs-on": runnerLabel,
    "timeout-minutes": timeout,
    steps: [...setup(22), ...steps],
  };
}

function expectedOptional() {
  return {
    name: "CI optional",
    on: { workflow_dispatch: { inputs: {
      lane: { description: "Select one optional lane", required: true, type: "choice", options: ["localnet", "capture", "drift", "mutations"] },
      program: { description: "Public devnet program address for capture", required: false, type: "string" },
      signature: { description: "Public devnet transaction signature for capture", required: false, type: "string" },
    } } },
    permissions: { contents: "read" },
    jobs: {
      localnet: optionalJob("localnet", [run("node scripts/ci-optional.mjs localnet", {
        BARK_LOCALNET: "1", BARK_FRONTIER_PROFILE: "test",
      })]),
      capture: optionalJob("capture", [
        run("node scripts/ci-optional.mjs capture", {
          BARK_CAPTURE_ENABLED: "1", BARK_RPC_URL: "https://api.devnet.solana.com",
          BARK_CAPTURE_PROGRAM: "${{ inputs.program }}", BARK_CAPTURE_SIGNATURE: "${{ inputs.signature }}",
        }),
        upload("capture-devnet", "dist/ci-capture/devnet/*.recorded.json"),
      ]),
      drift: optionalJob("drift", [
        run("mkdir -p dist && node scripts/program-drift.mjs > dist/program-drift.json", {
          BARK_DRIFT_ENABLED: "1", BARK_DRIFT_DEVNET_RPC_URL: "https://api.devnet.solana.com",
          BARK_MAINNET_READ: "0", BARK_DRIFT_MAINNET_READ: "0",
        }),
        upload("program-drift-devnet", "dist/program-drift.json"),
      ]),
      mutations: optionalJob("mutations", [run("node scripts/gate-mutations.mjs", { BARK_GATE_MUTATIONS: "1" })], 60),
    },
  };
}

/** Pin all fields, including every step's exact condition and the absence of
 * extra permissions, job-level conditions, job dependencies other than the
 * tier's, deployment actions, command interpolation other than the pinned SHA
 * and job-result values, and any other unreviewed steps.
 * Parsed mapping order is irrelevant; execution/array order is significant.
 */
export function validateWorkflowSchema(kind, source) {
  if (kind !== "automatic" && kind !== "optional") throw new Error("unknown CI workflow kind");
  const actual = parseWorkflowYaml(source);
  const expected = kind === "automatic" ? expectedAutomatic() : expectedOptional();
  // The runner keys its two-tier reading on this exact comment line (ci-07).
  if (kind === "automatic" && source.replaceAll("\r\n", "\n").split("\n").filter(line => line === TIERS_MARKER).length !== 1) {
    throw new Error("automatic CI schema mismatch in workflow marker");
  }
  // Identify the affected top-level field or job without dumping input values.
  for (const key of new Set([...Object.keys(expected), ...Object.keys(actual ?? {})])) {
    if (key !== "jobs" && !isDeepStrictEqual(actual?.[key], expected[key])) {
      throw new Error(kind + " CI schema mismatch in workflow field " + key);
    }
  }
  if (!actual?.jobs || typeof actual.jobs !== "object" || Array.isArray(actual.jobs)) throw new Error(kind + " CI jobs missing");
  for (const key of new Set([...Object.keys(expected.jobs), ...Object.keys(actual.jobs)])) {
    if (!isDeepStrictEqual(actual.jobs[key], expected.jobs[key])) throw new Error(kind + " CI schema mismatch in job " + key);
  }
  return actual;
}
