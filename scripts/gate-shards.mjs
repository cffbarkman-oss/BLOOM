#!/usr/bin/env node
/**
 * ci-30: every gate of scripts/check-all.mjs, spread over several CI machines and judged in one place.
 *
 * `run <shard>` runs the gates of one shard with check-all's own runner and writes dist/gate-shard.json. It fails
 * when one of its gates fails, so a re-run of the failed jobs runs those gates again.
 * `merge <directory>` reads the results of every shard and hands them to the same runner in place of processes.
 * So the merged log, the `failed: a, b` line, dist/gate-summary.json and the exit code are those of one
 * `npm run check`. It fails closed: a gate without exactly one valid result from this plan fails.
 *
 * No gate is listed here only: planGates() assigns every entry of GATES, and one that is not named below runs in
 * the `pool` shard. Pool-safe gates overlap there as in check-all; every other gate still runs alone on its machine.
 *
 * Usage: node scripts/gate-shards.mjs run <shard> | merge <directory>    Environment: BARK_PERF_RUN, BARK_GATE_JOBS
 * BARK_PERF_RUN=1 (a full run) gives `perf-budgets` a machine of its own, so nothing disturbs the measurement.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { GATES, gateJobs, gateOutput, runChecks, spawnInWorker } from "./check-all.mjs";
import { readShardNote } from "./test-shards.mjs";

export const UNIT_GATE = "unit tests";
export const UNIT_SHARDS = 4;
const unitShard = index => "unit-" + index;
/** The gates that leave the pool shard, by shard. Balanced on the gate times of run 51693181593. */
const PLACED = Object.freeze({
  selftest: ["selftest"],
  audit: ["audit-regressions", "audit regression selftests", "audit-status", "system tests"],
  cli: ["cli", "perf-budgets selftests", "supply chain selftests", "SBOM", "test hygiene selftests"],
});
const PERF_GATE = "perf-budgets";

/** The shard names of a run, in order. The CI matrix lists exactly these (scripts/ci-workflow-schema.mjs). */
export const shardNames = perf => [
  ...Array.from({ length: UNIT_SHARDS }, (_, at) => unitShard(at + 1)), ...Object.keys(PLACED), "pool", ...(perf ? ["perf"] : []),
];

/** Shard name -> its gate names in GATES order. `unit tests` is in every unit shard; any other gate is in one. */
export function planGates(perf, gates = GATES) {
  const names = gates.map(([name]) => name);
  const home = name => {
    if (name === PERF_GATE) return perf ? "perf" : "cli";
    return Object.keys(PLACED).find(shard => PLACED[shard].includes(name)) ?? "pool";
  };
  return Object.fromEntries(shardNames(perf).map(shard => [shard,
    names.filter(name => shard.startsWith("unit-") ? name === UNIT_GATE : name !== UNIT_GATE && home(name) === shard)]));
}

const measured = env => env.BARK_PERF_RUN === "1";
const nodeMajor = () => Number(process.versions.node.split(".")[0]);
const RESULT_FILE = "dist/gate-shard.json";
const sameCommand = (gate, command, args) => JSON.stringify(gate[1]) === JSON.stringify([command, ...args]);
const HEX40 = /^[0-9a-f]{40}$/u;
const HEX64 = /^[0-9a-f]{64}$/u;
const RUN_ID = /^[1-9]\d*$/u;

/** Commit SHA and workflow run ID binding a shard artifact to its CI run. Required in GitHub Actions; validated when set. */
export function runProvenance(env = process.env) {
  const inActions = env.GITHUB_ACTIONS === "true";
  const rawSha = env.GITHUB_SHA;
  const rawRunId = env.GITHUB_RUN_ID;
  const sha = rawSha === undefined || rawSha === "" ? null : HEX40.test(rawSha) ? rawSha : undefined;
  const runId = rawRunId === undefined || rawRunId === "" ? null : RUN_ID.test(rawRunId) ? rawRunId : undefined;
  if (sha === undefined || (inActions && sha === null)) return { error: "invalid or missing GITHUB_SHA" };
  if (runId === undefined || (inActions && runId === null)) return { error: "invalid or missing GITHUB_RUN_ID" };
  return { sha, runId };
}

/** Runs one shard. check-all's runner takes the gate names as its subset, so scheduling, output, limits and the
 * keep-going rule are the ones of `npm run check`. */
export async function runShard(shard, { root = process.cwd(), env = process.env, gates = GATES, spawn = spawnInWorker, jobs,
  stdout = process.stdout, stderr = process.stderr, synthetic = false, node = nodeMajor() } = {}) {
  const destination = join(root, RESULT_FILE);
  rmSync(destination, { force: true });
  const plan = planGates(measured(env), gates);
  const pool = jobs === undefined ? gateJobs(env) : { jobs };
  const provenance = runProvenance(env);
  if (pool.error !== undefined || provenance.error !== undefined || !Object.hasOwn(plan, shard) || plan[shard].length === 0) {
    stderr.write((pool.error ?? provenance.error ?? "unknown gate shard: " + shard) + "\n");
    return 2;
  }
  // Never inherit an ambient BARK_TEST_SHARD (for example into the audit shard's system tests).
  const { BARK_TEST_SHARD: _ignored, ...baseEnv } = env;
  const results = new Map();
  const collect = async (command, args, options) => {
    const gate = gates.find(entry => sameCommand(entry, command, args));
    const started = performance.now();
    const childEnv = gate[0] === UNIT_GATE ? { ...baseEnv, BARK_TEST_SHARD: shard.slice("unit-".length) + "/" + UNIT_SHARDS } : baseEnv;
    let runCmd = command, runArgs = args;
    if (gate[0] === UNIT_GATE && spawn === spawnInWorker && command === "npm" && args.length === 1 && args[0] === "test") {
      const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
      const testScript = String(pkg.scripts?.test ?? "");
      if (!testScript.startsWith("node scripts/with-tmpdir.mjs ")) {
        throw new Error("package.json scripts.test must start with node scripts/with-tmpdir.mjs");
      }
      const sharded = "npm run pretest && " + testScript.replace("node scripts/with-tmpdir.mjs ", "node scripts/with-tmpdir.mjs --allow-test-shard ");
      runCmd = "sh";
      runArgs = ["-c", sharded];
    }
    const run = await Promise.resolve().then(() => spawn(runCmd, runArgs, { ...options, env: { ...childEnv } }))
      .catch(error => ({ status: null, error: error instanceof Error ? error : new Error(String(error)) }));
    const elapsedMs = Math.max(0, Math.round(performance.now() - started));
    // Only what the job log shows for this gate goes into the result: nothing for a quiet pass, else check-all's excerpt.
    const [text] = gateOutput(gate[0], run, elapsedMs);
    results.set(gate[0], {
      name: gate[0], status: run.status === 0 && !run.error ? "pass" : "fail", elapsedMs,
      rendered: text.slice(text.indexOf("\n") + 1), processError: run.error ? run.error.message : null,
      ...(gate[0] === UNIT_GATE ? { unit: readShardNote(run.stdout) } : {}),
    });
    return run;
  };
  const code = await runChecks({ root, args: ["--tier", "light"], gates, light: plan[shard], synthetic, stdout, stderr, spawn: collect,
    // The pooled path awaits its spawner. With one job no gate counts as pool-safe, so they run one after another.
    ...(pool.jobs === 1 ? { jobs: 2, poolSafe: [] } : { jobs: pool.jobs }) });
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(destination, JSON.stringify({
    schemaVersion: 1, shard, node, perf: measured(env), synthetic: Boolean(synthetic), sha: provenance.sha, runId: provenance.runId, gates: plan[shard].map(name => results.get(name)),
  }, null, 2) + "\n", { mode: 0o600 });
  return code;
}

const RESULT_BYTES = 16 * 1024 * 1024;
const fields = value => value !== null && typeof value === "object" && !Array.isArray(value) ? Object.keys(value).sort().join(",") : "";
const natural = value => Number.isSafeInteger(value) && value >= 0;

/** One shard's results, or the reason they cannot be used. */
function readShard(directory, shard, { perf, node, names, synthetic = false, sha = null, runId = null }) {
  const file = join(directory, "gate-shard-node-" + node + "-" + shard, "gate-shard.json");
  if (!existsSync(file)) return { reason: "no result: the job failed before or outside its gates" };
  const found = lstatSync(file);
  if (!found.isFile() || found.size > RESULT_BYTES) return { reason: "the result is oversized or not a regular file" };
  let value;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { reason: "the result is not JSON" };
  }
  if (fields(value) !== "gates,node,perf,runId,schemaVersion,sha,shard,synthetic" || value.schemaVersion !== 1 ||
      typeof value.synthetic !== "boolean" || !Array.isArray(value.gates)) {
    return { reason: "the result does not match the schema" };
  }
  const shaOk = value.sha === null || (typeof value.sha === "string" && HEX40.test(value.sha));
  const runOk = value.runId === null || (typeof value.runId === "string" && RUN_ID.test(value.runId));
  if (!shaOk || !runOk) return { reason: "the result has an invalid revision or run id" };
  if (value.synthetic !== Boolean(synthetic)) return { reason: "the result synthetic flag does not match this run" };
  if (value.sha !== sha || value.runId !== runId) return { reason: "the result belongs to another commit or workflow run" };
  if (value.shard !== shard || value.node !== node || value.perf !== perf) return { reason: "the result belongs to another shard, Node version or run mode" };
  if (JSON.stringify(value.gates.map(row => row?.name)) !== JSON.stringify(names)) return { reason: "the result does not list exactly this shard's gates" };
  const valid = row => fields(row) === (row.name === UNIT_GATE ? "elapsedMs,name,processError,rendered,status,unit" : "elapsedMs,name,processError,rendered,status") &&
    (row.status === "pass" || row.status === "fail") && natural(row.elapsedMs) && typeof row.rendered === "string" &&
    (row.processError === null || (row.status === "fail" && typeof row.processError === "string"));
  return value.gates.every(valid) ? { gates: value.gates } : { reason: "a gate result does not match the schema" };
}

/** The parts of the unit suite as one gate result. It passes only when every part passed and the parts, read
 * together, are the whole list: the same list on each machine, each part once, and file counts that add up. */
function joinUnitParts(parts) {
  const rows = parts.map(([, row]) => row);
  const failed = parts.filter(([, row]) => row.status !== "pass");
  const elapsedMs = rows.reduce((sum, row) => sum + row.elapsedMs, 0);
  if (failed.length > 0) {
    // A failure before the tests start (npm's pretest index check) is the same text in every part: show it once.
    const texts = [...new Set(failed.map(([, row]) => row.rendered))];
    const rendered = texts.length === 1 ? texts[0]
      : failed.map(([shard, row]) => "from shard " + shard + " of " + parts.length + ":\n" + row.rendered).join("");
    return { status: "fail", elapsedMs, rendered, processError: rows.find(row => row.processError !== null)?.processError ?? null };
  }
  const notes = rows.map(row => row.unit);
  const whole = notes.every((note, at) => note !== null && fields(note) === "files,index,list,listed,total" && note.index === at + 1 && note.total === parts.length &&
    natural(note.files) && note.files > 0 && typeof note.list === "string" && HEX64.test(note.list) && note.listed === notes[0]?.listed && note.list === notes[0]?.list) &&
    notes.reduce((sum, note) => sum + note.files, 0) === notes[0].listed;
  return whole ? { status: "pass", elapsedMs, rendered: "", processError: null }
    : { status: "fail", elapsedMs, rendered: "the unit test parts do not add up to one complete file list\n", processError: null };
}

/** Every gate's result by name, from the files the shards wrote. */
export function mergeShards(directory, { perf, node = nodeMajor(), gates = GATES, synthetic = false, sha = null, runId = null } = {}) {
  const plan = planGates(perf, gates);
  const merged = new Map();
  const missing = (shard, reason) => ({ status: "fail", elapsedMs: 0, processError: null, rendered: "gate shard " + shard + " (Node " + node + "): " + reason + "\n" });
  const parts = [];
  for (const [shard, names] of Object.entries(plan)) {
    const { gates: rows, reason } = readShard(directory, shard, { perf, node, names, synthetic, sha, runId });
    for (const [at, name] of names.entries()) {
      const row = rows === undefined ? missing(shard, reason) : rows[at];
      if (name === UNIT_GATE) parts.push([shard, row]);
      else merged.set(name, row);
    }
  }
  if (parts.length > 0) merged.set(UNIT_GATE, joinUnitParts(parts));
  return merged;
}

/** Judges a run: check-all's runner over the merged results, in GATES order. No process starts here. */
export function judge(directory, { root = process.cwd(), env = process.env, gates = GATES, stdout = process.stdout, stderr = process.stderr, synthetic = false, node } = {}) {
  if (env.BARK_TEST_SHARD !== undefined) {
    stderr.write("BARK_TEST_SHARD cannot be set on gate-shards merge\n");
    return 2;
  }
  const provenance = runProvenance(env);
  if (provenance.error !== undefined) {
    stderr.write(provenance.error + "\n");
    return 2;
  }
  const merged = mergeShards(directory, { perf: measured(env), node, gates, synthetic, sha: provenance.sha, runId: provenance.runId });
  let now = 0;
  const replay = (command, args) => {
    const [name] = gates.find(entry => sameCommand(entry, command, args));
    const row = merged.get(name) ?? { status: "fail", elapsedMs: 0, rendered: "no shard ran this gate\n", processError: null };
    now += row.elapsedMs;
    return { status: row.status === "pass" ? 0 : 1, rendered: row.rendered, ...(row.processError === null ? {} : { error: new Error(row.processError) }) };
  };
  return runChecks({ root, gates, synthetic, stdout, stderr, spawn: replay, clock: () => now, jobs: 1 });
}

async function main(args) {
  if (args.length === 2 && args[0] === "run") return runShard(args[1]);
  if (args.length === 2 && args[0] === "merge") return judge(args[1]);
  process.stderr.write("Usage: node scripts/gate-shards.mjs run <shard> | merge <directory>\n");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Until the run settles the exit code stays 1, so a run that never finishes is never a pass.
  process.exitCode = 1;
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, () => {
    console.error("gate shard runner unavailable");
    process.exitCode = 1;
  });
}
