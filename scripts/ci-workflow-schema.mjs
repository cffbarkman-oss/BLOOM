/** Offline, deliberately narrow YAML parser and policy schema for the two CI files.
 *
 * Not a general YAML implementation: reject syntax outside the repository's
 * block-map / block-sequence / scalar / flat-flow-sequence subset. In particular,
 * anchors, aliases, tags, merge keys, multiline scalars, duplicate keys and
 * multiple documents cannot silently change how a workflow is interpreted.
 * Validate the actual parsed nesting (not strings in comments or other steps).
 */
import { isDeepStrictEqual } from "node:util";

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

/** Owner-approved runner move (7 Dec 2026): every CI job runs on the netcup
 * self-hosted runner. Pin the exact label array, in order: a job that moves to
 * a hosted image, drops or adds a label, or reorders the labels fails the gate.
 */
const runnerLabels = Object.freeze(["self-hosted", "linux", "x64", "netcup"]);

/** ci-03 (9 Dec 2026): a newer commit on a PR cancels that PR's older automatic
 * run; a push to main is never cancelled in progress. Pin the exact group and
 * the event-conditional cancel: any other group, an unconditional
 * `cancel-in-progress: true`, or a missing block fails the gate.
 */
const supersededRunConcurrency = () => ({
  group: "ci-${{ github.event.pull_request.number || github.ref }}",
  "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
});

export const historyPreflight = `test "$(git rev-parse --is-shallow-repository)" = false && git rev-parse --verify 'refs/remotes/origin/main^{commit}'`;

const run = (command, env) => env ? { run: command, env } : { run: command };

function setup(version) {
  return [
    { uses: "actions/checkout@v4", with: { ref: "refs/heads/main", "fetch-depth": 0, "persist-credentials": false } },
    { uses: "actions/checkout@v4", with: { ref: "${{ github.sha }}", "fetch-depth": 0, "persist-credentials": false } },
    run(historyPreflight),
    { uses: "actions/setup-node@v4", with: { "node-version": version, cache: "npm" } },
    run("node scripts/lockfile-check.mjs"),
    run("npm ci"),
    run("npm run build"),
  ];
}

function upload(name, path, automatic) {
  return {
    uses: "actions/upload-artifact@v4",
    ...(automatic ? { if: "always()" } : {}),
    with: { name, path, "if-no-files-found": automatic ? "warn" : "error", "retention-days": 7 },
  };
}

/** ci-04 (owner decision on #69, 9 Dec 2026): every gate runs after a red one,
 * so the `gates` job gets 60 minutes; the other automatic jobs keep 30. */
function automaticJob(steps, timeout = 30) {
  return {
    "runs-on": [...runnerLabels],
    "timeout-minutes": timeout,
    strategy: { "fail-fast": false, matrix: { node: [22, 24] } },
    steps: [...setup("${{ matrix.node }}"), ...steps],
  };
}

function expectedAutomatic() {
  return {
    name: "CI",
    on: { push: { branches: ["main"] }, pull_request: null },
    permissions: { contents: "read" },
    concurrency: supersededRunConcurrency(),
    jobs: {
      build: automaticJob([run("npm run typecheck")]),
      unit: automaticJob([run("npm test")]),
      system: automaticJob([run("npm run test:system"), run("node scripts/e2e.mjs")]),
      gates: automaticJob([
        run("npm run check", { BARK_PERF_RUN: "1", BARK_COMMIT_SCOPE_BASE: "${{ github.event.pull_request.base.sha || github.event.before }}" }),
        upload("perf-budgets-node-${{ matrix.node }}", "dist/perf-budgets-report.synthetic.json", true),
        upload("sbom-node-${{ matrix.node }}", "dist/sbom.cdx.json", true),
        upload("status-node-${{ matrix.node }}", "docs/frontier/STATUS.md", true),
        upload("open-node-${{ matrix.node }}", "docs/audit/OPEN.md", true),
        upload("gate-summary-node-${{ matrix.node }}", "dist/gate-summary.json", true),
      ], 60),
    },
  };
}

function optionalJob(lane, steps) {
  return {
    if: "${{ inputs.lane == '" + lane + "' }}",
    "runs-on": [...runnerLabels],
    "timeout-minutes": 10,
    steps: [...setup(22), ...steps],
  };
}

function expectedOptional() {
  return {
    name: "CI optional",
    on: { workflow_dispatch: { inputs: {
      lane: { description: "Select one optional lane", required: true, type: "choice", options: ["localnet", "capture", "drift"] },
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
        upload("capture-devnet", "dist/ci-capture/devnet/*.recorded.json", false),
      ]),
      drift: optionalJob("drift", [
        run("mkdir -p dist && node scripts/program-drift.mjs > dist/program-drift.json", {
          BARK_DRIFT_ENABLED: "1", BARK_DRIFT_DEVNET_RPC_URL: "https://api.devnet.solana.com",
          BARK_MAINNET_READ: "0", BARK_DRIFT_MAINNET_READ: "0",
        }),
        upload("program-drift-devnet", "dist/program-drift.json", false),
      ]),
    },
  };
}

/** Pin all fields, including absence of permissions, conditions, job dependencies,
 * deployment actions, command interpolation, and any other unreviewed steps.
 * Parsed mapping order is irrelevant; execution/array order is significant.
 */
export function validateWorkflowSchema(kind, source) {
  if (kind !== "automatic" && kind !== "optional") throw new Error("unknown CI workflow kind");
  const actual = parseWorkflowYaml(source);
  const expected = kind === "automatic" ? expectedAutomatic() : expectedOptional();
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
